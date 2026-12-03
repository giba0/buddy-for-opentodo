use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    str::FromStr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

use reqwest::Url;
#[cfg(target_os = "macos")]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{
    ipc::CapabilityBuilder,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
#[cfg(target_os = "macos")]
use tauri_nspanel::{
    CollectionBehavior, ManagerExt as PanelManagerExt, PanelLevel, StyleMask,
    WebviewWindowExt as PanelWindowExt,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

#[cfg(target_os = "macos")]
tauri_nspanel::tauri_panel! {
    panel!(QuickCapturePanel {
        config: {
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

const MAIN_WINDOW: &str = "server-main";
const CAPTURE_WINDOW: &str = "capture";
const SERVER_ORIGIN_FILE: &str = "server-origin.txt";
const CAPTURE_SHORTCUT_FILE: &str = "quick-capture-shortcut.txt";
const SHOW_MAIN_SHORTCUT_FILE: &str = "show-main-window-shortcut.txt";
const CAPTURE_ACTIVATION_SCRIPT: &str =
    "window.dispatchEvent(new Event('opentodo-desktop-activate-capture'));";

const NOTIFICATION_BRIDGE_SCRIPT: &str = r#"
(() => {
  if (window.__openTodoNativeNotificationBridge) return;
  window.__openTodoNativeNotificationBridge = true;

  const existingShell = window.opentodoShell;
  const existingCapabilities = Array.isArray(existingShell?.capabilities)
    ? existingShell.capabilities
    : [];
  const nativeNotification = async (json) => {
    let payload;
    try {
      payload = JSON.parse(json);
    } catch {
      return false;
    }
    if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string') return false;
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') {
      console.error('The native OpenTodo notification command is unavailable.');
      return false;
    }
    try {
      await invoke('show_native_notification', { title: payload.title, body: payload.body });
      return true;
    } catch (error) {
      console.error('Could not forward the OpenTodo reminder to a system notification.', error);
      return false;
    }
  };
  window.opentodoShell = {
    ...existingShell,
    bridge: 1,
    platform: 'desktop',
    app: '__APP_VERSION__',
    capabilities: [...new Set([...existingCapabilities, 'native-notifications'])],
    nativeNotification,
  };

  const seen = new Set();
  let initialized = false;
  const sendNativeNotification = async (title, body) => {
    const bridge = window.opentodoShell?.nativeNotification;
    if (typeof bridge !== 'function') return false;
    return (await bridge(JSON.stringify({ title, body }))) === true;
  };
  const notifyServerNotification = async (kind) => {
    const body = kind === 'assigned'
      ? 'A task was assigned to you.'
      : 'You have a new OpenTodo notification.';
    await sendNativeNotification('OpenTodo', body);
  };

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    try {
      const request = args[0] instanceof Request
        ? args[0]
        : new Request(args[0], args[1]);
      const url = new URL(request.url, window.location.href);
      if (request.method.toUpperCase() !== 'GET'
        || url.pathname !== '/api/v1/notifications'
        || !response.ok) return response;

      const payload = await response.clone().json();
      const notifications = Array.isArray(payload.notifications) ? payload.notifications : [];
      if (!initialized) {
        for (const notification of notifications) {
          if (typeof notification.id === 'string') seen.add(notification.id);
        }
        initialized = true;
        return response;
      }

      for (const notification of notifications) {
        if (typeof notification.id !== 'string'
          || notification.readAt != null
          || seen.has(notification.id)) continue;
        seen.add(notification.id);
        await notifyServerNotification(notification.kind);
      }
      while (seen.size > 500) seen.delete(seen.values().next().value);
    } catch {
      // Notification forwarding must never change the upstream request result.
    }
    return response;
  };
})();
"#;

fn notification_bridge_script() -> String {
    NOTIFICATION_BRIDGE_SCRIPT.replace("__APP_VERSION__", env!("CARGO_PKG_VERSION"))
}

pub struct DesktopState {
    server_origin: Mutex<Option<Url>>,
    local_web_origin: Mutex<Option<Url>>,
    local_web_server_origin: Mutex<Option<Url>>,
    local_web_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    capture_ready: AtomicBool,
    capture_requested: AtomicBool,
    #[cfg(target_os = "macos")]
    capture_panel_configured: AtomicBool,
    capture_shortcut: Mutex<Option<String>>,
    show_main_shortcut: Mutex<Option<String>>,
    capture_menu_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            server_origin: Mutex::new(None),
            local_web_origin: Mutex::new(None),
            local_web_server_origin: Mutex::new(None),
            local_web_task: Mutex::new(None),
            capture_ready: AtomicBool::new(false),
            capture_requested: AtomicBool::new(false),
            #[cfg(target_os = "macos")]
            capture_panel_configured: AtomicBool::new(false),
            capture_shortcut: Mutex::new(None),
            show_main_shortcut: Mutex::new(None),
            capture_menu_item: Mutex::new(None),
        }
    }
}

#[tauri::command]
pub fn get_capture_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    if window.label() != "desktop-settings" {
        return Err("Shortcut settings are available only in the desktop settings window.".into());
    }
    current_capture_shortcut_text(&state)
}

