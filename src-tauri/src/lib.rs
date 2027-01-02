#[cfg(all(feature = "store", not(target_os = "macos")))]
compile_error!("the store feature builds the Mac App Store app only");

#[cfg(all(
    feature = "packaged",
    not(any(target_os = "linux", target_os = "windows"))
))]
compile_error!("the packaged feature builds the Microsoft Store and Snap Store apps only");

#[cfg(all(
    feature = "store-sync",
    not(any(target_os = "ios", all(target_os = "macos", feature = "store")))
))]
compile_error!(
    "the store-sync feature belongs to an App Store build: iOS, or macOS with the store feature"
);

#[cfg(all(
    feature = "dev-copy",
    any(
        not(target_os = "macos"),
        feature = "store",
        feature = "packaged",
        feature = "store-sync"
    )
))]
compile_error!("the dev-copy feature builds the development copy for macOS only, and no store app");

#[cfg(feature = "store-sync")]
extern crate suite_store;

#[cfg(target_os = "android")]
mod android;
mod commands;
#[cfg(target_os = "macos")]
mod glass;
#[cfg(target_os = "linux")]
mod glass_linux;
#[cfg(target_os = "linux")]
use glass_linux as glass;
#[cfg(any(feature = "store-sync", not(any(mobile, feature = "store")), test))]
mod keychain;
#[cfg(target_os = "macos")]
pub mod menu;
mod platform;

#[cfg(all(
    not(debug_assertions),
    any(target_os = "macos", target_os = "linux", target_os = "windows"),
    not(feature = "store")
))]
fn raise_running_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::Manager;
    let window = app
        .get_webview_window("main")
        .ok_or(tauri::Error::WindowNotFound)?;
    bring_back(&window)
}

#[cfg(any(
    target_os = "macos",
    all(
        not(debug_assertions),
        any(target_os = "linux", target_os = "windows"),
        not(feature = "store")
    )
))]
fn bring_back<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

#[cfg(all(
    not(debug_assertions),
    any(target_os = "macos", target_os = "linux", target_os = "windows"),
    not(feature = "store")
))]
fn single_instance_guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Err(e) = raise_running_window(app) {
            eprintln!("webboard: could not raise the running window: {e}");
        }
    })
}

#[derive(Debug, PartialEq, Eq)]
enum Quit {
    CloseEveryWindow,
    Exit,
}

fn exit_request(open_windows: usize) -> Quit {
    if open_windows == 0 {
        Quit::Exit
    } else {
        Quit::CloseEveryWindow
    }
}

fn close_every_window<R: tauri::Runtime>(
    windows: &std::collections::HashMap<String, tauri::WebviewWindow<R>>,
) {
    windows.values().for_each(|window| {
        if let Err(e) = window.close() {
            eprintln!("webboard: could not ask {} to close: {e}", window.label());
        }
    });
}

struct Services {
    store: webboard_core::error::Result<webboard_core::store::Store>,
    holidays: webboard_core::error::Result<webboard_core::holidays::Holidays>,
    #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
    sync: webboard_core::error::Result<commands::sync::SyncState>,
    #[cfg(target_os = "ios")]
    staging: webboard_core::error::Result<commands::file::Staging>,
}

fn no_folder(e: tauri::Error) -> webboard_core::CommandError {
    webboard_core::CommandError::new(
        "app.setup",
        format!("WebBoard could not find its data folder: {e}"),
    )
}

#[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
fn sync_service(
    dir: std::path::PathBuf,
) -> webboard_core::error::Result<commands::sync::SyncState> {
    let client = webboard_core::sync::SyncClient::new(
        dir.clone(),
        std::sync::Arc::new(keychain::OsKeychain),
        webboard_core::sync::http_client()?,
    );
    #[cfg(any(
        all(target_os = "macos", feature = "store-sync"),
        not(any(mobile, feature = "store"))
    ))]
    let shares = webboard_core::share::ShareClient::new(
        dir.clone(),
        std::sync::Arc::new(keychain::OsKeychain),
        webboard_core::sync::http_client()?,
    );
    Ok(commands::sync::SyncState::new(
        dir,
        client,
        #[cfg(any(
            all(target_os = "macos", feature = "store-sync"),
            not(any(mobile, feature = "store"))
        ))]
        shares,
    ))
}

#[cfg(feature = "probe")]
fn record_ready(dir: &std::path::Path) -> webboard_core::error::Result<()> {
    commands::probe::record(dir, "ready")?;
    commands::probe::record(dir, &format!("app_data_dir {}", dir.display()))
}

fn services(
    data: tauri::Result<std::path::PathBuf>,
    #[cfg(target_os = "ios")] documents: tauri::Result<std::path::PathBuf>,
) -> Services {
    use webboard_core::holidays::{Holidays, Sources};
    let dir = data.map_err(no_folder);
    #[cfg(feature = "probe")]
    if let Err(e) = dir.clone().and_then(|dir| record_ready(&dir)) {
        eprintln!(
            "webboard: the probe has no record: {}: {}",
            e.code, e.message
        );
    }
    Services {
        store: dir
            .clone()
            .map(|dir| webboard_core::store::Store::new(dir.join("docs"))),
        holidays: dir
            .clone()
            .and_then(|dir| Holidays::new(dir.join("holidays"), Sources::official())),
        #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
        sync: dir.and_then(sync_service),
        #[cfg(target_os = "ios")]
        staging: documents.map_err(no_folder).map(commands::file::Staging),
    }
}

fn keep_service<R: tauri::Runtime, M: tauri::Manager<R>, T: Send + Sync + 'static>(
    app: &M,
    name: &str,
    built: webboard_core::error::Result<T>,
) {
    if let Err(e) = &built {
        eprintln!("webboard: {name} did not start: {}: {}", e.code, e.message);
    }
    app.manage(commands::Started::new(built));
}

fn manage_services<R: tauri::Runtime, M: tauri::Manager<R>>(app: &M, built: Services) {
    keep_service(app, "the plan store", built.store);
    keep_service(app, "the holiday service", built.holidays);
    #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
    keep_service(app, "sync", built.sync);
    #[cfg(target_os = "ios")]
    keep_service(app, "the export folder", built.staging);
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn attach_glass(app: &tauri::App, backend: &'static str) -> &'static str {
    use tauri::Manager;
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("glass: WebBoard has no main window to put the {backend} glass behind; WebBoard runs flat");
        return glass::NONE;
    };
    match glass::attach(&window, backend) {
        Ok(()) => backend,
        Err(e) => {
            eprintln!("glass: the {backend} glass did not attach: {e}; WebBoard runs flat");
            glass::NONE
        }
    }
}

#[cfg(all(target_os = "linux", feature = "packaged"))]
pub fn probe_secret_store() -> i32 {
    use webboard_core::sync::TokenStore;
    match keychain::OsKeychain.probe() {
        Ok(()) => {
            println!("secret-store: the secret portal kept, returned and removed a probe entry");
            0
        }
        Err(e) => {
            eprintln!("secret-store: {}: {}", e.code, e.message);
            1
        }
    }
}

static BUILT_FROM: &str = concat!("webboard-commit=", env!("WEBBOARD_COMMIT"), ";");

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "android"))]
    webboard_core::tls::install_default_provider()
        .expect("WebBoard could not set its TLS provider");

    std::hint::black_box(BUILT_FROM);
    let builder = tauri::Builder::default();

    #[cfg(all(
        not(debug_assertions),
        any(target_os = "macos", target_os = "linux", target_os = "windows"),
        not(feature = "store")
    ))]
    let builder = builder.plugin(single_instance_guard());

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(menu::first_menu)
        .on_menu_event(menu::on_menu_event);

    #[cfg(all(
        any(target_os = "macos", target_os = "linux", target_os = "windows"),
        not(any(feature = "store", feature = "packaged", feature = "dev-copy"))
    ))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(all(
        any(target_os = "macos", target_os = "linux"),
        not(any(feature = "store", feature = "packaged", feature = "dev-copy"))
    ))]
    let builder = builder.plugin(tauri_plugin_process::init());

    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());

    #[cfg(not(target_os = "android"))]
    let builder = builder.plugin(tauri_plugin_dialog::init());

    #[cfg(target_os = "ios")]
    let builder = builder.plugin(commands::file::picker());

    let glass = platform::glass();
    let stamp = platform::stamp(glass)
        .unwrap_or_else(|e| panic!("WebBoard could not tell which device it runs on: {e}"));

    builder
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(stamp)
        .manage(commands::device::UiLanguage::default())
        .setup(move |app| {
            use tauri::Manager;
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            app.manage(platform::Attached(attach_glass(app, glass)));
            let built = services(
                app.path().app_data_dir(),
                #[cfg(target_os = "ios")]
                app.path().document_dir(),
            );
            manage_services(app, built);
            #[cfg(feature = "store-sync")]
            commands::licence::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::store::store_load,
            commands::store::store_append,
            commands::store::store_compact,
            commands::store::store_list,
            commands::store::store_set_aside,
            commands::store::store_delete,
            commands::holidays::holidays_countries,
            commands::holidays::holidays_subdivisions,
            commands::holidays::holidays_year,
            commands::holidays::holidays_ics_preview,
            commands::device::device_info,
            commands::device::device_reset,
            commands::device::ui_language,
            commands::file::plan_export,
            commands::file::plan_import,
            commands::file::table_import,
            #[cfg(target_os = "macos")]
            commands::print::print_window,
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            platform::glass_attached,
            commands::settings::settings_read,
            commands::settings::settings_write,
            commands::settings::settings_reset,
            commands::settings::templates_read,
            commands::settings::templates_write,
            commands::settings::templates_reset,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_setup,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_pair_code,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_pair_join,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_ticket,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_devices,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_remove_device,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_status,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_mark_revoked,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_reset,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_purge_plan,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_create_account,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_link_claim,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_link_code,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_entitlement,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_delete_account,
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            commands::sync::sync_turn_on,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_list,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_set_aside,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_clear_ended_tokens,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_start,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_adopt,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_claim,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_ticket,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_view,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_authors,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_authors_held,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_invite,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_cancel_invite,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_edit_member,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_remove_member,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_remove_device,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_stage,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_end,
            #[cfg(any(
                all(target_os = "macos", feature = "store-sync"),
                not(any(mobile, feature = "store"))
            ))]
            commands::sync::share_forget,
            #[cfg(feature = "store-sync")]
            commands::licence::licence_products,
            #[cfg(feature = "store-sync")]
            commands::licence::licence_purchase,
            #[cfg(feature = "store-sync")]
            commands::licence::licence_restore,
            #[cfg(feature = "store-sync")]
            commands::licence::licence_manage,
            #[cfg(feature = "store-sync")]
            commands::licence::licence_status,
            #[cfg(target_os = "ios")]
            commands::alert::alert_ask,
            #[cfg(mobile)]
            commands::appearance::appearance_set,
            #[cfg(mobile)]
            commands::haptic::haptic,
            #[cfg(target_os = "android")]
            commands::leave::leave_app,
            #[cfg(target_os = "ios")]
            commands::menu::menu_show,
            #[cfg(target_os = "ios")]
            commands::menu::menu_dismiss,
            #[cfg(target_os = "ios")]
            commands::tabbar::tabbar_install,
            #[cfg(target_os = "ios")]
            commands::tabbar::tabbar_set,
            #[cfg(feature = "probe")]
            commands::probe::probe_log
        ])
        .build(tauri::generate_context!())
        .expect("error while building WebBoard")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                use tauri::Manager;
                let windows = app.webview_windows();
                if exit_request(windows.len()) == Quit::CloseEveryWindow {
                    api.prevent_exit();
                    close_every_window(&windows);
                }
            }
        });
}

#[cfg(all(test, not(target_os = "ios")))]
mod tests {
    const LIB: &str = include_str!("lib.rs");

