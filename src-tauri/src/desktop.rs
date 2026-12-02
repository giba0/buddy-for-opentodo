use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    sync::Mutex,
};

use reqwest::Url;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

const MAIN_WINDOW: &str = "server-main";
const CAPTURE_WINDOW: &str = "capture";
const SERVER_ORIGIN_FILE: &str = "server-origin.txt";

const NOTIFICATION_BRIDGE_SCRIPT: &str = r#"
(() => {
  if (window.__openTodoNativeNotificationBridge) return;
  window.__openTodoNativeNotificationBridge = true;

  const seen = new Set();
  const recentReminders = new Map();
  let initialized = false;
  const sendNativeNotification = (title, body) => {
    if (typeof window.Notification !== 'function') return false;
    new window.Notification(title, { body });
    return true;
  };
  const nativeNotification = (kind) => {
    const body = kind === 'assigned'
      ? 'A task was assigned to you.'
      : 'You have a new OpenTodo notification.';
    sendNativeNotification('OpenTodo', body);
  };

  const nativeReminder = (node) => {
    // The upstream client and service worker already use the native Web Notification shim while hidden.
    if (document.visibilityState !== 'visible') return;
    if (!(node instanceof Element) || node.getAttribute('role') !== 'alertdialog') return;
    if (!node.querySelector('[data-reminder-first]')) return;
    const label = node.getAttribute('aria-label') || '';
    const now = Date.now();
    const lastShown = recentReminders.get(label) || 0;
    if (now - lastShown < 60_000) return;
    if (!sendNativeNotification('OpenTodo reminder', 'A reminder is due.')) return;
    recentReminders.set(label, now);
    while (recentReminders.size > 100) recentReminders.delete(recentReminders.keys().next().value);
  };

  const observeReminders = (root) => {
    if (!(root instanceof Element)) return;
    nativeReminder(root);
    root.querySelectorAll('[role="alertdialog"]').forEach(nativeReminder);
  };
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) observeReminders(node);
    }
  }).observe(document, { childList: true, subtree: true });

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
        nativeNotification(notification.kind);
      }
      while (seen.size > 500) seen.delete(seen.values().next().value);
    } catch {
      // Notification forwarding must never change the upstream request result.
    }
    return response;
  };
})();
"#;