#[tauri::command]
pub fn capture_window_ready(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Capture readiness can be reported only by the capture window.".into());
    }
    state.capture_ready.store(true, Ordering::Release);
    if state.capture_requested.load(Ordering::Acquire) {
        show_capture_panel_window(&app, &window)?;
    }
    Ok(())
}

#[tauri::command]
pub fn show_main_window_from_capture(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("The main window can be opened from the capture window only.".into());
    }
    show_main_window(&app);
    Ok(())
}

#[tauri::command]
pub fn open_task_in_main(
    app: AppHandle,
    window: WebviewWindow,
    task_id: String,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("A task can be opened from the capture window only.".into());
    }
    let origin = current_local_web_origin(&app.state::<DesktopState>())?;
    let task_id = task_id.trim();
    if task_id.is_empty() || task_id.len() > 256 || task_id.chars().any(char::is_control) {
        return Err("The task identifier is invalid.".into());
    }
    let mut url = origin.clone();
    url.path_segments_mut()
        .map_err(|_| "Could not prepare the OpenTodo task address")?
        .pop_if_empty()
        .push("task")
        .push(task_id);

    if let Some(main) = app.get_webview_window(MAIN_WINDOW) {
        main.navigate(url)
            .and_then(|_| main.show())
            .and_then(|_| main.unminimize())
            .and_then(|_| main.set_focus())
            .map_err(|_| "Could not open the task in OpenTodo")?;
    } else {
        let main = build_local_window(&app, MAIN_WINDOW, url, &origin, false)?;
        main.show()
            .and_then(|_| main.set_focus())
            .map_err(|_| "Could not open the task in OpenTodo")?;
    }
    Ok(())
}

#[tauri::command]
pub fn show_native_notification(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    body: String,
) -> Result<(), String> {
    if window.label() != MAIN_WINDOW {
        return Err("Native notifications are available only in the main OpenTodo window.".into());
    }

    let title: String = title.trim().chars().take(256).collect();
    let body: String = body.trim().chars().take(1024).collect();
    let title = if title.is_empty() {
        "OpenTodo reminder".to_string()
    } else {
        title
    };
    let body = if body.is_empty() {
        "An OpenTodo reminder is due.".to_string()
    } else {
        body
    };

    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| {
            eprintln!("Could not show a native OpenTodo notification: {error}");
            "Could not show a native OpenTodo notification.".to_string()
        })
}

#[tauri::command]
pub fn set_capture_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    if window.label() != "desktop-settings" {
        return Err("Shortcut settings are available only in the desktop settings window.".into());
    }

    replace_shortcut(
        &app,
        &state.capture_shortcut,
        &state.show_main_shortcut,
        CAPTURE_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_show_main_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    if window.label() != "desktop-settings" {
        return Err("Shortcut settings are available only in the desktop settings window.".into());
    }
    current_shortcut_text(&state.show_main_shortcut)
}

#[tauri::command]
pub fn set_show_main_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    if window.label() != "desktop-settings" {
        return Err("Shortcut settings are available only in the desktop settings window.".into());
    }
    replace_shortcut(
        &app,
        &state.show_main_shortcut,
        &state.capture_shortcut,
        SHOW_MAIN_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub async fn connect_server(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    url: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Server configuration is available only in the local setup window.".into());
    }

    let origin = normalize_server_origin(&url)?;
    let local_origin = ensure_local_web(&app, &state, origin.clone()).await?;
    save_server_origin(&app, &origin)?;
    set_server_origin(&state, origin.clone())?;

    open_main_window(&app, &local_origin)?;
    prepare_capture_window(&app, &local_origin)?;
    window
        .destroy()
        .map_err(|_| "Could not close the setup window".to_string())
}

