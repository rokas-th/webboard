use std::fs;
use std::path::Path;
#[cfg(not(target_os = "android"))]
use std::path::PathBuf;
#[cfg(any(target_os = "android", test))]
use std::sync::{Mutex, TryLockError};

#[cfg(feature = "store")]
use objc2::rc::{autoreleasepool, Retained};
#[cfg(feature = "store")]
use objc2_foundation::{
    ns_string, NSError, NSFileManager, NSFileManagerItemReplacementOptions, NSSearchPathDirectory,
    NSSearchPathDomainMask, NSURL,
};
use percent_encoding::percent_decode_str;
use tauri::ipc::Request;
#[cfg(desktop)]
use tauri::ipc::Response;
#[cfg(desktop)]
use tauri::{Runtime, State, WebviewWindow};
#[cfg(not(target_os = "android"))]
use tauri_plugin_dialog::FilePath;
#[cfg(desktop)]
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use webboard_core::error::Result;
use webboard_core::CommandError;

#[cfg(any(desktop, test))]
use super::device::Language;
#[cfg(desktop)]
use super::device::UiLanguage;

const CODE: &str = "file.io";
const EXTENSION: &str = "webboard";
const PLAN_LIMIT: u64 = 100 << 20;
const TABLE_LIMIT: u64 = 2 << 20;
const CSV_EXTENSION: &str = "csv";
const ICS_EXTENSION: &str = "ics";
#[cfg(not(target_os = "android"))]
const PLAN_EXTENSIONS: &[&str] = &[EXTENSION, "gantt"];
#[cfg(not(target_os = "android"))]
const TABLE_EXTENSIONS: &[&str] = &[CSV_EXTENSION, "tsv", "txt"];
const ZIP_EXTENSION: &str = "zip";

#[cfg(any(desktop, test))]
fn import_filter(lang: Language) -> &'static str {
    match lang {
        Language::English => "WebBoard or GanttProject plan",
        Language::German => "WebBoard- oder GanttProject-Plan",
    }
}

#[cfg(any(desktop, test))]
fn table_filter(lang: Language) -> &'static str {
    match lang {
        Language::English => "Table (CSV, TSV or text)",
        Language::German => "Tabelle (CSV, TSV oder Text)",
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Format {
    Webboard,
    Csv,
    Ics,
    Zip,
}

impl Format {
    fn parse(value: &str) -> Result<Format> {
        match value {
            "webboard" => Ok(Format::Webboard),
            "csv" => Ok(Format::Csv),
            "ics" => Ok(Format::Ics),
            "zip" => Ok(Format::Zip),
            other => Err(io(format!(
                "x-format is \"{other}\", not webboard, csv, ics or zip"
            ))),
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Format::Webboard => EXTENSION,
            Format::Csv => CSV_EXTENSION,
            Format::Ics => ICS_EXTENSION,
            Format::Zip => ZIP_EXTENSION,
        }
    }

    #[cfg(any(desktop, test))]
    fn filter(self, lang: Language) -> &'static str {
        match (self, lang) {
            (Format::Webboard, Language::English) => "WebBoard plan",
            (Format::Webboard, Language::German) => "WebBoard-Plan",
            (Format::Csv, Language::English) => "CSV table",
            (Format::Csv, Language::German) => "CSV-Tabelle",
            (Format::Ics, Language::English) => "Calendar",
            (Format::Ics, Language::German) => "Kalender",
            (Format::Zip, Language::English) => "WebBoard backup",
            (Format::Zip, Language::German) => "WebBoard-Sicherung",
        }
    }

    // A type Android does not know keeps the name and its ending as they are.
    #[cfg(any(target_os = "android", test))]
    fn mime(self) -> &'static str {
        match self {
            Format::Webboard => "application/octet-stream",
            Format::Csv => "text/csv",
            Format::Ics => "text/calendar",
            Format::Zip => "application/zip",
        }
    }
}

fn io(message: impl Into<String>) -> CommandError {
    CommandError::new(CODE, message)
}

fn decoded(text: &str, what: &str) -> Result<String> {
    percent_decode_str(text)
        .decode_utf8()
        .map(|s| s.into_owned())
        .map_err(|e| io(format!("{what} is not UTF-8 once decoded: {e}")))
}

fn header(request: &Request<'_>, name: &str) -> Result<String> {
    let raw = request
        .headers()
        .get(name)
        .ok_or_else(|| io(format!("missing {name} header")))?;
    let raw = raw
        .to_str()
        .map_err(|_| io(format!("header {name} is not percent-encoded ASCII")))?;
    decoded(raw, name)
}

#[cfg(feature = "store")]
fn write_file(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let fill = |file: &mut fs::File| file.write_all(bytes).and_then(|()| file.sync_all());
    let taken = path
        .try_exists()
        .map_err(|e| io(format!("Could not write {}: {e}.", path.display())))?;
    if taken {
        replace_item(
            path,
            |staged| fill(&mut fs::File::create_new(staged)?),
            swapped,
            synced,
        )
    } else {
        write_new(path, fill)
    }
}

#[cfg(feature = "store")]
fn write_new(path: &Path, fill: impl FnOnce(&mut fs::File) -> std::io::Result<()>) -> Result<()> {
    let failed = |e: std::io::Error| format!("Could not write {}: {e}.", path.display());
    let mut file = fs::File::create_new(path).map_err(|e| io(failed(e)))?;
    fill(&mut file).map_err(|e| {
        let left = match fs::remove_file(path) {
            Ok(()) => String::new(),
            Err(e) => format!(" An incomplete file was left there: {e}."),
        };
        io(format!("{}{left}", failed(e)))
    })
}

#[cfg(feature = "store")]
#[derive(Debug)]
struct Refused {
    said: String,
    earlier: Option<PathBuf>,
}

#[cfg(feature = "store")]
fn replace_item(
    path: &Path,
    stage: impl FnOnce(&Path) -> std::io::Result<()>,
    swap: impl FnOnce(&Path, &Path) -> std::result::Result<(), Refused>,
    sync: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<()> {
    let failed = |said: &str| format!("Could not write {}: {said}.", path.display());
    let unchanged = |said: &str| format!("{} The earlier file was not changed.", failed(said));
    let earlier = fs::symlink_metadata(path).map_err(|e| io(unchanged(&e.to_string())))?;
    if !earlier.is_file() {
        return Err(io(failed("it is a folder or a link, not a file")));
    }
    let name = utf8_name(path)?;
    let folder = replacement_folder(path).map_err(|said| io(unchanged(&said)))?;
    let staged = folder.join(name);
    let outcome = match stage(&staged) {
        Err(e) => Err(unchanged(&e.to_string())),
        Ok(()) => match swap(path, &staged) {
            Ok(()) => sync(path).map_err(|e| {
                format!(
                    "{} was replaced, but the new file may not be safely on the disk yet: {e}.",
                    path.display()
                )
            }),
            Err(refused) if is_still(path, &earlier) => Err(unchanged(&refused.said)),
            Err(refused) => {
                return Err(io(format!(
                    "{} The earlier file may have moved: look for it at {}.",
                    failed(&refused.said),
                    refused.earlier.unwrap_or(folder).display()
                )))
            }
        },
    };
    let removal = fs::remove_dir_all(&folder)
        .map_err(|e| format!("Could not remove WebBoard's temporary copy: {e}."));
    match (outcome, removal) {
        (Ok(()), Ok(())) => Ok(()),
        (Err(first), Ok(())) => Err(io(first)),
        (Ok(()), Err(second)) => Err(io(format!("{} was written. {second}", path.display()))),
        (Err(first), Err(second)) => Err(io(format!("{first} {second}"))),
    }
}

#[cfg(feature = "store")]
fn is_still(path: &Path, earlier: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(path)
        .is_ok_and(|now| now.dev() == earlier.dev() && now.ino() == earlier.ino())
}

#[cfg(feature = "store")]
fn file_url(path: &Path) -> std::result::Result<Retained<NSURL>, String> {
    NSURL::from_file_path(path).ok_or_else(|| "macOS cannot use this path".to_string())
}

#[cfg(feature = "store")]
fn said(error: &NSError) -> String {
    error.to_string().trim_end_matches('.').to_string()
}

#[cfg(feature = "store")]
fn replacement_folder(path: &Path) -> std::result::Result<PathBuf, String> {
    autoreleasepool(|_| {
        NSFileManager::defaultManager()
            .URLForDirectory_inDomain_appropriateForURL_create_error(
                NSSearchPathDirectory::ItemReplacementDirectory,
                NSSearchPathDomainMask::UserDomainMask,
                Some(&*file_url(path)?),
                true,
            )
            .map_err(|e| said(&e))?
            .to_file_path()
            .ok_or_else(|| "macOS named no folder for the temporary copy".to_string())
    })
}

#[cfg(feature = "store")]
fn swapped(path: &Path, staged: &Path) -> std::result::Result<(), Refused> {
    let unnamed = |said| Refused {
        said,
        earlier: None,
    };
    autoreleasepool(|_| {
        let target = file_url(path).map_err(unnamed)?;
        let new = file_url(staged).map_err(unnamed)?;
        NSFileManager::defaultManager()
            .replaceItemAtURL_withItemAtURL_backupItemName_options_resultingItemURL_error(
                &target,
                &new,
                None,
                NSFileManagerItemReplacementOptions::empty(),
                None,
            )
            .map_err(|e| Refused {
                said: said(&e),
                earlier: earlier_place(&e),
            })
    })
}

#[cfg(feature = "store")]
fn synced(path: &Path) -> std::io::Result<()> {
    fs::File::open(path)?.sync_all()
}

#[cfg(feature = "store")]
fn earlier_place(error: &NSError) -> Option<PathBuf> {
    error
        .userInfo()
        .objectForKey(ns_string!("NSFileOriginalItemLocationKey"))?
        .downcast::<NSURL>()
        .ok()?
        .to_file_path()
}

#[cfg(not(any(feature = "store", target_os = "android")))]
fn write_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let fail = |e: std::io::Error| io(format!("Could not write {}: {e}.", path.display()));
    let (dir, name) = match (path.parent(), path.file_name().and_then(|n| n.to_str())) {
        (Some(dir), Some(name)) => (dir, name),
        _ => {
            return Err(io(format!(
                "Could not write {}: it names no file.",
                path.display()
            )))
        }
    };
    super::replace_file(dir, name, bytes).map_err(fail)
}

