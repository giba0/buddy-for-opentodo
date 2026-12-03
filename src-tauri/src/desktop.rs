use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    str::FromStr,
    sync::Mutex,
};

use reqwest::Url;
#[cfg(target_os = "macos")]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{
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
#[cfg(target_os = "windows")]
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

  const seen = new Set();
  const recentReminders = new Map();
  let initialized = false;
  const sendNativeNotification = async (title, body) => {
    const notifications = window.__TAURI__?.notification;
    if (typeof notifications?.sendNotification !== 'function') return false;
    try {
      if (typeof notifications.isPermissionGranted === 'function'
        && !(await notifications.isPermissionGranted())) return false;
      await notifications.sendNotification({ title, body });
      return true;
    } catch {
      return false;
    }
  };
  const nativeNotification = async (kind) => {
    const body = kind === 'assigned'
      ? 'A task was assigned to you.'
      : 'You have a new OpenTodo notification.';
    await sendNativeNotification('OpenTodo', body);
  };

  const nativeReminder = async (node) => {
    // The upstream client already sends hidden-window reminders through its native notification path.
    if (document.visibilityState !== 'visible') return;
    if (!(node instanceof Element) || node.getAttribute('role') !== 'alertdialog') return;
    if (!node.querySelector('[data-reminder-first]')) return;
    if (node.dataset.opentodoNativeReminder === 'true'
      || node.dataset.opentodoNativeReminderPending === 'true') return;

    const task = node.querySelector(':scope > div:first-child > button');
    const title = task?.querySelector('p')?.textContent?.trim() || 'OpenTodo reminder';
    const body = task?.querySelectorAll('p')[1]?.textContent?.trim() || 'A reminder is due.';
    const key = `${title}\n${body}`;
    const now = Date.now();
    const lastShown = recentReminders.get(key) || 0;
    if (now - lastShown < 60_000) {
      node.dataset.opentodoNativeReminder = 'true';
      node.hidden = true;
      return;
    }
    node.dataset.opentodoNativeReminderPending = 'true';
    if (!(await sendNativeNotification(title, body))) {
      delete node.dataset.opentodoNativeReminderPending;
      return;
    }

    recentReminders.set(key, now);
    while (recentReminders.size > 100) recentReminders.delete(recentReminders.keys().next().value);
    delete node.dataset.opentodoNativeReminderPending;
    node.dataset.opentodoNativeReminder = 'true';
    node.hidden = true;
    node.setAttribute('aria-hidden', 'true');
    node.querySelectorAll('button, [tabindex]').forEach((element) => element.setAttribute('tabindex', '-1'));
  };

  const observeReminders = (target) => {
    if (!(target instanceof Element)) return;
    const alert = target.closest('[role="alertdialog"]');
    if (alert) nativeReminder(alert);
    if (target.matches('[role="alertdialog"]')) nativeReminder(target);
    target.querySelectorAll('[role="alertdialog"]').forEach(nativeReminder);
  };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        observeReminders(record.target);
        continue;
      }
      observeReminders(record.target);
      for (const node of record.addedNodes) observeReminders(node);
    }
  }).observe(document, {
    attributes: true,
    attributeFilter: ['data-reminder-first', 'role'],
    childList: true,
    subtree: true,
  });
  document.querySelectorAll('[role="alertdialog"]').forEach((node) => void nativeReminder(node));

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
        await nativeNotification(notification.kind);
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
  if (url.pathname.replace(/\/+$/, '') !== '/settings/account' || url.searchParams.get('desktopCapture') !== '1') return;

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
      color-scheme: light dark;
    }
    html[data-opentodo-desktop-capture] [data-opentodo-capture-hidden="true"] {
      visibility: hidden !important;
      pointer-events: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  let quickAddWasOpen = false;
  let opening = false;
  let captureShown = false;
  const quickAddDialog = () => document.querySelector('[data-testid="command-palette"] [data-bar-add]');
  const hideCaptureWindow = () => {
    captureShown = false;
    const api = window.__TAURI__?.window;
    if (api?.getCurrentWindow) void api.getCurrentWindow().hide().catch(() => undefined);
  };
  const revealCaptureWindow = () => {
    if (captureShown) return;
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') return;
    captureShown = true;
    void invoke('show_capture_panel').catch(() => { captureShown = false; });
  };
  const isolateQuickAdd = (dialog) => {
    let branch = dialog;
    while (branch.parentElement) {
      const parent = branch.parentElement;
      for (const sibling of parent.children) {
        if (sibling !== branch && !sibling.contains(dialog)) {
          sibling.setAttribute('data-opentodo-capture-hidden', 'true');
        }
      }
      if (parent === document.body) break;
      branch = parent;
    }
    let ancestor = dialog.parentElement;
    while (ancestor && ancestor !== document.body) {
      ancestor.style.setProperty('background', 'transparent', 'important');
      ancestor.style.setProperty('box-shadow', 'none', 'important');
      ancestor = ancestor.parentElement;
    }
  };
  const openQuickAdd = () => {
    if (opening || quickAddDialog()) return;
    const button = document.querySelector('[data-add-task-button]');
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    opening = true;
    button.click();
    requestAnimationFrame(() => {
      opening = false;
      const field = quickAddDialog()?.querySelector('textarea');
      if (field instanceof HTMLTextAreaElement) {
        quickAddWasOpen = true;
        field.focus();
      }
    });
  };
  const activateCapture = () => {
    const field = quickAddDialog()?.querySelector('textarea');
    if (field instanceof HTMLTextAreaElement) {
      quickAddWasOpen = true;
      field.focus();
      revealCaptureWindow();
      return;
    }
    openQuickAdd();
  };
  const observeQuickAdd = () => {
    const field = quickAddDialog()?.querySelector('textarea');
    if (field instanceof HTMLTextAreaElement) {
      const dialog = field.closest('[data-testid="command-palette"]');
      if (dialog) isolateQuickAdd(dialog);
      if (!quickAddWasOpen) field.focus();
      quickAddWasOpen = true;
      revealCaptureWindow();
      return;
    }
    if (quickAddWasOpen && !opening) {
      quickAddWasOpen = false;
      hideCaptureWindow();
      return;
    }
    openQuickAdd();
  };
  new MutationObserver(observeQuickAdd).observe(document, { childList: true, subtree: true });
  window.addEventListener('opentodo-desktop-activate-capture', activateCapture);
  window.addEventListener('focus', () => requestAnimationFrame(activateCapture));
  window.addEventListener('blur', () => { captureShown = false; });
  document.addEventListener('DOMContentLoaded', observeQuickAdd, { once: true });
  observeQuickAdd();
})();
"#;

