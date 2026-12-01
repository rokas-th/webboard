pub fn check(store_feature: bool, release: bool, overlay: Option<&str>) -> Result<(), String> {
    let overlay_is_store = overlay
        .map(|text| {
            serde_json::from_str::<serde_json::Value>(text)
                .map_err(|e| format!("TAURI_CONFIG is not JSON: {e}"))
        })
        .transpose()?
        .is_some_and(|conf| {
            conf["app"]["security"]["capabilities"] == serde_json::json!(["store"])
        });
    match (store_feature, release, overlay_is_store) {
        (false, _, true) => Err("tauri.store.conf.json is merged into this build, but the store feature is off: the sandboxed app would register the updater, the process and the single-instance plugins. Build with --features store.".to_string()),
        (true, true, false) => Err("the store feature is on in a release build without --config src-tauri/tauri.store.conf.json: the app would have no sandbox entitlements and would load default.json.".to_string()),
        _ => Ok(()),
    }
}
