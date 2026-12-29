fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "station_status",
            "mock_scan",
            "mock_scale",
            "mock_print",
            "hardware_request",
            "orbit_request",
        ]),
    ))
    .expect("Packtisch Tauri manifest is valid");
}
