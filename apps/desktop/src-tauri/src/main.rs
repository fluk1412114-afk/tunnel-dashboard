#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State, WindowEvent,
};

const DASHBOARD_URL: &str = "http://127.0.0.1:3211/ui";
const HEALTH_ADDR: &str = "127.0.0.1:3211";
const HEALTH_REQUEST: &[u8] =
    b"GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:3211\r\nConnection: close\r\n\r\n";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Default)]
struct BackendState {
    child: Mutex<Option<Child>>,
}

fn backend_root(app: &AppHandle) -> Result<PathBuf, String> {
    // In installed Windows builds, resolve resources relative to the actual EXE first.
    // This avoids relying on resource_dir() returning the NSIS install directory.
    if let Ok(executable) = std::env::current_exe() {
        if let Some(install_dir) = executable.parent() {
            let bundled = install_dir.join("backend");
            if bundled.join("server.mjs").is_file()
                && bundled.join("runtime").join("node.exe").is_file()
            {
                return Ok(bundled);
            }
        }
    }

    if let Ok(resources) = app.path().resource_dir() {
        let bundled = resources.join("backend");
        if bundled.join("server.mjs").is_file()
            && bundled.join("runtime").join("node.exe").is_file()
        {
            return Ok(bundled);
        }
    }

    // Development fallback: use the source checkout containing server.mjs.
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let source = source
        .canonicalize()
        .map_err(|error| format!("หาโฟลเดอร์โปรเจกต์สำหรับโหมดพัฒนาไม่พบ: {error}"))?;
    if source.join("server.mjs").is_file() {
        return Ok(source);
    }
    Err("ไม่พบ Backend ที่ติดตั้งมากับแอป กรุณาติดตั้ง Tunnel Dashboard ใหม่".into())
}
fn read_local_response(request: &[u8]) -> Option<String> {
    let address: SocketAddr = HEALTH_ADDR.parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(500)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(700)));
    stream.write_all(request).ok()?;
    let mut response = String::new();
    stream.read_to_string(&mut response).ok()?;
    Some(response)
}

fn matches_health_response(response: &str) -> bool {
    response.starts_with("HTTP/1.1 200")
        && response.contains("\"service\":\"tunnel-dashboard\"")
        && response.contains(&format!("\"version\":\"{}\"", env!("CARGO_PKG_VERSION")))
}

fn health_check() -> bool {
    read_local_response(HEALTH_REQUEST)
        .map(|response| matches_health_response(&response))
        .unwrap_or(false)
}

// Backward compatibility for the existing Node Dashboard that predates /healthz.
// Require the distinctive status payload emitted by this project's legacy API;
// never treat an arbitrary HTTP listener or a generic Node server as compatible.
fn matches_legacy_status(response: &str) -> bool {
    let body = match response.split_once("\r\n\r\n") {
        Some((headers, body)) if headers.starts_with("HTTP/1.1 200") => body,
        _ => return false,
    };
    [
        "\"profile\":\"remote-mcp\"",
        "\"tunnelId\":\"tunnel_",
        "\"bridgeStatus\":",
        "\"hostname\":",
        "\"serena\":",
        "\"uv\":",
        "\"setupRequired\":",
    ]
    .iter()
    .all(|marker| body.contains(marker))
}

fn legacy_dashboard_check() -> bool {
    const REQUEST: &[u8] =
        b"GET /api/status HTTP/1.1\r\nHost: 127.0.0.1:3211\r\nConnection: close\r\n\r\n";
    read_local_response(REQUEST)
        .map(|response| matches_legacy_status(&response))
        .unwrap_or(false)
}

fn port_is_occupied() -> bool {
    HEALTH_ADDR
        .parse::<SocketAddr>()
        .ok()
        .and_then(|address| TcpStream::connect_timeout(&address, Duration::from_millis(300)).ok())
        .is_some()
}