pub fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let state = app.state::<DesktopState>();
    let stored_shortcut = read_capture_shortcut(app.handle())
        .and_then(|value| {
            Shortcut::from_str(&value)
                .ok()
                .map(|shortcut| shortcut.to_string())
        })
        .unwrap_or_else(default_capture_shortcut_text);
    let show_main_shortcut = read_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE)
        .and_then(|value| {
            Shortcut::from_str(&value)
                .ok()
                .map(|shortcut| shortcut.to_string())
        })
        .unwrap_or_else(default_show_main_shortcut_text);
    *state
        .capture_shortcut
        .lock()
        .map_err(|_| std::io::Error::other("Could not initialize shortcut settings"))? =
        Some(stored_shortcut.clone());
    *state
        .show_main_shortcut
        .lock()
        .map_err(|_| std::io::Error::other("Could not initialize window shortcut settings"))? =
        Some(show_main_shortcut.clone());
    if read_capture_shortcut(app.handle()).as_deref() != Some(stored_shortcut.as_str()) {
        save_capture_shortcut(app.handle(), &stored_shortcut)?;
    }
    if read_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE).as_deref()
        != Some(show_main_shortcut.as_str())
    {
        save_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE, &show_main_shortcut)?;
    }

    if let Some(origin) = read_server_origin(app.handle()) {
        set_server_origin(&state, origin.clone()).map_err(std::io::Error::other)?;
        let app_handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let state = app_handle.state::<DesktopState>();
            match ensure_local_web(&app_handle, &state, origin).await {
                Ok(local_origin) => {
                    if let Err(error) = open_main_window(&app_handle, &local_origin) {
                        eprintln!("Could not open the OpenTodo window: {error}");
                        return;
                    }
                    if let Err(error) = prepare_capture_window(&app_handle, &local_origin) {
                        eprintln!("Could not prepare quick capture: {error}");
                    }
                    if let Some(setup_window) = app_handle.get_webview_window("main") {
                        let _ = setup_window.destroy();
                    }
                }
                Err(error) => {
                    eprintln!("Could not start the local OpenTodo interface: {error}");
                    if let Some(setup_window) = app_handle.get_webview_window("main") {
                        let _ = setup_window.show();
                        let _ = setup_window.set_focus();
                    }
                }
            }
        });
    } else if let Some(setup_window) = app.get_webview_window("main") {
        let _ = setup_window.show();
        let _ = setup_window.set_focus();
    }

    let capture_item = MenuItem::with_id(
        app,
        "quick-capture",
        "Add Task",
        true,
        Some(stored_shortcut.as_str()),
    )?;
    *state
        .capture_menu_item
        .lock()
        .map_err(|_| std::io::Error::other("Could not initialize the tray shortcut label"))? =
        Some(capture_item.clone());
    let before_navigation = PredefinedMenuItem::separator(app)?;
    let before_settings = PredefinedMenuItem::separator(app)?;
    let before_quit = PredefinedMenuItem::separator(app)?;
    let show_item = MenuItem::with_id(app, "show-main", "Show OpenTodo", true, None::<&str>)?;
    let inbox_item = MenuItem::with_id(app, "view-inbox", "Inbox", true, None::<&str>)?;
    let today_item = MenuItem::with_id(app, "view-today", "Today", true, None::<&str>)?;
    let upcoming_item = MenuItem::with_id(app, "view-upcoming", "Upcoming", true, None::<&str>)?;
    let calendar_item = MenuItem::with_id(app, "view-calendar", "Calendar", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(
        app,
        "desktop-settings",
        "Keyboard Shortcut Settings…",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &capture_item,
            &before_navigation,
            &show_item,
            &inbox_item,
            &today_item,
            &upcoming_item,
            &calendar_item,
            &before_settings,
            &settings_item,
            &before_quit,
            &quit_item,
        ],
    )?;

    let tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("OpenTodo Desktop (Unofficial)")
        .menu(&menu);

    #[cfg(target_os = "macos")]
    let tray = tray
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                if let Err(error) = tray.show_menu() {
                    eprintln!("Could not open the OpenTodo tray menu: {error}");
                }
            }
        });

    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray-icon.png"
    ))?);

    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(
        app.default_window_icon()
            .ok_or("The application tray icon is missing")?
            .clone(),
    );

    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "show-main" => show_main_window(app),
        "quick-capture" => show_capture_window(app),
        "view-inbox" => navigate_main_to(app, ""),
        "view-today" => navigate_main_to(app, "today"),
        "view-upcoming" => navigate_main_to(app, "upcoming"),
        "view-calendar" => navigate_main_to(app, "calendar"),
        "desktop-settings" => open_desktop_settings(app),
        "quit" => app.exit(0),
        _ => {}
    })
    .build(app)?;

    let shortcut = Shortcut::from_str(&stored_shortcut)?;
    let show_main_shortcut = Shortcut::from_str(&show_main_shortcut)?;
    app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                let state = app.state::<DesktopState>();
                if app
                    .get_webview_window("desktop-settings")
                    .is_some_and(|window| window.is_focused().unwrap_or(false))
                {
                    return;
                }
                let registered_shortcut = current_capture_shortcut(&state);
                if event.state() == ShortcutState::Pressed {
                    if registered_shortcut.as_ref() == Some(shortcut) {
                        show_capture_window(app);
                    } else if current_show_main_shortcut(&state).as_ref() == Some(shortcut) {
                        show_main_window(app);
                    }
                }
            })
            .build(),
    )?;
    if let Err(error) = app.global_shortcut().register(shortcut) {
        eprintln!("Could not register the quick-capture shortcut: {error}");
    }
    if let Err(error) = app.global_shortcut().register(show_main_shortcut) {
        eprintln!("Could not register the show-OpenTodo shortcut: {error}");
    }

    Ok(())
}