#[cfg(not(target_os = "android"))]
fn read_file(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let fail = |e: std::io::Error| io(format!("Could not read {}: {e}.", path.display()));
    if fs::metadata(path).map_err(fail)?.len() > limit {
        return Err(io(format!(
            "Could not read {}: it is larger than {} MB.",
            path.display(),
            limit >> 20
        )));
    }
    fs::read(path).map_err(fail)
}

fn export_name(plan: &str, format: Format) -> Result<String> {
    let name = plan.replace(['/', '\\'], "-");
    let stem = name.trim_end_matches('.');
    if stem.is_empty() {
        return Err(io("The plan has no name to export under."));
    }
    Ok(format!("{stem}.{}", format.extension()))
}

struct ExportRequest {
    name: String,
    #[cfg(not(target_os = "ios"))]
    format: Format,
    bytes: Vec<u8>,
}

fn export_request(request: &Request<'_>) -> Result<ExportRequest> {
    let plan = header(request, "x-name")?;
    let format = Format::parse(&header(request, "x-format")?)?;
    let bytes = super::sent::bytes(request.body(), "plan_export", CODE)?;
    let name = export_name(&plan, format)?;
    Ok(ExportRequest {
        name,
        #[cfg(not(target_os = "ios"))]
        format,
        bytes,
    })
}

#[cfg(any(desktop, test))]
fn with_extension(path: PathBuf, format: Format) -> Result<PathBuf> {
    let stem = path
        .file_name()
        .map(|n| {
            n.to_str()
                .map(|n| n.trim_end_matches('.').to_string())
                .ok_or_else(|| io("The chosen file name is not UTF-8."))
        })
        .transpose()?
        .unwrap_or_default();
    if stem.is_empty() {
        return Err(io("The chosen file name has no name before the extension."));
    }
    let trimmed = path.with_file_name(&stem);
    let has = trimmed
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(format.extension()));
    if has {
        return Ok(trimmed);
    }
    let mut text = trimmed.into_os_string();
    text.push(format!(".{}", format.extension()));
    Ok(PathBuf::from(text))
}

#[cfg(any(desktop, test))]
fn replace_question(lang: Language, file: &str) -> String {
    match lang {
        Language::English => format!("{file} already exists. Replace it?"),
        Language::German => format!("«{file}» ist bereits vorhanden. Ersetzen?"),
    }
}

#[cfg(desktop)]
fn replace_buttons(lang: Language) -> MessageDialogButtons {
    match lang {
        Language::English => MessageDialogButtons::OkCancel,
        Language::German => {
            MessageDialogButtons::OkCancelCustom("Ersetzen".to_string(), "Abbrechen".to_string())
        }
    }
}

#[cfg(not(target_os = "android"))]
fn picked_path(file: FilePath) -> Result<PathBuf> {
    let shown = file.to_string();
    file.into_path().map_err(|e| {
        io(format!(
            "The dialog answered {shown}, which is not a file on this device ({e})."
        ))
    })
}

#[cfg(not(target_os = "android"))]
fn utf8_name(path: &Path) -> Result<String> {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .ok_or_else(|| io("The chosen file name is not UTF-8."))
}

#[cfg(all(
    any(feature = "store", all(feature = "packaged", target_os = "linux")),
    any(desktop, test)
))]
fn only_the_picked_file(picked: &Path, path: &Path, format: Format) -> Result<()> {
    if path == picked {
        return Ok(());
    }
    let ext = format.extension();
    Err(io(format!(
        "Could not write {}: the panel lets WebBoard write this file only, and its name does not end in .{ext}. Export again and keep the .{ext} ending.",
        picked.display()
    )))
}

#[cfg(all(
    not(any(feature = "store", all(feature = "packaged", target_os = "linux"))),
    any(desktop, test)
))]
fn only_the_picked_file(_picked: &Path, _path: &Path, _format: Format) -> Result<()> {
    Ok(())
}

#[cfg(any(desktop, test))]
fn export_with(
    name: &str,
    format: Format,
    bytes: &[u8],
    dialog: impl FnOnce(&str) -> Option<FilePath>,
    confirm: impl FnOnce(&str) -> bool,
) -> Result<Option<String>> {
    let Some(picked) = dialog(name) else {
        return Ok(None);
    };
    let picked = picked_path(picked)?;
    let path = with_extension(picked.clone(), format)?;
    only_the_picked_file(&picked, &path, format)?;
    let file = utf8_name(&path)?;
    let taken = path != picked
        && path
            .try_exists()
            .map_err(|e| io(format!("Could not check {}: {e}.", path.display())))?;
    if taken && !confirm(&file) {
        return Ok(None);
    }
    write_file(&path, bytes)?;
    Ok(Some(file))
}

#[cfg(any(target_os = "ios", test))]
fn export_staged(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    dialog: impl FnOnce(&str) -> Result<Option<FilePath>>,
) -> Result<Option<String>> {
    let staged = dir.join(name);
    write_file(&staged, bytes)?;
    let answered = dialog(name).and_then(|picked| {
        picked
            .map(|file| picked_path(file).and_then(|path| utf8_name(&path)))
            .transpose()
    });
    settled(answered, &staged)
}

#[cfg(any(mobile, test))]
fn settled<T>(answered: Result<T>, staged: &Path) -> Result<T> {
    match (answered, remove_staged(staged)) {
        (Ok(answer), Ok(())) => Ok(answer),
        (Err(e), Ok(())) | (Ok(_), Err(e)) => Err(e),
        (Err(first), Err(second)) => Err(io(format!("{} {}", first.message, second.message))),
    }
}

#[cfg(any(target_os = "android", test))]
fn alone<T>(picking: &Mutex<()>, work: impl FnOnce() -> Result<T>) -> Result<T> {
    let _held = match picking.try_lock() {
        Ok(held) => held,
        Err(TryLockError::Poisoned(e)) => e.into_inner(),
        Err(TryLockError::WouldBlock) => {
            return Err(io(
                "WebBoard is still waiting for the last file you were asked for.",
            ))
        }
    };
    work()
}

// The staged copy lies in WebBoard's own cache, so no message tells its path.
#[cfg(any(target_os = "android", test))]
fn export_handed(
    staged: &Path,
    bytes: &[u8],
    save: impl FnOnce(&Path) -> Result<Option<String>>,
) -> Result<Option<String>> {
    let answered = fs::write(staged, bytes)
        .map_err(|e| io(format!("Could not prepare the export: {e}.")))
        .and_then(|()| save(staged));
    settled(answered, staged)
}

#[cfg(any(target_os = "android", test))]
fn import_handed(
    staged: &Path,
    open: impl FnOnce(&Path) -> Result<Option<String>>,
) -> Result<Vec<u8>> {
    let framed = open(staged).and_then(|name| match name {
        Some(name) => {
            let bytes = fs::read(staged)
                .map_err(|e| io(format!("Could not read the chosen file: {e}.")))?;
            frame(&name, bytes)
        }
        None => Ok(Vec::new()),
    });
    settled(framed, staged)
}