fn start_backend(app: &AppHandle, root: &PathBuf) -> Result<Child, String> {
    let runtime = root.join("runtime").join("node.exe");
    if !runtime.is_file() {
        return Err(format!(
            "เนเธกเนเธเธ Node.js runtime เธ—เธตเนเธ•เธดเธ”เธ•เธฑเนเธเธกเธฒเธเธฑเธเนเธญเธ: {}",
            runtime.display()
        ));
    }
    let server = root.join("server.mjs");
    if !server.is_file() {
        return Err(format!(
            "เนเธกเนเธเธ Backend entry point: {}",
            server.display()
        ));
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("เนเธกเนเธชเธฒเธกเธฒเธฃเธ–เธฃเธฐเธเธธเนเธเธฅเน€เธ”เธญเธฃเนเธเนเธญเธกเธนเธฅเนเธญเธเนเธ”เน: {error}"))?;
    let log_dir = app_data.join("logs");
    fs::create_dir_all(&log_dir).map_err(|error| {
        format!("เธชเธฃเนเธฒเธเนเธเธฅเน€เธ”เธญเธฃเน Log เนเธกเนเธชเธณเน€เธฃเนเธ: {error}")
    })?;
    let stdout = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-backend.stdout.log"))
        .map_err(|error| {
            format!("เน€เธเธดเธ” Backend stdout log เนเธกเนเธชเธณเน€เธฃเนเธ: {error}")
        })?;
    let stderr = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-backend.stderr.log"))
        .map_err(|error| {
            format!("เน€เธเธดเธ” Backend stderr log เนเธกเนเธชเธณเน€เธฃเนเธ: {error}")
        })?;

    let mut command = Command::new(runtime);
    command
        .arg(server)
        .current_dir(root)
        .env("TUNNEL_DASHBOARD_PROJECT", root)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.spawn().map_err(|error| {
        format!("เน€เธฃเธดเนเธก Tunnel Dashboard Backend เนเธกเนเธชเธณเน€เธฃเนเธ: {error}")
    })
}

#[tauri::command]
fn ensure_backend(app: AppHandle, state: State<'_, BackendState>) -> Result<String, String> {
    // Serialize all checks and startup so retries/re-entry cannot race a second spawn.
    let mut child_guard = state.child.lock().map_err(|_| {
        "เนเธกเนเธชเธฒเธกเธฒเธฃเธ–เน€เธเนเธฒเธ–เธถเธเธชเธ–เธฒเธเธฐ Backend เนเธ”เน"
            .to_string()
    })?;

    if health_check() || legacy_dashboard_check() {
        return Ok(DASHBOARD_URL.into());
    }

    if let Some(child) = child_guard.as_mut() {
        match child.try_wait() {
            Ok(None) => {}
            Ok(Some(_)) | Err(_) => *child_guard = None,
        }
    }

    if child_guard.is_none() {
        if port_is_occupied() {
            return Err("เธเธญเธฃเนเธ• 3211 เธ–เธนเธเนเธเนเธเธฒเธเนเธ”เธขเธเธฃเธดเธเธฒเธฃเธ—เธตเนเนเธกเนเธชเธฒเธกเธฒเธฃเธ–เธขเธทเธเธขเธฑเธเธ•เธฑเธงเธ•เธเนเธ”เน เน€เธเธทเนเธญเธเนเธญเธเธเธฑเธเธเธฒเธฃเน€เธเธทเนเธญเธกเธ•เนเธญเธเธดเธ”เนเธเธฃเนเธเธฃเธก เนเธญเธเธเธฐเนเธกเนเน€เธฃเธดเนเธก Backend เธเนเธณ".into());
        }
        let root = backend_root(&app)?;
        *child_guard = Some(start_backend(&app, &root)?);
    }

    let started = Instant::now();
    while started.elapsed() < STARTUP_TIMEOUT {
        if health_check() || legacy_dashboard_check() {
            return Ok(DASHBOARD_URL.into());
        }
        if let Some(child) = child_guard.as_mut() {
            if let Ok(Some(status)) = child.try_wait() {
                *child_guard = None;
                return Err(format!("Tunnel Dashboard Backend เธเธดเธ”เธ•เธฑเธงเธเนเธญเธเธเธฃเนเธญเธกเนเธเนเธเธฒเธ (exit code: {}). เธ•เธฃเธงเธเธชเธญเธ Log เธเธญเธเนเธญเธเนเธ AppData เนเธ”เน", status.code().map_or_else(|| "unknown".into(), |code| code.to_string())));
            }
        }
        thread::sleep(Duration::from_millis(350));
    }

    Err("เธฃเธญ Backend เธเธฃเนเธญเธกเนเธเนเธเธฒเธเน€เธเธดเธ 30 เธงเธดเธเธฒเธ—เธต เธ•เธฃเธงเธเธชเธญเธ desktop-backend.stdout.log เนเธฅเธฐ desktop-backend.stderr.log เนเธเนเธเธฅเน€เธ”เธญเธฃเน AppData เธเธญเธ Tunnel Dashboard".into())
}