    fn run_body() -> &'static str {
        let after = LIB
            .split_once("#[cfg_attr(mobile, tauri::mobile_entry_point)]\npub fn run() {")
            .expect("run() is defined")
            .1;
        after.split_once("\n}\n").expect("run() has a body").0
    }

    fn source_above_these_tests() -> &'static str {
        LIB.split_once("#[cfg(all(test, not(target_os = \"ios\")))]\nmod tests {")
            .expect("this module is defined")
            .0
    }

    fn attribute_above(text: &str, at: usize, what: &str) -> String {
        let start = text[..at]
            .rfind("#[")
            .unwrap_or_else(|| panic!("{what} carries no attribute at all"));
        let (attr, between) = text[start..at]
            .split_once("]\n")
            .unwrap_or_else(|| panic!("{what} follows an unclosed attribute"));
        assert!(
            !between.contains(';') && !between.contains('}'),
            "{what} carries no attribute of its own; the nearest one belongs to an earlier item:\n{attr}]"
        );
        format!(
            "{}]",
            attr.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .replace("( ", "(")
                .replace(" )", ")")
        )
    }

    #[test]
    fn the_second_process_guard_is_the_first_plugin_and_never_in_a_debug_build() {
        let body = run_body();

        let guard = body
            .find(".plugin(single_instance_guard())")
            .expect("run() does not register the second-process guard at all");
        let first = body.find(".plugin(").expect("run() registers no plugin");
        assert_eq!(
            guard,
            first,
            "the second-process guard is not the first plugin run() registers; this is:\n{}\n\
             Plugin setups run in registration order and the guard ends a second process \
             with exit(0) from inside its own setup, so whatever is registered ahead of it \
             runs in a process that is about to vanish.",
            body[first..].lines().next().unwrap_or_default().trim()
        );

        let registrations = body.matches(".plugin(single_instance_guard())").count();
        assert_eq!(
            registrations, 1,
            "run() registers the second-process guard {registrations} times. tauri's \
             PluginStore::register removes the plugin already registered under this name \
             and pushes the new one at the END of the store, so a second registration \
             silently moves the guard last."
        );

        let attr = attribute_above(body, guard, "the guard's registration");
        assert!(
            attr.contains("not(debug_assertions)"),
            "the guard is registered without not(debug_assertions):\n{attr}\n\
             The dev build shares the bundle identifier with the installed app, so \
             compiled in, this makes `tauri dev` hand over and exit(0) instead of \
             opening a window."
        );

        let named = source_above_these_tests()
            .matches("tauri_plugin_single_instance::")
            .count();
        assert_eq!(
            named, 1,
            "the plugin is named {named} times in lib.rs. It may be named once, inside \
             single_instance_guard, which is the single place carrying the release-only cfg."
        );
    }

    fn invoke_on(
        webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        cmd: &str,
    ) -> Result<serde_json::Value, serde_json::Value> {
        let request = tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: crate::commands::PAGE_URL.parse().expect("url"),
            body: tauri::ipc::InvokeBody::Json(serde_json::json!({})),
            headers: tauri::http::HeaderMap::new(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        };
        tauri::test::get_ipc_response(webview, request).map(|body| {
            body.deserialize::<serde_json::Value>()
                .expect("a JSON answer")
        })
    }

    fn app_with(
        built: super::Services,
    ) -> (
        tauri::App<tauri::test::MockRuntime>,
        tauri::WebviewWindow<tauri::test::MockRuntime>,
    ) {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                super::commands::store::store_list,
                super::commands::holidays::holidays_countries,
                #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
                super::commands::sync::sync_status,
                #[cfg(any(
                    all(target_os = "macos", feature = "store-sync"),
                    not(any(mobile, feature = "store"))
                ))]
                super::commands::sync::share_list
            ])
            .build(mock_context(noop_assets()))
            .expect("mock app");
        super::manage_services(&app, built);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");
        (app, webview)
    }

    #[test]
    fn a_failed_holiday_cache_stops_the_holiday_commands_alone() {
        let tmp = tempfile::TempDir::new().expect("temp dir");
        std::fs::write(tmp.path().join("holidays"), b"")
            .expect("a file where the cache folder goes");
        let built = super::services(Ok(tmp.path().to_path_buf()));
        let failure = match &built.holidays {
            Ok(_) => panic!("the holiday service started although its cache folder is a file"),
            Err(e) => e.clone(),
        };
        assert_eq!(failure.code, "holidays.io", "{}", failure.message);
        let (_app, webview) = app_with(built);
        assert_eq!(
            invoke_on(&webview, "holidays_countries"),
            Err(serde_json::json!({ "code": failure.code, "message": failure.message }))
        );
        assert_eq!(invoke_on(&webview, "store_list"), Ok(serde_json::json!([])));
        #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
        assert_eq!(
            invoke_on(&webview, "sync_status"),
            Ok(serde_json::json!({ "space": null, "revoked": false }))
        );
    }

    #[test]
    fn a_missing_data_folder_is_named_and_kept() {
        let (_app, webview) = app_with(super::services(Err(tauri::Error::UnknownPath)));
        [
            "store_list",
            "holidays_countries",
            #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
            "sync_status",
        ]
        .into_iter()
        .for_each(|cmd| {
            assert_eq!(
                invoke_on(&webview, cmd),
                Err(serde_json::json!({
                    "code": "app.setup",
                    "message": "WebBoard could not find its data folder: unknown path"
                })),
                "{cmd}"
            )
        });
    }

    #[test]
    fn a_working_setup_serves_the_commands() {
        let tmp = tempfile::TempDir::new().expect("temp dir");
        let (_app, webview) = app_with(super::services(Ok(tmp.path().to_path_buf())));
        assert_eq!(invoke_on(&webview, "store_list"), Ok(serde_json::json!([])));
        #[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
        assert_eq!(
            invoke_on(&webview, "sync_status"),
            Ok(serde_json::json!({ "space": null, "revoked": false }))
        );
    }

    #[cfg(all(feature = "store", not(feature = "store-sync")))]
    #[test]
    fn the_default_store_build_keeps_no_sync_service() {
        use tauri::Manager;
        let tmp = tempfile::TempDir::new().expect("temp dir");
        let (app, _webview) = app_with(super::services(Ok(tmp.path().to_path_buf())));
        assert!(app
            .try_state::<super::commands::Started<super::commands::sync::SyncState>>()
            .is_none());
    }

    #[test]
    fn setup_itself_never_fails() {
        let body = run_body();
        let setup = body
            .split_once(".setup(move |app| {")
            .expect("run() has a setup hook")
            .1
            .split_once(".invoke_handler(")
            .expect("the setup hook ends before the handlers")
            .0;
        assert!(
            !setup.contains('?'),
            "the setup hook still returns early with ?, so a failure panics in tauri before any window exists:\n{setup}"
        );
        let glass = include_str!("glass.rs")
            .split_once("#[cfg(test)]")
            .expect("glass.rs has a test module")
            .0;
        let glass_linux = include_str!("glass_linux.rs")
            .split_once("#[cfg(test)]")
            .expect("glass_linux.rs has a test module")
            .0;
        let helpers = [
            "fn attach_glass(",
            "fn keep_service<",
            "fn manage_services<",
            "fn services(",
            "fn sync_service(",
        ]
        .map(|item| {
            let from = source_above_these_tests()
                .split_once(item)
                .unwrap_or_else(|| panic!("lib.rs does not define {item}"))
                .1;
            (
                item,
                from.split_once("\n}\n")
                    .unwrap_or_else(|| panic!("{item} has no body"))
                    .0,
            )
        });
        [
            ("the setup hook", setup),
            ("glass.rs", glass),
            ("glass_linux.rs", glass_linux),
        ]
            .into_iter()
            .chain(helpers)
            .for_each(|(what, text)| {
                ["panic!", ".unwrap()", ".expect(", "unreachable!", "todo!"]
                    .into_iter()
                    .for_each(|crash| {
                        assert!(
                            !text.contains(crash),
                            "{what} can crash the launch with {crash}, inside the setup hook where it aborts before any window exists:\n{text}"
                        )
                    })
            });
    }

    #[test]
    fn run_injects_the_platform_global_on_every_platform() {
        let body = run_body();
        let at = body.find("platform::stamp(glass)").expect(
            "run() does not register platform::stamp, so the page finds no __WEBBOARD_PLATFORM__ and refuses to start",
        );
        let line_above = body[..at]
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default();
        assert!(
            !line_above.trim_start().starts_with("#["),
            "platform::stamp is registered under {line_above}, but every platform needs the global"
        );
        assert_eq!(body.matches("platform::stamp(").count(), 1);
        assert!(
            body.contains(".plugin(stamp)"),
            "run() builds platform::stamp but does not register it as a plugin"
        );
    }

    #[test]
    fn run_attaches_on_the_desktops_only_the_glass_it_told_the_page_about() {
        let body = run_body();
        let decided = body
            .find("let glass = platform::glass();")
            .expect("run() does not decide the glass before it stamps the platform");
        let stamped = body
            .find("platform::stamp(glass)")
            .expect("run() does not stamp the glass it decided");
        assert!(decided < stamped);
        let attach = body
            .find("app.manage(platform::Attached(attach_glass(app, glass)));")
            .expect("the setup hook does not attach the glass it stamped and keep what attached");
        let attr = body[..attach]
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default();
        assert_eq!(
            attr.trim(),
            DESKTOPS,
            "the glass is attached outside the macOS and Linux cfg"
        );
        assert_eq!(body.matches("attach_glass(").count(), 1);
        let command = body
            .find("platform::glass_attached,")
            .expect("run() does not offer the page the glass that attached");
        assert_eq!(attribute_above(body, command, "glass_attached"), DESKTOPS);
        assert_eq!(body.matches("glass_attached").count(), 1);
        let helper = source_above_these_tests()
            .split_once("fn attach_glass(")
            .expect("lib.rs defines attach_glass")
            .1
            .split_once("\n}\n")
            .expect("attach_glass has a body")
            .0;
        assert_eq!(
            helper.matches("glass::NONE").count(),
            2,
            "attach_glass does not fall back to none both without a window and after a failed attach:\n{helper}"
        );
        assert_eq!(
            helper.matches("eprintln!(").count(),
            2,
            "attach_glass does not log why the glass did not attach:\n{helper}"
        );
        let modules = LIB
            .split_once("#[cfg_attr(mobile, tauri::mobile_entry_point)]")
            .expect("run() is defined")
            .0;
        assert!(
            modules.contains("#[cfg(target_os = \"macos\")]\nmod glass;"),
            "glass.rs is compiled off macOS"
        );
        assert!(
            modules.contains(
                "#[cfg(target_os = \"linux\")]\nmod glass_linux;\n#[cfg(target_os = \"linux\")]\nuse glass_linux as glass;"
            ),
            "glass_linux.rs is compiled off Linux, or is not the glass module there"
        );
        assert_eq!(modules.matches("mod glass").count(), 2);
        let attach_attr = source_above_these_tests()
            .find("fn attach_glass(")
            .map(|at| attribute_above(source_above_these_tests(), at, "attach_glass"))
            .expect("lib.rs defines attach_glass");
        assert_eq!(attach_attr, DESKTOPS);
    }

    const DESKTOPS: &str = "#[cfg(any(target_os = \"macos\", target_os = \"linux\"))]";

    fn main_window(json: &str, file: &str) -> serde_json::Value {
        let conf: serde_json::Value =
            serde_json::from_str(json).unwrap_or_else(|e| panic!("{file} is not JSON: {e}"));
        let windows = conf["app"]["windows"]
            .as_array()
            .unwrap_or_else(|| panic!("{file} has no app.windows array"));
        assert_eq!(
            windows.len(),
            1,
            "{file} declares more than the main window"
        );
        assert_eq!(windows[0]["label"].as_str(), Some("main"));
        windows[0].clone()
    }

    #[test]
    fn the_desktop_windows_are_transparent_and_only_the_mac_one_paints_no_ground() {
        let base = main_window(include_str!("../tauri.conf.json"), "tauri.conf.json");
        let mac = main_window(
            include_str!("../tauri.macos.conf.json"),
            "tauri.macos.conf.json",
        );
        let linux = main_window(
            include_str!("../tauri.linux.conf.json"),
            "tauri.linux.conf.json",
        );
        assert_eq!(base["transparent"].as_bool(), Some(false));
        assert_eq!(linux["transparent"].as_bool(), Some(true));
        assert_eq!(
            linux["backgroundColor"], base["backgroundColor"],
            "the Linux window lost the ground GTK paints from its CSS until the page has confirmed its glass"
        );
        assert!(
            linux.get("theme").is_none(),
            "tauri.linux.conf.json sets a window theme, which the blur has no use for"
        );
        assert_eq!(mac["transparent"].as_bool(), Some(true));
        assert!(
            mac.get("backgroundColor").is_none(),
            "tauri.macos.conf.json sets backgroundColor, so tao paints the transparent window opaque"
        );
        let mut expected = base.clone();
        let fields = expected
            .as_object_mut()
            .expect("the main window is an object");
        fields.remove("backgroundColor");
        fields.insert("transparent".to_string(), serde_json::Value::Bool(true));
        assert_eq!(
            mac, expected,
            "the Mac window differs from tauri.conf.json's in more than transparency and the ground"
        );
    }

    #[test]
    fn the_store_build_keeps_the_mac_window() {
        let store: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.store.conf.json"))
                .expect("tauri.store.conf.json is JSON");
        assert!(
            store["app"].get("windows").is_none(),
            "tauri.store.conf.json replaces the window list, so the store app loses the glass window"
        );
    }

    #[test]
    fn the_desktop_capabilities_let_the_window_follow_the_theme() {
        [
            (include_str!("../capabilities/default.json"), "default.json"),
            (
                include_str!("../capabilities/packaged.json"),
                "packaged.json",
            ),
            (
                include_str!("../capabilities/dev-copy.json"),
                "dev-copy.json",
            ),
            (include_str!("../capabilities/store.json"), "store.json"),
            (include_str!("../capabilities/windows.json"), "windows.json"),
        ]
        .iter()
        .for_each(|(json, file)| {
            assert!(
                plain_permissions(json, file)
                    .iter()
                    .any(|p| p == "core:window:allow-set-theme"),
                "capabilities/{file} does not grant core:window:allow-set-theme, so the window \
                 follows the system instead of the shown theme"
            )
        });
        assert!(
            !plain_permissions(include_str!("../capabilities/ios.json"), "ios.json")
                .iter()
                .any(|p| p == "core:window:allow-set-theme"),
            "capabilities/ios.json grants core:window:allow-set-theme, which iOS never uses"
        );
    }

    #[test]
    fn an_exit_request_closes_every_open_window_first() {
        use super::{exit_request, Quit};
        assert_eq!(exit_request(1), Quit::CloseEveryWindow);
        assert_eq!(exit_request(3), Quit::CloseEveryWindow);
        assert_eq!(exit_request(0), Quit::Exit);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_quit_menu_item_closes_every_window_first() {
        use super::menu::{menu_quit, QUIT_MENU_ID};
        use super::Quit;
        assert_eq!(menu_quit(QUIT_MENU_ID, 1), Some(Quit::CloseEveryWindow));
        assert_eq!(menu_quit(QUIT_MENU_ID, 3), Some(Quit::CloseEveryWindow));
        assert_eq!(menu_quit(QUIT_MENU_ID, 0), Some(Quit::Exit));
        assert_eq!(menu_quit("webboard-other", 1), None);
        assert_eq!(menu_quit("", 0), None);
    }

    #[test]
    fn run_sets_the_mac_app_menu_and_routes_its_events() {
        let body = run_body();
        let menu = body
            .find(".menu(menu::first_menu)")
            .expect("run() does not set WebBoard's app menu, so ⌘Q stays tauri's predefined Quit and skips the window close guard");
        let attr = body[..menu]
            .lines()
            .rev()
            .find(|line| line.trim_start().starts_with("#["))
            .expect("the app menu is set without a cfg");
        assert!(
            attr.contains("target_os = \"macos\""),
            "the app menu is set outside a macOS-only cfg, so Linux would gain a menu bar: {attr}"
        );
        let statement = body[menu..].split_once(';').map_or("", |(head, _)| head);
        assert!(
            statement.contains(".on_menu_event(menu::on_menu_event)"),
            "run() sets the app menu without routing its events to menu::on_menu_event"
        );
    }

    #[test]
    fn run_takes_the_language_of_the_page_on_every_platform() {
        let body = run_body();
        [
            "commands::device::ui_language,",
            ".manage(commands::device::UiLanguage::default())",
        ]
        .into_iter()
        .for_each(|item| {
            let at = body
                .find(item)
                .unwrap_or_else(|| panic!("run() lacks {item}"));
            let above = body[..at].trim_end().lines().last().unwrap_or_default();
            assert!(
                !above.trim_start().starts_with("#["),
                "{item} stands under {above}, but the page sends its language on every platform"
            );
            assert_eq!(body.matches(item).count(), 1);
        });
    }

    #[test]
    fn run_offers_the_print_command_on_the_mac_only() {
        let body = run_body();
        let handler = body
            .find("commands::print::print_window")
            .expect("run() does not register print_window, so Print on the Mac finds no command");
        let attr = body[..handler]
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default();
        assert_eq!(
            attr.trim(),
            "#[cfg(target_os = \"macos\")]",
            "print_window is registered under {attr}, not the macOS cfg: WebviewWindow::print works only on the Mac"
        );
        assert_eq!(body.matches("commands::print::print_window").count(), 1);
        let modules = include_str!("commands/mod.rs");
        assert!(
            modules.contains("#[cfg(target_os = \"macos\")]\npub mod print;"),
            "commands/mod.rs does not declare the print module under the macOS cfg"
        );
    }

    #[test]
    fn run_offers_the_licence_commands_and_starts_the_listener_only_where_the_bridge_is_built() {
        const BRIDGE: &str = "#[cfg(feature = \"store-sync\")]";
        let body = run_body();
        let named = [
            "commands::licence::start(app.handle());",
            "commands::licence::licence_products,",
            "commands::licence::licence_purchase,",
            "commands::licence::licence_restore,",
            "commands::licence::licence_manage,",
            "commands::licence::licence_status,",
        ];
        for item in named {
            let at = body
                .find(item)
                .unwrap_or_else(|| panic!("run() does not name {item}"));
            let attr = body[..at]
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .unwrap_or_default();
            assert_eq!(
                attr.trim(),
                BRIDGE,
                "{item} is under {attr}, not the bridge cfg: a store build without sync would carry the purchase path"
            );
        }
        assert_eq!(
            body.matches("commands::licence::").count(),
            named.len(),
            "run() names the licence module somewhere this test does not check"
        );
        let modules = include_str!("commands/mod.rs");
        assert!(
            modules.contains(
                "#[cfg(any(feature = \"store-sync\", all(test, target_vendor = \"apple\")))]\npub mod licence;"
            ),
            "commands/mod.rs does not declare the licence module under the bridge cfg (and Apple tests)"
        );
        let licence = include_str!("commands/licence.rs");
        assert_eq!(
            licence.matches("mod real {").count(),
            1,
            "commands/licence.rs has no single real module"
        );
        assert!(
            licence.contains(&format!("{BRIDGE}\nmod real {{")),
            "the StoreKit commands in commands/licence.rs are not under the bridge cfg"
        );
        assert!(
            licence.contains(&format!("{BRIDGE}\npub use real::*;")),
            "the StoreKit commands are exported outside the bridge cfg"
        );
    }

    const SYNC_OFFERED: &str =
        "#[cfg(any(feature = \"store-sync\", not(any(mobile, feature = \"store\"))))]";

    #[test]
    fn run_offers_the_sync_commands_only_where_sync_is_offered() {
        let body = run_body();
        let lines: Vec<&str> = body.lines().map(str::trim).collect();
        let named: Vec<&[&str]> = lines
            .windows(2)
            .filter(|w| w[1].starts_with("commands::sync::sync_"))
            .collect();
        assert_eq!(named.len(), 16);
        named.into_iter().for_each(|w| {
            assert_eq!(
                w[0], SYNC_OFFERED,
                "{} is registered in a store build without sync",
                w[1]
            )
        });
        const PLATFORM: &str = include_str!("platform.rs");
        assert!(
            PLATFORM.contains(&format!(
                "{SYNC_OFFERED}\nfn sync() -> &'static str {{\n    \"offered\"\n}}"
            )),
            "the page is told that sync is offered under another cfg than the commands"
        );
    }

    const SHARING: &str = "#[cfg(any(all(target_os = \"macos\", feature = \"store-sync\"), not(any(mobile, feature = \"store\"))))]";

    fn on_one_line(source: &str) -> String {
        source
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .replace("( ", "(")
            .replace(" )", ")")
    }

    #[test]
    fn run_offers_the_share_commands_only_in_direct_builds_and_the_mac_store_build_with_sync() {
        let body = run_body();
        let lines: Vec<&str> = body.lines().map(str::trim).collect();
        let named: Vec<(usize, &str)> = body.match_indices("commands::sync::share_").collect();
        assert_eq!(named.len(), 18);
        named.into_iter().for_each(|(at, _)| {
            let command = body[at..].lines().next().unwrap_or_default();
            assert_eq!(
                on_one_line(&attribute_above(body, at, command)),
                SHARING,
                "{command} is registered in a phone build or a store build without sync"
            )
        });
        assert_eq!(
            lines
                .iter()
                .filter(|l| l.starts_with("commands::sync::"))
                .count(),
            34,
            "a command in commands/sync.rs is neither a sync nor a share command"
        );
    }

    #[test]
    fn the_share_client_and_its_commands_are_compiled_under_the_cfg_that_registers_them() {
        let sync = on_one_line(
            include_str!("commands/sync.rs")
                .split_once("#[cfg(test)]")
                .expect("commands/sync.rs has a test module")
                .0,
        );
        [
            "shares: webboard_core::share::ShareClient, }",
            "shares: webboard_core::share::ShareClient,) -> Self",
            "shares, }",
            "async fn drop_left_names(&self) -> Result<()> { let joined",
            "pub use share::*;",
            "mod share {",
        ]
        .into_iter()
        .for_each(|item| {
            assert!(
                sync.contains(&format!("{SHARING} {item}")),
                "commands/sync.rs compiles `{item}` under another cfg than the share commands"
            )
        });
        let without = SHARING
            .replacen("any(", "not(any(", 1)
            .replacen(")]", "))]", 1);
        assert!(
            sync.contains(&format!(
                "{without} async fn drop_left_names(&self) -> Result<()> {{ Ok(()) }}"
            )),
            "a build that shares keeps the names of plans it left"
        );
        let services = on_one_line(source_above_these_tests());
        [
            "let shares = webboard_core::share::ShareClient::new(",
            "shares,",
        ]
        .into_iter()
        .for_each(|item| {
            assert!(
                services.contains(&format!("{SHARING} {item}")),
                "services() builds `{item}` under another cfg than the share commands"
            )
        });
    }

    #[cfg(all(target_os = "macos", feature = "store-sync"))]
    #[test]
    fn the_mac_store_build_with_sync_keeps_a_service_that_shares() {
        let tmp = tempfile::TempDir::new().expect("temp dir");
        let (_app, webview) = app_with(super::services(Ok(tmp.path().to_path_buf())));
        assert_eq!(invoke_on(&webview, "share_list"), Ok(serde_json::json!([])));
    }

    #[test]
    fn only_the_mac_store_build_has_its_own_keychain_service() {
        let services: Vec<String> = include_str!("keychain.rs")
            .split("#[cfg(")
            .filter(|part| part.contains("\nconst SERVICE: &str = "))
            .map(|part| on_one_line(part.split_once(';').expect("a const ends").0))
            .collect();
        assert_eq!(
            services,
            [
                "not(any(feature = \"dev-copy\", all(target_os = \"macos\", feature = \"store\"))))] const SERVICE: &str = \"org.rokass.webboard\"",
                "feature = \"dev-copy\")] const SERVICE: &str = \"org.rokass.webboard.dev\"",
                "all(target_os = \"macos\", feature = \"store\"))] const SERVICE: &str = \"org.rokass.webboard.store\"",
            ],
            "the direct, iPhone, iPad, Linux and Windows apps lose their sign-in under another service"
        );
    }

    #[test]
    fn the_store_sync_feature_compiles_only_in_a_store_build() {
        assert!(
            source_above_these_tests().contains(
                "#[cfg(all(\n    feature = \"store-sync\",\n    not(any(target_os = \"ios\", all(target_os = \"macos\", feature = \"store\")))\n))]\ncompile_error!("
            ),
            "lib.rs lets store-sync compile into a direct build"
        );
    }

    #[test]
    fn run_registers_the_opener_on_every_platform_without_its_link_script() {
        let body = run_body();
        let at = body
            .find("tauri_plugin_opener::Builder::new()")
            .expect("run() does not register the opener, so no link opens");
        let statement = &body[at..];
        assert!(
            statement
                .lines()
                .nth(1)
                .is_some_and(|l| l.trim() == ".open_js_links_on_click(false)"),
            "the opener injects its own click script, which drops a failed open"
        );
        let chain = &body[body.find("    builder\n").expect("run() builds one chain")..at];
        assert!(
            !chain.contains("#["),
            "the opener is registered under a cfg, but every platform has the privacy link"
        );
    }

    #[test]
    fn every_capability_opens_only_the_privacy_page_and_apple_its_subscriptions_and_terms() {
        let dir = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities"));
        let mut files: Vec<String> = std::fs::read_dir(dir)
            .expect("capabilities/ can be listed")
            .map(|entry| {
                entry
                    .expect("capabilities/ can be listed")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        files.sort();
        assert_eq!(
            files,
            [
                "android.json",
                "default.json",
                "dev-copy.json",
                "ios.json",
                "packaged.json",
                "store.json",
                "windows.json"
            ]
        );
        files.iter().for_each(|file| {
            let text = std::fs::read_to_string(dir.join(file)).expect("a readable capability");
            let caps = json_file(&text, file);
            let mut allowed = vec![serde_json::json!({
                "url": "https://rokass.org/en/webboard/privacy/"
            })];
            if file != "android.json" {
                allowed.push(serde_json::json!({
                    "url": "https://apps.apple.com/account/subscriptions"
                }));
                allowed.push(serde_json::json!({
                    "url": "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
                }));
            }
            let opener: Vec<serde_json::Value> = caps["permissions"]
                .as_array()
                .expect("a permissions array")
                .iter()
                .filter(|p| p.to_string().contains("opener:"))
                .cloned()
                .collect();
            assert_eq!(
                opener,
                [serde_json::json!({
                    "identifier": "opener:allow-open-url",
                    "allow": allowed
                })],
                "capabilities/{file}"
            );
        });
    }

    #[test]
    fn run_offers_the_native_alert_on_ios_only() {
        let body = run_body();
        let handler = body
            .find("commands::alert::alert_ask")
            .expect("run() does not register alert_ask, so a confirmation on iOS finds no command");
        let attr = body[..handler]
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default();
        assert_eq!(
            attr.trim(),
            "#[cfg(target_os = \"ios\")]",
            "alert_ask is registered under {attr}, not the iOS cfg: UIAlertController exists only on iOS"
        );
        assert_eq!(body.matches("commands::alert::alert_ask").count(), 1);
        let modules = include_str!("commands/mod.rs");
        assert!(
            modules.contains("#[cfg(any(target_os = \"ios\", test))]\npub mod alert;"),
            "commands/mod.rs does not declare the alert module under the iOS (and test) cfg"
        );
    }

    #[test]
    fn run_offers_appearance_and_haptics_on_ios_and_android_only() {
        let body = run_body();
        let modules = include_str!("commands/mod.rs");
        [
            ("commands::appearance::appearance_set", "appearance"),
            ("commands::haptic::haptic", "haptic"),
        ]
        .iter()
        .for_each(|(command, module)| {
            let handler = body
                .find(command)
                .unwrap_or_else(|| panic!("run() does not register {command}"));
            let attr = body[..handler]
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .unwrap_or_default();
            assert_eq!(
                attr.trim(),
                "#[cfg(mobile)]",
                "{command} is registered under {attr}, not the mobile cfg: no desktop has a phone's bars or motor"
            );
            assert_eq!(body.matches(command).count(), 1);
            assert!(
                modules.contains(&format!(
                    "#[cfg(any(mobile, test))]\npub mod {module};"
                )),
                "commands/mod.rs does not declare the {module} module under the mobile (and test) cfg"
            );
        });
        assert!(
            modules.contains("#[cfg(any(target_os = \"ios\", feature = \"store-sync\", test))]\npub(crate) mod main_thread {"),
            "commands/mod.rs does not declare the shared main-thread helper under the iOS, store-sync (and test) cfg"
        );
    }

    #[test]
    fn run_offers_leave_app_and_the_native_plugin_on_android_only() {
        const ANDROID: &str = "#[cfg(target_os = \"android\")]";
        let body = run_body();
        [
            "commands::leave::leave_app,",
            "let builder = builder.plugin(android::init());",
        ]
        .into_iter()
        .for_each(|item| {
            assert_eq!(body.matches(item).count(), 1, "{item}");
            let at = body.find(item).expect("counted above");
            assert_eq!(attribute_above(body, at, item), ANDROID);
        });
        assert!(source_above_these_tests().contains(&format!("{ANDROID}\nmod android;")));
        assert!(include_str!("commands/mod.rs").contains(&format!("{ANDROID}\npub mod leave;")));
    }

    #[test]
    fn ios_asks_the_file_picker_itself_so_that_an_error_is_no_cancel() {
        const IOS: &str = "#[cfg(target_os = \"ios\")]";
        let body = run_body();
        let picker = body
            .find("let builder = builder.plugin(commands::file::picker());")
            .expect("run() does not register the file picker");
        assert_eq!(attribute_above(body, picker, "the file picker"), IOS);
        let file = include_str!("commands/file.rs");
        let commands = file.split("#[cfg(test)]\nmod tests").next().unwrap();
        let ios = commands
            .split_once(&format!("{IOS}\nmod ios {{"))
            .and_then(|(_, rest)| rest.split_once("\n}\n"))
            .expect("commands/file.rs has no iOS part")
            .0;
        assert!(!ios.contains("blocking_"));
        [".blocking_pick_file()", ".blocking_save_file()"]
            .iter()
            .for_each(|asked| assert_eq!(commands.matches(asked).count(), 1, "{asked}"));
    }

    #[test]
    fn android_picks_files_through_its_own_plugin_and_ships_no_dialog_or_fs_plugin() {
        const ELSEWHERE: &str = "#[cfg(not(target_os = \"android\"))]";
        const MANIFEST: &str = include_str!("../Cargo.toml");
        let body = run_body();
        let dialog = body
            .find("builder.plugin(tauri_plugin_dialog::init())")
            .expect("run() does not register the dialog plugin");
        assert_eq!(
            attribute_above(body, dialog, "the dialog plugin"),
            ELSEWHERE
        );
        let headers: Vec<&str> = MANIFEST
            .split("\n[")
            .filter(|s| s.lines().any(|l| l.starts_with("tauri-plugin-dialog")))
            .map(|s| s.lines().next().unwrap_or_default())
            .collect();
        assert_eq!(
            headers,
            ["target.'cfg(not(target_os = \"android\"))'.dependencies]"]
        );
        assert!(!MANIFEST.contains("tauri-plugin-fs"));
    }

    #[test]
    fn the_uikit_features_are_declared_for_ios_only() {
        const MANIFEST: &str = include_str!("../Cargo.toml");
        let headers: Vec<&str> = MANIFEST
            .split("\n[")
            .filter(|s| s.contains("objc2-ui-kit"))
            .map(|s| s.lines().next().unwrap_or_default())
            .collect();
        assert_eq!(
            headers,
            ["target.'cfg(target_os = \"ios\")'.dependencies]"],
            "objc2-ui-kit is declared outside the iOS dependency section"
        );
        let line = MANIFEST
            .lines()
            .find(|l| l.starts_with("objc2-ui-kit"))
            .unwrap_or_default();
        [
            "UIInterface",
            "UIView",
            "UIWindow",
            "UIFeedbackGenerator",
            "UIImpactFeedbackGenerator",
            "UINotificationFeedbackGenerator",
            "UISelectionFeedbackGenerator",
        ]
        .iter()
        .for_each(|feature| {
            assert!(
                line.contains(&format!("\"{feature}\"")),
                "objc2-ui-kit lacks the {feature} feature: {line}"
            )
        });
        let ios = MANIFEST
            .split("\n[")
            .find(|s| s.starts_with("target.'cfg(target_os = \"ios\")'.dependencies]"))
            .unwrap_or_default();
        assert!(
            ios.contains("objc2-ui-kit"),
            "the iOS dependency section was not found: {ios}"
        );
        [
            "UIControl",
            "UIButton",
            "UIMenu",
            "UIMenuElement",
            "UIAction",
            "UIContextMenuInteraction",
            "UIContextMenuConfiguration",
        ]
        .iter()
        .for_each(|feature| {
            assert!(
                line.contains(&format!("\"{feature}\"")),
                "objc2-ui-kit lacks the {feature} feature the native menu needs: {line}"
            )
        });
        [
            "UITabBarController",
            "UITabBar",
            "UITabBarItem",
            "UIBarItem",
            "UIColor",
            "UIEvent",
        ]
        .iter()
        .for_each(|feature| {
            assert!(
                line.contains(&format!("\"{feature}\"")),
                "objc2-ui-kit lacks the {feature} feature the native tab bar needs: {line}"
            )
        });
        assert!(
            ios.lines().any(|l| l.starts_with("objc2-core-foundation")
                && l.contains("\"CFCGTypes\"")),
            "the iOS dependencies lack objc2-core-foundation with CFCGTypes, which the menu anchor's CGRect needs: {ios}"
        );
        assert!(
            !MANIFEST
                .split("\n[")
                .filter(|s| !s.starts_with("target.'cfg(target_os = \"ios\")'.dependencies]"))
                .any(|s| s.lines().any(|l| l.starts_with("objc2-core-foundation"))),
            "objc2-core-foundation is declared outside the iOS dependency section"
        );
    }

    #[test]
    fn run_offers_the_native_menus_on_ios_only() {
        let body = run_body();
        let modules = include_str!("commands/mod.rs");
        ["commands::menu::menu_show", "commands::menu::menu_dismiss"]
            .iter()
            .for_each(|command| {
                let handler = body
                    .find(command)
                    .unwrap_or_else(|| panic!("run() does not register {command}"));
                let attr = body[..handler]
                    .lines()
                    .rev()
                    .find(|line| !line.trim().is_empty())
                    .unwrap_or_default();
                assert_eq!(
                    attr.trim(),
                    "#[cfg(target_os = \"ios\")]",
                    "{command} is registered under {attr}, not the iOS cfg: UIMenu exists only on iOS"
                );
                assert_eq!(body.matches(command).count(), 1);
            });
        assert!(
            modules.contains("#[cfg(any(target_os = \"ios\", test))]\npub mod menu;"),
            "commands/mod.rs does not declare the menu module under the iOS (and test) cfg"
        );
    }

    #[test]
    fn run_offers_the_tab_bar_on_ios_only() {
        let body = run_body();
        let modules = include_str!("commands/mod.rs");
        [
            "commands::tabbar::tabbar_install",
            "commands::tabbar::tabbar_set",
        ]
        .iter()
        .for_each(|command| {
            let handler = body
                .find(command)
                .unwrap_or_else(|| panic!("run() does not register {command}"));
            let attr = body[..handler]
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .unwrap_or_default();
            assert_eq!(
                attr.trim(),
                "#[cfg(target_os = \"ios\")]",
                "{command} is registered under {attr}, not the iOS cfg: UITabBarController exists only on iOS"
            );
            assert_eq!(body.matches(command).count(), 1);
        });
        assert!(
            modules.contains("#[cfg(any(target_os = \"ios\", test))]\npub mod tabbar;"),
            "commands/mod.rs does not declare the tabbar module under the iOS (and test) cfg"
        );
    }

    #[test]
    fn run_routes_exit_requests_through_the_decision() {
        let body = run_body();
        assert!(
            body.contains("tauri::RunEvent::ExitRequested { api, .. }"),
            "run() does not handle RunEvent::ExitRequested, so an app-level quit skips the window close guard"
        );
        assert!(
            body.contains("exit_request(windows.len())"),
            "run() handles ExitRequested without asking exit_request with the open-window count"
        );
    }

    #[test]
    fn the_capabilities_let_the_close_guard_destroy_the_window() {
        let caps: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("capabilities/default.json is JSON");
        let permissions = caps["permissions"]
            .as_array()
            .expect("capabilities/default.json has a permissions array");
        assert!(
            permissions
                .iter()
                .any(|p| p.as_str() == Some("core:window:allow-destroy")),
            "capabilities/default.json does not grant core:window:allow-destroy, so the close \
             guard's destroy() is refused and the window never closes: {permissions:?}"
        );
    }

    fn plain_permissions(json: &str, file: &str) -> Vec<String> {
        let caps: serde_json::Value = serde_json::from_str(json)
            .unwrap_or_else(|e| panic!("capabilities/{file} is not JSON: {e}"));
        caps["permissions"]
            .as_array()
            .unwrap_or_else(|| panic!("capabilities/{file} has no permissions array"))
            .iter()
            .filter_map(|p| p.as_str().map(str::to_string))
            .collect()
    }

    const BACKGROUND_PERMISSIONS: [&str; 2] = [
        "core:window:allow-set-background-color",
        "core:webview:allow-set-webview-background-color",
    ];

    #[test]
    fn the_desktop_capabilities_let_the_theme_paint_the_window_background() {
        [
            (include_str!("../capabilities/default.json"), "default.json"),
            (
                include_str!("../capabilities/dev-copy.json"),
                "dev-copy.json",
            ),
            (include_str!("../capabilities/store.json"), "store.json"),
            (include_str!("../capabilities/windows.json"), "windows.json"),
        ]
        .iter()
        .for_each(|(json, file)| {
            let granted = plain_permissions(json, file);
            BACKGROUND_PERMISSIONS.iter().for_each(|needed| {
                assert!(
                    granted.iter().any(|p| p == needed),
                    "capabilities/{file} does not grant {needed}, so paintNative is refused and \
                     every theme change toasts 'Window colour could not be set': {granted:?}"
                )
            });
        });
    }

    #[test]
    fn every_capability_file_lets_text_size_zoom_the_webview() {
        [
            (include_str!("../capabilities/default.json"), "default.json"),
            (include_str!("../capabilities/ios.json"), "ios.json"),
            (
                include_str!("../capabilities/dev-copy.json"),
                "dev-copy.json",
            ),
            (include_str!("../capabilities/store.json"), "store.json"),
            (include_str!("../capabilities/windows.json"), "windows.json"),
        ]
        .iter()
        .for_each(|(json, file)| {
            let granted = plain_permissions(json, file);
            assert!(
                granted
                    .iter()
                    .any(|p| p == "core:webview:allow-set-webview-zoom"),
                "capabilities/{file} does not grant core:webview:allow-set-webview-zoom, so every \
                 text size toasts 'Text size could not be set': {granted:?}"
            )
        });
    }

    #[test]
    fn the_ios_capabilities_do_not_grant_the_window_background() {
        let granted = plain_permissions(include_str!("../capabilities/ios.json"), "ios.json");
        BACKGROUND_PERMISSIONS.iter().for_each(|unneeded| {
            assert!(
                !granted.iter().any(|p| p == unneeded),
                "capabilities/ios.json grants {unneeded}, which iOS never uses: {granted:?}"
            )
        });
    }

    #[test]
    fn the_android_capability_grants_the_page_no_window_colour_and_no_zoom() {
        const FILE: &str = include_str!("../capabilities/android.json");
        assert_eq!(
            plain_permissions(FILE, "android.json"),
            ["core:default"],
            "wry leaves the zoom and Bars.kt the colours to nobody on Android, so a grant would let a call pass that does nothing"
        );
        let caps = json_file(FILE, "capabilities/android.json");
        assert_eq!(caps["platforms"], serde_json::json!(["android"]));
        assert_eq!(caps["windows"], serde_json::json!(["main"]));
    }

    const ANDROID_CONF: &str = include_str!("../tauri.android.conf.json");
    const GRADLE: &str = include_str!("../gen/android/app/build.gradle.kts");
    const ANDROID_MANIFEST: &str = include_str!("../gen/android/app/src/main/AndroidManifest.xml");
    const NATIVE_PLUGIN: &str =
        include_str!("../gen/android/app/src/main/java/org/rokass/webboard/NativePlugin.kt");
    const MAIN_ACTIVITY: &str =
        include_str!("../gen/android/app/src/main/java/org/rokass/webboard/MainActivity.kt");
    const BARS: &str = include_str!("../gen/android/app/src/main/java/org/rokass/webboard/Bars.kt");

    fn kotlin_does_in_order(text: &str, function: &str, steps: &[&str]) {
        let body = text
            .split_once(&format!("fun {function}("))
            .and_then(|(_, rest)| rest.split("\n\n").next())
            .unwrap_or_else(|| panic!("no Kotlin function is called {function}"));
        steps.iter().fold(body, |rest, step| {
            rest.split_once(step)
                .unwrap_or_else(|| panic!("{function} lacks {step}, or has it too early"))
                .1
        });
    }

    fn csp(conf: &serde_json::Value, file: &str) -> Vec<(String, Vec<String>)> {
        conf["app"]["security"]["csp"]
            .as_str()
            .unwrap_or_else(|| panic!("{file} has no app.security.csp"))
            .split(';')
            .map(|part| {
                let mut words = part.split_whitespace().map(str::to_string);
                let name = words
                    .next()
                    .unwrap_or_else(|| panic!("{file} has an empty directive"));
                (name, words.collect())
            })
            .collect()
    }

    #[test]
    fn the_android_page_is_served_over_https_and_may_fetch_only_its_own_answers() {
        let base = json_file(include_str!("../tauri.conf.json"), "tauri.conf.json");
        let android = json_file(ANDROID_CONF, "tauri.android.conf.json");
        let window = main_window(ANDROID_CONF, "tauri.android.conf.json");
        assert_eq!(window["useHttpsScheme"].as_bool(), Some(true));
        assert_eq!(
            window["backgroundColor"],
            main_window(include_str!("../tauri.conf.json"), "tauri.conf.json")["backgroundColor"]
        );
        let expected: Vec<(String, Vec<String>)> = csp(&base, "tauri.conf.json")
            .into_iter()
            .map(|(name, sources)| match name.as_str() {
                "connect-src" => (
                    name,
                    vec!["'self'".to_string(), "https://ipc.localhost".to_string()],
                ),
                _ => (name, sources),
            })
            .collect();
        assert_eq!(
            csp(&android, "tauri.android.conf.json"),
            expected,
            "tauri fetches every answer over 1 KB from https://ipc.localhost, and this build syncs with no server"
        );
    }

    #[test]
    fn android_ten_is_the_oldest_version_everywhere() {
        let android = json_file(ANDROID_CONF, "tauri.android.conf.json");
        assert_eq!(
            android["bundle"],
            serde_json::json!({ "android": { "minSdkVersion": 29 } }),
            "the version code is made in app/build.gradle.kts, not in tauri.android.conf.json"
        );
        assert!(GRADLE.contains("        minSdk = 29\n"));
    }

    #[test]
    fn the_android_version_code_grows_with_the_version_and_then_with_the_build() {
        assert!(
            GRADLE.contains(
                "versionCode = tauriProperties.getProperty(\"tauri.android.versionCode\", \"1\").toInt() * 100 +\n            providers.gradleProperty(\"webboard.build\").get().toInt()\n"
            ),
            "app/build.gradle.kts makes the version code in another way"
        );
        let build = include_str!("../gen/android/gradle.properties")
            .lines()
            .find_map(|l| l.strip_prefix("webboard.build="))
            .expect("gradle.properties has no webboard.build")
            .parse::<u32>()
            .expect("webboard.build is a number");
        assert!(
            (1..=99).contains(&build),
            "webboard.build {build} would reach into the next patch version"
        );
    }

    #[test]
    fn a_release_is_signed_only_where_the_key_is_and_the_key_is_never_committed() {
        [
            "rootProject.file(\"keystore.properties\").takeIf { it.exists() }",
            "        if (keystore != null) {\n            create(\"release\") {",
            "signingConfig = signingConfigs.findByName(\"release\")",
            "    ndkVersion = \"29.0.14206865\"\n",
        ]
        .into_iter()
        .for_each(|line| assert!(GRADLE.contains(line), "app/build.gradle.kts lacks {line}"));
        let ignored: Vec<&str> = include_str!("../gen/android/.gitignore").lines().collect();
        ["keystore.properties", "*.jks", "*.keystore"]
            .into_iter()
            .for_each(|line| assert!(ignored.contains(&line), "git would take {line}"));
    }

    #[test]
    fn only_a_debug_build_keeps_symbols_and_only_the_release_apk_compresses_its_libraries() {
        assert!(
            GRADLE.contains(
                "    onVariants(selector().withBuildType(\"debug\")) { variant ->\n        variant.packaging.jniLibs.keepDebugSymbols.add(\"**/*.so\")\n    }\n"
            ),
            "app/build.gradle.kts keeps the symbols of a debug build in another way"
        );
        assert!(
            GRADLE.contains(
                "    onVariants(selector().withBuildType(\"release\")) { variant ->\n        variant.packaging.jniLibs.useLegacyPackaging.set(true)\n    }\n"
            ),
            "app/build.gradle.kts compresses the libraries of the release APK in another way"
        );
        assert_eq!(GRADLE.matches("keepDebugSymbols").count(), 1);
        assert_eq!(GRADLE.matches("useLegacyPackaging").count(), 1);
        assert!(!ANDROID_MANIFEST.contains("extractNativeLibs"));
    }

    #[test]
    fn the_android_app_fetches_no_emoji_font_from_another_app() {
        let provider = ANDROID_MANIFEST
            .split("<provider")
            .find(|p| p.contains("androidx.startup.InitializationProvider"))
            .expect("the manifest changes the startup provider");
        assert!(provider.contains("tools:node=\"merge\""));
        assert!(provider.contains(
            "android:name=\"androidx.emoji2.text.EmojiCompatInitializer\"\n                tools:node=\"remove\""
        ));
    }

    #[test]
    fn the_android_app_asks_for_the_internet_only_and_is_no_tv_app() {
        let permissions: Vec<&str> = ANDROID_MANIFEST
            .lines()
            .map(str::trim)
            .filter(|l| l.starts_with("<uses-"))
            .collect();
        assert_eq!(
            permissions,
            ["<uses-permission android:name=\"android.permission.INTERNET\" />"]
        );
        assert!(!ANDROID_MANIFEST.to_lowercase().contains("leanback"));
        assert!(
            GRADLE.contains("manifestPlaceholders[\"usesCleartextTraffic\"] = \"false\""),
            "a release may load pages without TLS"
        );
    }

    #[test]
    fn no_change_of_screen_or_system_restarts_the_android_page() {
        let handled = ANDROID_MANIFEST
            .split_once("android:configChanges=\"")
            .and_then(|(_, rest)| rest.split_once('"'))
            .map(|(list, _)| list.split('|').collect::<Vec<_>>())
            .expect("the activity names the changes it handles");
        [
            "orientation",
            "screenSize",
            "smallestScreenSize",
            "screenLayout",
            "density",
            "fontScale",
            "uiMode",
            "locale",
            "keyboard",
            "keyboardHidden",
            "assetsPaths",
        ]
        .into_iter()
        .for_each(|change| {
            assert!(
                handled.contains(&change),
                "{change} would recreate the activity and reload the page"
            )
        });
        assert!(ANDROID_MANIFEST.contains("android:windowSoftInputMode=\"adjustResize\""));
    }

    #[test]
    fn an_android_backup_holds_the_plans_settings_and_templates_and_not_the_device_id() {
        const LEGACY: &str = include_str!("../gen/android/app/src/main/res/xml/backup_rules.xml");
        const RULES: &str =
            include_str!("../gen/android/app/src/main/res/xml/data_extraction_rules.xml");
        const KEPT: [&str; 3] = [
            "<include domain=\"root\" path=\"docs\" />",
            "<include domain=\"root\" path=\"settings.json\" />",
            "<include domain=\"root\" path=\"templates.json\" />",
        ];
        let rules = |text: &str| -> Vec<String> {
            text.lines()
                .map(str::trim)
                .filter(|l| l.starts_with("<include") || l.starts_with("<exclude"))
                .map(str::to_string)
                .collect()
        };
        assert_eq!(rules(LEGACY), KEPT);
        let (cloud, transfer) = RULES
            .split_once("</cloud-backup>")
            .expect("data_extraction_rules.xml has cloud-backup");
        assert!(transfer.contains("<device-transfer>"));
        assert_eq!(rules(cloud), KEPT);
        assert_eq!(rules(transfer), KEPT);
        [
            "android:dataExtractionRules=\"@xml/data_extraction_rules\"",
            "android:fullBackupContent=\"@xml/backup_rules\"",
        ]
        .into_iter()
        .for_each(|rule| assert!(ANDROID_MANIFEST.contains(rule), "{rule}"));
    }

    #[test]
    fn every_native_call_has_its_kotlin_command() {
        let asked = [
            include_str!("commands/appearance.rs"),
            include_str!("commands/haptic.rs"),
            include_str!("commands/leave.rs"),
            include_str!("commands/file.rs"),
        ]
        .into_iter()
        .flat_map(|text| {
            [".tell(\"", ".ask::<Picked>(\""]
                .into_iter()
                .flat_map(move |call| text.split(call).skip(1))
        })
        .map(|rest| rest.split('"').next().unwrap_or_default().to_string())
        .collect::<std::collections::BTreeSet<_>>();
        let offered = NATIVE_PLUGIN
            .split("  @Command\n  fun ")
            .skip(1)
            .map(|rest| rest.split('(').next().unwrap_or_default().to_string())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(asked, offered);
        assert_eq!(asked.len(), 5);
        assert!(NATIVE_PLUGIN.contains("package org.rokass.webboard\n"));
        assert!(NATIVE_PLUGIN.contains("@TauriPlugin\nclass NativePlugin(activity: Activity)"));
        assert!(include_str!("android.rs")
            .contains("register_android_plugin(\"org.rokass.webboard\", \"NativePlugin\")"));
    }

    #[test]
    fn an_android_export_opens_its_own_bytes_before_it_empties_the_picked_file() {
        kotlin_does_in_order(
            NATIVE_PLUGIN,
            "write",
            &[
                "from.inputStream().use",
                "touched = true",
                "truncated(resolver, uri, empty).use",
                "if (empty) deleted(resolver, uri) else !touched",
            ],
        );
    }

    #[test]
    fn an_android_export_whose_copy_is_gone_says_what_an_interrupted_one_says() {
        kotlin_does_in_order(
            NATIVE_PLUGIN,
            "saved",
            &[
                "val interrupted = shown.getString(R.string.export_interrupted)",
                "write(resolver, uri, File(args.path), interrupted)",
            ],
        );
        kotlin_does_in_order(
            NATIVE_PLUGIN,
            "write",
            &[
                "if (touched || from.exists()) \"Could not write",
                "else interrupted",
                "throw IOException(why + left, e)",
            ],
        );
    }

    #[test]
    fn an_android_file_error_names_no_path_of_the_app() {
        assert!(NATIVE_PLUGIN.contains(
            "(e.cause as? ErrnoException)?.let { Os.strerror(it.errno) } ?: e.message ?:"
        ));
        assert_eq!(NATIVE_PLUGIN.matches("e.message").count(), 1);
    }

    #[test]
    fn the_android_window_takes_the_ground_of_the_scheme_the_page_told() {
        const COLOURS: &str = include_str!("../gen/android/app/src/main/res/values/colors.xml");
        const PRESETS: &str = include_str!("../../src/design/theme/presets.ts");
        let ground_of = |constant: &str| {
            let id = PRESETS
                .split_once(&format!("export const {constant} = \""))
                .and_then(|(_, rest)| rest.split('"').next())
                .unwrap_or_else(|| panic!("presets.ts has no {constant}"));
            PRESETS
                .split_once(&format!("id: \"{id}\""))
                .and_then(|(_, rest)| rest.split_once("seeds(\"#"))
                .and_then(|(_, rest)| rest.get(..6))
                .unwrap_or_else(|| panic!("presets.ts has no seeds for {id}"))
        };
        [("ground", "DEFAULT_ID"), ("ground_light", "DEFAULT_LIGHT")]
            .into_iter()
            .for_each(|(name, theme)| {
                let line = format!("<color name=\"{name}\">#FF{}</color>", ground_of(theme));
                assert!(COLOURS.contains(&line), "colors.xml lacks {line}");
            });
        assert!(BARS.contains("private var scheme = \"dark\"\n"));
        kotlin_does_in_order(
            BARS,
            "show",
            &[
                "\"light\" -> true",
                "if (light) R.color.ground_light else R.color.ground)",
                "activity.window.setBackgroundDrawable(ColorDrawable(ground))",
            ],
        );
    }

    #[test]
    fn android_takes_a_file_without_a_size_as_one_of_unknown_size() {
        kotlin_does_in_order(
            NATIVE_PLUGIN,
            "describe",
            &[
                "val name = row.getColumnIndex(OpenableColumns.DISPLAY_NAME)",
                "val size = row.getColumnIndex(OpenableColumns.SIZE)",
                "if (size < 0 || row.isNull(size)) null else row.getLong(size)",
            ],
        );
    }

    fn android_strings(text: &str) -> Vec<(&str, &str)> {
        text.split("<string name=\"")
            .skip(1)
            .map(|entry| {
                entry
                    .split_once("</string>")
                    .and_then(|(entry, _)| entry.split_once("\">"))
                    .unwrap_or_else(|| panic!("an Android string is not closed: {entry}"))
            })
            .collect()
    }

    #[test]
    fn android_says_every_text_in_german_too() {
        let english = android_strings(include_str!(
            "../gen/android/app/src/main/res/values/strings.xml"
        ));
        let german = android_strings(include_str!(
            "../gen/android/app/src/main/res/values-de/strings.xml"
        ));
        assert_eq!(
            german.iter().map(|(name, _)| name).collect::<Vec<_>>(),
            english.iter().map(|(name, _)| name).collect::<Vec<_>>()
        );
        let holes = |text: &str| ["%1$d", "%2$d", "%"].map(|hole| text.matches(hole).count());
        english
            .iter()
            .zip(&german)
            .for_each(|((name, said), (_, translated))| {
                assert_eq!(holes(said), holes(translated), "{name}");
                assert_eq!(said == translated, *said == "\"WebBoard\"", "{name}");
                assert!(
                    !translated.contains(['ß', '\'', '–', '—']),
                    "{name}: {translated}"
                );
            });
    }

    #[test]
    fn back_never_finishes_the_android_activity_also_while_no_page_listens() {
        kotlin_does_in_order(
            MAIN_ACTIVITY,
            "onCreate",
            &[
                "onBackPressedDispatcher.addCallback { moveTaskToBack(true) }",
                "super.onCreate(savedInstanceState)",
            ],
        );
        [MAIN_ACTIVITY, NATIVE_PLUGIN].into_iter().for_each(|text| {
            assert!(
                !text.contains("finish(") && !text.contains("finishAndRemoveTask("),
                "an activity that finishes ends the process while Android draws"
            )
        });
    }

    #[test]
    fn an_android_picker_that_outlived_its_process_says_so_and_leaves_no_empty_export() {
        const STRINGS: &str = include_str!("../gen/android/app/src/main/res/values/strings.xml");
        assert!(NATIVE_PLUGIN.contains("val asked: String? get() = asking?.command\n"));
        ["save", "open"].into_iter().for_each(|command| {
            assert!(
                NATIVE_PLUGIN
                    .contains(&format!("  @Command\n  fun {command}(invoke: Invoke) {{\n")),
                "MainActivity.kt tells the interrupted picker by the command {command}"
            )
        });
        [
            (
                "export_interrupted",
                "The export was interrupted. Export again.",
            ),
            (
                "import_interrupted",
                "The import was interrupted. Pick the file again.",
            ),
        ]
        .into_iter()
        .for_each(|(name, text)| {
            assert!(
                STRINGS.contains(&format!("<string name=\"{name}\">{text}</string>")),
                "{name}"
            )
        });
        [
            (
                "onSaveInstanceState",
                &["outState.putString(ASKED, NativePlugin.asked)"][..],
            ),
            (
                "onCreate",
                &[
                    "super.onCreate(savedInstanceState)",
                    "interrupted = savedInstanceState?.getString(ASKED)",
                ],
            ),
            (
                "onActivityResult",
                &[
                    "val lost = if (NativePlugin.asked == null) interrupted else null",
                    "super.onActivityResult(requestCode, resultCode, data)",
                    "if (lost == null || resultCode != RESULT_OK || uri == null) return",
                    "if (exporting) removeEmpty(",
                    "if (exporting) R.string.export_interrupted else R.string.import_interrupted",
                ],
            ),
            ("onResume", &["interrupted = null"]),
        ]
        .into_iter()
        .for_each(|(function, steps)| kotlin_does_in_order(MAIN_ACTIVITY, function, steps));
        kotlin_does_in_order(
            NATIVE_PLUGIN,
            "removeEmpty",
            &[
                "thread(",
                "if (describe(resolver, uri).size == 0L) DocumentsContract.deleteDocument(resolver, uri)",
            ],
        );
    }

    #[test]
    fn every_haptic_the_page_can_ask_for_has_an_android_one() {
        [
            "selection",
            "light",
            "medium",
            "success",
            "warning",
            "error",
        ]
        .into_iter()
        .for_each(|kind| {
            assert!(
                NATIVE_PLUGIN.contains(&format!("    \"{kind}\" -> ")),
                "{kind}"
            )
        });
    }

    #[test]
    fn the_windows_build_carries_its_manifest_into_the_app_and_the_tests() {
        const BUILD: &str = include_str!("../build.rs");
        ["/MANIFEST:EMBED", "/MANIFESTINPUT:"]
            .into_iter()
            .for_each(|arg| {
                assert!(
                    BUILD.contains(&format!("cargo:rustc-link-arg={arg}")),
                    "build.rs does not pass {arg} to every target, so a test binary loads common controls 5 and ends before its first test"
                )
            });
        assert!(
            include_str!("../windows-app-manifest.xml")
                .contains("name=\"Microsoft.Windows.Common-Controls\""),
            "windows-app-manifest.xml does not ask for common controls 6"
        );
    }

    fn dialog_or_fs_grants(dir: &std::path::Path) -> Vec<(String, Vec<String>)> {
        let mut files: Vec<(String, Vec<String>)> = std::fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("could not list {}: {e}", dir.display()))
            .map(|entry| entry.unwrap_or_else(|e| panic!("could not list {}: {e}", dir.display())))
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
            .map(|path| {
                let file = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| panic!("{} has no file name", path.display()));
                let text = std::fs::read_to_string(&path)
                    .unwrap_or_else(|e| panic!("could not read capabilities/{file}: {e}"));
                let caps: serde_json::Value = serde_json::from_str(&text)
                    .unwrap_or_else(|e| panic!("capabilities/{file} is not JSON: {e}"));
                let permissions = caps["permissions"]
                    .as_array()
                    .unwrap_or_else(|| panic!("capabilities/{file} has no permissions array"));
                let granted: Vec<String> = permissions
                    .iter()
                    .map(|p| match p {
                        serde_json::Value::String(id) => id.clone(),
                        other => other["identifier"]
                            .as_str()
                            .unwrap_or_else(|| {
                                panic!("capabilities/{file} grants {other} without an identifier")
                            })
                            .to_string(),
                    })
                    .filter(|id| id.starts_with("dialog:") || id.starts_with("fs:"))
                    .collect();
                (file, granted)
            })
            .collect();
        files.sort();
        files
    }

    #[test]
    fn no_capability_grants_a_dialog_or_fs_permission() {
        let files = dialog_or_fs_grants(std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/capabilities"
        )));
        let names: Vec<&str> = files.iter().map(|(file, _)| file.as_str()).collect();
        assert!(
            ["android.json", "default.json", "ios.json", "store.json"]
                .iter()
                .all(|known| names.contains(known)),
            "capabilities/ does not hold android.json, default.json, ios.json and store.json: {names:?}"
        );
        files.iter().for_each(|(file, granted)| {
            assert!(
                granted.is_empty(),
                "capabilities/{file} grants {granted:?}, so the window can open a dialog or name a path itself"
            );
        });
    }

    #[test]
    fn the_capability_check_reads_every_json_file_in_the_folder() {
        let dir = tempfile::TempDir::new().unwrap();
        std::fs::write(
            dir.path().join("default.json"),
            r#"{"permissions":["core:default"]}"#,
        )
        .unwrap();
        std::fs::write(
            dir.path().join("probe.json"),
            r#"{"permissions":["dialog:allow-open",{"identifier":"fs:allow-read","allow":[]}]}"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("notes.txt"), "dialog:allow-open").unwrap();
        assert_eq!(
            dialog_or_fs_grants(dir.path()),
            [
                ("default.json".to_string(), Vec::<String>::new()),
                (
                    "probe.json".to_string(),
                    vec!["dialog:allow-open".to_string(), "fs:allow-read".to_string()]
                ),
            ]
        );
    }

    #[test]
    fn the_window_has_no_command_that_takes_a_path() {
        let body = run_body();
        ["file_write", "file_read", "file_stage", "file_unstage"]
            .into_iter()
            .for_each(|cmd| {
                assert!(
                    !body.contains(cmd),
                    "run() still registers {cmd}, which takes a path from the window"
                )
            });
        ["plan_export", "plan_import", "table_import"]
            .into_iter()
            .for_each(|cmd| {
                assert_eq!(
                    body.matches(&format!("commands::file::{cmd}")).count(),
                    1,
                    "run() does not register {cmd} exactly once"
                )
            });
        let file = include_str!("commands/file.rs");
        assert!(
            !file.contains("x-path"),
            "commands/file.rs still reads a path header"
        );
    }

    #[test]
    fn the_mac_bundle_is_sealed_ad_hoc() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json is JSON");
        assert_eq!(
            conf["bundle"]["macOS"]["signingIdentity"].as_str(),
            Some("-"),
            "bundle.macOS.signingIdentity is not \"-\", so the bundle is only linker-signed \
             and `codesign --verify --deep --strict` reports a broken seal"
        );
    }

    #[test]
    fn the_updater_asks_webboard_only_and_ordinary_builds_need_no_signing_key() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json is JSON");
        assert_eq!(
            conf["plugins"]["updater"]["endpoints"],
            serde_json::json!(["https://webboard.rokass.org/releases/latest.json"]),
            "plugins.updater.endpoints is not exactly the one release manifest on webboard.rokass.org"
        );
        assert!(
            conf["plugins"]["updater"]["pubkey"].is_string(),
            "plugins.updater.pubkey is missing or not a string, so the updater plugin cannot start"
        );
        assert_ne!(
            conf["bundle"]["createUpdaterArtifacts"].as_bool(),
            Some(true),
            "bundle.createUpdaterArtifacts is true, so every build (and every gate) needs the \
             private signing key; turn it off and sign the finished artifacts afterwards with \
             npx tauri signer sign -f ~/.tauri/webboard.key <file>"
        );
    }

    const SELF_UPDATING: &str = "#[cfg(all(any(target_os = \"macos\", target_os = \"linux\", target_os = \"windows\"), not(any(feature = \"store\", feature = \"packaged\", feature = \"dev-copy\"))))]";
    const RESTARTING: &str =
        "#[cfg(all(any(target_os = \"macos\", target_os = \"linux\"), not(any(feature = \"store\", feature = \"packaged\", feature = \"dev-copy\"))))]";
    const GUARDED: &str = "#[cfg(all(not(debug_assertions), any(target_os = \"macos\", target_os = \"linux\", target_os = \"windows\"), not(feature = \"store\")))]";

    fn update_registration_attr() -> String {
        let body = run_body();
        let updater = body
            .find(".plugin(tauri_plugin_updater::Builder::new().build())")
            .expect("run() does not register the updater plugin");
        attribute_above(body, updater, "the updater's registration")
    }

    fn restart_registration_attr() -> String {
        let body = run_body();
        let process = body
            .find(".plugin(tauri_plugin_process::init())")
            .expect("run() does not register the process plugin");
        attribute_above(body, process, "the process plugin's registration")
    }

    fn guard_registration_attr() -> String {
        let body = run_body();
        let guard = body
            .find(".plugin(single_instance_guard())")
            .expect("run() does not register the second-process guard at all");
        attribute_above(body, guard, "the guard's registration")
    }

    #[test]
    fn the_update_plugins_and_the_guard_are_left_out_of_the_store_build_and_nothing_else() {
        assert_eq!(
            update_registration_attr(),
            SELF_UPDATING,
            "the updater is not registered under {SELF_UPDATING}"
        );
        assert_eq!(
            restart_registration_attr(),
            RESTARTING,
            "the process plugin is not registered under {RESTARTING}"
        );
        assert_eq!(
            guard_registration_attr(),
            GUARDED,
            "the second-process guard is not registered under {GUARDED}"
        );
        ["fn raise_running_window", "fn single_instance_guard"]
            .into_iter()
            .for_each(|item| {
                let at = source_above_these_tests()
                    .find(item)
                    .unwrap_or_else(|| panic!("lib.rs does not define {item}"));
                let attr = attribute_above(source_above_these_tests(), at, item);
                assert_eq!(attr, GUARDED, "{item} is compiled under {attr}");
            });
        const MANIFEST: &str = include_str!("../Cargo.toml");
        assert!(
            MANIFEST
                .lines()
                .filter(|l| l.starts_with("tauri-plugin-updater")
                    || l.starts_with("tauri-plugin-process")
                    || l.starts_with("tauri-plugin-single-instance"))
                .all(|l| !l.contains("optional")),
            "an update or guard plugin became optional, so a capability naming it no longer resolves in the direct build"
        );
        assert!(
            MANIFEST.contains("\n[features]\nprobe = []\nstore = []\npackaged = [\"dep:oo7\"]\nstore-sync = [\"dep:suite-store\", \"suite-store/macos\"]\ndev-copy = []\n\n"),
            "src-tauri/Cargo.toml does not leave the purchase bridge to store-sync alone, off by default"
        );
        let bridges: Vec<&str> = MANIFEST
            .lines()
            .filter(|l| l.starts_with("suite-store"))
            .collect();
        assert_eq!(
            bridges,
            [
                "suite-store = { path = \"../crates/suite-store\", optional = true }",
                "suite-store = { path = \"../crates/suite-store\" }",
            ]
        );
        let tests_only = MANIFEST
            .split("\n[")
            .find(|s| s.starts_with("target.'cfg(target_vendor = \"apple\")'.dev-dependencies]"))
            .expect("the bridge types reach the Apple tests as a dev-dependency");
        assert!(
            tests_only.contains(bridges[1]),
            "suite-store is a plain dependency again, so every Apple build links the Swift bridge"
        );
    }

    #[cfg(not(any(feature = "store", feature = "packaged", feature = "dev-copy")))]
    #[test]
    fn the_direct_build_registers_the_update_plugins_and_the_guard_under_cfgs_without_the_store_feature(
    ) {
        assert_eq!(update_registration_attr(), SELF_UPDATING);
        assert_eq!(restart_registration_attr(), RESTARTING);
        assert_eq!(guard_registration_attr(), GUARDED);
    }

    #[cfg(feature = "store")]
    #[test]
    fn the_store_build_registers_the_update_plugins_and_the_guard_only_under_cfgs_it_turns_off_and_grants_neither(
    ) {
        assert_eq!(update_registration_attr(), SELF_UPDATING);
        assert_eq!(restart_registration_attr(), RESTARTING);
        assert_eq!(guard_registration_attr(), GUARDED);
        let granted = plain_permissions(include_str!("../capabilities/store.json"), "store.json");
        ["updater:default", "process:allow-restart"]
            .into_iter()
            .for_each(|grant| {
                assert!(
                    !granted.iter().any(|p| p.starts_with(grant.split(':').next().unwrap_or(grant))),
                    "capabilities/store.json grants {grant} or another permission of its plugin: {granted:?}"
                )
            });
    }

    #[cfg(feature = "packaged")]
    #[test]
    fn the_packaged_build_registers_the_guard_and_no_update_plugin_and_grants_neither() {
        assert_eq!(update_registration_attr(), SELF_UPDATING);
        assert_eq!(restart_registration_attr(), RESTARTING);
        assert_eq!(guard_registration_attr(), GUARDED);
        let granted = plain_permissions(
            include_str!("../capabilities/packaged.json"),
            "packaged.json",
        );
        ["updater:", "process:"].into_iter().for_each(|plugin| {
            assert!(
                !granted.iter().any(|p| p.starts_with(plugin)),
                "capabilities/packaged.json grants a permission of {plugin} {granted:?}"
            )
        });
    }

    #[test]
    fn the_packaged_feature_compiles_only_on_linux_and_windows() {
        assert!(
            source_above_these_tests().contains(
                "#[cfg(all(\n    feature = \"packaged\",\n    not(any(target_os = \"linux\", target_os = \"windows\"))\n))]\ncompile_error!("
            ),
            "lib.rs lets the packaged feature compile on macOS or iOS, whose store builds have their own feature"
        );
        assert_eq!(
            source_above_these_tests()
                .matches("feature = \"packaged\"")
                .count(),
            5,
            "the packaged feature changes more in lib.rs than the updater, the restart, the snap's probe of its secret store and the refusal of a packaged development copy"
        );
    }

    #[cfg(feature = "dev-copy")]
    #[test]
    fn the_development_copy_registers_the_guard_and_no_update_plugin_and_grants_neither() {
        assert_eq!(update_registration_attr(), SELF_UPDATING);
        assert_eq!(restart_registration_attr(), RESTARTING);
        assert_eq!(guard_registration_attr(), GUARDED);
        let granted = plain_permissions(
            include_str!("../capabilities/dev-copy.json"),
            "dev-copy.json",
        );
        ["updater:", "process:"].into_iter().for_each(|plugin| {
            assert!(
                !granted.iter().any(|p| p.starts_with(plugin)),
                "capabilities/dev-copy.json grants a permission of {plugin} {granted:?}"
            )
        });
    }

    #[test]
    fn the_dev_copy_feature_compiles_on_macos_only_and_never_with_a_store_feature() {
        assert!(
            source_above_these_tests().contains(
                "#[cfg(all(\n    feature = \"dev-copy\",\n    any(\n        not(target_os = \"macos\"),\n        feature = \"store\",\n        feature = \"packaged\",\n        feature = \"store-sync\"\n    )\n))]\ncompile_error!("
            ),
            "lib.rs lets the dev-copy feature compile off macOS or into a store build"
        );
        assert_eq!(
            source_above_these_tests()
                .matches("feature = \"dev-copy\"")
                .count(),
            3,
            "the dev-copy feature changes more in lib.rs than the updater and the restart"
        );
    }

    #[test]
    fn only_the_snap_build_has_the_secret_portal_and_its_probe() {
        const MANIFEST: &str = include_str!("../Cargo.toml");
        const SNAP: &str = "#[cfg(all(target_os = \"linux\", feature = \"packaged\"))]";
        let linux = MANIFEST
            .split("\n[")
            .find(|s| s.starts_with("target.'cfg(target_os = \"linux\")'.dependencies]"))
            .expect("the Linux dependencies");
        let portal: Vec<&str> = MANIFEST.lines().filter(|l| l.starts_with("oo7")).collect();
        assert_eq!(portal.len(), 1, "{portal:?}");
        assert!(linux.contains(portal[0]) && portal[0].contains("optional = true"));
        assert!(source_above_these_tests()
            .contains(&format!("{SNAP}\npub fn probe_secret_store() -> i32 {{")));
        assert!(include_str!("main.rs").contains(&format!(
            "    {SNAP}\n    if std::env::args_os().skip(1).eq([\"--probe-secret-store\"]) {{"
        )));
        let keychain = include_str!("keychain.rs");
        assert!(keychain.contains(&format!("{SNAP}\nmod portal {{")));
        assert!(keychain.contains(&format!(
            "{SNAP}\nuse portal::{{delete_at, get_at, put_at}};"
        )));
    }

    #[test]
    fn the_store_feature_does_not_compile_off_macos() {
        assert!(
            source_above_these_tests().contains(
                "#[cfg(all(feature = \"store\", not(target_os = \"macos\")))]\ncompile_error!(\"the store feature builds the Mac App Store app only\");\n"
            ),
            "lib.rs lets the store feature compile on a platform other than macOS, where the page would be told to update itself without the updater plugin"
        );
    }

    mod store_build {
        include!("../store_build.rs");
    }

    mod commit {
        include!("../commit.rs");
    }

    fn git(dir: &std::path::Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.org"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir)
            .output()
            .expect("git runs");
        assert!(out.status.success(), "git {args:?}: {out:?}");
    }

    #[test]
    fn a_release_build_names_its_commit_and_says_when_the_tree_was_changed() {
        let checkout = tempfile::tempdir().expect("a temporary folder");
        let src = checkout.path().join("src-tauri");
        std::fs::create_dir(&src).expect("src-tauri is made");
        let file = checkout.path().join("a.txt");
        std::fs::write(&file, "a").expect("a file is written");
        std::fs::write(checkout.path().join(".gitignore"), "dist/\n").expect("written");
        git(checkout.path(), &["init", "-q"]);
        let no_commit = commit::built_from(true, &src).expect_err("a repository without a commit");
        assert!(
            no_commit.contains("rev-parse --short=12 HEAD"),
            "{no_commit}"
        );
        std::fs::write(src.join("b.txt"), "b").expect("a file is written");
        git(checkout.path(), &["add", "."]);
        git(checkout.path(), &["commit", "-q", "-m", "one"]);
        let first = commit::built_from(true, &src).expect("a clean checkout");
        assert!(
            first.len() >= 12 && first.chars().all(|c| c.is_ascii_hexdigit()),
            "{first}"
        );
        std::fs::create_dir(checkout.path().join("dist")).expect("dist is made");
        std::fs::write(checkout.path().join("dist/x"), "x").expect("an ignored file is written");
        assert_eq!(commit::built_from(true, &src), Ok(first.clone()));
        std::fs::write(&file, "changed").expect("the file is changed");
        assert_eq!(
            commit::built_from(true, &src),
            Ok(format!("{first}-changed"))
        );
        std::fs::write(&file, "a").expect("the file is put back");
        std::fs::write(checkout.path().join("new.txt"), "n").expect("a new file is written");
        assert_eq!(
            commit::built_from(true, &src),
            Ok(format!("{first}-changed"))
        );
        git(checkout.path(), &["add", "."]);
        git(checkout.path(), &["commit", "-q", "-m", "two"]);
        let second = commit::built_from(true, &src).expect("a clean checkout");
        assert_ne!(second, first);
    }

    #[test]
    fn a_release_build_outside_its_own_checkout_is_refused_and_a_development_build_asks_no_git() {
        let outer = tempfile::tempdir().expect("a temporary folder");
        let copy = outer.path().join("copy").join("src-tauri");
        std::fs::create_dir_all(&copy).expect("the copy is made");
        assert!(commit::built_from(true, &copy).is_err());
        git(outer.path(), &["init", "-q"]);
        let inside_another = commit::built_from(true, &copy).expect_err("another repository");
        assert!(
            inside_another.contains("is not the src-tauri folder of a git checkout"),
            "{inside_another}"
        );
        assert_eq!(
            commit::built_from(false, &copy),
            Ok("development".to_string())
        );
    }

    #[test]
    fn the_program_carries_its_commit_in_the_form_the_release_script_reads() {
        let value = super::BUILT_FROM
            .strip_prefix("webboard-commit=")
            .and_then(|rest| rest.strip_suffix(';'))
            .expect("the mark has its two ends");
        assert_eq!(value == "development", cfg!(debug_assertions), "{value}");
        assert!(run_body().contains("std::hint::black_box(BUILT_FROM);"));
        const READER: &str = include_str!("../../scripts/built-from.mjs");
        assert!(READER.contains("const MARK = \"webboard-commit=\";"));
        const BUILD: &str = include_str!("../build.rs");
        assert!(BUILD.contains("cargo:rustc-env=WEBBOARD_COMMIT={built_from}"));
        assert!(BUILD.contains("if release {\n        println!(\"cargo:rerun-if-changed=a-release-build-always-reads-the-commit-again\");"));
    }

    const OVERLAY_WITHOUT_FEATURE: &str = "tauri.store.conf.json is merged into this build, but the store feature is off: the sandboxed app would register the updater, the process and the single-instance plugins. Build with --features store.";
    const FEATURE_WITHOUT_OVERLAY: &str = "the store feature is on in a release build without --config src-tauri/tauri.store.conf.json: the app would have no sandbox entitlements and would load default.json.";

    #[test]
    fn a_half_store_build_is_refused_at_build_time() {
        use store_build::check;
        const STORE: &str = include_str!("../tauri.store.conf.json");
        const DEV: &str = r#"{"build":{"devUrl":"http://localhost:1420"}}"#;
        assert_eq!(check(false, true, None), Ok(()));
        assert_eq!(check(false, false, None), Ok(()));
        assert_eq!(check(false, true, Some(DEV)), Ok(()));
        assert_eq!(check(true, true, Some(STORE)), Ok(()));
        assert_eq!(check(true, false, Some(STORE)), Ok(()));
        assert_eq!(check(true, false, None), Ok(()));
        assert_eq!(
            check(false, true, Some(STORE)),
            Err(OVERLAY_WITHOUT_FEATURE.to_string())
        );
        assert_eq!(
            check(false, false, Some(STORE)),
            Err(OVERLAY_WITHOUT_FEATURE.to_string())
        );
        assert_eq!(
            check(true, true, None),
            Err(FEATURE_WITHOUT_OVERLAY.to_string())
        );
        assert_eq!(
            check(true, true, Some(DEV)),
            Err(FEATURE_WITHOUT_OVERLAY.to_string())
        );
        let e = check(true, true, Some("not json")).unwrap_err();
        assert!(e.starts_with("TAURI_CONFIG is not JSON: "), "{e}");
    }

    #[test]
    fn a_half_packaged_build_is_refused_at_build_time() {
        use store_build::{check, check_packaged};
        const PACKAGED: &str = include_str!("../tauri.packaged.conf.json");
        const STORE: &str = include_str!("../tauri.store.conf.json");
        const DEV: &str = r#"{"build":{"devUrl":"http://localhost:1420"}}"#;
        [None, Some(DEV), Some(STORE)]
            .into_iter()
            .for_each(|overlay| {
                assert_eq!(check_packaged(false, true, overlay), Ok(()));
                assert_eq!(check_packaged(false, false, overlay), Ok(()));
                assert_eq!(check_packaged(true, false, overlay), Ok(()));
                let e = check_packaged(true, true, overlay).unwrap_err();
                assert!(
                    e.starts_with("the packaged feature is on in a release build without --config src-tauri/tauri.packaged.conf.json"),
                    "{e}"
                );
            });
        [true, false].into_iter().for_each(|release| {
            assert_eq!(check_packaged(true, release, Some(PACKAGED)), Ok(()));
            assert_eq!(check(false, release, Some(PACKAGED)), Ok(()));
            let e = check_packaged(false, release, Some(PACKAGED)).unwrap_err();
            assert!(
                e.starts_with("tauri.packaged.conf.json is merged into this build, but the packaged feature is off"),
                "{e}"
            );
        });
        let e = check_packaged(true, true, Some("not json")).unwrap_err();
        assert!(e.starts_with("TAURI_CONFIG is not JSON: "), "{e}");
    }

    #[test]
    fn a_half_development_copy_is_refused_at_build_time() {
        use store_build::{check, check_dev_copy, check_packaged};
        const DEV_COPY: &str = include_str!("../tauri.dev-copy.conf.json");
        const PACKAGED: &str = include_str!("../tauri.packaged.conf.json");
        const STORE: &str = include_str!("../tauri.store.conf.json");
        const DEV: &str = r#"{"build":{"devUrl":"http://localhost:1420"}}"#;
        [None, Some(DEV), Some(STORE), Some(PACKAGED)]
            .into_iter()
            .for_each(|overlay| {
                assert_eq!(check_dev_copy(false, true, overlay), Ok(()));
                assert_eq!(check_dev_copy(false, false, overlay), Ok(()));
                assert_eq!(check_dev_copy(true, false, overlay), Ok(()));
                let e = check_dev_copy(true, true, overlay).unwrap_err();
                assert!(
                    e.starts_with("the dev-copy feature is on in a release build without --config src-tauri/tauri.dev-copy.conf.json"),
                    "{e}"
                );
            });
        [true, false].into_iter().for_each(|release| {
            assert_eq!(check_dev_copy(true, release, Some(DEV_COPY)), Ok(()));
            assert_eq!(check(false, release, Some(DEV_COPY)), Ok(()));
            assert_eq!(check_packaged(false, release, Some(DEV_COPY)), Ok(()));
            let e = check_dev_copy(false, release, Some(DEV_COPY)).unwrap_err();
            assert!(
                e.starts_with("tauri.dev-copy.conf.json is merged into this build, but the dev-copy feature is off"),
                "{e}"
            );
        });
        let e = check_dev_copy(true, true, Some("not json")).unwrap_err();
        assert!(e.starts_with("TAURI_CONFIG is not JSON: "), "{e}");
    }

    #[test]
    fn the_build_script_runs_the_store_check_before_tauri_build() {
        const BUILD: &str = include_str!("../build.rs");
        assert!(
            BUILD.starts_with("mod store_build;\n"),
            "build.rs does not include store_build.rs"
        );
        let check = BUILD
            .find("store_build::check(")
            .expect("build.rs never calls store_build::check");
        let tauri = BUILD
            .find("tauri_build::build()")
            .expect("build.rs never calls tauri_build::build");
        assert!(
            check < tauri,
            "build.rs runs tauri_build before the store check"
        );
        let packaged = BUILD
            .find("store_build::check_packaged(")
            .expect("build.rs never calls store_build::check_packaged");
        assert!(
            packaged < tauri,
            "build.rs runs tauri_build before the packaged check"
        );
        let dev_copy = BUILD
            .find("store_build::check_dev_copy(")
            .expect("build.rs never calls store_build::check_dev_copy");
        assert!(
            dev_copy < tauri,
            "build.rs runs tauri_build before the dev-copy check"
        );
        [
            "CARGO_FEATURE_STORE",
            "CARGO_FEATURE_PACKAGED",
            "CARGO_FEATURE_DEV_COPY",
            "PROFILE",
            "TAURI_CONFIG",
        ]
        .into_iter()
        .for_each(|var| {
            assert!(
                BUILD.contains(&format!("\"{var}\"")),
                "build.rs does not read {var}"
            )
        });
    }

    fn json_file(text: &str, file: &str) -> serde_json::Value {
        serde_json::from_str(text).unwrap_or_else(|e| panic!("{file} is not JSON: {e}"))
    }

    #[test]
    fn the_store_capability_is_the_desktop_one_without_the_updater_and_the_restart() {
        let default = json_file(
            include_str!("../capabilities/default.json"),
            "capabilities/default.json",
        );
        let store = json_file(
            include_str!("../capabilities/store.json"),
            "capabilities/store.json",
        );
        let removed = ["updater:default", "process:allow-restart"];
        let permissions = default["permissions"]
            .as_array()
            .expect("capabilities/default.json has a permissions array");
        assert!(
            removed
                .iter()
                .all(|r| permissions.iter().any(|p| p.as_str() == Some(r))),
            "capabilities/default.json no longer grants {removed:?}: {permissions:?}"
        );
        let mut expected = default.clone();
        expected["identifier"] = serde_json::json!("store");
        expected["platforms"] = serde_json::json!(["macOS"]);
        expected["permissions"] = permissions
            .iter()
            .filter(|p| !removed.iter().any(|r| p.as_str() == Some(r)))
            .cloned()
            .collect();
        assert_eq!(store, expected);
        assert_eq!(store["windows"], serde_json::json!(["main"]));
    }

    #[test]
    fn the_packaged_capability_is_the_store_one_on_linux_and_windows() {
        let mut expected = json_file(
            include_str!("../capabilities/store.json"),
            "capabilities/store.json",
        );
        expected["identifier"] = serde_json::json!("packaged");
        expected["platforms"] = serde_json::json!(["linux", "windows"]);
        assert_eq!(
            json_file(
                include_str!("../capabilities/packaged.json"),
                "capabilities/packaged.json",
            ),
            expected
        );
    }

    #[test]
    fn the_packaged_overlay_takes_the_updater_away_and_changes_nothing_else() {
        let overlay = json_file(
            include_str!("../tauri.packaged.conf.json"),
            "tauri.packaged.conf.json",
        );
        assert_eq!(
            overlay,
            serde_json::json!({
                "app": { "security": { "capabilities": ["packaged"] } },
                "plugins": { "updater": null }
            })
        );
        assert!(
            overlay["plugins"]
                .as_object()
                .is_some_and(|plugins| plugins.contains_key("updater")),
            "tauri.packaged.conf.json does not name plugins.updater, so the merge keeps the update endpoint and key"
        );
    }

    #[test]
    fn the_dev_copy_capability_is_the_store_one() {
        let mut expected = json_file(
            include_str!("../capabilities/store.json"),
            "capabilities/store.json",
        );
        expected["identifier"] = serde_json::json!("dev-copy");
        assert_eq!(
            json_file(
                include_str!("../capabilities/dev-copy.json"),
                "capabilities/dev-copy.json",
            ),
            expected
        );
    }

    #[test]
    fn the_dev_copy_overlay_has_its_own_name_and_identifier_and_the_mac_window() {
        const OVERLAY: &str = include_str!("../tauri.dev-copy.conf.json");
        const FILE: &str = "tauri.dev-copy.conf.json";
        let mut window = main_window(
            include_str!("../tauri.macos.conf.json"),
            "tauri.macos.conf.json",
        );
        assert_eq!(window["title"].as_str(), Some("WebBoard"));
        window["title"] = serde_json::json!("WebBoard DEV");
        assert_eq!(
            main_window(OVERLAY, FILE),
            window,
            "the window of {FILE} differs from the Mac one in more than its title"
        );
        let overlay = json_file(OVERLAY, FILE);
        assert_eq!(
            overlay,
            serde_json::json!({
                "productName": "WebBoard DEV",
                "identifier": "org.rokass.webboard.dev",
                "app": {
                    "windows": [window],
                    "security": { "capabilities": ["dev-copy"] }
                },
                "plugins": { "updater": null },
                "bundle": { "targets": ["app"] }
            })
        );
        assert!(
            overlay["plugins"]
                .as_object()
                .is_some_and(|plugins| plugins.contains_key("updater")),
            "{FILE} does not name plugins.updater, so the merge keeps the update endpoint and key"
        );
    }

    #[test]
    fn the_windows_capability_is_the_desktop_one_without_the_restart() {
        let default = json_file(
            include_str!("../capabilities/default.json"),
            "capabilities/default.json",
        );
        let windows = json_file(
            include_str!("../capabilities/windows.json"),
            "capabilities/windows.json",
        );
        let removed = ["process:allow-restart"];
        let permissions = default["permissions"]
            .as_array()
            .expect("capabilities/default.json has a permissions array");
        let mut expected = default.clone();
        expected["identifier"] = serde_json::json!("windows");
        expected["platforms"] = serde_json::json!(["windows"]);
        expected["permissions"] = permissions
            .iter()
            .filter(|p| !removed.iter().any(|r| p.as_str() == Some(r)))
            .cloned()
            .collect();
        assert_eq!(windows, expected);
    }

    #[test]
    fn the_store_overlay_holds_exactly_the_store_settings() {
        let overlay = json_file(
            include_str!("../tauri.store.conf.json"),
            "tauri.store.conf.json",
        );
        assert_eq!(
            overlay,
            serde_json::json!({
                "app": { "security": { "capabilities": ["store"] } },
                "plugins": { "updater": null },
                "bundle": {
                    "targets": ["app"],
                    "macOS": {
                        "entitlements": "./Entitlements.store.plist",
                        "minimumSystemVersion": "15.0"
                    }
                }
            })
        );
        assert!(
            overlay["plugins"]
                .as_object()
                .is_some_and(|plugins| plugins.contains_key("updater")),
            "tauri.store.conf.json does not name plugins.updater, so the merge keeps the update endpoint and key"
        );
    }

    fn plist_string(text: &str) -> Option<&str> {
        text.strip_prefix("<string>")?.strip_suffix("</string>")
    }

    fn plist_strings(text: &str) -> Option<String> {
        let Some(items) = text
            .strip_prefix("<array>")
            .and_then(|rest| rest.strip_suffix("</array>"))
        else {
            return plist_string(text).map(str::to_string);
        };
        items
            .split_whitespace()
            .map(plist_string)
            .collect::<Option<Vec<_>>>()
            .map(|items| items.join(", "))
    }

    fn plist_pairs(text: &str, file: &str) -> Vec<(String, String)> {
        let body = text
            .split_once("<plist version=\"1.0\">\n<dict>\n")
            .and_then(|(head, rest)| {
                head.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
                    .then_some(rest)
            })
            .and_then(|rest| rest.strip_suffix("</dict>\n</plist>\n"))
            .unwrap_or_else(|| panic!("{file} is not one plist dictionary"));
        body.split("<key>")
            .skip(1)
            .map(|entry| {
                let (key, rest) = entry
                    .split_once("</key>")
                    .unwrap_or_else(|| panic!("{file} has an unclosed key: {entry}"));
                let value = rest.trim();
                let value = match value {
                    "<true/>" => "true".to_string(),
                    "<false/>" => "false".to_string(),
                    other => plist_strings(other)
                        .unwrap_or_else(|| panic!("{file} gives {key} the value {other}")),
                };
                (key.to_string(), value)
            })
            .collect()
    }

    #[test]
    fn the_store_entitlements_are_exactly_the_six() {
        assert_eq!(
            plist_pairs(
                include_str!("../Entitlements.store.plist"),
                "Entitlements.store.plist"
            ),
            [
                ("com.apple.security.app-sandbox", "true"),
                (
                    "com.apple.application-identifier",
                    "8UQXKX376Z.org.rokass.webboard"
                ),
                ("com.apple.developer.team-identifier", "8UQXKX376Z"),
                ("com.apple.security.network.client", "true"),
                ("com.apple.security.files.user-selected.read-write", "true"),
                ("com.apple.security.print", "true"),
            ]
            .map(|(key, value)| (key.to_string(), value.to_string()))
        );
    }

    #[test]
    fn the_mac_info_plist_declares_its_languages_and_exempt_encryption_only() {
        assert_eq!(
            plist_pairs(include_str!("../Info.plist"), "Info.plist"),
            [
                ("CFBundleLocalizations", "en, de"),
                ("ITSAppUsesNonExemptEncryption", "false"),
            ]
            .map(|(key, value)| (key.to_string(), value.to_string()))
        );
    }

    #[test]
    fn the_ios_app_names_english_and_german_in_its_plists_and_its_project() {
        const PROJECT: &str = include_str!("../gen/apple/project.yml");
        [
            ("Info.ios.plist", include_str!("../Info.ios.plist")),
            (
                "gen/apple/webboard_iOS/Info.plist",
                include_str!("../gen/apple/webboard_iOS/Info.plist"),
            ),
        ]
        .into_iter()
        .for_each(|(file, text)| {
            let value = text
                .split_once("<key>CFBundleLocalizations</key>")
                .and_then(|(_, rest)| rest.split_once("</array>"))
                .and_then(|(array, _)| plist_strings(&format!("{}</array>", array.trim())));
            assert_eq!(value.as_deref(), Some("en, de"), "{file}");
        });
        let properties = PROJECT
            .split_once("      path: webboard_iOS/Info.plist\n      properties:\n")
            .and_then(|(_, rest)| rest.split_once("    entitlements:\n"))
            .map(|(properties, _)| properties)
            .expect("project.yml writes the properties of Info.plist");
        assert!(properties.contains("        CFBundleLocalizations: [en, de]\n"));
    }

    #[cfg(not(any(feature = "store", feature = "packaged")))]
    #[test]
    fn the_update_plugins_are_registered_and_permitted_on_the_desktops_only() {
        assert_eq!(update_registration_attr(), SELF_UPDATING);
        assert_eq!(restart_registration_attr(), RESTARTING);

        let caps: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("capabilities/default.json is JSON");
        assert_eq!(caps["platforms"], serde_json::json!(["macOS", "linux"]));
        let permissions: Vec<&str> = caps["permissions"]
            .as_array()
            .expect("capabilities/default.json has a permissions array")
            .iter()
            .filter_map(|p| p.as_str())
            .collect();
        assert!(
            permissions.contains(&"updater:default") && permissions.contains(&"process:allow-restart"),
            "the desktop capability lacks updater:default or process:allow-restart: {permissions:?}"
        );

        const MANIFEST: &str = include_str!("../Cargo.toml");
        let headers: Vec<&str> = MANIFEST
            .split("\n[")
            .filter(|s| s.contains("tauri-plugin-updater") || s.contains("tauri-plugin-process"))
            .map(|s| s.lines().next().unwrap_or_default())
            .collect();
        assert_eq!(
            headers,
            [
                "target.'cfg(any(target_os = \"macos\", target_os = \"linux\"))'.dependencies]",
                "target.'cfg(target_os = \"macos\")'.dependencies]",
                "target.'cfg(target_os = \"linux\")'.dependencies]",
                "target.'cfg(target_os = \"windows\")'.dependencies]",
            ],
            "the update plugins are declared outside the desktop dependency sections"
        );
        let updater_lines: Vec<&str> = MANIFEST
            .lines()
            .filter(|l| l.starts_with("tauri-plugin-updater"))
            .collect();
        assert_eq!(updater_lines.len(), 3, "tauri-plugin-updater is not declared once each for macOS, Linux and Windows: {updater_lines:?}");
        assert!(
            updater_lines.iter().all(|l| l.contains("default-features = false") && !l.contains("\"zip\"")),
            "tauri-plugin-updater keeps its default features or the zip feature, which neither the macOS tarball, the Linux .deb nor the Windows installer uses: {updater_lines:?}"
        );
    }

    #[cfg(not(feature = "store"))]
    #[test]
    fn a_release_without_this_platform_is_told_in_the_words_the_page_knows() {
        assert_eq!(
            tauri_plugin_updater::Error::TargetsNotFound(vec![
                "windows-x86_64-nsis".to_string(),
                "windows-x86_64".to_string(),
            ])
            .to_string(),
            "None of the fallback platforms `[\"windows-x86_64-nsis\", \"windows-x86_64\"]` were found in the response `platforms` object"
        );
    }

    #[test]
    fn run_installs_one_tls_provider_before_anything_else_off_apple() {
        let body = run_body();
        let lines: Vec<&str> = body
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        assert_eq!(
            lines.first().copied(),
            Some("#[cfg(any(target_os = \"linux\", target_os = \"windows\", target_os = \"android\"))]"),
            "run() does not open with the non-Apple TLS provider install: {:?}",
            lines.first()
        );
        assert!(
            lines
                .get(1)
                .is_some_and(|l| l.starts_with("webboard_core::tls::install_default_provider()")),
            "run()'s first statement is not webboard_core::tls::install_default_provider(), so the updater's first check could make ring the TLS provider of holidays and sync: {:?}",
            lines.get(1)
        );
    }

    #[test]
    fn the_package_describes_itself() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json is JSON");
        assert_eq!(
            conf["bundle"]["shortDescription"].as_str(),
            Some("Project timeline planner"),
            "bundle.shortDescription is not set, so the .deb says Description: (none)"
        );
        assert!(
            conf["bundle"]["longDescription"]
                .as_str()
                .is_some_and(|d| d.ends_with('.') && d.len() > 20),
            "bundle.longDescription is not one plain sentence"
        );
    }

    #[test]
    fn the_wayland_glass_crates_are_linux_dependencies_only() {
        const MANIFEST: &str = include_str!("../Cargo.toml");
        [
            "gtk",
            "wayland-client",
            "wayland-backend",
            "wayland-scanner",
            "bitflags",
        ]
        .iter()
        .for_each(|name| {
            let headers: Vec<&str> = MANIFEST
                .split("\n[")
                .filter(|s| s.lines().any(|l| l.starts_with(&format!("{name} ="))))
                .map(|s| s.lines().next().unwrap_or_default())
                .collect();
            assert_eq!(
                headers,
                ["target.'cfg(target_os = \"linux\")'.dependencies]"],
                "{name} is declared outside the Linux dependency section, so it reaches the Mac or iOS build"
            );
        });
        assert!(
            MANIFEST.lines().any(|l| l.starts_with("wayland-backend")
                && l.contains("\"client_system\"")),
            "wayland-backend lacks client_system, so the blur cannot share GDK's Wayland connection"
        );
    }

    #[test]
    fn the_guard_is_a_dependency_of_the_three_desktops_only() {
        const MANIFEST: &str = include_str!("../Cargo.toml");

        let mut sections = MANIFEST
            .split("\n[")
            .filter(|s| s.contains("tauri-plugin-single-instance"));
        let section = sections
            .next()
            .expect("tauri-plugin-single-instance is not declared in src-tauri/Cargo.toml at all");
        assert!(
            sections.next().is_none(),
            "tauri-plugin-single-instance is declared in more than one section of \
             src-tauri/Cargo.toml"
        );

        let header = section.lines().next().unwrap_or_default();
        assert_eq!(
            header,
            "target.'cfg(any(target_os = \"macos\", target_os = \"linux\", target_os = \"windows\"))'.dependencies]",
            "the guard crate is declared under [{header} — it must be declared for macOS, \
             Linux and Windows only. Declared unconditionally it enters the iOS dependency tree, \
             and `cargo check --target aarch64-apple-ios-sim` still exits 0 because the \
             crate is cfg'd empty on iOS."
        );
    }
}
