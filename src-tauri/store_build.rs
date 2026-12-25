fn overlay_grants(overlay: Option<&str>, capability: &str) -> Result<bool, String> {
    Ok(overlay
        .map(|text| {
            serde_json::from_str::<serde_json::Value>(text)
                .map_err(|e| format!("TAURI_CONFIG is not JSON: {e}"))
        })
        .transpose()?
        .is_some_and(|conf| {
            conf["app"]["security"]["capabilities"] == serde_json::json!([capability])
        }))
}

pub fn check(store_feature: bool, release: bool, overlay: Option<&str>) -> Result<(), String> {
    let overlay_is_store = overlay_grants(overlay, "store")?;
    match (store_feature, release, overlay_is_store) {
        (false, _, true) => Err("tauri.store.conf.json is merged into this build, but the store feature is off: the sandboxed app would register the updater, the process and the single-instance plugins. Build with --features store.".to_string()),
        (true, true, false) => Err("the store feature is on in a release build without --config src-tauri/tauri.store.conf.json: the app would have no sandbox entitlements and would load default.json.".to_string()),
        _ => Ok(()),
    }
}

pub fn check_packaged(
    packaged_feature: bool,
    release: bool,
    overlay: Option<&str>,
) -> Result<(), String> {
    let overlay_is_packaged = overlay_grants(overlay, "packaged")?;
    match (packaged_feature, release, overlay_is_packaged) {
        (false, _, true) => Err("tauri.packaged.conf.json is merged into this build, but the packaged feature is off: the app would register the updater without its endpoint and key. Build with --features packaged.".to_string()),
        (true, true, false) => Err("the packaged feature is on in a release build without --config src-tauri/tauri.packaged.conf.json: the app would carry the update endpoint and grant the updater.".to_string()),
        _ => Ok(()),
    }
}

pub fn check_dev_copy(
    dev_copy_feature: bool,
    release: bool,
    overlay: Option<&str>,
) -> Result<(), String> {
    let overlay_is_dev_copy = overlay_grants(overlay, "dev-copy")?;
    match (dev_copy_feature, release, overlay_is_dev_copy) {
        (false, _, true) => Err("tauri.dev-copy.conf.json is merged into this build, but the dev-copy feature is off: the app would use the keychain entries of the main app and register the updater. Build with --features dev-copy.".to_string()),
        (true, true, false) => Err("the dev-copy feature is on in a release build without --config src-tauri/tauri.dev-copy.conf.json: the app would carry the name, the identifier and the data folder of the main app.".to_string()),
        _ => Ok(()),
    }
}
