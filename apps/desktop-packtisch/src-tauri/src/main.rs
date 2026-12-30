#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod hardware;
mod orbit;

#[cfg(not(feature = "distribution"))]
use orbit_desktop_core::{
    DeviceFault, LabelFixture, MockStation, PrintReceipt, Printer, Scale, ScaleReading,
    ScanFixture, ScanReading, Scanner, StationStatus,
};
use tauri::{Runtime, WebviewWindowBuilder};

#[cfg(not(feature = "distribution"))]
#[tauri::command]
fn station_status(disconnected: bool) -> StationStatus {
    MockStation { disconnected }.snapshot()
}

#[cfg(not(feature = "distribution"))]
#[tauri::command]
fn mock_scan(fixture: ScanFixture, disconnected: bool) -> Result<ScanReading, DeviceFault> {
    Scanner::read(&MockStation { disconnected }, fixture)
}

#[cfg(not(feature = "distribution"))]
#[tauri::command]
fn mock_scale(disconnected: bool) -> Result<ScaleReading, DeviceFault> {
    Scale::read(&MockStation { disconnected })
}

#[cfg(not(feature = "distribution"))]
#[tauri::command]
fn mock_print(fixture: LabelFixture, disconnected: bool) -> Result<PrintReceipt, DeviceFault> {
    MockStation { disconnected }.submit(fixture)
}

fn allowed_navigation(url: &tauri::Url, dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let origin = (url.scheme(), url.host_str(), url.port());
    if dev {
        return origin == ("http", Some("127.0.0.1"), Some(4324));
    }
    if cfg!(windows) {
        origin == ("http", Some("tauri.localhost"), None)
    } else {
        origin == ("tauri", Some("localhost"), None)
    }
}

#[cfg(all(feature = "distribution", feature = "ipc-smoke"))]
compile_error!("A distribution build cannot include the IPC smoke features");

#[cfg(feature = "distribution")]
fn commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        hardware::hardware_request,
        orbit::orbit_request
    ])
}

#[cfg(not(feature = "distribution"))]
fn commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        station_status,
        mock_scan,
        mock_scale,
        mock_print,
        hardware::hardware_request,
        orbit::orbit_request
    ])
}

fn main() {
    commands(tauri::Builder::default())
        .setup(|app| {
            hardware::install(app);
            orbit::install(app)?;
            let config = &app.config().app.windows[0];
            #[cfg(feature = "ipc-smoke")]
            let handle = app.handle().clone();
            let window = WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(move |url| {
                    let allowed = allowed_navigation(url, tauri::is_dev());
                    #[cfg(feature = "ipc-smoke")]
                    if allowed && url.path() == "/__packtisch_smoke" {
                        let passed = url.query() == Some("passed");
                        eprintln!(
                            "Packtisch packaged WebView smoke: {}",
                            if passed { "passed" } else { "failed" }
                        );
                        if !passed {
                            eprintln!("Smoke result: {:?}", url.query());
                        }
                        handle.exit(if passed { 0 } else { 1 });
                        return false;
                    }
                    allowed
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            #[cfg(feature = "ipc-smoke")]
            let window = window.on_page_load(|webview, payload| {
                if payload.event() == tauri::webview::PageLoadEvent::Finished {
                    let _ = webview.eval(include_str!("../../tests/native-smoke.js"));
                }
            });
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Orbit Packtisch starts");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder};
    use tauri::webview::InvokeRequest;

    #[test]
    fn exact_local_and_development_origins() {
        let custom_protocol = "tauri://localhost/".parse().unwrap();
        let http_protocol = "http://tauri.localhost/".parse().unwrap();
        assert_eq!(allowed_navigation(&custom_protocol, false), !cfg!(windows));
        assert_eq!(allowed_navigation(&http_protocol, false), cfg!(windows));
        let dev = "http://127.0.0.1:4324/".parse().unwrap();
        assert!(allowed_navigation(&dev, true));
        assert!(!allowed_navigation(&dev, false));
        for address in [
            "https://example.test/",
            "tauri://localhost.example.test/",
            "http://tauri.localhost:4324/",
            "http://user@tauri.localhost/",
        ] {
            assert!(!allowed_navigation(&address.parse().unwrap(), false));
        }
    }

    #[cfg(not(feature = "distribution"))]
    #[test]
    fn allowlisted_commands_require_the_local_main_webview() {
        let app = commands(mock_builder())
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let main = WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
            .build()
            .unwrap();
        let other = WebviewWindowBuilder::new(&app, "other", tauri::WebviewUrl::default())
            .build()
            .unwrap();
        let local = if tauri::is_dev() {
            "http://127.0.0.1:4324/"
        } else if cfg!(windows) {
            "http://tauri.localhost/"
        } else {
            "tauri://localhost/"
        };
        let request = |command: &str, body: serde_json::Value, url: &str| InvokeRequest {
            cmd: command.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: url.parse().unwrap(),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        let args = json!({"disconnected": false});
        let status = get_ipc_response(&main, request("station_status", args.clone(), local))
            .unwrap()
            .deserialize::<serde_json::Value>()
            .unwrap();
        assert_eq!(status["core"], "ready");
        assert!(get_ipc_response(&other, request("station_status", args.clone(), local)).is_err());
        assert!(
            get_ipc_response(
                &main,
                request("station_status", args.clone(), "https://example.test/")
            )
            .is_err()
        );
        assert!(
            get_ipc_response(
                &main,
                request("plugin:window|set_title", json!({"value": "No"}), local)
            )
            .is_err()
        );
        assert!(
            get_ipc_response(
                &main,
                request(
                    "mock_print",
                    json!({"fixture": "arbitrary", "disconnected": false}),
                    local
                )
            )
            .is_err()
        );
    }
}
