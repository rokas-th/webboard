use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use webboard_core::error::Result;
use webboard_core::fsutil::set_aside;
use webboard_core::CommandError;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub(crate) device_id: String,
    pub platform: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    device_id: String,
}

#[cfg(target_os = "ios")]
pub(crate) const PLATFORM: &str = "ios";
#[cfg(target_os = "macos")]
pub(crate) const PLATFORM: &str = "macos";
#[cfg(target_os = "linux")]
pub(crate) const PLATFORM: &str = "linux";
#[cfg(target_os = "windows")]
pub(crate) const PLATFORM: &str = "windows";
#[cfg(target_os = "android")]
pub(crate) const PLATFORM: &str = "android";

const STEM: &str = "device";
const FILE: &str = "device.json";

static MAKING: Mutex<()> = Mutex::new(());

fn io(message: String) -> CommandError {
    CommandError::new("device.io", message)
}

fn corrupt(message: String) -> CommandError {
    CommandError::new("device.corrupt", message)
}

fn valid(id: &str) -> bool {
    id.len() == 11
        && URL_SAFE_NO_PAD
            .decode(id)
            .is_ok_and(|bytes| bytes.len() == 8)
}

fn read(dir: &Path) -> Result<Option<String>> {
    let bytes = match fs::read(dir.join(FILE)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(format!("Could not read {FILE}: {e}"))),
    };
    let stored: Stored =
        serde_json::from_slice(&bytes).map_err(|e| corrupt(format!("{FILE} is not valid: {e}")))?;
    if !valid(&stored.device_id) {
        return Err(corrupt(format!(
            "{FILE} holds a device id that is not 11 base64url characters: {}",
            stored.device_id
        )));
    }
    Ok(Some(stored.device_id))
}

fn make(dir: &Path) -> Result<String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|e| io(format!("Could not make a device id: {e}")))?;
    let device_id = URL_SAFE_NO_PAD.encode(bytes);
    let json = serde_json::to_vec(&Stored {
        device_id: device_id.clone(),
    })
    .map_err(|e| io(format!("Could not encode {FILE}: {e}")))?;
    super::replace_file(dir, FILE, &json).map_err(|e| io(format!("Could not save {FILE}: {e}")))?;
    Ok(device_id)
}

fn making() -> Result<MutexGuard<'static, ()>> {
    MAKING.lock().map_err(|_| {
        io("The device id is unusable after an earlier panic; restart WebBoard.".to_string())
    })
}

fn reset_in(dir: &Path, secs: u64) -> Result<()> {
    let _guard = making()?;
    set_aside(dir, STEM, secs).map_err(|e| io(format!("Could not set {FILE} aside: {e}")))
}

pub(crate) fn device_info_in(dir: &Path) -> Result<DeviceInfo> {
    let _guard = making()?;
    let device_id = match read(dir)? {
        Some(id) => id,
        None => make(dir)?,
    };
    Ok(DeviceInfo {
        device_id,
        platform: PLATFORM.to_string(),
    })
}

#[tauri::command]
pub async fn device_info(app: tauri::AppHandle) -> Result<DeviceInfo> {
    let dir = super::app_dir(&app, "device.io")?;
    super::blocking("device_info", "device.io", move || device_info_in(&dir)).await
}