fn show_main_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_local_web_origin(&state) else {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        return;
    };

    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    } else if let Err(error) = open_main_window(app, &origin) {
        eprintln!("Could not open the OpenTodo window: {error}");
    }
}

fn navigate_main_to(app: &AppHandle, route: &str) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_local_web_origin(&state) else {
        show_main_window(app);
        return;
    };
    let Ok(url) = origin.join(route) else {
        return;
    };

    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.navigate(url);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    } else if open_main_window(app, &origin).is_ok() {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            let _ = window.navigate(url);
            let _ = window.set_focus();
        }
    }
}

fn open_desktop_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("desktop-settings") {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }

    let window = WebviewWindowBuilder::new(
        app,
        "desktop-settings",
        WebviewUrl::App("index.html".into()),
    )
    .title("OpenTodo Desktop Settings")
    .inner_size(840.0, 500.0)
    .min_inner_size(840.0, 500.0)
    .resizable(false)
    .initialization_script("window.__OPEN_TODO_DESKTOP_SETTINGS__ = true;")
    .build();

    if let Err(error) = window {
        eprintln!("Could not open desktop settings: {error}");
    }
}

fn show_capture_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let origin = match current_local_web_origin(&state) {
        Ok(origin) => origin,
        Err(_) => {
            let server_is_configured = state
                .server_origin
                .lock()
                .ok()
                .is_some_and(|origin| origin.is_some());
            if server_is_configured {
                // Startup is still preparing the loopback frontend. Keep the
                // request pending so readiness reveals only the capture window.
                state.capture_requested.store(true, Ordering::Release);
                return;
            }
            show_main_window(app);
            return;
        }
    };

    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        state.capture_requested.store(true, Ordering::Release);
        if state.capture_ready.load(Ordering::Acquire) {
            if let Err(error) = show_capture_panel_window(app, &window) {
                eprintln!("Could not show quick capture: {error}");
                return;
            }
        }
        return;
    }

    state.capture_ready.store(false, Ordering::Release);
    state.capture_requested.store(true, Ordering::Release);
    if let Err(error) = build_local_window(app, CAPTURE_WINDOW, capture_url(&origin), &origin, true)
    {
        eprintln!("Could not open quick capture: {error}");
    }
}

fn open_main_window(app: &AppHandle, origin: &Url) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        window
            .navigate(origin.clone())
            .and_then(|_| window.show())
            .and_then(|_| window.unminimize())
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not focus the OpenTodo window")?;
        return Ok(());
    }

    let window = build_local_window(app, MAIN_WINDOW, origin.clone(), origin, false)?;
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|_| "Could not focus the OpenTodo window".to_string())
}

fn prepare_capture_window(app: &AppHandle, origin: &Url) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        let state = app.state::<DesktopState>();
        state.capture_ready.store(false, Ordering::Release);
        window
            .navigate(capture_url(origin))
            .map_err(|_| "Could not prepare quick capture")?;
        return Ok(());
    }
    let state = app.state::<DesktopState>();
    state.capture_ready.store(false, Ordering::Release);
    build_local_window(app, CAPTURE_WINDOW, capture_url(origin), origin, true)?;
    Ok(())
}