pub struct DesktopState {
    server_origin: Mutex<Option<Url>>,
    capture_shortcut: Mutex<Option<String>>,
    show_main_shortcut: Mutex<Option<String>>,
    capture_menu_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            server_origin: Mutex::new(None),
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
pub fn show_capture_panel(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("The capture panel can be shown only by its own window.".into());
    }
    show_capture_panel_window(&app, &window)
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
        open_main_window(app.handle(), &origin).map_err(std::io::Error::other)?;
        if let Some(setup_window) = app.get_webview_window("main") {
            let _ = setup_window.destroy();
        }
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

fn navigate_main_to(app: &AppHandle, route: &str) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_server_origin(&state) else {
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

#[derive(Debug, PartialEq, Eq)]
enum CaptureWindowAction {
    Navigate(Url),
    ActivateInWebview,
}

fn existing_capture_window_action(current: &Url, expected: &Url) -> CaptureWindowAction {
    if current == expected {
        CaptureWindowAction::ActivateInWebview
    } else {
        CaptureWindowAction::Navigate(expected.clone())
    }
}

fn show_capture_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    let Ok(origin) = current_server_origin(&state) else {
        show_main_window(app);
        return;
    };

    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        let expected_url = capture_url(&origin);
        let action = window
            .url()
            .map(|current| existing_capture_window_action(&current, &expected_url))
            .unwrap_or_else(|_| CaptureWindowAction::Navigate(expected_url.clone()));
        match action {
            CaptureWindowAction::Navigate(url) => {
                if let Err(error) = window.navigate(url) {
                    eprintln!("Could not reload quick capture: {error}");
                }
            }
            CaptureWindowAction::ActivateInWebview => {
                if let Err(error) = window.eval(CAPTURE_ACTIVATION_SCRIPT) {
                    eprintln!("Could not activate quick capture: {error}");
                    if let Err(navigate_error) = window.navigate(expected_url) {
                        eprintln!("Could not reload quick capture: {navigate_error}");
                    }
                }
            }
        }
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

    let window = build_remote_window(app, MAIN_WINDOW, origin.clone(), origin, false)?;
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|_| "Could not focus the OpenTodo window".to_string())
}

fn build_remote_window(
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

    if capture {
        builder = builder.initialization_script(QUICK_CAPTURE_SCRIPT);
    } else {
        builder = builder.initialization_script(NOTIFICATION_BRIDGE_SCRIPT);
    }

    if capture {
        builder = builder
            .inner_size(1100.0, 720.0)
            .min_inner_size(1100.0, 720.0)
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
        configure_capture_panel(&window)?;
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

fn configure_capture_panel(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let panel = window
            .to_panel::<QuickCapturePanel>()
            .map_err(|_| "Could not create the native quick-capture panel")?;
        panel
            .set_style_mask(StyleMask::empty().borderless().nonactivating_panel().into())
            .map_err(|_| "Could not configure the native quick-capture panel")?;
        panel.set_collection_behavior(
            CollectionBehavior::new()
                .can_join_all_spaces()
                .full_screen_auxiliary()
                .into(),
        );
        panel.set_level(PanelLevel::Floating.value());
        panel.set_floating_panel(true);
        panel.set_hides_on_deactivate(false);
    }

    #[cfg(not(target_os = "macos"))]
    let _ = window;

    Ok(())
}

fn show_capture_panel_window(_app: &AppHandle, _window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let panel = _app
            .get_webview_panel(CAPTURE_WINDOW)
            .map_err(|_| "The native quick-capture panel is not ready")?;
        panel.show_and_make_key();
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        _window
            .show()
            .and_then(|_| _window.set_focus())
            .map_err(|_| "Could not show and focus quick capture".to_string())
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
    let mut url = origin
        .join("settings/account")
        .expect("A validated origin accepts the account settings route");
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

    use super::{
        capture_url, existing_capture_window_action, replace_shortcut_registration,
        CaptureWindowAction, Url,
    };

    #[test]
    fn reloads_capture_page_when_quick_add_marker_is_missing() {
        let origin = Url::parse("https://todo.example.test/").unwrap();
        let expected = capture_url(&origin);
        let current = origin.join("settings/account").unwrap();

        assert_eq!(
            existing_capture_window_action(&current, &expected),
            CaptureWindowAction::Navigate(expected)
        );
    }

    #[test]
    fn activates_quick_add_only_when_capture_page_is_loaded() {
        let origin = Url::parse("https://todo.example.test/").unwrap();
        let expected = capture_url(&origin);

        assert_eq!(
            existing_capture_window_action(&expected, &expected),
            CaptureWindowAction::ActivateInWebview
        );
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
