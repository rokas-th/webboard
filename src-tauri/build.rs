mod store_build;

fn main() {
    let overlay = match std::env::var("TAURI_CONFIG") {
        Ok(text) => Some(text),
        Err(std::env::VarError::NotPresent) => None,
        Err(e) => panic!("TAURI_CONFIG cannot be read: {e}"),
    };
    let release =
        std::env::var("PROFILE").expect("cargo sets PROFILE for a build script") == "release";
    let store = std::env::var_os("CARGO_FEATURE_STORE").is_some();
    if let Err(e) = store_build::check(store, release, overlay.as_deref()) {
        panic!("{e}");
    }
    if store
        && std::env::var("CARGO_CFG_TARGET_OS").expect("cargo sets CARGO_CFG_TARGET_OS") == "macos"
    {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    tauri_build::build()
}