fn frame(name: &str, bytes: Vec<u8>) -> Result<Vec<u8>> {
    let len = u32::try_from(name.len()).map_err(|_| {
        io(format!(
            "The chosen file name is {} bytes long.",
            name.len()
        ))
    })?;
    Ok([&len.to_le_bytes()[..], name.as_bytes(), &bytes].concat())
}

#[cfg(not(target_os = "android"))]
fn import_with(limit: u64, dialog: impl FnOnce() -> Result<Option<FilePath>>) -> Result<Vec<u8>> {
    let Some(picked) = dialog()? else {
        return Ok(Vec::new());
    };
    let path = picked_path(picked)?;
    let name = utf8_name(&path)?;
    frame(&name, read_file(&path, limit)?)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn plan_export<R: Runtime>(
    window: WebviewWindow<R>,
    language: State<'_, UiLanguage>,
    request: Request<'_>,
) -> Result<Option<String>> {
    let lang = language.get();
    let ExportRequest {
        name,
        format,
        bytes,
    } = export_request(&request)?;
    super::blocking("plan_export", CODE, move || {
        export_with(
            &name,
            format,
            &bytes,
            |name| {
                window
                    .dialog()
                    .file()
                    .add_filter(format.filter(lang), &[format.extension()])
                    .set_file_name(name)
                    .set_parent(&window)
                    .blocking_save_file()
            },
            |file| {
                window
                    .dialog()
                    .message(replace_question(lang, file))
                    .buttons(replace_buttons(lang))
                    .parent(&window)
                    .blocking_show()
            },
        )
    })
    .await
}

#[cfg(any(target_os = "ios", test))]
#[derive(serde::Deserialize)]
struct PickedFiles {
    #[serde(deserialize_with = "Option::deserialize")]
    files: Option<Vec<FilePath>>,
}

#[cfg(any(target_os = "ios", test))]
#[derive(serde::Deserialize)]
struct SavedFile {
    #[serde(deserialize_with = "Option::deserialize")]
    file: Option<FilePath>,
}

#[cfg(any(target_os = "ios", test))]
fn picker_failed(why: String) -> CommandError {
    io(format!("The file picker failed: {why}."))
}

#[cfg(any(target_os = "ios", test))]
fn picked_file(answer: std::result::Result<PickedFiles, String>) -> Result<Option<FilePath>> {
    let Some(files) = answer.map_err(picker_failed)?.files else {
        return Ok(None);
    };
    files
        .into_iter()
        .next()
        .map(Some)
        .ok_or_else(|| picker_failed("it answered no file".to_string()))
}

#[cfg(any(target_os = "ios", test))]
fn saved_file(answer: std::result::Result<SavedFile, String>) -> Result<Option<FilePath>> {
    answer.map(|saved| saved.file).map_err(picker_failed)
}

#[cfg(target_os = "ios")]
mod ios {
    use tauri::ipc::{Request, Response};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Manager, State, Wry};
    use webboard_core::error::Result;

    use super::super::{blocking, reason, Started};
    use super::{
        export_request, export_staged, import_with, picked_file, picker_failed, saved_file,
        ExportRequest, Staging, CODE, PLAN_EXTENSIONS, PLAN_LIMIT, TABLE_EXTENSIONS, TABLE_LIMIT,
    };

    tauri::ios_plugin_binding!(init_plugin_dialog);

    #[derive(Clone)]
    pub struct Picker(PluginHandle<Wry>);

    pub fn picker() -> TauriPlugin<Wry> {
        Builder::new("webboard-files")
            .setup(|app, api| {
                let picker = api
                    .register_ios_plugin(init_plugin_dialog)
                    .map(Picker)
                    .map_err(|e| picker_failed(reason(e)));
                app.manage(Started::new(picker));
                Ok(())
            })
            .build()
    }

    #[tauri::command]
    pub async fn plan_export(
        picker: State<'_, Started<Picker>>,
        staging: State<'_, Started<Staging>>,
        request: Request<'_>,
    ) -> Result<Option<String>> {
        let ExportRequest { name, bytes } = export_request(&request)?;
        let Picker(picker) = picker.get()?.clone();
        let dir = staging.get()?.0.clone();
        blocking("plan_export", CODE, move || {
            export_staged(&dir, &name, &bytes, |name| {
                let args = serde_json::json!({ "fileName": name });
                saved_file(
                    picker
                        .run_mobile_plugin("saveFileDialog", args)
                        .map_err(reason),
                )
            })
        })
        .await
    }

    async fn import(
        cmd: &str,
        limit: u64,
        extensions: &'static [&'static str],
        picker: State<'_, Started<Picker>>,
    ) -> Result<Response> {
        let Picker(picker) = picker.get()?.clone();
        let framed = blocking(cmd, CODE, move || {
            import_with(limit, || {
                let args = serde_json::json!({
                    "multiple": false,
                    "filters": [{ "extensions": extensions }],
                });
                picked_file(
                    picker
                        .run_mobile_plugin("showFilePicker", args)
                        .map_err(reason),
                )
            })
        })
        .await?;
        Ok(Response::new(framed))
    }

    #[tauri::command]
    pub async fn plan_import(picker: State<'_, Started<Picker>>) -> Result<Response> {
        import("plan_import", PLAN_LIMIT, PLAN_EXTENSIONS, picker).await
    }

    #[tauri::command]
    pub async fn table_import(picker: State<'_, Started<Picker>>) -> Result<Response> {
        import("table_import", TABLE_LIMIT, TABLE_EXTENSIONS, picker).await
    }
}

#[cfg(target_os = "ios")]
pub use ios::*;

#[cfg(target_os = "android")]
mod android {
    use std::path::Path;
    use std::sync::Mutex;

    use tauri::ipc::{Request, Response};
    use tauri::{AppHandle, Manager, State};
    use webboard_core::error::Result;

    use super::super::{blocking, Started};
    use super::{
        alone, export_handed, export_request, import_handed, io, ExportRequest, CODE, PLAN_LIMIT,
        TABLE_LIMIT,
    };
    use crate::android::Native;

    const STAGED: &str = "picked-file";

    static PICKING: Mutex<()> = Mutex::new(());

    #[derive(serde::Deserialize)]
    struct Picked {
        name: Option<String>,
    }

    async fn picking<T: Send + 'static>(
        cmd: &str,
        app: &AppHandle,
        native: &State<'_, Started<Native>>,
        work: impl FnOnce(&Path, &Native) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let native = native.get()?.clone();
        let staged = app
            .path()
            .app_cache_dir()
            .map_err(|e| io(format!("Could not find the cache folder: {e}.")))?
            .join(STAGED);
        blocking(cmd, CODE, move || {
            alone(&PICKING, || work(&staged, &native))
        })
        .await
    }

    #[tauri::command]
    pub async fn plan_export(
        app: AppHandle,
        native: State<'_, Started<Native>>,
        request: Request<'_>,
    ) -> Result<Option<String>> {
        let ExportRequest {
            name,
            format,
            bytes,
        } = export_request(&request)?;
        picking("plan_export", &app, &native, move |staged, native| {
            export_handed(staged, &bytes, |path| {
                let args = serde_json::json!({ "name": name, "mime": format.mime(), "path": path });
                native
                    .ask::<Picked>("save", args)
                    .map(|picked| picked.name)
                    .map_err(io)
            })
        })
        .await
    }

    async fn import(
        cmd: &str,
        limit: u64,
        app: &AppHandle,
        native: &State<'_, Started<Native>>,
    ) -> Result<Response> {
        let framed = picking(cmd, app, native, move |staged, native| {
            import_handed(staged, |path| {
                let args = serde_json::json!({ "path": path, "limit": limit });
                native
                    .ask::<Picked>("open", args)
                    .map(|picked| picked.name)
                    .map_err(io)
            })
        })
        .await?;
        Ok(Response::new(framed))
    }

    #[tauri::command]
    pub async fn plan_import(
        app: AppHandle,
        native: State<'_, Started<Native>>,
    ) -> Result<Response> {
        import("plan_import", PLAN_LIMIT, &app, &native).await
    }

    #[tauri::command]
    pub async fn table_import(
        app: AppHandle,
        native: State<'_, Started<Native>>,
    ) -> Result<Response> {
        import("table_import", TABLE_LIMIT, &app, &native).await
    }
}

#[cfg(target_os = "android")]
pub use android::*;

#[cfg(desktop)]
async fn import_picked<R: Runtime>(
    window: WebviewWindow<R>,
    cmd: &str,
    filter: &'static str,
    extensions: &'static [&'static str],
    limit: u64,
) -> Result<Response> {
    let framed = super::blocking(cmd, CODE, move || {
        import_with(limit, || {
            Ok(window
                .dialog()
                .file()
                .add_filter(filter, extensions)
                .set_parent(&window)
                .blocking_pick_file())
        })
    })
    .await?;
    Ok(Response::new(framed))
}

