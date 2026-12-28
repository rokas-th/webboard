mod store_build;

mod commit;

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
    let packaged = std::env::var_os("CARGO_FEATURE_PACKAGED").is_some();
    if let Err(e) = store_build::check_packaged(packaged, release, overlay.as_deref()) {
        panic!("{e}");
    }
    let dev_copy = std::env::var_os("CARGO_FEATURE_DEV_COPY").is_some();
    if let Err(e) = store_build::check_dev_copy(dev_copy, release, overlay.as_deref()) {
        panic!("{e}");
    }
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR");
    match commit::built_from(release, std::path::Path::new(&manifest_dir)) {
        Ok(built_from) => println!("cargo:rustc-env=WEBBOARD_COMMIT={built_from}"),
        Err(e) => panic!("{e}"),
    }
    if release {
        println!("cargo:rerun-if-changed=a-release-build-always-reads-the-commit-again");
    }
    let os = std::env::var("CARGO_CFG_TARGET_OS").expect("cargo sets CARGO_CFG_TARGET_OS");
    if std::env::var_os("CARGO_FEATURE_STORE_SYNC").is_some() && os == "macos" {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    if os == "windows" {
        build_for_windows();
    } else {
        tauri_build::build()
    }
}

fn build_for_windows() {
    let manifest = std::path::Path::new(
        &std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"),
    )
    .join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .unwrap_or_else(|e| panic!("tauri-build failed: {e:#}"));
}