const QUICK_CAPTURE_SCRIPT: &str = r#"
(() => {
  const url = new URL(window.location.href);
  if (url.pathname.replace(/\/+$/, '') !== '/share' || url.searchParams.get('desktopCapture') !== '1') return;

  const hideAfterLeavingCapture = () => {
    if (window.location.pathname.replace(/\/+$/, '') === '/share') return;
    const api = window.__TAURI__?.window;
    if (!api?.getCurrentWindow) return;
    void api.getCurrentWindow().hide().catch(() => undefined);
  };
  for (const method of ['pushState', 'replaceState']) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args) => {
      const result = original(...args);
      queueMicrotask(hideAfterLeavingCapture);
      return result;
    };
  }
  window.addEventListener('popstate', hideAfterLeavingCapture);

  document.documentElement.dataset.opentodoDesktopCapture = 'true';
  const style = document.createElement('style');
  style.textContent = `
    html[data-opentodo-desktop-capture],
    html[data-opentodo-desktop-capture] body,
    html[data-opentodo-desktop-capture] #root {
      width: 100% !important;
      height: 100% !important;
      min-height: 100% !important;
      margin: 0 !important;
      overflow: hidden !important;
      background: transparent !important;
    }
    html[data-opentodo-desktop-capture] #root { position: relative; }
    html[data-opentodo-desktop-capture] #root::before {
      position: fixed;
      z-index: 0;
      inset: 0;
      background: rgb(18 24 38 / 14%);
      backdrop-filter: blur(9px);
      content: '';
    }
    html[data-opentodo-desktop-capture] #root > div[class*="min-h-full"][class*="justify-center"] {
      position: relative;
      z-index: 1;
      display: flex !important;
      width: 100% !important;
      height: 100% !important;
      min-height: 100% !important;
      align-items: center !important;
      padding: 18px !important;
      background: transparent !important;
    }
    html[data-opentodo-desktop-capture] #root > div[class*="min-h-full"] > div[class*="max-w-lg"] {
      width: 100% !important;
      max-width: 860px !important;
      max-height: calc(100% - 12px) !important;
      overflow-y: auto !important;
      padding: 22px 24px 18px !important;
      border: 1px solid rgb(255 255 255 / 54%) !important;
      border-radius: 18px !important;
      background: color-mix(in srgb, var(--ot-surface, #fff) 91%, transparent) !important;
      box-shadow: 0 28px 90px rgb(15 23 42 / 30%), 0 2px 8px rgb(15 23 42 / 12%) !important;
      -webkit-backdrop-filter: blur(28px) saturate(1.35);
      backdrop-filter: blur(28px) saturate(1.35);
    }
    html[data-opentodo-desktop-capture] #root > div[class*="min-h-full"] > div[class*="max-w-lg"] > div:first-child,
    html[data-opentodo-desktop-capture] #root > div[class*="min-h-full"] > div[class*="max-w-lg"] > p.mb-3 {
      display: none !important;
    }
    html[data-opentodo-desktop-capture] #share-capture { margin: 0 !important; }
    html[data-opentodo-desktop-capture] #share-capture > div:first-child {
      min-height: 58px !important;
      align-items: center !important;
      padding: 8px 11px !important;
      border: 1px solid var(--ot-border, #d6dae2) !important;
      border-radius: 12px !important;
      background: color-mix(in srgb, var(--ot-surface, #fff) 78%, transparent) !important;
    }
    html[data-opentodo-desktop-capture] #share-capture textarea.quick-add-field {
      min-height: 42px !important;
      padding-top: 10px !important;
      padding-bottom: 10px !important;
      font-size: 19px !important;
    }
    html[data-opentodo-desktop-capture] #share-capture + label {
      display: block !important;
      margin-top: 12px !important;
    }
    html[data-opentodo-desktop-capture] #share-capture + label > span {
      margin-bottom: 4px !important;
      font-size: 12px !important;
    }
    html[data-opentodo-desktop-capture] #share-capture + label textarea {
      min-height: 52px !important;
      height: 52px !important;
      padding: 9px 11px !important;
      border-radius: 10px !important;
      resize: vertical;
    }
    html[data-opentodo-desktop-capture] #share-capture + label + div { display: none !important; }
    html[data-opentodo-desktop-capture] #share-capture ~ div.mt-4 { margin-top: 13px !important; }
    html[data-opentodo-desktop-capture] #share-capture ~ div.mt-4 button {
      min-height: 38px !important;
      padding-right: 17px !important;
      padding-left: 17px !important;
      border-radius: 9px !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
})();
"#;

#[derive(Default)]
pub struct DesktopState {
    server_origin: Mutex<Option<Url>>,
}

#[tauri::command]
pub fn connect_server(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    url: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Server configuration is available only in the local setup window.".into());
    }

    let origin = normalize_server_origin(&url)?;
    save_server_origin(&app, &origin)?;
    set_server_origin(&state, origin.clone())?;

    open_main_window(&app, &origin)?;
    window
        .close()
        .map_err(|_| "Could not close the setup window".to_string())
}

pub fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let state = app.state::<DesktopState>();
    if let Some(origin) = read_server_origin(app.handle()) {
        set_server_origin(&state, origin.clone()).map_err(std::io::Error::other)?;
        open_main_window(app.handle(), &origin).map_err(std::io::Error::other)?;
        if let Some(setup_window) = app.get_webview_window("main") {
            let _ = setup_window.close();
        }
    }

    let show_item = MenuItem::with_id(app, "show-main", "Show OpenTodo", true, None::<&str>)?;
    let capture_item = MenuItem::with_id(app, "quick-capture", "Add Task", true, None::<&str>)?;
    let notifications_item = MenuItem::with_id(
        app,
        "test-native-notifications",
        "Test Native Notifications",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &capture_item,
            &show_item,
            &notifications_item,
            &separator,
            &quit_item,
        ],
    )?;

    TrayIconBuilder::new()
        .icon_templated(
            app.default_window_icon()
                .ok_or("The application tray icon is missing")?
                .clone(),
        )
        .tooltip("OpenTodo Desktop (Unofficial)")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show-main" => show_main_window(app),
            "quick-capture" => show_capture_window(app),
            "test-native-notifications" => show_native_notification_test(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    let shortcut = capture_shortcut();
    app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                if shortcut == &capture_shortcut() && event.state() == ShortcutState::Pressed {
                    show_capture_window(app);
                }
            })
            .build(),
    )?;
    if let Err(error) = app.global_shortcut().register(shortcut) {
        eprintln!("Could not register the default quick-capture shortcut: {error}");
    }

    Ok(())
}

fn show_main_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_server_origin(&state) else {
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

fn show_capture_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_server_origin(&state) else {
        show_main_window(app);
        return;
    };

    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        let url = capture_url(&origin);
        if window
            .url()
            .map(|current| current.path().trim_end_matches('/') != "/share")
            .unwrap_or(true)
        {
            let _ = window.navigate(url);
        }
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }

    if let Err(error) =
        build_remote_window(app, CAPTURE_WINDOW, capture_url(&origin), &origin, true)
    {
        eprintln!("Could not open quick capture: {error}");
    }
}

fn open_main_window(app: &AppHandle, origin: &Url) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        window
            .show()
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not focus the OpenTodo window")?;
        return Ok(());
    }

    build_remote_window(app, MAIN_WINDOW, origin.clone(), origin, false)
}

fn build_remote_window(
    app: &AppHandle,
    label: &str,
    url: Url,
    origin: &Url,
    capture: bool,
) -> Result<(), String> {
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

    if capture {
        builder = builder.initialization_script(QUICK_CAPTURE_SCRIPT);
    } else {
        builder = builder.initialization_script(NOTIFICATION_BRIDGE_SCRIPT);
    }

    if capture {
        builder = builder
            .inner_size(900.0, 360.0)
            .min_inner_size(760.0, 320.0)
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
        window
            .show()
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show the quick-capture window")?;
    }
    Ok(())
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

fn show_native_notification_test(app: &AppHandle) {
    if let Err(error) = app
        .notification()
        .builder()
        .title("OpenTodo Desktop")
        .body("Native notifications are ready.")
        .show()
    {
        eprintln!("Could not show a native notification: {error}");
    }
}

fn capture_url(origin: &Url) -> Url {
    let mut url = origin
        .join("share")
        .expect("A validated origin accepts the capture route");
    url.query_pairs_mut().append_pair("desktopCapture", "1");
    url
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

fn current_server_origin(state: &DesktopState) -> Result<Url, String> {
    state
        .server_origin
        .lock()
        .map_err(|_| "Could not read the configured server")?
        .clone()
        .ok_or_else(|| "Configure an OpenTodo server first.".into())
}

fn set_server_origin(state: &DesktopState, origin: Url) -> Result<(), String> {
    *state
        .server_origin
        .lock()
        .map_err(|_| "Could not update the configured server")? = Some(origin);
    Ok(())
}

fn capture_shortcut() -> Shortcut {
    #[cfg(target_os = "macos")]
    let modifiers = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifiers = Modifiers::CONTROL | Modifiers::SHIFT;

    Shortcut::new(Some(modifiers), Code::Space)
}
