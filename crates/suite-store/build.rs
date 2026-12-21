const MACOS_MIN: &str = "15.0";
const IOS_MIN: &str = "27.0";

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=swift/Package.swift");
    println!("cargo:rerun-if-changed=swift/Sources");
    let os = std::env::var("CARGO_CFG_TARGET_OS")
        .expect("cargo sets CARGO_CFG_TARGET_OS for a build script");
    let macos = std::env::var_os("CARGO_FEATURE_MACOS").is_some();
    if !(os == "ios" || (os == "macos" && macos)) {
        return;
    }
    std::env::remove_var("SDKROOT");
    if os == "macos" {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    swift_rs::SwiftLinker::new(MACOS_MIN)
        .with_ios(IOS_MIN)
        .with_package("SuiteStore", "swift")
        .link();
}
