use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const DEFAULT_PORT: u16 = 4788;
#[cfg(target_os = "macos")]
const LAUNCH_AGENT_LABEL: &str = "dev.tavola.daemon";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn apply_silent_flags(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

struct DaemonInner {
    child: Option<Child>,
    port: u16,
    managed: bool,
}

struct DaemonState(Mutex<DaemonInner>);

impl DaemonState {
    fn new(port: u16) -> Self {
        Self(Mutex::new(DaemonInner {
            child: None,
            port,
            managed: false,
        }))
    }
}

fn daemon_port() -> u16 {
    std::env::var("TAVOLA_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT)
}

fn daemon_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

fn is_daemon_healthy(port: u16) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(350)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 64];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}

fn check_node_24(candidate: &Path) -> bool {
    let mut cmd = Command::new(candidate);
    apply_silent_flags(&mut cmd);
    let Ok(out) = cmd
        .args(["-p", "process.versions.node.split('.')[0]"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<u32>()
        .map(|major| major >= 24)
        .unwrap_or(false)
}

fn find_node_24() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("TAVOLA_NODE") {
        let p = PathBuf::from(explicit);
        if p.exists() && check_node_24(&p) {
            return Some(p);
        }
    }

    // GUI apps on macOS/Linux do not inherit shell profiles (nvm, mise, volta, fnm, homebrew).
    #[cfg(unix)]
    {
        for shell in ["zsh", "bash"] {
            if let Ok(out) = Command::new(shell)
                .args(["-lc", "command -v node"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .output()
            {
                if out.status.success() {
                    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !raw.is_empty() {
                        let p = PathBuf::from(raw);
                        if p.exists() && check_node_24(&p) {
                            return Some(p);
                        }
                    }
                }
            }
        }
    }

    // On Windows, probe `where node` silently first (handles nvm-windows, fnm, volta, standard install).
    #[cfg(target_os = "windows")]
    {
        let mut where_cmd = Command::new("where");
        apply_silent_flags(&mut where_cmd);
        if let Ok(out) = where_cmd
            .arg("node")
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
        {
            if out.status.success() {
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() {
                        let p = PathBuf::from(trimmed);
                        if p.exists() && check_node_24(&p) {
                            return Some(p);
                        }
                    }
                }
            }
        }
    }

    let mut candidates: Vec<PathBuf> = vec![PathBuf::from("node")];

    #[cfg(unix)]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin/node"));
        candidates.push(PathBuf::from("/usr/local/bin/node"));
        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(home);
            candidates.push(h.join(".volta/bin/node"));
            candidates.push(h.join(".local/bin/node"));
            candidates.push(h.join(".hermes/node/bin/node"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        candidates.push(PathBuf::from(r"C:\Program Files\nodejs\node.exe"));
        if let Ok(pf) = std::env::var("ProgramFiles") {
            candidates.push(PathBuf::from(pf).join("nodejs").join("node.exe"));
        }
        if let Ok(nvm) = std::env::var("NVM_SYMLINK") {
            candidates.push(PathBuf::from(nvm).join("node.exe"));
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs").join("nodejs").join("node.exe"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            candidates.push(PathBuf::from(profile).join(".volta").join("bin").join("node.exe"));
        }
    }

    for candidate in candidates {
        if check_node_24(&candidate) {
            return Some(candidate);
        }
    }

    None
}

fn resolve_server_entry(app: &AppHandle) -> Option<PathBuf> {
    // 1. Packaged app bundle resources (`<resource_dir>/server/dist/server/index.js`)
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("server/dist/server/index.js");
        if bundled.exists() {
            return Some(bundled);
        }
    }

    // 2. Local development checkout (relative to `desktop/src-tauri`)
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(repo_root) = manifest_dir.parent().and_then(|p| p.parent()) {
        let dev_ts = repo_root.join("server/index.ts");
        if dev_ts.exists() {
            return Some(dev_ts);
        }
        let dev_js = repo_root.join("dist/server/index.js");
        if dev_js.exists() {
            return Some(dev_js);
        }
    }

    None
}

fn stop_managed_daemon(state: &DaemonState) {
    if let Ok(mut inner) = state.0.lock() {
        if let Some(mut child) = inner.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        inner.managed = false;
    }
}

fn start_daemon_if_needed(app: &AppHandle, state: &DaemonState) -> Result<String, String> {
    let port = {
        let inner = state.0.lock().map_err(|_| "Daemon state poisoned".to_string())?;
        inner.port
    };
    let url = daemon_url(port);

    if is_daemon_healthy(port) {
        return Ok(url);
    }

    let node = find_node_24().ok_or_else(|| {
        "Node.js 24+ was not found on your system. Install Node.js 24+ or run `npx tavola` in a terminal.".to_string()
    })?;

    let entry = resolve_server_entry(app).ok_or_else(|| {
        "Távola server entry file not found in application bundle.".to_string()
    })?;

    let mut cmd = Command::new(&node);
    apply_silent_flags(&mut cmd);
    let child = cmd
        .arg(&entry)
        .env("TAVOLA_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn Távola daemon ({}): {e}", node.display()))?;

    {
        let mut inner = state.0.lock().map_err(|_| "Daemon state poisoned".to_string())?;
        if let Some(mut old) = inner.child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        inner.child = Some(child);
        inner.managed = true;
    }

    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if is_daemon_healthy(port) {
            return Ok(url);
        }
        std::thread::sleep(Duration::from_millis(120));
    }

    stop_managed_daemon(state);
    Err(format!(
        "Távola daemon did not respond on 127.0.0.1:{port} within 6 seconds."
    ))
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = win.hide();
        } else {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

fn restart_daemon(app: &AppHandle) {
    let state = app.state::<DaemonState>();
    let (managed, port) = {
        let inner = match state.0.lock() {
            Ok(guard) => guard,
            Err(_) => return,
        };
        (inner.managed, inner.port)
    };

    if managed {
        stop_managed_daemon(&state);
        let _ = start_daemon_if_needed(app, &state);
    } else {
        #[cfg(target_os = "macos")]
        {
            if let Ok(out) = Command::new("id").arg("-u").output() {
                if out.status.success() {
                    let uid = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    let target = format!("gui/{uid}/{LAUNCH_AGENT_LABEL}");
                    let _ = Command::new("launchctl")
                        .args(["kickstart", "-k", &target])
                        .status();
                }
            }
        }
        // Wait briefly for the restarted external daemon to come back up.
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if is_daemon_healthy(port) {
                break;
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    if let Some(win) = app.get_webview_window("main") {
        if let Ok(parsed) = daemon_url(port).parse() {
            let _ = win.navigate(parsed);
        }
    }
}

#[tauri::command]
fn ensure_daemon_ready(app: AppHandle, state: State<'_, DaemonState>) -> Result<String, String> {
    start_daemon_if_needed(&app, &state)
}

#[tauri::command]
fn send_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

fn notify(app: &AppHandle, title: impl Into<String>, body: impl Into<String>) {
    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();
}

async fn check_for_updates(app: AppHandle, install_if_available: bool) {
    let updater = match app.updater() {
        Ok(u) => u,
        Err(err) => {
            if install_if_available {
                notify(&app, "Távola Update", format!("Updater unavailable: {err}"));
            }
            return;
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            if !install_if_available {
                notify(
                    &app,
                    format!("Távola v{version} available"),
                    "Open the Menu Bar icon and click \"Check for Updates…\" to install.",
                );
                return;
            }
            notify(
                &app,
                format!("Updating Távola to v{version}…"),
                "Downloading update in the background. Távola will restart automatically.",
            );
            match update.download_and_install(|_, _| {}, || {}).await {
                Ok(()) => {
                    let state = app.state::<DaemonState>();
                    stop_managed_daemon(&state);
                    app.restart();
                }
                Err(err) => {
                    notify(
                        &app,
                        "Távola Update Failed",
                        format!("Could not install v{version}: {err}"),
                    );
                }
            }
        }
        Ok(None) => {
            if install_if_available {
                let current = app.package_info().version.to_string();
                notify(
                    &app,
                    "Távola is up to date",
                    format!("You are running the latest version (v{current})."),
                );
            }
        }
        Err(err) => {
            if install_if_available {
                notify(
                    &app,
                    "Could not check for updates",
                    format!("{err}"),
                );
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let port = daemon_port();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(DaemonState::new(port))
        .invoke_handler(tauri::generate_handler![
            ensure_daemon_ready,
            send_notification
        ])
        .setup(move |app| {
            let handle = app.handle();
            let status_label = format!("Daemon: 127.0.0.1:{port}");
            let show_item = MenuItem::with_id(handle, "show", "Show Távola", true, None::<&str>)?;
            let browser_item =
                MenuItem::with_id(handle, "open_browser", "Open in Browser", true, None::<&str>)?;
            let status_item = MenuItem::with_id(handle, "status", status_label, false, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(handle)?;
            let restart_item =
                MenuItem::with_id(handle, "restart_daemon", "Restart Daemon", true, None::<&str>)?;
            let update_item =
                MenuItem::with_id(handle, "check_updates", "Check for Updates…", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(handle)?;
            let quit_item = MenuItem::with_id(handle, "quit", "Quit Távola", true, None::<&str>)?;

            let menu = Menu::with_items(
                handle,
                &[
                    &show_item,
                    &browser_item,
                    &status_item,
                    &sep1,
                    &restart_item,
                    &update_item,
                    &sep2,
                    &quit_item,
                ],
            )?;

            #[cfg(target_os = "macos")]
            let tray_icon = Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
            #[cfg(not(target_os = "macos"))]
            let tray_icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

            let builder = TrayIconBuilder::with_id("tavola-tray");
            #[cfg(target_os = "macos")]
            let builder = builder.icon_templated(tray_icon);
            #[cfg(not(target_os = "macos"))]
            let builder = builder.icon(tray_icon);

            builder
                .tooltip("Távola — AI Agent Round Table")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app_handle, event| match event.id.as_ref() {
                    "show" => show_main_window(app_handle),
                    "open_browser" => {
                        let _ = app_handle
                            .opener()
                            .open_url(daemon_url(port), None::<&str>);
                    }
                    "restart_daemon" => {
                        let cloned = app_handle.clone();
                        std::thread::spawn(move || restart_daemon(&cloned));
                    }
                    "check_updates" => {
                        let cloned = app_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            check_for_updates(cloned, true).await;
                        });
                    }
                    "quit" => {
                        let state = app_handle.state::<DaemonState>();
                        stop_managed_daemon(&state);
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // Silently check for updates shortly after startup (notifies if a new version is out).
            let startup_handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(5));
                tauri::async_runtime::spawn(async move {
                    check_for_updates(startup_handle, false).await;
                });
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Távola desktop application");

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows,
            ..
        } => {
            if !has_visible_windows {
                show_main_window(app_handle);
            }
        }
        RunEvent::Exit => {
            let state = app_handle.state::<DaemonState>();
            stop_managed_daemon(&state);
        }
        _ => {}
    });
}
