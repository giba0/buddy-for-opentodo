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

use crate::{reminders, search, timer, tray_panel, tray_tasks};
use opentodo_core::ServerOrigin;
use reqwest::Url;
#[cfg(not(target_os = "linux"))]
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

const SETUP_WINDOW: &str = "main";
const SETTINGS_WINDOW: &str = "desktop-settings";
const CAPTURE_WINDOW: &str = "capture";
const CAPTURE_WIDTH: f64 = 760.0;
// Tall enough for the note editor. The window never resizes; the card animates inside
// it and the unused area stays transparent.
const CAPTURE_HEIGHT: f64 = 520.0;
const SERVER_ORIGIN_FILE: &str = "server-origin.txt";
const CAPTURE_SHORTCUT_FILE: &str = "quick-capture-shortcut.txt";
const SHOW_MAIN_SHORTCUT_FILE: &str = "show-main-window-shortcut.txt";
const SEARCH_COMPLETED_FILE: &str = "search-completed.txt";
const CAPTURE_ACTIVATION_SCRIPT: &str =
    "window.dispatchEvent(new Event('opentodo-desktop-activate-capture'));";

pub struct DesktopState {
    server_origin: Mutex<Option<Url>>,
    capture_ready: AtomicBool,
    capture_requested: AtomicBool,
    // Either keeps Quick Add open when it loses focus: the user's pin or a system dialog.
    capture_pinned: AtomicBool,
    capture_dialog: AtomicBool,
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
            capture_ready: AtomicBool::new(false),
            capture_requested: AtomicBool::new(false),
            capture_pinned: AtomicBool::new(false),
            capture_dialog: AtomicBool::new(false),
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
    ensure_settings_window(&window)?;
    current_shortcut_text(&state.capture_shortcut)
}

#[tauri::command]
pub fn set_capture_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    ensure_settings_window(&window)?;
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
    ensure_settings_window(&window)?;
    current_shortcut_text(&state.show_main_shortcut)
}

#[tauri::command]
pub fn set_show_main_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    ensure_settings_window(&window)?;
    replace_shortcut(
        &app,
        &state.show_main_shortcut,
        &state.capture_shortcut,
        SHOW_MAIN_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_saved_server_url(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    ensure_connection_window(&window)?;
    Ok(read_server_origin(&app).map(|origin| origin.to_string()))
}

#[tauri::command]
pub fn open_account_setup(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if !matches!(window.label(), SETTINGS_WINDOW | CAPTURE_WINDOW) {
        return Err("Account setup can be opened only from desktop settings or Quick Add.".into());
    }
    show_setup_window(&app);
    Ok(())
}

#[tauri::command]
pub fn open_configured_pwa(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<(), String> {
    if !matches!(
        window.label(),
        CAPTURE_WINDOW | SETTINGS_WINDOW | SETUP_WINDOW
    ) {
        return Err("OpenTodo can be opened only from a desktop window.".into());
    }
    open_pwa_home(&state)
}

#[tauri::command]
pub fn open_task_in_pwa(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    task_id: String,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("A task can be opened from Quick Add only.".into());
    }
    if task_id.is_empty()
        || task_id.len() > 256
        || !task_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("The task identifier is invalid.".into());
    }
    let mut url = current_server_origin(&state)?;
    url.query_pairs_mut().append_pair("task", &task_id);
    open_external_url(&url)
}

#[tauri::command]
pub fn open_note_in_pwa(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    note_id: String,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("A note can be opened from Quick Add only.".into());
    }
    if note_id.is_empty()
        || note_id.len() > 256
        || !note_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("The note identifier is invalid.".into());
    }
    let mut url = current_server_origin(&state)?;
    url.set_path(&format!("/notes/{note_id}"));
    open_external_url(&url)
}

#[tauri::command]
pub fn capture_window_ready(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Capture readiness can be reported only by Quick Add.".into());
    }
    state.capture_ready.store(true, Ordering::Release);
    if state.capture_requested.load(Ordering::Acquire) {
        show_capture_panel_window(&app, &window)?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_capture_pinned(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    pinned: bool,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Only Quick Add can keep its window open.".into());
    }
    state.capture_pinned.store(pinned, Ordering::Release);
    Ok(())
}

