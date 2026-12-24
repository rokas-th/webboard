#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(all(target_os = "linux", feature = "packaged"))]
    if std::env::args_os().skip(1).eq(["--probe-secret-store"]) {
        std::process::exit(webboard_lib::probe_secret_store());
    }
    webboard_lib::run()
}
