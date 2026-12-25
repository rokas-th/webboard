#[cfg(any(target_os = "ios", test))]
const PHONE: isize = 0;
#[cfg(any(target_os = "ios", test))]
const PAD: isize = 1;

#[cfg(target_os = "ios")]
const _: () = assert!(
    objc2_ui_kit::UIUserInterfaceIdiom::Phone.0 == PHONE
        && objc2_ui_kit::UIUserInterfaceIdiom::Pad.0 == PAD
);

#[cfg(any(target_os = "ios", test))]
fn idiom_named(raw: isize) -> Result<&'static str, String> {
    match raw {
        PHONE => Ok("phone"),
        PAD => Ok("pad"),
        other => Err(format!(
            "UIKit reports the user interface idiom {other}, which is neither phone ({PHONE}) nor pad ({PAD})"
        )),
    }
}

#[derive(serde::Serialize)]
struct Global<'a> {
    os: &'a str,
    idiom: Option<&'a str>,
    updates: &'a str,
    glass: &'a str,
    sync: &'a str,
}

fn global(os: &str, idiom: Option<&str>, updates: &str, glass: &str, sync: &str) -> String {
    serde_json::to_string(&Global {
        os,
        idiom,
        updates,
        glass,
        sync,
    })
    .unwrap_or_else(|e| {
        panic!("the platform global {os}/{idiom:?}/{updates}/{glass}/{sync} did not serialise: {e}")
    })
}

fn frozen(value: &str) -> String {
    format!(
        "Object.defineProperty(window, \"__WEBBOARD_PLATFORM__\", {{ value: Object.freeze({value}), enumerable: true }});"
    )
}

#[cfg(not(target_os = "android"))]
fn script(os: &str, idiom: Option<&str>, updates: &str, glass: &str, sync: &str) -> String {
    frozen(&global(os, idiom, updates, glass, sync))
}

// No activity exists yet when the plugin is built, so the page measures the screen; a tablet has 600 dp on its short side.
#[cfg(any(target_os = "android", test))]
fn android_script(updates: &str, glass: &str, sync: &str) -> String {
    let value = global("android", None, updates, glass, sync);
    frozen(&format!(
        "Object.assign({value},{{idiom:Math.min(screen.width,screen.height)<600?\"phone\":\"pad\"}})"
    ))
}

#[cfg(target_os = "ios")]
fn idiom() -> Result<Option<&'static str>, String> {
    let main = objc2::MainThreadMarker::new()
        .ok_or("WebBoard read the iOS user interface idiom off the main thread")?;
    let raw = objc2_ui_kit::UIDevice::currentDevice(main).userInterfaceIdiom();
    idiom_named(raw.0).map(Some)
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
fn idiom() -> Result<Option<&'static str>, String> {
    Ok(None)
}

#[cfg(any(target_os = "ios", all(target_os = "macos", feature = "store")))]
fn updates() -> &'static str {
    "store"
}

#[cfg(target_os = "android")]
fn updates() -> &'static str {
    "website"
}

#[cfg(any(
    all(target_os = "macos", not(any(feature = "store", feature = "dev-copy"))),
    all(
        any(target_os = "linux", target_os = "windows"),
        not(feature = "packaged")
    )
))]
fn updates() -> &'static str {
    "self"
}

#[cfg(all(target_os = "macos", feature = "dev-copy"))]
fn updates() -> &'static str {
    "none"
}

#[cfg(all(target_os = "linux", feature = "packaged"))]
fn updates() -> &'static str {
    "snap-store"
}

#[cfg(all(target_os = "windows", feature = "packaged"))]
fn updates() -> &'static str {
    "microsoft-store"
}

#[cfg(any(feature = "store-sync", not(any(mobile, feature = "store"))))]
fn sync() -> &'static str {
    "offered"
}

#[cfg(not(any(feature = "store-sync", not(any(mobile, feature = "store")))))]
fn sync() -> &'static str {
    "absent"
}

#[cfg(any(feature = "store-sync", not(any(mobile, feature = "store")), test))]
pub(crate) fn channel() -> &'static str {
    channel_of(updates())
}

#[cfg(any(feature = "store-sync", not(any(mobile, feature = "store")), test))]
fn channel_of(updates: &str) -> &'static str {
    match updates {
        "store" => "store",
        "self" | "website" | "snap-store" | "microsoft-store" | "none" => "direct",
        other => unreachable!("the update channel {other} has no sync channel"),
    }
}