fn build_local_window(
    app: &AppHandle,
    label: &str,
    url: Url,
    origin: &Url,
    capture: bool,
) -> Result<WebviewWindow, String> {
    let allowed_origin = origin.origin();
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title(if capture { "Quick Capture" } else { "OpenTodo" })
        .on_navigation(move |next| {
            if next.origin() == allowed_origin {
                return true;
            }
            open_external_url(next);
            false
        })
        .on_new_window(|next, _features| {
            open_external_url(&next);
            tauri::webview::NewWindowResponse::Deny
        });

    if !capture {
        builder = builder.initialization_script(notification_bridge_script());
    }

    if capture {
        builder = builder
            .inner_size(760.0, 300.0)
            .min_inner_size(680.0, 300.0)
            .max_inner_size(920.0, 620.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .center();
    } else {
        builder = builder
            .inner_size(1360.0, 900.0)
            .min_inner_size(900.0, 600.0);
    }

    let window = builder
        .build()
        .map_err(|_| "Could not create an OpenTodo window")?;
    if capture {
        configure_capture_panel(app, &window)?;
    } else {
        #[cfg(target_os = "windows")]
        install_windows_web_notification_handler(&window)?;
    }
    Ok(window)
}

#[cfg(target_os = "windows")]
fn install_windows_web_notification_handler(window: &WebviewWindow) -> Result<(), String> {
    use webview2_com::{
        CoTaskMemPWSTR, Microsoft::Web::WebView2::Win32::ICoreWebView2_24,
        NotificationReceivedEventHandler,
    };
    use windows::core::Interface;

    let app = window.app_handle().clone();
    let registration_result = std::sync::Arc::new(Mutex::new(None));
    let result_for_callback = std::sync::Arc::clone(&registration_result);
    window
        .with_webview(move |webview| {
            let result = unsafe {
                let core = webview.controller().CoreWebView2();
                core.and_then(|core| core.cast::<ICoreWebView2_24>())
                    .and_then(|core| {
                        let app = app.clone();
                        let handler = NotificationReceivedEventHandler::create(Box::new(
                            move |_webview, args| {
                                if let Some(args) = args {
                                    let notification = args.Notification()?;
                                    let mut title = Default::default();
                                    let mut body = Default::default();
                                    notification.Title(&mut title)?;
                                    notification.Body(&mut body)?;
                                    let title = CoTaskMemPWSTR::from(title).to_string();
                                    let body = CoTaskMemPWSTR::from(body).to_string();

                                    let native = app
                                        .notification()
                                        .builder()
                                        .title(if title.trim().is_empty() {
                                            "OpenTodo reminder".to_string()
                                        } else {
                                            title
                                        })
                                        .body(body);
                                    if let Err(error) = native.show() {
                                        eprintln!(
                                            "Could not forward a WebView2 notification natively: {error}"
                                        );
                                        return Ok(());
                                    }

                                    // Mark the WebView notification as handled only after the native
                                    // notification payload has been accepted by Tauri.
                                    args.SetHandled(true)?;
                                }
                                Ok(())
                            },
                        ));
                        let mut token = 0;
                        core.add_NotificationReceived(&handler, &mut token)
                    })
            }
            .map_err(|error| format!("Could not install the WebView2 notification interceptor: {error}"));
            *result_for_callback.lock().unwrap() = Some(result);
        })
        .map_err(|error| format!("Could not access the Windows webview: {error}"))?;

    let result = registration_result
        .lock()
        .unwrap()
        .take()
        .unwrap_or_else(|| Err("The WebView2 notification interceptor did not initialize".into()));
    result
}

fn configure_capture_panel(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let dispatcher = app.clone();
        let app = app.clone();
        let window = window.clone();
        dispatcher
            .run_on_main_thread(move || {
                if let Err(error) = configure_capture_panel_on_main_thread(&window) {
                    eprintln!("Could not configure the native quick-capture panel: {error}");
                    return;
                }
                app.state::<DesktopState>()
                    .capture_panel_configured
                    .store(true, Ordering::Release);
                reveal_capture_panel_if_requested(&app, &window);
            })
            .map_err(|_| {
                "Could not schedule native quick-capture configuration on the main thread"
            })?;
    }

    #[cfg(not(target_os = "macos"))]
    let _ = (app, window);

    Ok(())
}

#[cfg(target_os = "macos")]
fn configure_capture_panel_on_main_thread(window: &WebviewWindow) -> Result<(), String> {
    let _main_thread = tauri_nspanel::objc2_foundation::MainThreadMarker::new()
        .ok_or("Native quick-capture panel configuration requires the main thread")?;
    let panel = window
        .to_panel::<QuickCapturePanel>()
        .map_err(|_| "Could not create the native quick-capture panel")?;
    panel
        .set_style_mask(StyleMask::empty().borderless().nonactivating_panel().into())
        .map_err(|_| "Could not configure the native quick-capture panel")?;
    // Keep the native window clear; the composer itself paints its own solid surface.
    panel.set_transparent(true);
    // The composer has its own shadow. A native panel shadow would outline the full
    // transparent window and make the capture look like a large rectangular sheet.
    panel.set_has_shadow(false);
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .can_join_all_spaces()
            .full_screen_auxiliary()
            .into(),
    );
    panel.set_level(PanelLevel::Floating.value());
    panel.set_floating_panel(true);
    panel.set_hides_on_deactivate(false);
    Ok(())
}

fn show_capture_panel_window(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let dispatcher = app.clone();
        let app = app.clone();
        let window = window.clone();
        dispatcher
            .run_on_main_thread(move || reveal_capture_panel_if_requested(&app, &window))
            .map_err(|_| "Could not schedule quick capture on the main thread")?;
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        app.state::<DesktopState>()
            .capture_requested
            .store(false, Ordering::Release);
        window
            .show()
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show and focus quick capture".to_string())?;
        window
            .eval(CAPTURE_ACTIVATION_SCRIPT)
            .map_err(|_| "Could not focus quick capture".to_string())
    }
}