#[tauri::command]
pub async fn device_reset(app: tauri::AppHandle) -> Result<()> {
    let dir = super::app_dir(&app, "device.io")?;
    let secs = super::now_secs("device.io")?;
    super::blocking("device_reset", "device.io", move || reset_in(&dir, secs)).await
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Language {
    #[default]
    English,
    German,
}

impl Language {
    fn parse(lang: &str) -> Result<Self> {
        match lang {
            "en" => Ok(Self::English),
            "de" => Ok(Self::German),
            other => Err(CommandError::new(
                "device.language",
                format!("The interface language is {other:?}, not en or de."),
            )),
        }
    }
}

#[derive(Default)]
pub struct UiLanguage(Mutex<Language>);

impl UiLanguage {
    #[cfg(any(not(target_os = "android"), test))]
    pub(crate) fn get(&self) -> Language {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn change(&self, lang: Language, apply: impl FnOnce() -> Result<()>) -> Result<()> {
        let mut held = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if *held == lang {
            return Ok(());
        }
        apply()?;
        *held = lang;
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn speak<R: tauri::Runtime>(app: &tauri::AppHandle<R>, lang: Language) -> Result<()> {
    crate::menu::show(app, lang).map_err(|e| {
        CommandError::new(
            "device.menu",
            format!("Could not rebuild the menu bar: {e}."),
        )
    })
}

#[cfg(not(target_os = "macos"))]
fn speak<R: tauri::Runtime>(_app: &tauri::AppHandle<R>, _lang: Language) -> Result<()> {
    Ok(())
}

#[tauri::command]
pub fn ui_language<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    held: tauri::State<'_, UiLanguage>,
    lang: String,
) -> Result<()> {
    let lang = Language::parse(&lang)?;
    held.change(lang, || speak(&app, lang))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn device_id_once() {
        let tmp = TempDir::new().unwrap();
        let first = device_info_in(tmp.path()).unwrap();
        let second = device_info_in(tmp.path()).unwrap();
        assert_eq!(first.device_id.len(), 11);
        assert!(first
            .device_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        assert_eq!(first, second);
        let expected = if cfg!(target_os = "ios") {
            "ios"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(target_os = "windows") {
            "windows"
        } else {
            "linux"
        };
        assert_eq!(first.platform, expected);
        assert_eq!(
            serde_json::to_value(&first).unwrap(),
            serde_json::json!({ "deviceId": first.device_id, "platform": expected })
        );
        let other = TempDir::new().unwrap();
        assert_ne!(
            device_info_in(other.path()).unwrap().device_id,
            first.device_id
        );
        assert!(tmp.path().join("device.json").is_file());
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_language_is_kept_once_it_is_applied() {
        let held = UiLanguage::default();
        assert_eq!(held.get(), Language::English);
        held.change(Language::English, || {
            panic!("the English menu is there from the start")
        })
        .unwrap();
        let failed = CommandError::new("device.menu", "Could not rebuild the menu bar: gone.");
        assert_eq!(
            held.change(Language::German, || Err(failed.clone())),
            Err(failed)
        );
        assert_eq!(held.get(), Language::English);
        assert_eq!(held.change(Language::German, || Ok(())), Ok(()));
        assert_eq!(held.get(), Language::German);
        assert_eq!(held.change(Language::English, || Ok(())), Ok(()));
        assert_eq!(held.get(), Language::English);
    }

    #[test]
    fn the_page_may_name_english_or_german_only() {
        use tauri::Manager;
        let app = tauri::test::mock_builder()
            .manage(UiLanguage::default())
            .invoke_handler(tauri::generate_handler![ui_language])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let ask = |lang: &str| {
            tauri::test::get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: "ui_language".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: crate::commands::PAGE_URL.parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(serde_json::json!({ "lang": lang })),
                    headers: tauri::http::HeaderMap::new(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            )
            .map(|body| body.deserialize::<serde_json::Value>().unwrap())
        };
        assert_eq!(ask("en"), Ok(serde_json::Value::Null));
        ["fr", "DE", "de-CH", ""].into_iter().for_each(|lang| {
            assert_eq!(
                ask(lang),
                Err(serde_json::json!({
                    "code": "device.language",
                    "message": format!("The interface language is {lang:?}, not en or de.")
                }))
            );
        });
        assert_eq!(app.state::<UiLanguage>().get(), Language::English);
        assert_eq!(Language::parse("de"), Ok(Language::German));
    }

    #[test]
    fn corrupt_device() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("device.json"), "{").unwrap();
        let e = device_info_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "device.corrupt");
        assert!(
            e.message.starts_with("device.json is not valid: "),
            "{}",
            e.message
        );
        fs::write(tmp.path().join("device.json"), r#"{"deviceId":"short"}"#).unwrap();
        let e = device_info_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "device.corrupt");
        assert_eq!(
            e.message,
            "device.json holds a device id that is not 11 base64url characters: short"
        );
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_device_file_that_cannot_be_read_is_not_called_damaged() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir(tmp.path().join("device.json")).unwrap();
        let e = device_info_in(tmp.path()).unwrap_err();
        assert_eq!(e.code, "device.io");
        assert!(
            e.message.starts_with("Could not read device.json: "),
            "{}",
            e.message
        );
    }

    #[test]
    fn a_reset_keeps_the_damaged_device_file_beside_a_new_one() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("device.json"), "{").unwrap();
        reset_in(tmp.path(), 1_700_000_000).unwrap();
        assert!(!tmp.path().join("device.json").exists());
        assert_eq!(
            fs::read_to_string(tmp.path().join("device.bad-1700000000.json")).unwrap(),
            "{"
        );
        let first = device_info_in(tmp.path()).unwrap();
        assert_eq!(device_info_in(tmp.path()).unwrap(), first);
        let plain = tmp.path().join("plain");
        fs::write(&plain, "x").unwrap();
        #[cfg(unix)]
        {
            let e = reset_in(&plain, 1).unwrap_err();
            assert_eq!(e.code, "device.io");
            assert!(
                e.message.starts_with("Could not set device.json aside: "),
                "{}",
                e.message
            );
        }
    }
}
