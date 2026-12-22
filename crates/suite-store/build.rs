#[cfg(target_os = "macos")]
const MACOS_MIN: &str = "15.0";
#[cfg(target_os = "macos")]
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
    link_swift(&os);
}

#[cfg(target_os = "macos")]
fn link_swift(os: &str) {
    std::env::remove_var("SDKROOT");
    if os == "macos" {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    swift_rs::SwiftLinker::new(MACOS_MIN)
        .with_ios(IOS_MIN)
        .with_package("SuiteStore", "swift")
        .link();
}

#[cfg(not(target_os = "macos"))]
fn link_swift(os: &str) {
    panic!("the Swift purchase code for {os} can only be built on a Mac");
}
