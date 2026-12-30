fn main() {
    for name in [
        "ORBIT_DESKTOP_CHANNEL",
        "ORBIT_DESKTOP_COMMIT",
        "ORBIT_DESKTOP_BUILD",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let commands = if cfg!(feature = "distribution") {
        &["hardware_request", "orbit_request"][..]
    } else {
        &[
            "station_status",
            "mock_scan",
            "mock_scale",
            "mock_print",
            "hardware_request",
            "orbit_request",
        ][..]
    };
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("Packtisch Tauri manifest is valid");
}