#[tauri::command]
pub fn set_capture_dialog(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    open: bool,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Only Quick Add can keep its window open.".into());
    }
    state.capture_dialog.store(open, Ordering::Release);
    Ok(())
}

pub fn capture_is_pinned(app: &AppHandle) -> bool {
    let state = app.state::<DesktopState>();
    state.capture_pinned.load(Ordering::Acquire) || state.capture_dialog.load(Ordering::Acquire)
}

/// Gives keyboard focus back to the visible Quick Add without resetting it.
pub fn focus_capture_window(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        #[cfg(target_os = "macos")]
        if let Ok(panel) = handle.get_webview_panel(CAPTURE_WINDOW) {
            panel.show_and_make_key();
        }
        #[cfg(not(target_os = "macos"))]
        if let Some(window) = handle.get_webview_window(CAPTURE_WINDOW) {
            let _ = window.set_focus();
        }
    });
}

#[tauri::command]
pub fn dismiss_capture_window(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Only Quick Add can dismiss its window.".into());
    }
    state.capture_requested.store(false, Ordering::Release);
    state.capture_pinned.store(false, Ordering::Release);
    state.capture_dialog.store(false, Ordering::Release);
    search::clear(window.app_handle());
    window
        .hide()
        .map_err(|_| "Could not dismiss Quick Add".to_owned())
}

pub fn dismiss_capture_window_from_native(
    app: &AppHandle,
    window: &WebviewWindow,
) -> Result<(), String> {
    if window.label() != CAPTURE_WINDOW {
        return Err("Only Quick Add can be dismissed this way.".into());
    }
    app.state::<DesktopState>()
        .capture_requested
        .store(false, Ordering::Release);
    search::clear(app);
    window
        .hide()
        .map_err(|_| "Could not dismiss Quick Add".to_owned())
}

pub fn set_server_origin(
    app: &AppHandle,
    state: &DesktopState,
    input: &str,
) -> Result<String, String> {
    let origin = ServerOrigin::parse(input).map_err(str::to_owned)?;
    let url = Url::parse(origin.as_str()).map_err(|_| "The server URL is invalid.")?;
    save_server_origin(app, &url)?;
    *state
        .server_origin
        .lock()
        .map_err(|_| "Could not update the configured server")? = Some(url.clone());
    Ok(url.to_string())
}

pub fn complete_account_setup(app: &AppHandle, source_window: &str) {
    if source_window == SETUP_WINDOW {
        if let Some(window) = app.get_webview_window(SETUP_WINDOW) {
            let _ = window.hide();
        }
        if app.get_webview_window(CAPTURE_WINDOW).is_some() {
            show_capture_window(app);
            if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
                let _ = window
                    .eval("window.dispatchEvent(new Event('opentodo-desktop-account-connected'));");
            }
        }
    }
}