fn post_local_api(path: &str, timeout: Duration) -> Result<String, String> {
    let address: SocketAddr = HEALTH_ADDR
        .parse()
        .map_err(|error| format!("Invalid backend address: {error}"))?;
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(3))
        .map_err(|error| format!("Cannot connect to Dashboard backend: {error}"))?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|error| error.to_string())?;
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:3211\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|error| error.to_string())?;
    if !(response.starts_with("HTTP/1.1 200") || response.starts_with("HTTP/1.1 207")) {
        return Err(format!(
            "Backend rejected {path}: {}",
            response.lines().next().unwrap_or("no HTTP response")
        ));
    }
    Ok(response)
}

fn shutdown_backend(app: &AppHandle) -> Result<(), String> {
    // Stop every managed Tunnel and the backend-owned Bridge/Serena process tree first.
    // Only shut down the backend after the process manager confirms a clean stop.
    let stopped = post_local_api("/api/processes/stop-all", Duration::from_secs(45))?;
    if !stopped.contains("\"ok\":true") {
        return Err(
            "Tunnel/Bridge/Serena shutdown was not confirmed; Dashboard remains open.".into(),
        );
    }

    // This endpoint gracefully terminates the Node backend after sending its response.
    post_local_api("/api/shutdown", Duration::from_secs(5))?;

    // Reap the backend child if this desktop instance originally spawned it.
    if let Ok(mut child) = app.state::<BackendState>().child.lock() {
        if let Some(mut child) = child.take() {
            let _ = child.wait();
        }
    }
    Ok(())
}

fn reveal_dashboard(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.eval("window.location.reload()");
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            reveal_dashboard(app);
        }))
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &exit])?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Tunnel Dashboard - Running in background")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        reveal_dashboard(app);
                    }
                    "exit" => match shutdown_backend(app) {
                        Ok(()) => app.exit(0),
                        Err(error) => {
                            if let Some(window) = app.get_webview_window("main") {
                                let message = error.replace('\\', "\\\\").replace('\'', "\\'");
                                let _ = window.show();
                                let _ = window.eval(&format!("alert('{}')", message));
                            }
                        }
                    },
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        reveal_dashboard(&app);
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .manage(BackendState::default())
        .invoke_handler(tauri::generate_handler![ensure_backend])
        .run(tauri::generate_context!())
        .expect("error while running Tunnel Dashboard desktop application");
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_response_requires_expected_service_and_version() {
        let valid = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{{\"ok\":true,\"service\":\"tunnel-dashboard\",\"version\":\"{}\",\"pid\":123}}",
            env!("CARGO_PKG_VERSION")
        );
        assert!(matches_health_response(&valid));
        assert!(!matches_health_response(
            &valid.replace("tunnel-dashboard", "other-service")
        ));
        assert!(!matches_health_response(
            &valid.replace(env!("CARGO_PKG_VERSION"), "0.0.0")
        ));
    }

    #[test]
    fn legacy_status_requires_http_ok_and_expected_schema() {
        let valid = concat!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n",
            "{\"profile\":\"remote-mcp\",\"tunnelId\":\"tunnel_12345678\",",
            "\"bridgeStatus\":{},\"hostname\":\"host\",\"serena\":{},",
            "\"uv\":{},\"setupRequired\":false}"
        );
        assert!(matches_legacy_status(valid));
        assert!(!matches_legacy_status(&valid.replace("\"uv\":{},", "")));
        assert!(!matches_legacy_status(
            &valid.replace("200 OK", "500 Error")
        ));
    }
}
