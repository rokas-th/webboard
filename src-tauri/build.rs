mod store_build;

fn main() {
    let overlay = match std::env::var("TAURI_CONFIG") {
        Ok(text) => Some(text),
        Err(std::env::VarError::NotPresent) => None,
        Err(e) => panic!("TAURI_CONFIG cannot be read: {e}"),
    };
    let release =
        std::env::var("PROFILE").expect("cargo sets PROFILE for a build script") == "release";
    if let Err(e) = store_build::check(
        std::env::var_os("CARGO_FEATURE_STORE").is_some(),
        release,
        overlay.as_deref(),
    ) {
        panic!("{e}");
    }
    tauri_build::build()
}
