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
    tray::{MouseButton, TrayIcon, TrayIconBuilder, TrayIconEvent},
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

struct TrayState {
    enabled: bool,
    // Tauri v2 tray handles are reference-counted: the icon is removed when the last
    // handle drops, so the built handle must stay in managed state for the app lifetime.
    icon: Mutex<Option<TrayIcon>>,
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
            "ไม่พบ Node.js runtime ที่ติดตั้งมากับแอป: {}",
            runtime.display()
        ));
    }
    let server = root.join("server.mjs");
    if !server.is_file() {
        return Err(format!(
            "ไม่พบ Backend entry point: {}",
            server.display()
        ));
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("ไม่สามารถระบุโฟลเดอร์ข้อมูลแอปได้: {error}"))?;
    let log_dir = app_data.join("logs");
    fs::create_dir_all(&log_dir).map_err(|error| {
        format!("สร้างโฟลเดอร์ Log ไม่สำเร็จ: {error}")
    })?;
    let stdout = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-backend.stdout.log"))
        .map_err(|error| {
            format!("เปิด Backend stdout log ไม่สำเร็จ: {error}")
        })?;
    let stderr = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-backend.stderr.log"))
        .map_err(|error| {
            format!("เปิด Backend stderr log ไม่สำเร็จ: {error}")
        })?;

    let mut command = Command::new(runtime);
    let memory_root = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("TunnelDashboard")
        .join("memory");
    command
        .arg(server)
        .current_dir(root)
        .env("TUNNEL_DASHBOARD_PROJECT", root)
        .env("TUNNEL_DASHBOARD_MEMORY_PROJECT", memory_root)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.spawn().map_err(|error| {
        format!("เริ่ม Tunnel Dashboard Backend ไม่สำเร็จ: {error}")
    })
}

#[tauri::command]
fn ensure_backend(app: AppHandle, state: State<'_, BackendState>) -> Result<String, String> {
    // Serialize all checks and startup so retries/re-entry cannot race a second spawn.
    let mut child_guard = state.child.lock().map_err(|_| {
        "ไม่สามารถเข้าถึงสถานะ Backend ได้"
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
            return Err("พอร์ต 3211 ถูกใช้งานโดยบริการที่ไม่สามารถยืนยันตัวตนได้ เพื่อป้องกันการเชื่อมต่อผิดโปรแกรม แอปจะไม่เริ่ม Backend ซ้ำ".into());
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
                return Err(format!("Tunnel Dashboard Backend ปิดตัวก่อนพร้อมใช้งาน (exit code: {}). ตรวจสอบ Log ของแอปใน AppData ได้", status.code().map_or_else(|| "unknown".into(), |code| code.to_string())));
            }
        }
        thread::sleep(Duration::from_millis(350));
    }

    Err("รอ Backend พร้อมใช้งานเกิน 30 วินาที ตรวจสอบ desktop-backend.stdout.log และ desktop-backend.stderr.log ในโฟลเดอร์ AppData ของ Tunnel Dashboard".into())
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
    // Keep Tunnel Client and its MCP session alive when the Dashboard UI exits.
    // Closing the UI must not tear down the independently running connection.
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

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

fn tray_enabled() -> bool {
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    fs::read_to_string(appdata.join("TunnelDashboard").join("tray-enabled.txt"))
        .map(|value| value.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            reveal_dashboard(app);
        }))
        .setup(|app| {
            let tray_active = tray_enabled();
            app.manage(TrayState {
                enabled: tray_active,
                icon: Mutex::new(None),
            });
            if tray_active {
                let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
                let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&open, &exit])?;
                let mut tray = TrayIconBuilder::new()
                    .menu(&menu)
                    .tooltip("Tunnel Dashboard - Running in background")
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "open" => reveal_dashboard(app),
                        "exit" => match shutdown_backend(app) {
                            Ok(()) => app.exit(0),
                            Err(error) => eprintln!("Could not shut down Dashboard cleanly: {error}"),
                        },
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, .. } = event {
                            reveal_dashboard(&tray.app_handle());
                        }
                    });
                if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
                let icon = tray.build(app)?;
                let state = app.state::<TrayState>();
                let mut slot = match state.icon.lock() {
                    Ok(guard) => guard,
                    Err(poisoned) => poisoned.into_inner(),
                };
                *slot = Some(icon);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.app_handle().state::<TrayState>().enabled {
                    let _ = window.hide();
                } else {
                    let app = window.app_handle().clone();
                    thread::spawn(move || {
                        let _ = shutdown_backend(&app);
                        app.exit(0);
                    });
                }
            }
        })
        .manage(BackendState::default())
        .invoke_handler(tauri::generate_handler![ensure_backend, restart_app])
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