pub fn initialize(
    app: &mut tauri::App,
    has_saved_account: bool,
) -> Result<(), Box<dyn std::error::Error>> {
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
    save_shortcut(app.handle(), CAPTURE_SHORTCUT_FILE, &stored_shortcut)?;
    save_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE, &show_main_shortcut)?;

    if !has_saved_account {
        if let Some(setup_window) = app.get_webview_window(SETUP_WINDOW) {
            let _ = setup_window.show();
            let _ = setup_window.set_focus();
        }
    }

    let capture_item = MenuItem::with_id(
        app,
        "quick-capture",
        "Quick Add",
        true,
        Some(stored_shortcut.as_str()),
    )?;
    *state
        .capture_menu_item
        .lock()
        .map_err(|_| std::io::Error::other("Could not initialize the tray shortcut label"))? =
        Some(capture_item.clone());
    let tasks_item = MenuItem::with_id(app, "tray-tasks", "Show Tasks", true, None::<&str>)?;
    let before_open = PredefinedMenuItem::separator(app)?;
    let before_settings = PredefinedMenuItem::separator(app)?;
    let before_quit = PredefinedMenuItem::separator(app)?;
    let open_item = MenuItem::with_id(app, "open-pwa", "Open OpenTodo", true, None::<&str>)?;
    let settings_item =
        MenuItem::with_id(app, "desktop-settings", "Settings…", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit OpenTodo Desktop", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &capture_item,
            &tasks_item,
            &before_open,
            &open_item,
            &before_settings,
            &settings_item,
            &before_quit,
            &quit_item,
        ],
    )?;

    let tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("OpenTodo Companion (Unofficial)")
        .menu(&menu);

    // A left click opens the task panel; the menu stays on the right button.
    // Linux reports no clicks, so the menu opens the panel there.
    #[cfg(not(target_os = "linux"))]
    let tray = tray
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                tray_panel::toggle(tray.app_handle(), rect);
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
        "quick-capture" => show_capture_window(app),
        "open-pwa" => open_pwa_home_from_tray(app),
        "desktop-settings" => open_desktop_settings(app),
        "quit" => app.exit(0),
        "tray-tasks" => tray_panel::show(app),
        _ => {}
    })
    .build(app)?;
    if let Err(error) = tray_panel::create(app.handle()) {
        eprintln!("{error}");
    }
    tray_tasks::start(app.handle());
    timer::start(app.handle());
    reminders::start(app.handle());

    let capture_shortcut = Shortcut::from_str(&stored_shortcut)?;
    let show_main_shortcut = Shortcut::from_str(&show_main_shortcut)?;
    app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                let state = app.state::<DesktopState>();
                if app
                    .get_webview_window(SETTINGS_WINDOW)
                    .is_some_and(|window| window.is_focused().unwrap_or(false))
                {
                    return;
                }
                if event.state() != ShortcutState::Pressed {
                    return;
                }
                if current_capture_shortcut(&state).as_ref() == Some(shortcut) {
                    show_capture_window(app);
                } else if current_show_main_shortcut(&state).as_ref() == Some(shortcut) {
                    open_pwa_home_from_tray(app);
                }
            })
            .build(),
    )?;
    if let Err(error) = app.global_shortcut().register(capture_shortcut) {
        eprintln!("Could not register the Quick Add shortcut: {error}");
    }
    if let Err(error) = app.global_shortcut().register(show_main_shortcut) {
        eprintln!("Could not register the OpenTodo shortcut: {error}");
    }

    Ok(())
}

pub fn show_setup_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETUP_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn show_capture_window(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    state.capture_requested.store(true, Ordering::Release);
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        if state.capture_ready.load(Ordering::Acquire) {
            if let Err(error) = show_capture_panel_window(app, &window) {
                eprintln!("Could not show Quick Add: {error}");
            }
        }
        return;
    }

    state.capture_ready.store(false, Ordering::Release);
    #[cfg(target_os = "macos")]
    state
        .capture_panel_configured
        .store(false, Ordering::Release);

    let result =
        WebviewWindowBuilder::new(app, CAPTURE_WINDOW, WebviewUrl::App("index.html".into()))
            .title("OpenTodo Quick Add")
            .inner_size(CAPTURE_WIDTH, CAPTURE_HEIGHT)
            .min_inner_size(680.0, 220.0)
            .max_inner_size(920.0, 520.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .center()
            .initialization_script("window.__OPEN_TODO_DESKTOP_CAPTURE__ = true;")
            .build();

    match result {
        Ok(window) => {
            if let Err(error) = configure_capture_panel(app, &window) {
                eprintln!("Could not configure Quick Add: {error}");
            }
        }
        Err(error) => {
            state.capture_requested.store(false, Ordering::Release);
            eprintln!("Could not create Quick Add: {error}");
        }
    }
}

pub(crate) fn open_pwa_home_from_tray(app: &AppHandle) {
    let state = app.state::<DesktopState>();
    if let Err(error) = open_pwa_home(&state) {
        eprintln!("Could not open OpenTodo: {error}");
    }
}

fn open_pwa_home(state: &DesktopState) -> Result<(), String> {
    let origin = current_server_origin(state)?;
    open_external_url(&origin)
}