#[cfg(target_os = "macos")]
fn reveal_capture_panel_if_requested(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<DesktopState>();
    if tauri_nspanel::objc2_foundation::MainThreadMarker::new().is_none() {
        eprintln!("Native quick capture can only be shown from the main thread");
        return;
    }
    if !state.capture_ready.load(Ordering::Acquire)
        || !state.capture_panel_configured.load(Ordering::Acquire)
        || !state.capture_requested.swap(false, Ordering::AcqRel)
    {
        return;
    }

    let panel = match app.get_webview_panel(CAPTURE_WINDOW) {
        Ok(panel) => panel,
        Err(_) => {
            state.capture_requested.store(true, Ordering::Release);
            eprintln!("The native quick-capture panel is not ready");
            return;
        }
    };
    panel.show_and_make_key();
    if let Err(error) = window.eval(CAPTURE_ACTIVATION_SCRIPT) {
        eprintln!("Could not focus quick capture: {error}");
    }
}

fn open_external_url(url: &Url) {
    if matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
    {
        if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
            eprintln!("Could not open an external link: {error}");
        }
    }
}

fn capture_url(origin: &Url) -> Url {
    let mut url = origin.clone();
    url.query_pairs_mut().append_pair("desktopCapture", "1");
    url
}

async fn ensure_local_web(
    app: &AppHandle,
    state: &DesktopState,
    server_origin: Url,
) -> Result<Url, String> {
    let current_server = state
        .local_web_server_origin
        .lock()
        .map_err(|_| "Could not read the active OpenTodo server")?
        .clone();
    if current_server.as_ref() == Some(&server_origin) {
        if let Some(origin) = state
            .local_web_origin
            .lock()
            .map_err(|_| "Could not read the local OpenTodo address")?
            .clone()
        {
            return Ok(origin);
        }
    }

    if let Some(task) = state
        .local_web_task
        .lock()
        .map_err(|_| "Could not update the local OpenTodo connection")?
        .take()
    {
        task.abort();
    }
    for label in [MAIN_WINDOW, CAPTURE_WINDOW] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.destroy();
        }
    }
    state.capture_ready.store(false, Ordering::Release);
    state.capture_requested.store(false, Ordering::Release);
    #[cfg(target_os = "macos")]
    state
        .capture_panel_configured
        .store(false, Ordering::Release);

    let instance = crate::local_web::start(app, server_origin.clone()).await?;
    let local_origin = instance.origin.clone();
    let remote_origin = local_origin.origin().ascii_serialization();
    let capability_id = local_origin.port().unwrap_or_default();
    let main_capability = CapabilityBuilder::new(format!("opentodo-main-web-{capability_id}"))
        .local(false)
        .remote(remote_origin.clone())
        .window(MAIN_WINDOW)
        .permission("allow-native-notifications");
    if let Err(error) = app.add_capability(main_capability) {
        instance.task.abort();
        return Err(format!(
            "Could not authorize the bundled OpenTodo interface: {error}"
        ));
    }
    let capture_capability =
        CapabilityBuilder::new(format!("opentodo-capture-web-{capability_id}"))
            .local(false)
            .remote(remote_origin)
            .window(CAPTURE_WINDOW)
            .permission("allow-capture-window-commands")
            .permission("core:window:allow-hide");
    if let Err(error) = app.add_capability(capture_capability) {
        instance.task.abort();
        return Err(format!(
            "Could not authorize the bundled OpenTodo interface: {error}"
        ));
    }

    *state
        .local_web_origin
        .lock()
        .map_err(|_| "Could not save the local OpenTodo address")? = Some(local_origin.clone());
    *state
        .local_web_server_origin
        .lock()
        .map_err(|_| "Could not save the configured OpenTodo server")? = Some(server_origin);
    *state
        .local_web_task
        .lock()
        .map_err(|_| "Could not keep the local OpenTodo connection running")? = Some(instance.task);
    Ok(local_origin)
}

fn current_local_web_origin(state: &DesktopState) -> Result<Url, String> {
    state
        .local_web_origin
        .lock()
        .map_err(|_| "Could not read the local OpenTodo address")?
        .clone()
        .ok_or_else(|| "Configure an OpenTodo server first.".into())
}

fn normalize_server_origin(input: &str) -> Result<Url, String> {
    let mut url = Url::parse(input.trim()).map_err(|_| "Enter a valid server URL.")?;
    if url.scheme() != "https" {
        return Err("The server URL must use HTTPS.".into());
    }
    if url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("The server URL must contain a host and no embedded credentials.".into());
    }
    if (url.path() != "/" && !url.path().is_empty())
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Enter the server origin only, without a path, query, or fragment.".into());
    }
    url.set_path("/");
    Ok(url)
}