#[cfg(all(
    target_os = "ios",
    any(feature = "store-sync", not(any(mobile, feature = "store")), test)
))]
pub(crate) fn device_platform() -> &'static str {
    "ios"
}

#[cfg(all(
    target_os = "macos",
    any(feature = "store-sync", not(any(mobile, feature = "store")), test)
))]
pub(crate) fn device_platform() -> &'static str {
    "macos"
}

#[cfg(target_os = "linux")]
pub(crate) fn device_platform() -> &'static str {
    "linux"
}

#[cfg(target_os = "windows")]
pub(crate) fn device_platform() -> &'static str {
    "windows"
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(crate) fn glass() -> &'static str {
    crate::glass::backend()
}

#[cfg(any(mobile, target_os = "windows"))]
pub(crate) fn glass() -> &'static str {
    "none"
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub struct Attached(pub &'static str);

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[tauri::command]
pub fn glass_attached(attached: tauri::State<'_, Attached>) -> &'static str {
    attached.0
}

pub(crate) fn stamp<R: tauri::Runtime>(
    glass: &str,
) -> Result<tauri::plugin::TauriPlugin<R>, String> {
    #[cfg(target_os = "android")]
    let text = android_script(updates(), glass, sync());
    #[cfg(not(target_os = "android"))]
    let text = script(
        crate::commands::device::PLATFORM,
        idiom()?,
        updates(),
        glass,
        sync(),
    );
    Ok(tauri::plugin::Builder::new("webboard-platform")
        .js_init_script(text)
        .build())
}

#[cfg(all(test, not(target_os = "ios")))]
mod tests {
    use super::{android_script, channel_of, glass, idiom_named, script, sync, updates};

    #[test]
    fn the_script_freezes_the_platform_global() {
        assert_eq!(
            script("macos", None, "self", "liquid", "offered"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze({"os":"macos","idiom":null,"updates":"self","glass":"liquid","sync":"offered"}), enumerable: true });"#
        );
        assert_eq!(
            script("macos", None, "store", "vibrancy", "absent"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze({"os":"macos","idiom":null,"updates":"store","glass":"vibrancy","sync":"absent"}), enumerable: true });"#
        );
        assert_eq!(
            script("linux", None, "self", "none", "offered"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze({"os":"linux","idiom":null,"updates":"self","glass":"none","sync":"offered"}), enumerable: true });"#
        );
        assert_eq!(
            script("linux", None, "self", "blur", "offered"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze({"os":"linux","idiom":null,"updates":"self","glass":"blur","sync":"offered"}), enumerable: true });"#
        );
        assert_eq!(
            script("ios", Some("pad"), "store", "none", "absent"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze({"os":"ios","idiom":"pad","updates":"store","glass":"none","sync":"absent"}), enumerable: true });"#
        );
    }

    #[test]
    fn the_android_script_lets_the_page_measure_its_own_screen() {
        assert_eq!(
            android_script("website", "none", "absent"),
            r#"Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { value: Object.freeze(Object.assign({"os":"android","idiom":null,"updates":"website","glass":"none","sync":"absent"},{idiom:Math.min(screen.width,screen.height)<600?"phone":"pad"})), enumerable: true });"#
        );
    }

    #[test]
    fn android_is_updated_from_the_website_and_has_neither_glass_nor_sync() {
        const PLATFORM: &str = include_str!("platform.rs");
        [
            "#[cfg(target_os = \"android\")]\nfn updates() -> &'static str {\n    \"website\"\n}",
            "#[cfg(any(mobile, target_os = \"windows\"))]\npub(crate) fn glass() -> &'static str {\n    \"none\"\n}",
            "#[cfg(not(any(feature = \"store-sync\", not(any(mobile, feature = \"store\")))))]\nfn sync() -> &'static str {\n    \"absent\"\n}",
        ]
        .into_iter()
        .for_each(|answer| assert!(PLATFORM.contains(answer), "platform.rs lacks:\n{answer}"));
    }

    #[test]
    fn every_way_to_update_has_its_sync_channel() {
        assert_eq!(channel_of("store"), "store");
        ["self", "website", "snap-store", "microsoft-store", "none"]
            .into_iter()
            .for_each(|updates| assert_eq!(channel_of(updates), "direct", "{updates}"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_mac_names_the_glass_it_can_attach() {
        assert!(
            ["liquid", "vibrancy"].contains(&glass()),
            "this Mac reports the glass {:?}",
            glass()
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_names_the_glass_its_session_intends() {
        assert_eq!(
            glass(),
            crate::glass::intent().unwrap_or(crate::glass::NONE),
            "the stamped glass is not the session's intent"
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn answer(attached: &'static str) -> Result<serde_json::Value, serde_json::Value> {
        use super::{glass_attached, Attached};
        let app = tauri::test::mock_builder()
            .manage(Attached(attached))
            .invoke_handler(tauri::generate_handler![glass_attached])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap_or_else(|e| panic!("the mock app did not build: {e}"));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap_or_else(|e| panic!("the mock window did not build: {e}"));
        tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "glass_attached".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: crate::commands::PAGE_URL
                    .parse()
                    .unwrap_or_else(|e| panic!("{e}")),
                body: tauri::ipc::InvokeBody::Json(serde_json::json!({})),
                headers: tauri::http::HeaderMap::new(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .map(|body| {
            body.deserialize::<serde_json::Value>()
                .unwrap_or_else(|e| panic!("{e}"))
        })
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn the_page_learns_the_glass_that_attached_and_none_after_a_failure() {
        assert_eq!(answer("liquid"), Ok(serde_json::json!("liquid")));
        assert_eq!(answer("vibrancy"), Ok(serde_json::json!("vibrancy")));
        assert_eq!(answer("blur"), Ok(serde_json::json!("blur")));
        assert_eq!(answer("none"), Ok(serde_json::json!("none")));
    }

    #[cfg(all(target_os = "macos", feature = "dev-copy"))]
    #[test]
    fn the_development_copy_is_not_updated_and_syncs_like_the_direct_build() {
        assert_eq!(updates(), "none");
        assert_eq!(sync(), "offered");
        assert_eq!(super::channel(), "direct");
    }

    #[cfg(all(target_os = "macos", not(any(feature = "store", feature = "dev-copy"))))]
    #[test]
    fn the_direct_mac_build_updates_itself() {
        assert_eq!(updates(), "self");
    }

    #[cfg(all(target_os = "macos", feature = "store"))]
    #[test]
    fn the_store_mac_build_is_updated_by_the_store() {
        assert_eq!(updates(), "store");
    }

    #[cfg(not(feature = "store"))]
    #[test]
    fn a_direct_build_offers_sync() {
        assert_eq!(sync(), "offered");
    }

    #[cfg(all(feature = "store", not(feature = "store-sync")))]
    #[test]
    fn the_default_store_build_has_no_sync() {
        assert_eq!(sync(), "absent");
    }

    #[cfg(all(feature = "store", feature = "store-sync"))]
    #[test]
    fn a_store_build_with_the_feature_offers_sync() {
        assert_eq!(sync(), "offered");
    }

    #[cfg(all(target_os = "linux", not(feature = "packaged")))]
    #[test]
    fn the_linux_build_updates_itself() {
        assert_eq!(updates(), "self");
    }

    #[cfg(all(target_os = "windows", not(feature = "packaged")))]
    #[test]
    fn the_windows_build_updates_itself_and_promises_no_glass() {
        assert_eq!(updates(), "self");
        assert_eq!(glass(), "none");
    }

    #[cfg(all(target_os = "linux", feature = "packaged"))]
    #[test]
    fn the_snap_is_updated_by_its_store_and_syncs_like_the_direct_build() {
        assert_eq!(updates(), "snap-store");
        assert_eq!(super::channel(), "direct");
    }

    #[cfg(all(target_os = "windows", feature = "packaged"))]
    #[test]
    fn the_msix_is_updated_by_its_store_and_syncs_like_the_direct_build() {
        assert_eq!(updates(), "microsoft-store");
        assert_eq!(super::channel(), "direct");
        assert_eq!(glass(), "none");
    }

    #[test]
    fn uikit_idioms_map_to_phone_and_pad_and_anything_else_is_named() {
        assert_eq!(idiom_named(0), Ok("phone"));
        assert_eq!(idiom_named(1), Ok("pad"));
        assert_eq!(
            idiom_named(5),
            Err(
                "UIKit reports the user interface idiom 5, which is neither phone (0) nor pad (1)"
                    .to_string()
            )
        );
        assert_eq!(
            idiom_named(-1),
            Err(
                "UIKit reports the user interface idiom -1, which is neither phone (0) nor pad (1)"
                    .to_string()
            )
        );
    }
}