pub(crate) fn open_desktop_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS_WINDOW) {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let window =
        WebviewWindowBuilder::new(app, SETTINGS_WINDOW, WebviewUrl::App("index.html".into()))
            .title("OpenTodo Companion Settings")
            .inner_size(840.0, 720.0)
            .min_inner_size(700.0, 480.0)
            .resizable(true)
            .initialization_script("window.__OPEN_TODO_DESKTOP_SETTINGS__ = true;")
            .build();
    if let Err(error) = window {
        eprintln!("Could not open desktop settings: {error}");
    }
}

fn show_capture_panel_window(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let dispatcher = app.clone();
        let app = app.clone();
        let window = window.clone();
        dispatcher
            .run_on_main_thread(move || {
                let _ = window.center();
                reveal_capture_panel_if_requested(&app, &window);
            })
            .map_err(|_| "Could not schedule Quick Add on the main thread")?;
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        app.state::<DesktopState>()
            .capture_requested
            .store(false, Ordering::Release);
        window
            .center()
            .and_then(|_| window.set_always_on_top(true))
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show and focus Quick Add".to_owned())?;
        window
            .eval(CAPTURE_ACTIVATION_SCRIPT)
            .map_err(|_| "Could not focus Quick Add".to_string())
    }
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
                    eprintln!("Could not configure the native Quick Add panel: {error}");
                    return;
                }
                app.state::<DesktopState>()
                    .capture_panel_configured
                    .store(true, Ordering::Release);
                reveal_capture_panel_if_requested(&app, &window);
            })
            .map_err(|_| "Could not schedule native Quick Add configuration on the main thread")?;
    }

    #[cfg(not(target_os = "macos"))]
    let _ = (app, window);

    Ok(())
}

#[cfg(target_os = "macos")]
fn configure_capture_panel_on_main_thread(window: &WebviewWindow) -> Result<(), String> {
    let _main_thread = tauri_nspanel::objc2_foundation::MainThreadMarker::new()
        .ok_or("Native Quick Add configuration requires the main thread")?;
    let panel = window
        .to_panel::<QuickCapturePanel>()
        .map_err(|_| "Could not create the native Quick Add panel")?;
    panel
        .set_style_mask(StyleMask::empty().borderless().nonactivating_panel().into())
        .map_err(|_| "Could not configure the native Quick Add panel")?;
    panel.set_transparent(true);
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

#[cfg(target_os = "macos")]
fn reveal_capture_panel_if_requested(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<DesktopState>();
    if tauri_nspanel::objc2_foundation::MainThreadMarker::new().is_none() {
        eprintln!("Native Quick Add can only be shown from the main thread");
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
            eprintln!("The native Quick Add panel is not ready");
            return;
        }
    };
    panel.show_and_make_key();
    if let Err(error) = window.eval(CAPTURE_ACTIVATION_SCRIPT) {
        eprintln!("Could not focus Quick Add: {error}");
    }
}

pub(crate) fn capture_shortcut_text(app: &AppHandle) -> String {
    let state = app.state::<DesktopState>();
    current_capture_shortcut(&state)
        .map(|shortcut| shortcut.to_string())
        .unwrap_or_default()
}

/// Turns a window into a panel that floats over other apps without activating
/// this one. Must run on the main thread.
#[cfg(target_os = "macos")]
pub(crate) fn configure_floating_panel(window: &WebviewWindow) -> Result<(), String> {
    configure_capture_panel_on_main_thread(window)
}

/// Shows and focuses such a panel. Must run on the main thread.
pub(crate) fn show_floating_panel(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.get_webview_panel(window.label())
            .map_err(|_| "The panel is not ready")?
            .show_and_make_key();
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        window
            .show()
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show the panel".to_owned())
    }
}

/// Shows a floating window while whatever has the keyboard keeps it. Must run on
/// the main thread.
pub(crate) fn show_without_focus(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.get_webview_panel(window.label())
            .map_err(|_| "The panel is not ready")?
            .show();
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        window
            .show()
            .map_err(|_| "Could not show the window".to_owned())
    }
}