fn server_origin_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not locate application settings storage")?;
    fs::create_dir_all(&directory).map_err(|_| "Could not prepare application settings storage")?;
    Ok(directory.join(SERVER_ORIGIN_FILE))
}

fn shortcut_path(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not locate application settings storage")?;
    fs::create_dir_all(&directory).map_err(|_| "Could not prepare application settings storage")?;
    Ok(directory.join(file_name))
}

fn save_capture_shortcut(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    save_shortcut(app, CAPTURE_SHORTCUT_FILE, shortcut)
}

fn save_shortcut(app: &AppHandle, file_name: &str, shortcut: &str) -> Result<(), String> {
    let path = shortcut_path(app, file_name)?;
    let temporary_path = path.with_extension("tmp");
    let mut file = File::create(&temporary_path).map_err(|_| "Could not save the shortcut")?;
    file.write_all(shortcut.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| "Could not save the shortcut")?;
    fs::rename(temporary_path, path).map_err(|_| "Could not save the shortcut".into())
}

fn read_capture_shortcut(app: &AppHandle) -> Option<String> {
    read_shortcut(app, CAPTURE_SHORTCUT_FILE)
}

fn read_shortcut(app: &AppHandle, file_name: &str) -> Option<String> {
    let path = shortcut_path(app, file_name).ok()?;
    let value = fs::read_to_string(path).ok()?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn save_server_origin(app: &AppHandle, origin: &Url) -> Result<(), String> {
    let path = server_origin_path(app)?;
    let temporary_path = path.with_extension("tmp");
    let mut file =
        File::create(&temporary_path).map_err(|_| "Could not save the server address")?;
    file.write_all(origin.as_str().as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| "Could not save the server address")?;
    fs::rename(temporary_path, path).map_err(|_| "Could not save the server address".into())
}

fn read_server_origin(app: &AppHandle) -> Option<Url> {
    let path = server_origin_path(app).ok()?;
    let saved = fs::read_to_string(path).ok()?;
    normalize_server_origin(&saved).ok()
}

fn set_server_origin(state: &DesktopState, origin: Url) -> Result<(), String> {
    *state
        .server_origin
        .lock()
        .map_err(|_| "Could not update the configured server")? = Some(origin);
    Ok(())
}

fn current_capture_shortcut_text(state: &DesktopState) -> Result<String, String> {
    current_shortcut_text(&state.capture_shortcut)
}

fn current_shortcut_text(shortcut: &Mutex<Option<String>>) -> Result<String, String> {
    shortcut
        .lock()
        .map_err(|_| "Could not read the saved shortcut")?
        .clone()
        .ok_or_else(|| "No shortcut is configured.".into())
}

fn current_capture_shortcut(state: &DesktopState) -> Option<Shortcut> {
    let value = state.capture_shortcut.lock().ok()?.clone()?;
    Shortcut::from_str(&value).ok()
}

fn current_show_main_shortcut(state: &DesktopState) -> Option<Shortcut> {
    let value = state.show_main_shortcut.lock().ok()?.clone()?;
    Shortcut::from_str(&value).ok()
}

fn default_capture_shortcut_text() -> String {
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);

    shortcut.to_string()
}

fn default_show_main_shortcut_text() -> String {
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::ALT), Code::KeyO);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyO);

    shortcut.to_string()
}

fn replace_shortcut(
    app: &AppHandle,
    current: &Mutex<Option<String>>,
    other: &Mutex<Option<String>>,
    file_name: &str,
    shortcut: &str,
) -> Result<String, String> {
    let parsed = Shortcut::from_str(shortcut)
        .map_err(|_| "Choose a supported key combination with a modifier.")?;
    let required_modifiers = Modifiers::SUPER | Modifiers::CONTROL | Modifiers::ALT;
    if !parsed.mods.intersects(required_modifiers) {
        return Err("Use at least one of Command, Control, or Option with a key.".into());
    }

    let normalized = parsed.to_string();
    let previous_text = current_shortcut_text(current)?;
    let previous = Shortcut::from_str(&previous_text)
        .map_err(|_| "The saved shortcut is invalid. Choose a new shortcut.")?;
    if parsed == previous {
        return Ok(normalized);
    }

    if current_shortcut_text(other)
        .ok()
        .and_then(|value| Shortcut::from_str(&value).ok())
        == Some(parsed)
    {
        return Err("This shortcut is already assigned to another OpenTodo action.".into());
    }

    let shortcuts = app.global_shortcut();
    let previous_was_registered = shortcuts.is_registered(previous);
    replace_shortcut_registration(
        previous,
        parsed,
        previous_was_registered,
        |shortcut| {
            shortcuts
                .unregister(shortcut)
                .map_err(|error| format!("Could not unregister the previous shortcut: {error}"))
        },
        |shortcut| {
            shortcuts.register(shortcut).map_err(|_| {
                "That shortcut is already in use or unavailable. Choose another.".into()
            })
        },
        || save_shortcut(app, file_name, &normalized),
    )?;

    *current
        .lock()
        .map_err(|_| "Could not update the saved shortcut")? = Some(normalized.clone());
    if file_name == CAPTURE_SHORTCUT_FILE {
        let state = app.state::<DesktopState>();
        let item = state
            .capture_menu_item
            .lock()
            .ok()
            .and_then(|item| item.clone());
        if let Some(item) = item {
            if let Err(error) = item.set_accelerator(Some(&normalized)) {
                eprintln!("Could not update the Quick Add tray accelerator: {error}");
            }
        }
    }
    Ok(normalized)
}