#[cfg(desktop)]
#[tauri::command]
pub async fn plan_import<R: Runtime>(
    window: WebviewWindow<R>,
    language: State<'_, UiLanguage>,
) -> Result<Response> {
    let filter = import_filter(language.get());
    import_picked(window, "plan_import", filter, PLAN_EXTENSIONS, PLAN_LIMIT).await
}

#[cfg(desktop)]
#[tauri::command]
pub async fn table_import<R: Runtime>(
    window: WebviewWindow<R>,
    language: State<'_, UiLanguage>,
) -> Result<Response> {
    import_picked(
        window,
        "table_import",
        table_filter(language.get()),
        TABLE_EXTENSIONS,
        TABLE_LIMIT,
    )
    .await
}

#[cfg(target_os = "ios")]
pub struct Staging(pub PathBuf);

#[cfg(any(mobile, test))]
fn remove_staged(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(format!(
            "Could not remove WebBoard's temporary copy: {e}."
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
    use serde_json::{json, Value};
    use tauri::ipc::{InvokeBody, InvokeResponseBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow, WebviewWindowBuilder};
    use tempfile::TempDir;

    struct Harness {
        _app: App<tauri::test::MockRuntime>,
        webview: WebviewWindow<tauri::test::MockRuntime>,
    }

    fn harness() -> Harness {
        let app = mock_builder()
            .manage(UiLanguage::default())
            .invoke_handler(tauri::generate_handler![
                plan_export,
                plan_import,
                table_import
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        Harness { _app: app, webview }
    }

    fn encode(text: &str) -> String {
        utf8_percent_encode(text, NON_ALPHANUMERIC).to_string()
    }

    fn invoke_with(
        h: &Harness,
        cmd: &str,
        body: InvokeBody,
        sent: &[(&'static str, &str)],
    ) -> std::result::Result<InvokeResponseBody, Value> {
        let mut headers = tauri::http::HeaderMap::new();
        sent.iter().for_each(|(name, value)| {
            headers.insert(*name, value.parse().unwrap());
        });
        get_ipc_response(
            &h.webview,
            InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: crate::commands::PAGE_URL.parse().unwrap(),
                body,
                headers,
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
    }

    fn url(text: &str) -> FilePath {
        FilePath::Url(tauri::Url::parse(text).unwrap())
    }

    fn encoded_url(path: &Path) -> FilePath {
        let url = tauri::Url::from_file_path(path).unwrap();
        assert!(url.as_str().ends_with("/Bridge%20%C3%BC.webboard"), "{url}");
        FilePath::Url(url)
    }

    fn in_dir(dir: &Path, name: &str) -> FilePath {
        FilePath::Path(dir.join(name))
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn assert_names_no_place_in(dir: &Path, e: &CommandError) {
        let dir = dir.to_str().unwrap();
        assert!(!e.message.contains(dir), "{}", e.message);
        assert!(!e.message.contains("picked-file"), "{}", e.message);
    }

    fn never_asked(name: &str) -> bool {
        panic!("asked whether to replace {name}")
    }

    #[test]
    fn export_name_turns_separators_into_dashes_and_adds_the_extension() {
        assert_eq!(
            export_name("Q3/Q4 \\ Bridge", Format::Webboard).unwrap(),
            "Q3-Q4 - Bridge.webboard"
        );
        assert_eq!(
            export_name("Bridge ü", Format::Webboard).unwrap(),
            "Bridge ü.webboard"
        );
    }

    #[test]
    fn export_name_trims_every_trailing_dot() {
        [
            ("Plan.", "Plan.webboard"),
            ("Plan..", "Plan.webboard"),
            ("Plan.v2...", "Plan.v2.webboard"),
            ("a/.", "a-.webboard"),
            ("v1.2", "v1.2.webboard"),
        ]
        .iter()
        .for_each(|(plan, offered)| {
            assert_eq!(
                export_name(plan, Format::Webboard).unwrap(),
                *offered,
                "{plan}"
            )
        });
        assert_eq!(
            export_name("...", Format::Webboard).unwrap_err(),
            CommandError::new("file.io", "The plan has no name to export under.")
        );
    }

    #[test]
    fn export_name_refuses_an_empty_name() {
        assert_eq!(
            export_name("", Format::Webboard).unwrap_err(),
            CommandError::new("file.io", "The plan has no name to export under.")
        );
    }

    #[test]
    fn a_bare_name_gets_the_extension() {
        [
            ("/x/Plan", "/x/Plan.webboard"),
            ("/x/Plan.v2", "/x/Plan.v2.webboard"),
            ("/x/Plan.WEBBOARD", "/x/Plan.WEBBOARD"),
            ("/x/Plan.webboard", "/x/Plan.webboard"),
            ("/x/Plan.", "/x/Plan.webboard"),
            ("/x/Plan..", "/x/Plan.webboard"),
            ("/x/Plan...", "/x/Plan.webboard"),
            ("/x/Plan.v2..", "/x/Plan.v2.webboard"),
            ("/x/Plan.webboard.", "/x/Plan.webboard"),
        ]
        .iter()
        .for_each(|(picked, written)| {
            assert_eq!(
                with_extension(PathBuf::from(picked), Format::Webboard).unwrap(),
                PathBuf::from(written),
                "{picked}"
            )
        });
    }

    #[test]
    fn a_name_of_only_dots_is_refused() {
        ["/x/...", "/x/.....", "/x/.."].iter().for_each(|picked| {
            assert_eq!(
                with_extension(PathBuf::from(picked), Format::Webboard).unwrap_err(),
                CommandError::new(
                    "file.io",
                    "The chosen file name has no name before the extension."
                ),
                "{picked}"
            )
        });
    }

    #[test]
    fn export_refuses_a_picked_name_of_only_dots_and_writes_nothing() {
        let tmp = TempDir::new().unwrap();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"WBX1 plan",
            |_| Some(in_dir(tmp.path(), "...")),
            never_asked,
        );
        assert_eq!(
            answer.unwrap_err(),
            CommandError::new(
                "file.io",
                "The chosen file name has no name before the extension."
            )
        );
        assert!(names(tmp.path()).is_empty());
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn export_writes_under_the_name_with_the_extension_and_answers_it() {
        let tmp = TempDir::new().unwrap();
        let mut offered = String::new();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"WBX1 plan",
            |name| {
                offered = name.to_string();
                Some(in_dir(tmp.path(), "Bridge"))
            },
            never_asked,
        );
        assert_eq!(answer, Ok(Some("Bridge.webboard".to_string())));
        assert_eq!(offered, "Bridge.webboard");
        assert_eq!(names(tmp.path()), ["Bridge.webboard"]);
        assert_eq!(
            fs::read(tmp.path().join("Bridge.webboard")).unwrap(),
            b"WBX1 plan"
        );
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn export_asks_about_the_corrected_name_and_a_no_writes_nothing() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("Plan.webboard"), b"old plan").unwrap();
        let mut asked = Vec::new();
        let answer = export_with(
            "Plan.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Plan.")),
            |name| {
                asked.push(name.to_string());
                false
            },
        );
        assert_eq!(answer, Ok(None));
        assert_eq!(asked, ["Plan.webboard"]);
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
        assert_eq!(
            fs::read(tmp.path().join("Plan.webboard")).unwrap(),
            b"old plan"
        );
    }

    #[test]
    fn export_on_cancel_writes_nothing() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(
            export_with(
                "Bridge.webboard",
                Format::Webboard,
                b"WBX1",
                |_| None,
                never_asked
            ),
            Ok(None)
        );
        assert_eq!(names(tmp.path()), Vec::<String>::new());
    }

    #[test]
    fn export_replaces_a_picked_file_without_asking() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("Bridge.webboard"), b"old plan").unwrap();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Bridge.webboard")),
            never_asked,
        );
        assert_eq!(answer, Ok(Some("Bridge.webboard".to_string())));
        assert_eq!(
            fs::read(tmp.path().join("Bridge.webboard")).unwrap(),
            b"new plan"
        );
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn export_replaces_after_yes() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("Bridge.webboard"), b"old plan").unwrap();
        let mut asked = Vec::new();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Bridge")),
            |name| {
                asked.push(name.to_string());
                true
            },
        );
        assert_eq!(answer, Ok(Some("Bridge.webboard".to_string())));
        assert_eq!(asked, ["Bridge.webboard"]);
        assert_eq!(names(tmp.path()), ["Bridge.webboard"]);
        assert_eq!(
            fs::read(tmp.path().join("Bridge.webboard")).unwrap(),
            b"new plan"
        );
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn export_writes_nothing_after_no() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("Bridge.webboard"), b"old plan").unwrap();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Bridge")),
            |_| false,
        );
        assert_eq!(answer, Ok(None));
        assert_eq!(names(tmp.path()), ["Bridge.webboard"]);
        assert_eq!(
            fs::read(tmp.path().join("Bridge.webboard")).unwrap(),
            b"old plan"
        );
    }

    #[cfg(not(feature = "store"))]
    #[test]
    fn export_keeps_the_old_file_when_it_fails() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        fs::create_dir(tmp.path().join("Plan.webboard.tmp")).unwrap();
        let e = export_with(
            "Plan.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Plan.webboard")),
            never_asked,
        )
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with(&format!("Could not write {}: ", path.display())),
            "{}",
            e.message
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
    }

    #[cfg(unix)]
    fn read_only(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).unwrap();
    }

    #[cfg(unix)]
    fn writable(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(all(unix, not(feature = "store")))]
    #[test]
    fn the_direct_build_writes_beside_the_file_so_a_read_only_folder_refuses_it() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        read_only(tmp.path());
        let result = write_file(&path, b"new plan");
        writable(tmp.path());
        let e = result.unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with(&format!("Could not write {}: ", path.display())),
            "{}",
            e.message
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
    }

    #[cfg(not(feature = "store"))]
    #[test]
    fn the_direct_build_swaps_the_file_and_leaves_no_tmp() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"a much longer old plan").unwrap();
        write_file(&path, b"new plan").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
    }

    #[cfg(feature = "store")]
    #[test]
    fn the_store_build_writes_a_new_file_and_leaves_no_tmp() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        write_file(&path, b"new plan").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
    }

    #[cfg(feature = "store")]
    #[test]
    fn the_store_build_replaces_the_whole_content_of_an_existing_file() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"a much longer old plan").unwrap();
        write_file(&path, b"new plan").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_replaced_file_has_the_new_content_keeps_its_rights_and_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"a much longer old plan").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let mut folder = None;
        let result = replace_item(
            &path,
            |staged| {
                assert_eq!(fs::read(&path).unwrap(), b"a much longer old plan");
                folder = staged.parent().map(Path::to_path_buf);
                fs::write(staged, b"new plan")
            },
            swapped,
            synced,
        );
        assert_eq!(result, Ok(()));
        assert_eq!(fs::read(&path).unwrap(), b"new plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let folder = folder.unwrap();
        assert_ne!(folder, tmp.path());
        assert!(!folder.exists(), "{} is left", folder.display());
    }

    #[cfg(feature = "store")]
    fn never_synced(path: &Path) -> std::io::Result<()> {
        panic!("synced {}, which was not replaced", path.display())
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_replaced_file_that_cannot_be_synced_is_told_as_replaced() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        let mut folder = None;
        let mut seen = None;
        let result = replace_item(
            &path,
            |staged| {
                folder = staged.parent().map(Path::to_path_buf);
                fs::write(staged, b"new plan")
            },
            swapped,
            |synced| {
                seen = Some((synced.to_path_buf(), fs::read(synced)?));
                Err(std::io::Error::other("the drive is gone"))
            },
        );
        assert_eq!(
            result,
            Err(io(format!(
                "{} was replaced, but the new file may not be safely on the disk yet: the drive is gone.",
                path.display()
            )))
        );
        assert_eq!(seen, Some((path.clone(), b"new plan".to_vec())));
        assert_eq!(fs::read(&path).unwrap(), b"new plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
        assert!(!folder.unwrap().exists());
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_sync_needs_only_the_file_and_names_a_missing_one() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"new plan").unwrap();
        fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o111)).unwrap();
        let folder = fs::File::open(tmp.path());
        let done = synced(&path);
        writable(tmp.path());
        folder.expect_err("a folder that cannot be opened");
        done.unwrap();
        assert_eq!(
            synced(&tmp.path().join("Gone.webboard"))
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::NotFound
        );
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_failure_while_staging_keeps_the_earlier_file_and_says_so() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        let mut folder = None;
        let e = replace_item(
            &path,
            |staged| {
                folder = staged.parent().map(Path::to_path_buf);
                fs::write(staged, b"new")?;
                Err(std::io::Error::other("no space left"))
            },
            |_, _| panic!("swapped in an incomplete file"),
            never_synced,
        )
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert_eq!(
            e.message,
            format!(
                "Could not write {}: no space left. The earlier file was not changed.",
                path.display()
            )
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
        assert!(!folder.unwrap().exists());
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_replacement_the_system_refuses_keeps_the_earlier_file_and_says_so() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        read_only(tmp.path());
        let result = write_file(&path, b"new plan");
        writable(tmp.path());
        let e = result.unwrap_err();
        assert_eq!(e.code, "file.io");
        let start = format!("Could not write {}: ", path.display());
        let end = ". The earlier file was not changed.";
        assert!(
            e.message.starts_with(&start)
                && e.message.ends_with(end)
                && !e.message.contains("..")
                && e.message.len() > start.len() + end.len(),
            "{}",
            e.message
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
        assert_eq!(names(tmp.path()), ["Plan.webboard"]);
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_refused_swap_tells_where_the_system_left_the_earlier_file() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        let refused = swapped(&path, &tmp.path().join("missing")).unwrap_err();
        assert!(!refused.said.is_empty() && !refused.said.ends_with('.'));
        assert_eq!(
            refused.earlier.unwrap().canonicalize().unwrap(),
            path.canonicalize().unwrap()
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
    }

    #[cfg(feature = "store")]
    #[test]
    fn an_earlier_file_that_a_failed_swap_moved_is_kept_and_its_place_is_told() {
        [true, false].into_iter().for_each(|told| {
            let tmp = TempDir::new().unwrap();
            let path = tmp.path().join("Plan.webboard");
            fs::write(&path, b"old plan").unwrap();
            let mut moved = None;
            let e = replace_item(
                &path,
                |staged| fs::write(staged, b"new plan"),
                |path, staged| {
                    let place = staged.with_file_name("earlier");
                    fs::rename(path, &place).unwrap();
                    moved = Some(place.clone());
                    Err(Refused {
                        said: "The disk went away".to_string(),
                        earlier: told.then_some(place),
                    })
                },
                never_synced,
            )
            .unwrap_err();
            let moved = moved.unwrap();
            let folder = moved.parent().unwrap();
            assert_eq!(
                e.message,
                format!(
                    "Could not write {}: The disk went away. The earlier file may have moved: look for it at {}.",
                    path.display(),
                    if told { &moved } else { folder }.display()
                )
            );
            assert_eq!(fs::read(&moved).unwrap(), b"old plan");
            fs::remove_dir_all(folder).unwrap();
        });
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_temporary_copy_that_cannot_be_removed_is_told_beside_the_outcome() {
        [true, false].into_iter().for_each(|works| {
            let tmp = TempDir::new().unwrap();
            let path = tmp.path().join("Plan.webboard");
            fs::write(&path, b"old plan").unwrap();
            let mut folder = None;
            let e = replace_item(
                &path,
                |staged| {
                    folder = staged.parent().map(Path::to_path_buf);
                    fs::write(staged, b"new plan")
                },
                |path, staged| {
                    let kept = staged.with_file_name("kept");
                    fs::create_dir(&kept).unwrap();
                    fs::write(kept.join("file"), b"").unwrap();
                    read_only(&kept);
                    if works {
                        return swapped(path, staged);
                    }
                    Err(Refused {
                        said: "The disk is busy".to_string(),
                        earlier: None,
                    })
                },
                synced,
            )
            .unwrap_err();
            let folder = folder.unwrap();
            writable(&folder.join("kept"));
            fs::remove_dir_all(&folder).unwrap();
            let start = if works {
                format!("{} was written.", path.display())
            } else {
                format!(
                    "Could not write {}: The disk is busy. The earlier file was not changed.",
                    path.display()
                )
            };
            assert!(
                e.message.starts_with(&format!(
                    "{start} Could not remove WebBoard's temporary copy: "
                )),
                "{}",
                e.message
            );
            let content: &[u8] = if works { b"new plan" } else { b"old plan" };
            assert_eq!(fs::read(&path).unwrap(), content);
        });
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_folder_or_a_link_at_the_picked_path_is_refused_and_kept() {
        let tmp = TempDir::new().unwrap();
        let folder = tmp.path().join("Folder.webboard");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("Notes.txt"), b"notes").unwrap();
        let other = tmp.path().join("Other.webboard");
        fs::write(&other, b"other plan").unwrap();
        let link = tmp.path().join("Link.webboard");
        std::os::unix::fs::symlink(&other, &link).unwrap();
        [&folder, &link].into_iter().for_each(|path| {
            assert_eq!(
                write_file(path, b"new plan"),
                Err(io(format!(
                    "Could not write {}: it is a folder or a link, not a file.",
                    path.display()
                )))
            );
        });
        assert_eq!(fs::read(folder.join("Notes.txt")).unwrap(), b"notes");
        assert_eq!(fs::read(&other).unwrap(), b"other plan");
        assert_eq!(fs::read_link(&link).unwrap(), other);
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_new_file_that_cannot_be_completed_is_removed() {
        use std::io::Write;
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        let e = write_new(&path, |file| {
            file.write_all(b"new")?;
            Err(std::io::Error::other("no space left"))
        })
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert_eq!(
            e.message,
            format!("Could not write {}: no space left.", path.display())
        );
        assert_eq!(names(tmp.path()), Vec::<String>::new());
    }

    #[cfg(feature = "store")]
    #[test]
    fn an_incomplete_new_file_that_cannot_be_removed_is_named() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        let result = write_new(&path, |_| {
            read_only(tmp.path());
            Err(std::io::Error::other("no space left"))
        });
        writable(tmp.path());
        assert_eq!(
            result.unwrap_err().message,
            format!(
                "Could not write {}: no space left. An incomplete file was left there: Permission denied (os error 13).",
                path.display()
            )
        );
    }

    #[cfg(feature = "store")]
    #[test]
    fn a_new_file_never_empties_one_that_appeared_meanwhile() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        let e = write_new(&path, |_| panic!("opened the earlier file")).unwrap_err();
        assert_eq!(
            e.message,
            format!(
                "Could not write {}: File exists (os error 17).",
                path.display()
            )
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
    }

    #[cfg(any(feature = "store", all(feature = "packaged", target_os = "linux")))]
    #[test]
    fn a_sandboxed_build_refuses_a_picked_name_without_the_extension_and_writes_nothing() {
        [
            ("Bridge", Format::Webboard, "webboard"),
            ("Bridge.", Format::Webboard, "webboard"),
            ("Bridge.webboard.", Format::Webboard, "webboard"),
            ("Bridge List", Format::Csv, "csv"),
            ("Bridge Milestones.csv", Format::Ics, "ics"),
            ("WebBoard backup 2026-11-23", Format::Zip, "zip"),
        ]
        .into_iter()
        .for_each(|(picked, format, ext)| {
            let tmp = TempDir::new().unwrap();
            fs::write(tmp.path().join(format!("Bridge.{ext}")), b"old plan").unwrap();
            let answer = export_with(
                "Bridge",
                format,
                b"new plan",
                |_| Some(in_dir(tmp.path(), picked)),
                never_asked,
            );
            assert_eq!(
                answer,
                Err(CommandError::new(
                    "file.io",
                    format!(
                        "Could not write {}: the panel lets WebBoard write this file only, and its name does not end in .{ext}. Export again and keep the .{ext} ending.",
                        tmp.path().join(picked).display()
                    )
                )),
                "{picked}"
            );
            assert_eq!(names(tmp.path()), [format!("Bridge.{ext}")], "{picked}");
            assert_eq!(
                fs::read(tmp.path().join(format!("Bridge.{ext}"))).unwrap(),
                b"old plan",
                "{picked}"
            );
        });
    }

    #[cfg(feature = "store")]
    #[test]
    fn the_store_build_writes_a_picked_name_that_keeps_its_extension_in_any_case() {
        let tmp = TempDir::new().unwrap();
        let answer = export_with(
            "Bridge.webboard",
            Format::Webboard,
            b"new plan",
            |_| Some(in_dir(tmp.path(), "Bridge.WEBBOARD")),
            never_asked,
        );
        assert_eq!(answer, Ok(Some("Bridge.WEBBOARD".to_string())));
        assert_eq!(names(tmp.path()), ["Bridge.WEBBOARD"]);
        assert_eq!(
            fs::read(tmp.path().join("Bridge.WEBBOARD")).unwrap(),
            b"new plan"
        );
    }

    #[cfg(feature = "store")]
    #[test]
    fn the_store_build_names_a_file_it_cannot_write() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Plan.webboard");
        fs::write(&path, b"old plan").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        let e = write_file(&path, b"new plan").unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with(&format!("Could not write {}: ", path.display())),
            "{}",
            e.message
        );
        assert_eq!(fs::read(&path).unwrap(), b"old plan");
    }

    #[test]
    fn export_staged_keeps_the_copy_only_while_the_dialog_is_open() {
        let documents = TempDir::new().unwrap();
        let shared = TempDir::new().unwrap();
        let staged = documents.path().join("Bridge.webboard");
        let mut seen = None;
        let answer = export_staged(documents.path(), "Bridge.webboard", b"WBX1 plan", |name| {
            seen = Some((name.to_string(), fs::read(&staged).unwrap()));
            Ok(Some(encoded_url(&shared.path().join("Bridge ü.webboard"))))
        });
        assert_eq!(answer, Ok(Some("Bridge ü.webboard".to_string())));
        assert_eq!(
            seen,
            Some(("Bridge.webboard".to_string(), b"WBX1 plan".to_vec()))
        );
        assert_eq!(names(documents.path()), Vec::<String>::new());

        let answer = export_staged(documents.path(), "Bridge.webboard", b"WBX1", |_| Ok(None));
        assert_eq!(answer, Ok(None));
        assert_eq!(names(documents.path()), Vec::<String>::new());

        let answer = export_staged(documents.path(), "Bridge.webboard", b"WBX1", |_| {
            saved_file(Err("no room".to_string()))
        });
        assert_eq!(answer, Err(io("The file picker failed: no room.")));
        assert_eq!(names(documents.path()), Vec::<String>::new());
    }

    #[test]
    fn the_ios_picker_tells_a_cancel_from_an_error() {
        let picked = |answer: Value| {
            picked_file(
                serde_json::from_value(answer).map_err(|e: serde_json::Error| e.to_string()),
            )
            .map(|file| file.map(|f| f.to_string()))
        };
        let saved = |answer: Value| {
            saved_file(serde_json::from_value(answer).map_err(|e: serde_json::Error| e.to_string()))
                .map(|file| file.map(|f| f.to_string()))
        };
        let url = "file:///tmp/a%CC%88%20b.webboard";
        assert_eq!(picked(json!({ "files": [url] })), Ok(Some(url.to_string())));
        assert_eq!(saved(json!({ "file": url })), Ok(Some(url.to_string())));
        assert_eq!(picked(json!({ "files": null })), Ok(None));
        assert_eq!(saved(json!({ "file": null })), Ok(None));
        assert_eq!(
            picked(json!({ "files": [] })),
            Err(io("The file picker failed: it answered no file."))
        );
        [
            picked(json!({})),
            picked(json!("invalidObject")),
            saved(json!({})),
        ]
        .into_iter()
        .for_each(|answer| {
            let e = answer.unwrap_err();
            assert_eq!(e.code, "file.io");
            assert!(e.message.starts_with("The file picker failed: "));
        });
        let copy = "Failed to create a temporary copy of the file";
        assert_eq!(
            import_with(PLAN_LIMIT, || picked_file(Err(copy.to_string()))),
            Err(io(format!("The file picker failed: {copy}.")))
        );
    }

    #[test]
    fn a_handed_export_is_read_from_the_cache_and_always_removed_from_it() {
        let cache = TempDir::new().unwrap();
        let staged = cache.path().join("picked-file");
        let answers: [Result<Option<String>>; 3] = [
            Ok(Some("Bridge (1).webboard".to_string())),
            Ok(None),
            Err(io("Could not write Bridge.webboard: No space left.")),
        ];
        answers.into_iter().for_each(|answer| {
            let given = export_handed(&staged, b"WBX1 plan", |path| {
                assert_eq!(fs::read(path).unwrap(), b"WBX1 plan");
                answer.clone()
            });
            assert_eq!(given, answer);
            assert_eq!(names(cache.path()), Vec::<String>::new());
        });
    }

    #[test]
    fn a_handed_export_asks_for_no_place_when_the_cache_cannot_hold_it() {
        let dir = TempDir::new().unwrap();
        let cache = dir.path().join("cache");
        fs::write(&cache, b"a file, not a folder").unwrap();
        let e = export_handed(&cache.join("picked-file"), b"WBX1", |_| {
            panic!("asked where to save a plan that was never staged")
        })
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message.starts_with("Could not prepare the export: "),
            "{}",
            e.message
        );
        assert_names_no_place_in(dir.path(), &e);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_handed_export_on_a_full_device_says_so_and_leaves_no_copy() {
        let cache = TempDir::new().unwrap();
        let staged = cache.path().join("picked-file");
        std::os::unix::fs::symlink("/dev/full", &staged).unwrap();
        let given = export_handed(&staged, b"WBX1", |_| {
            panic!("asked where to save a plan that was never staged")
        });
        assert_eq!(
            given,
            Err(io(
                "Could not prepare the export: No space left on device (os error 28)."
            ))
        );
        assert_eq!(names(cache.path()), Vec::<String>::new());
    }

    #[test]
    fn a_handed_import_whose_copy_is_gone_names_no_place() {
        let cache = TempDir::new().unwrap();
        let e = import_handed(&cache.path().join("picked-file"), |_| {
            Ok(Some("Bridge.webboard".to_string()))
        })
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message.starts_with("Could not read the chosen file: "),
            "{}",
            e.message
        );
        assert_names_no_place_in(cache.path(), &e);
    }

    #[test]
    fn a_copy_that_cannot_be_removed_names_no_place() {
        let cache = TempDir::new().unwrap();
        let staged = cache.path().join("picked-file");
        fs::create_dir(&staged).unwrap();
        let e = settled(Ok(()), &staged).unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with("Could not remove WebBoard's temporary copy: "),
            "{}",
            e.message
        );
        assert_names_no_place_in(cache.path(), &e);
    }

    #[test]
    fn a_handed_import_keeps_the_name_its_provider_shows_and_leaves_no_copy() {
        let cache = TempDir::new().unwrap();
        let staged = cache.path().join("picked-file");
        let framed = import_handed(&staged, |path| {
            fs::write(path, b"WBX1 plan").unwrap();
            Ok(Some("Bridge ü.webboard".to_string()))
        })
        .unwrap();
        assert_eq!(
            framed,
            frame("Bridge ü.webboard", b"WBX1 plan".to_vec()).unwrap()
        );
        assert_eq!(names(cache.path()), Vec::<String>::new());
    }

    #[test]
    fn a_cancelled_import_is_empty_and_a_failed_one_says_why() {
        let cache = TempDir::new().unwrap();
        let staged = cache.path().join("picked-file");
        assert_eq!(import_handed(&staged, |_| Ok(None)), Ok(Vec::new()));
        let failed = import_handed(&staged, |path| {
            fs::write(path, b"half").unwrap();
            Err(io(
                "Could not read Bridge.webboard: it is larger than 100 MB.",
            ))
        });
        assert_eq!(
            failed,
            Err(io(
                "Could not read Bridge.webboard: it is larger than 100 MB."
            ))
        );
        assert_eq!(names(cache.path()), Vec::<String>::new());
    }

    #[test]
    fn a_second_picker_is_refused_while_the_first_is_open() {
        let picking = Mutex::new(());
        let asked = alone(&picking, || {
            assert_eq!(
                alone(&picking, || -> Result<()> {
                    panic!("opened a second picker")
                }),
                Err(io(
                    "WebBoard is still waiting for the last file you were asked for."
                ))
            );
            Ok(1)
        });
        assert_eq!(asked, Ok(1));
        assert_eq!(alone(&picking, || Ok(2)), Ok(2));
    }

    #[test]
    fn a_picker_that_crashed_does_not_block_the_next_one() {
        let picking = Mutex::new(());
        let crashed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            alone(&picking, || -> Result<()> { panic!("the picker crashed") })
        }));
        assert!(crashed.is_err());
        assert_eq!(alone(&picking, || Ok(1)), Ok(1));
    }

    #[test]
    fn each_format_tells_android_its_type() {
        assert_eq!(
            [Format::Webboard, Format::Csv, Format::Ics, Format::Zip].map(Format::mime),
            [
                "application/octet-stream",
                "text/csv",
                "text/calendar",
                "application/zip"
            ]
        );
    }

    #[test]
    fn export_staged_opens_no_dialog_when_staging_fails() {
        let tmp = TempDir::new().unwrap();
        let documents = tmp.path().join("Documents");
        fs::write(&documents, b"a file where the folder goes").unwrap();
        let e = export_staged(&documents, "Bridge.webboard", b"WBX1", |name| {
            panic!("opened the dialog for {name}")
        })
        .unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message.starts_with(&format!(
                "Could not write {}: ",
                documents.join("Bridge.webboard").display()
            )),
            "{}",
            e.message
        );
    }

    #[cfg(unix)]
    #[test]
    fn export_staged_names_both_failures() {
        use std::os::unix::fs::PermissionsExt;
        let documents = TempDir::new().unwrap();
        let e = export_staged(documents.path(), "Bridge.webboard", b"WBX1", |_| {
            fs::set_permissions(documents.path(), fs::Permissions::from_mode(0o555)).unwrap();
            Ok(Some(url("https://x/y")))
        })
        .unwrap_err();
        fs::set_permissions(documents.path(), fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(e.code, "file.io");
        let dialog = "The dialog answered https://x/y, which is not a file on this device (URL is not a valid path).";
        let removal = " Could not remove WebBoard's temporary copy: ";
        assert!(
            e.message.starts_with(dialog) && e.message[dialog.len()..].starts_with(removal),
            "{}",
            e.message
        );
    }

    #[test]
    fn import_frames_the_name_and_the_bytes() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("Bridge ü.gantt"), b"<project/>").unwrap();
        let framed = import_with(PLAN_LIMIT, || {
            Ok(Some(in_dir(tmp.path(), "Bridge ü.gantt")))
        })
        .unwrap();
        let name = "Bridge ü.gantt".as_bytes();
        let mut expected = (name.len() as u32).to_le_bytes().to_vec();
        expected.extend_from_slice(name);
        expected.extend_from_slice(b"<project/>");
        assert_eq!(framed, expected);
        assert_eq!(&framed[..4], &[15, 0, 0, 0]);
    }

    #[test]
    fn import_on_cancel_answers_nothing() {
        assert_eq!(import_with(PLAN_LIMIT, || Ok(None)), Ok(Vec::new()));
    }

    #[test]
    fn import_names_a_file_it_cannot_read() {
        let tmp = TempDir::new().unwrap();
        let missing = tmp.path().join("Gone.webboard");
        let e = import_with(PLAN_LIMIT, || Ok(Some(FilePath::Path(missing.clone())))).unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with(&format!("Could not read {}: ", missing.display())),
            "{}",
            e.message
        );
    }

    #[test]
    fn import_takes_a_file_as_large_as_its_limit_and_refuses_a_larger_one() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Night run.csv");
        let sized = |len: u64| {
            fs::File::create(&path).unwrap().set_len(len).unwrap();
            import_with(TABLE_LIMIT, || Ok(Some(FilePath::Path(path.clone()))))
                .map(|framed| framed.len() as u64)
        };
        assert_eq!(sized(TABLE_LIMIT), Ok(4 + 13 + TABLE_LIMIT));
        assert_eq!(
            sized(TABLE_LIMIT + 1),
            Err(CommandError::new(
                "file.io",
                format!("Could not read {}: it is larger than 2 MB.", path.display())
            ))
        );
    }

    #[test]
    fn a_plan_over_a_hundred_megabytes_is_refused_on_every_device() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Film.webboard");
        fs::File::create(&path)
            .unwrap()
            .set_len(PLAN_LIMIT + 1)
            .unwrap();
        assert_eq!(
            import_with(PLAN_LIMIT, || Ok(Some(FilePath::Path(path.clone())))),
            Err(CommandError::new(
                "file.io",
                format!(
                    "Could not read {}: it is larger than 100 MB.",
                    path.display()
                )
            ))
        );
        let source = include_str!("file.rs");
        let commands = source.split("#[cfg(test)]\nmod tests").next().unwrap();
        assert_eq!(
            [
                "import(\"plan_import\", PLAN_LIMIT, &app",
                "import(\"plan_import\", PLAN_LIMIT, PLAN_EXTENSIONS, picker)",
                "import_picked(window, \"plan_import\", filter, PLAN_EXTENSIONS, PLAN_LIMIT)",
            ]
            .map(|call| commands.matches(call).count()),
            [1, 1, 1]
        );
    }

    #[cfg(unix)]
    #[test]
    fn import_refuses_a_file_that_is_too_large_before_it_reads_it() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join("Shut.csv");
        fs::File::create(&path)
            .unwrap()
            .set_len(TABLE_LIMIT + 1)
            .unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        let e = import_with(TABLE_LIMIT, || Ok(Some(FilePath::Path(path.clone())))).unwrap_err();
        assert!(
            e.message.ends_with(": it is larger than 2 MB."),
            "{}",
            e.message
        );
    }

    #[test]
    fn import_with_a_limit_names_a_file_it_cannot_read_and_answers_nothing_on_cancel() {
        let tmp = TempDir::new().unwrap();
        let missing = tmp.path().join("Gone.csv");
        let e = import_with(TABLE_LIMIT, || Ok(Some(FilePath::Path(missing.clone())))).unwrap_err();
        assert_eq!(e.code, "file.io");
        assert!(
            e.message
                .starts_with(&format!("Could not read {}: ", missing.display())),
            "{}",
            e.message
        );
        assert_eq!(import_with(TABLE_LIMIT, || Ok(None)), Ok(Vec::new()));
    }

    #[cfg(unix)]
    #[test]
    fn import_refuses_a_name_that_is_not_utf8() {
        use std::os::unix::ffi::OsStrExt;
        let path = PathBuf::from(std::ffi::OsStr::from_bytes(b"/x/Bridge\xff.webboard"));
        assert_eq!(
            import_with(PLAN_LIMIT, || Ok(Some(FilePath::Path(path)))),
            Err(CommandError::new(
                "file.io",
                "The chosen file name is not UTF-8."
            ))
        );
    }

    #[test]
    fn picked_path_decodes_a_file_url() {
        let tmp = TempDir::new().unwrap();
        let shared = tmp.path().join("Bridge ü.webboard");
        let path = picked_path(encoded_url(&shared)).unwrap();
        assert_eq!(path, shared);
        assert_eq!(utf8_name(&path), Ok("Bridge ü.webboard".to_string()));
    }

    #[test]
    fn picked_path_refuses_a_url_that_is_not_a_file() {
        assert_eq!(
            picked_path(url("https://x/y")),
            Err(CommandError::new(
                "file.io",
                "The dialog answered https://x/y, which is not a file on this device (URL is not a valid path)."
            ))
        );
    }

    #[test]
    fn the_replace_question_names_the_file() {
        assert_eq!(
            replace_question(Language::English, "Bridge.webboard"),
            "Bridge.webboard already exists. Replace it?"
        );
        assert_eq!(
            replace_question(Language::German, "Bridge.webboard"),
            "«Bridge.webboard» ist bereits vorhanden. Ersetzen?"
        );
    }

    #[cfg(desktop)]
    #[test]
    fn the_replace_question_keeps_the_english_buttons_and_names_the_german_ones() {
        assert!(matches!(
            replace_buttons(Language::English),
            MessageDialogButtons::OkCancel
        ));
        assert!(matches!(
            replace_buttons(Language::German),
            MessageDialogButtons::OkCancelCustom(ok, cancel) if ok == "Ersetzen" && cancel == "Abbrechen"
        ));
    }

    #[test]
    fn an_import_names_its_files_in_the_language_of_the_page() {
        assert_eq!(
            [Language::English, Language::German]
                .map(|lang| (import_filter(lang), table_filter(lang))),
            [
                ("WebBoard or GanttProject plan", "Table (CSV, TSV or text)"),
                (
                    "WebBoard- oder GanttProject-Plan",
                    "Tabelle (CSV, TSV oder Text)"
                ),
            ]
        );
    }

    #[test]
    fn plan_export_checks_its_request_before_any_dialog() {
        let h = harness();
        assert_eq!(
            invoke_with(&h, "plan_export", InvokeBody::Raw(b"WBX1".to_vec()), &[]).unwrap_err(),
            json!({ "code": "file.io", "message": "missing x-name header" })
        );
        assert_eq!(
            invoke_with(
                &h,
                "plan_export",
                InvokeBody::Json(json!({})),
                &[("x-name", &encode("Bridge")), ("x-format", "webboard")]
            )
            .unwrap_err(),
            json!({ "code": "file.io", "message": "plan_export expects raw bytes" })
        );
        assert_eq!(
            invoke_with(
                &h,
                "plan_export",
                InvokeBody::Raw(b"WBX1".to_vec()),
                &[("x-name", ""), ("x-format", "webboard")]
            )
            .unwrap_err(),
            json!({ "code": "file.io", "message": "The plan has no name to export under." })
        );
    }

    #[test]
    fn plan_export_refuses_a_missing_or_unknown_format_before_any_dialog() {
        let h = harness();
        let bridge = encode("Bridge");
        assert_eq!(
            invoke_with(
                &h,
                "plan_export",
                InvokeBody::Raw(b"WBX1".to_vec()),
                &[("x-name", &bridge)]
            )
            .unwrap_err(),
            json!({ "code": "file.io", "message": "missing x-format header" })
        );
        ["pdf", "CSV", "ICS", "Zip", ""].iter().for_each(|format| {
            assert_eq!(
                invoke_with(
                    &h,
                    "plan_export",
                    InvokeBody::Raw(b"WBX1".to_vec()),
                    &[("x-name", &bridge), ("x-format", format)]
                )
                .unwrap_err(),
                json!({
                    "code": "file.io",
                    "message": format!("x-format is \"{format}\", not webboard, csv, ics or zip")
                }),
                "{format}"
            )
        });
    }

    #[test]
    fn a_format_names_its_extension_and_filter() {
        assert_eq!(Format::parse("webboard"), Ok(Format::Webboard));
        assert_eq!(Format::parse("csv"), Ok(Format::Csv));
        assert_eq!(Format::parse("ics"), Ok(Format::Ics));
        assert_eq!(Format::parse("zip"), Ok(Format::Zip));
        assert_eq!(
            [Format::Webboard, Format::Csv, Format::Ics, Format::Zip].map(|f| (
                f.extension(),
                f.filter(Language::English),
                f.filter(Language::German)
            )),
            [
                ("webboard", "WebBoard plan", "WebBoard-Plan"),
                ("csv", "CSV table", "CSV-Tabelle"),
                ("ics", "Calendar", "Kalender"),
                ("zip", "WebBoard backup", "WebBoard-Sicherung")
            ]
        );
    }

    #[test]
    fn a_csv_export_is_named_and_corrected_to_csv() {
        assert_eq!(
            export_name("MESA 1.0 List", Format::Csv).unwrap(),
            "MESA 1.0 List.csv"
        );
        assert_eq!(
            export_name("Q3/Q4 List", Format::Csv).unwrap(),
            "Q3-Q4 List.csv"
        );
        [
            ("/x/Plan List", "/x/Plan List.csv"),
            ("/x/Plan List.CSV", "/x/Plan List.CSV"),
            ("/x/Plan List.csv.", "/x/Plan List.csv"),
            ("/x/Plan List.webboard", "/x/Plan List.webboard.csv"),
        ]
        .iter()
        .for_each(|(picked, written)| {
            assert_eq!(
                with_extension(PathBuf::from(picked), Format::Csv).unwrap(),
                PathBuf::from(written),
                "{picked}"
            )
        });
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn a_csv_export_writes_under_the_csv_name() {
        let tmp = TempDir::new().unwrap();
        let answer = export_with(
            "MESA 1.0 List.csv",
            Format::Csv,
            b"\xEF\xBB\xBFName\r\n",
            |_| Some(in_dir(tmp.path(), "MESA 1.0 List")),
            never_asked,
        );
        assert_eq!(answer, Ok(Some("MESA 1.0 List.csv".to_string())));
        assert_eq!(names(tmp.path()), ["MESA 1.0 List.csv"]);
        assert_eq!(
            fs::read(tmp.path().join("MESA 1.0 List.csv")).unwrap(),
            b"\xEF\xBB\xBFName\r\n"
        );
    }

    #[test]
    fn an_ics_export_is_named_and_corrected_to_ics() {
        assert_eq!(
            export_name("MESA 1.0 Milestones", Format::Ics).unwrap(),
            "MESA 1.0 Milestones.ics"
        );
        assert_eq!(
            export_name("Q3/Q4 Milestones", Format::Ics).unwrap(),
            "Q3-Q4 Milestones.ics"
        );
        [
            ("/x/Plan Milestones", "/x/Plan Milestones.ics"),
            ("/x/Plan Milestones.ICS", "/x/Plan Milestones.ICS"),
            ("/x/Plan Milestones.ics.", "/x/Plan Milestones.ics"),
            ("/x/Plan Milestones.csv", "/x/Plan Milestones.csv.ics"),
        ]
        .iter()
        .for_each(|(picked, written)| {
            assert_eq!(
                with_extension(PathBuf::from(picked), Format::Ics).unwrap(),
                PathBuf::from(written),
                "{picked}"
            )
        });
    }

    #[test]
    fn a_zip_export_is_named_with_the_zip_extension() {
        assert_eq!(
            export_name("WebBoard backup 2026-11-23", Format::Zip).unwrap(),
            "WebBoard backup 2026-11-23.zip"
        );
    }

    #[cfg(not(any(feature = "store", all(feature = "packaged", target_os = "linux"))))]
    #[test]
    fn a_zip_export_writes_under_the_zip_name() {
        let tmp = TempDir::new().unwrap();
        let answer = export_with(
            "WebBoard backup 2026-11-23.zip",
            Format::Zip,
            b"PK\x05\x06",
            |_| Some(in_dir(tmp.path(), "WebBoard backup 2026-11-23")),
            never_asked,
        );
        assert_eq!(
            answer,
            Ok(Some("WebBoard backup 2026-11-23.zip".to_string()))
        );
        assert_eq!(names(tmp.path()), ["WebBoard backup 2026-11-23.zip"]);
        assert_eq!(
            fs::read(tmp.path().join("WebBoard backup 2026-11-23.zip")).unwrap(),
            b"PK\x05\x06"
        );
    }
}