fn open_external_url(url: &Url) -> Result<(), String> {
    if !matches!(url.scheme(), "https" | "http")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Only a valid OpenTodo web address can be opened.".into());
    }
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the OpenTodo web page.".to_owned())
}

fn current_server_origin(state: &DesktopState) -> Result<Url, String> {
    state
        .server_origin
        .lock()
        .map_err(|_| "Could not read the configured OpenTodo server")?
        .clone()
        .ok_or_else(|| "Connect an OpenTodo account before opening the PWA.".into())
}

fn ensure_settings_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == SETTINGS_WINDOW {
        Ok(())
    } else {
        Err("Shortcut settings are available only in the desktop settings window.".into())
    }
}

fn ensure_connection_window(window: &WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), SETUP_WINDOW | SETTINGS_WINDOW) {
        Ok(())
    } else {
        Err("Account settings are available only in a desktop settings window.".into())
    }
}

fn normalize_server_origin(input: &str) -> Result<Url, String> {
    let origin = ServerOrigin::parse(input.trim()).map_err(str::to_owned)?;
    Url::parse(origin.as_str()).map_err(|_| "Enter a valid server URL.".to_owned())
}

fn settings_path(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not locate application settings storage")?;
    fs::create_dir_all(&directory).map_err(|_| "Could not prepare application settings storage")?;
    Ok(directory.join(file_name))
}

fn save_server_origin(app: &AppHandle, origin: &Url) -> Result<(), String> {
    let path = settings_path(app, SERVER_ORIGIN_FILE)?;
    write_atomic(&path, origin.as_str(), "Could not save the server address")
}

fn read_server_origin(app: &AppHandle) -> Option<Url> {
    let path = settings_path(app, SERVER_ORIGIN_FILE).ok()?;
    let value = fs::read_to_string(path).ok()?;
    normalize_server_origin(&value).ok()
}

fn save_shortcut(app: &AppHandle, file_name: &str, shortcut: &str) -> Result<(), String> {
    let path = settings_path(app, file_name)?;
    write_atomic(&path, shortcut, "Could not save the shortcut")
}

/// Completed tasks stay out of search unless the user asks for them.
pub fn shows_completed_in_search(app: &AppHandle) -> bool {
    read_shortcut(app, SEARCH_COMPLETED_FILE).is_some_and(|value| value == "show")
}

#[tauri::command]
pub fn get_search_completed(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    require_settings_window(&window)?;
    Ok(shows_completed_in_search(&app))
}

#[tauri::command]
pub fn set_search_completed(
    app: AppHandle,
    window: WebviewWindow,
    show: bool,
) -> Result<bool, String> {
    require_settings_window(&window)?;
    let path = settings_path(&app, SEARCH_COMPLETED_FILE)?;
    let value = if show { "show" } else { "hide" };
    write_atomic(&path, value, "Could not save the search setting")?;
    Ok(show)
}

pub(crate) fn require_settings_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "desktop-settings" {
        Ok(())
    } else {
        Err("This setting is available only in desktop settings.".into())
    }
}

pub(crate) fn read_setting(app: &AppHandle, file: &str) -> Option<String> {
    read_shortcut(app, file)
}

pub(crate) fn write_setting(app: &AppHandle, file: &str, value: &str) -> Result<(), String> {
    let path = settings_path(app, file)?;
    write_atomic(&path, value, "Could not save the setting")
}

fn write_atomic(path: &PathBuf, value: &str, error: &'static str) -> Result<(), String> {
    let temporary_path = path.with_extension("tmp");
    let mut file = File::create(&temporary_path).map_err(|_| error)?;
    file.write_all(value.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| error)?;
    fs::rename(temporary_path, path).map_err(|_| error.to_owned())
}

fn read_capture_shortcut(app: &AppHandle) -> Option<String> {
    read_shortcut(app, CAPTURE_SHORTCUT_FILE)
}

fn read_shortcut(app: &AppHandle, file_name: &str) -> Option<String> {
    let path = settings_path(app, file_name).ok()?;
    let value = fs::read_to_string(path).ok()?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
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
        let item = app
            .state::<DesktopState>()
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

    use super::replace_shortcut_registration;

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