fn replace_shortcut_registration(
    previous: Shortcut,
    replacement: Shortcut,
    previous_was_registered: bool,
    mut unregister: impl FnMut(Shortcut) -> Result<(), String>,
    mut register: impl FnMut(Shortcut) -> Result<(), String>,
    persist: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if previous_was_registered {
        unregister(previous)?;
    }

    if let Err(error) = register(replacement) {
        if previous_was_registered {
            if let Err(rollback_error) = register(previous) {
                return Err(format!(
                    "{error} The previous shortcut could not be restored: {rollback_error}"
                ));
            }
        }
        return Err(error);
    }

    if let Err(error) = persist() {
        let unregister_error = unregister(replacement).err();
        let restore_error = previous_was_registered
            .then(|| register(previous).err())
            .flatten();
        if let Some(rollback_error) = unregister_error.or(restore_error) {
            return Err(format!(
                "{error} The previous shortcut could not be fully restored: {rollback_error}"
            ));
        }
        return Err(error);
    }

    Ok(())
}

#[cfg(test)]
mod capture_window_tests {
    use std::{cell::RefCell, collections::HashSet};

    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

    use super::{capture_url, replace_shortcut_registration, Url};

    #[test]
    fn capture_window_uses_the_bundled_local_origin() {
        let origin = Url::parse("http://127.0.0.1:41234/").unwrap();
        let expected = capture_url(&origin);

        assert_eq!(expected.origin(), origin.origin());
        assert_eq!(expected.path(), "/");
        assert_eq!(expected.query(), Some("desktopCapture=1"));
    }

    #[test]
    fn shortcut_can_be_replaced_repeatedly() {
        let shortcuts = [
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyA),
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyB),
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyC),
        ];
        let registered = RefCell::new(HashSet::from([shortcuts[0]]));

        for pair in shortcuts.windows(2) {
            let previous_was_registered = registered.borrow().contains(&pair[0]);
            replace_shortcut_registration(
                pair[0],
                pair[1],
                previous_was_registered,
                |shortcut| {
                    registered.borrow_mut().remove(&shortcut);
                    Ok(())
                },
                |shortcut| {
                    if !registered.borrow_mut().insert(shortcut) {
                        return Err("already registered".into());
                    }
                    Ok(())
                },
                || Ok(()),
            )
            .unwrap();
        }

        assert_eq!(*registered.borrow(), HashSet::from([shortcuts[2]]));
    }

    #[test]
    fn failed_replacement_restores_the_previous_shortcut() {
        let previous = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyA);
        let replacement = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyB);
        let registered = RefCell::new(HashSet::from([previous]));

        let result = replace_shortcut_registration(
            previous,
            replacement,
            true,
            |shortcut| {
                registered.borrow_mut().remove(&shortcut);
                Ok(())
            },
            |shortcut| {
                if shortcut == replacement {
                    return Err("shortcut unavailable".into());
                }
                registered.borrow_mut().insert(shortcut);
                Ok(())
            },
            || Ok(()),
        );

        assert_eq!(result, Err("shortcut unavailable".into()));
        assert_eq!(*registered.borrow(), HashSet::from([previous]));
    }

    #[test]
    fn failed_persistence_rolls_back_the_registered_shortcut() {
        let previous = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyA);
        let replacement = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyB);
        let registered = RefCell::new(HashSet::from([previous]));

        let result = replace_shortcut_registration(
            previous,
            replacement,
            true,
            |shortcut| {
                registered.borrow_mut().remove(&shortcut);
                Ok(())
            },
            |shortcut| {
                if !registered.borrow_mut().insert(shortcut) {
                    return Err("already registered".into());
                }
                Ok(())
            },
            || Err("could not persist".into()),
        );

        assert_eq!(result, Err("could not persist".into()));
        assert_eq!(*registered.borrow(), HashSet::from([previous]));
    }
}
