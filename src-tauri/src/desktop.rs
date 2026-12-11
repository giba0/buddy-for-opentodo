use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    str::FromStr,
    sync::{
        atomic::{AtomicBool, AtomicU8, Ordering},
        Mutex,
    },
};

use crate::{
    help, installed_app, planner, planner_window, reminders, search, timer, tray_panel, tray_tasks,
    updates,
};
use opentodo_core::ServerOrigin;
use reqwest::Url;
use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "linux"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, LogicalSize, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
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

const CAPTURE_WINDOW: &str = "capture";
const CAPTURE_WIDTH: f64 = 880.0;
// Tall enough for the note editor. The window never resizes; the card animates inside
// it and the unused area stays transparent.
const CAPTURE_HEIGHT: f64 = 520.0;
/// The size of the Planner, settings, and account pages.
const PAGE_LIMIT: (f64, f64) = (1120.0, 760.0);
const SERVER_ORIGIN_FILE: &str = "server-origin.txt";
const CAPTURE_SHORTCUT_FILE: &str = "quick-capture-shortcut.txt";
const SHOW_MAIN_SHORTCUT_FILE: &str = "show-main-window-shortcut.txt";
const NOTE_SHORTCUT_FILE: &str = "quick-note-shortcut.txt";
const DAILY_SHORTCUT_FILE: &str = "daily-note-shortcut.txt";
const SEARCH_COMPLETED_FILE: &str = "search-completed.txt";
const LINK_TARGET_FILE: &str = "open-links-in.txt";
const CAPTURE_ACTIVATION_SCRIPT: &str =
    "window.dispatchEvent(new Event('buddy-for-opentodo-activate-capture'));";

pub struct DesktopState {
    server_origin: Mutex<Option<Url>>,
    capture_ready: AtomicBool,
    capture_requested: AtomicBool,
    /// Which shortcut asked for Quick Add (`MODE_*`); handed to the page with the
    /// activation, in the same script, so that it cannot go stale.
    requested_mode: AtomicU8,
    /// Set when Settings were opened from the Planner's own window: leaving them
    /// goes back to that window, not to Quick Add.
    settings_from_planner: AtomicBool,
    /// What the floating window shows, and what it was asked to show next.
    page: Mutex<Page>,
    anchor: Mutex<Anchor>,
    requested_page: Mutex<Option<Page>>,
    // Either keeps Quick Add open when it loses focus: the user's pin or a system dialog.
    capture_pinned: AtomicBool,
    capture_dialog: AtomicBool,
    #[cfg(target_os = "macos")]
    capture_panel_configured: AtomicBool,
    capture_shortcut: Mutex<Option<String>>,
    show_main_shortcut: Mutex<Option<String>>,
    note_shortcut: Mutex<Option<String>>,
    daily_shortcut: Mutex<Option<String>>,
    capture_menu_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            server_origin: Mutex::new(None),
            capture_ready: AtomicBool::new(false),
            capture_requested: AtomicBool::new(false),
            requested_mode: AtomicU8::new(MODE_NONE),
            settings_from_planner: AtomicBool::new(false),
            page: Mutex::new(Page::Capture),
            anchor: Mutex::new(Anchor::default()),
            requested_page: Mutex::new(None),
            capture_pinned: AtomicBool::new(false),
            capture_dialog: AtomicBool::new(false),
            #[cfg(target_os = "macos")]
            capture_panel_configured: AtomicBool::new(false),
            capture_shortcut: Mutex::new(None),
            show_main_shortcut: Mutex::new(None),
            note_shortcut: Mutex::new(None),
            daily_shortcut: Mutex::new(None),
            capture_menu_item: Mutex::new(None),
        }
    }
}

#[tauri::command]
pub fn get_capture_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    require_capture_window(&window)?;
    current_shortcut_text(&state.capture_shortcut)
}

#[tauri::command]
pub fn set_capture_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    require_capture_window(&window)?;
    replace_shortcut(
        &app,
        &state.capture_shortcut,
        &[
            &state.show_main_shortcut,
            &state.note_shortcut,
            &state.daily_shortcut,
        ],
        CAPTURE_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_daily_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    require_capture_window(&window)?;
    current_shortcut_text(&state.daily_shortcut)
}

#[tauri::command]
pub fn set_daily_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    require_capture_window(&window)?;
    replace_shortcut(
        &app,
        &state.daily_shortcut,
        &[
            &state.capture_shortcut,
            &state.note_shortcut,
            &state.show_main_shortcut,
        ],
        DAILY_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_show_main_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    require_capture_window(&window)?;
    current_shortcut_text(&state.show_main_shortcut)
}

#[tauri::command]
pub fn set_show_main_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    require_capture_window(&window)?;
    replace_shortcut(
        &app,
        &state.show_main_shortcut,
        &[
            &state.capture_shortcut,
            &state.note_shortcut,
            &state.daily_shortcut,
        ],
        SHOW_MAIN_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_note_shortcut(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    require_capture_window(&window)?;
    current_shortcut_text(&state.note_shortcut)
}

#[tauri::command]
pub fn set_note_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    shortcut: String,
) -> Result<String, String> {
    require_capture_window(&window)?;
    replace_shortcut(
        &app,
        &state.note_shortcut,
        &[
            &state.capture_shortcut,
            &state.show_main_shortcut,
            &state.daily_shortcut,
        ],
        NOTE_SHORTCUT_FILE,
        &shortcut,
    )
}

#[tauri::command]
pub fn get_saved_server_url(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    require_capture_window(&window)?;
    Ok(read_server_origin(&app).map(|origin| origin.to_string()))
}

#[tauri::command]
pub async fn open_configured_pwa(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    require_task_window(&window)?;
    let url = current_server_origin(&app.state::<DesktopState>())?;
    open_server_url(app, url).await
}

#[tauri::command]
pub async fn open_task_in_pwa(
    app: AppHandle,
    window: WebviewWindow,
    task_id: String,
) -> Result<(), String> {
    require_task_window(&window)?;
    if task_id.is_empty()
        || task_id.len() > 256
        || !task_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("The task identifier is invalid.".into());
    }
    let mut url = current_server_origin(&app.state::<DesktopState>())?;
    url.query_pairs_mut().append_pair("task", &task_id);
    open_server_url(app, url).await
}

#[tauri::command]
pub async fn open_note_in_pwa(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<(), String> {
    require_task_window(&window)?;
    if note_id.is_empty()
        || note_id.len() > 256
        || !note_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("The note identifier is invalid.".into());
    }
    let mut url = current_server_origin(&app.state::<DesktopState>())?;
    url.set_path(&format!("/notes/{note_id}"));
    open_server_url(app, url).await
}

pub(crate) fn is_day(day: &str) -> bool {
    day.len() == 10 && chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok()
}

/// The web app's page of a day's note, which writes it on the first change.
#[tauri::command]
pub async fn open_daily_note(
    app: AppHandle,
    window: WebviewWindow,
    day: String,
) -> Result<(), String> {
    require_task_window(&window)?;
    if !is_day(&day) {
        return Err("That is not a valid date.".into());
    }
    let mut url = current_server_origin(&app.state::<DesktopState>())?;
    url.set_path(&format!("/notes/day/{day}"));
    open_server_url(app, url).await
}

/// A link written by the user: this server's pages open as OpenTodo does, any
/// other web address in the default browser.
pub(crate) async fn open_link(app: AppHandle, link: &str) -> Result<(), String> {
    let address = if link.starts_with("www.") {
        format!("https://{link}")
    } else {
        link.to_owned()
    };
    let url = Url::parse(&address).map_err(|_| "Only web addresses can be opened.")?;
    require_web_address(&url).map_err(|_| "Only web addresses can be opened.")?;
    let server = current_server_origin(&app.state::<DesktopState>())?;
    if url.origin() == server.origin() {
        open_server_url(app, url).await
    } else {
        open_external_url(&url)
    }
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
    if window.label() == planner_window::LABEL {
        return Ok(());
    }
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
    if window.label() == planner_window::LABEL {
        return Ok(());
    }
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
    state.settings_from_planner.store(false, Ordering::Release);
    search::clear(window.app_handle());
    release_planner(window.app_handle());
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
    release_planner(app);
    window
        .hide()
        .map_err(|_| "Could not dismiss Quick Add".to_owned())
}

fn release_planner(app: &AppHandle) {
    if !planner_window::exists(app) {
        planner::release(app);
    }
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

/// Forgets the server after signing out.
pub fn clear_server_origin(app: &AppHandle, state: &DesktopState) -> Result<(), String> {
    *state
        .server_origin
        .lock()
        .map_err(|_| "Could not update the configured server")? = None;
    match fs::remove_file(settings_path(app, SERVER_ORIGIN_FILE)?) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Could not remove the saved server address".into()),
    }
}

pub fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let state = app.state::<DesktopState>();
    let [stored_shortcut, show_main_shortcut, note_shortcut, daily_shortcut] = settle_shortcuts([
        read_capture_shortcut(app.handle()),
        read_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE),
        read_shortcut(app.handle(), NOTE_SHORTCUT_FILE),
        read_shortcut(app.handle(), DAILY_SHORTCUT_FILE),
    ]);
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
    *state
        .note_shortcut
        .lock()
        .map_err(|_| std::io::Error::other("Could not initialize note shortcut settings"))? =
        Some(note_shortcut.clone());
    *state.daily_shortcut.lock().map_err(|_| {
        std::io::Error::other("Could not initialize daily note shortcut settings")
    })? = Some(daily_shortcut.clone());
    save_shortcut(app.handle(), DAILY_SHORTCUT_FILE, &daily_shortcut)?;
    save_shortcut(app.handle(), NOTE_SHORTCUT_FILE, &note_shortcut)?;
    save_shortcut(app.handle(), CAPTURE_SHORTCUT_FILE, &stored_shortcut)?;
    save_shortcut(app.handle(), SHOW_MAIN_SHORTCUT_FILE, &show_main_shortcut)?;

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
    let planner_item = MenuItem::with_id(app, "planner", "Open Planner", true, None::<&str>)?;
    let before_open = PredefinedMenuItem::separator(app)?;
    let before_settings = PredefinedMenuItem::separator(app)?;
    let before_quit = PredefinedMenuItem::separator(app)?;
    let open_item = MenuItem::with_id(app, "open-pwa", "Open OpenTodo", true, None::<&str>)?;
    let settings_item =
        MenuItem::with_id(app, "desktop-settings", "Settings…", true, None::<&str>)?;
    let report_item = MenuItem::with_id(
        app,
        "report-problem",
        "Report a Problem…",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Buddy", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &capture_item,
            &tasks_item,
            &planner_item,
            &before_open,
            &open_item,
            &before_settings,
            &settings_item,
            &report_item,
            &before_quit,
            &quit_item,
        ],
    )?;

    let tray = TrayIconBuilder::with_id("main-tray")
        .tooltip("Buddy for OpenTodo (Unofficial)")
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
        "desktop-settings" => show_page(app, Page::Settings),
        "quit" => planner_window::quit(app),
        "report-problem" => {
            if let Err(error) = help::open(help::Topic::Problem) {
                eprintln!("{error}");
            }
        }
        "tray-tasks" => tray_panel::show(app),
        "planner" => show_page(app, Page::Planner),
        updates::MENU_ID => {
            if let Err(error) = updates::open_release_page(app) {
                eprintln!("{error}");
            }
        }
        _ => {}
    })
    .build(app)?;
    if let Err(error) = tray_panel::create(app.handle()) {
        eprintln!("{error}");
    }
    tray_tasks::start(app.handle());
    timer::start(app.handle());
    reminders::start(app.handle());
    updates::start(app.handle(), menu.clone());

    let capture_shortcut = Shortcut::from_str(&stored_shortcut)?;
    let show_main_shortcut = Shortcut::from_str(&show_main_shortcut)?;
    let note_shortcut = Shortcut::from_str(&note_shortcut)?;
    let daily_shortcut = Shortcut::from_str(&daily_shortcut)?;
    app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                let state = app.state::<DesktopState>();
                // Settings in front receive the keys, so that a shortcut can be recorded.
                if current_page(&state) == Page::Settings
                    && app
                        .get_webview_window(CAPTURE_WINDOW)
                        .is_some_and(|window| window.is_focused().unwrap_or(false))
                {
                    return;
                }
                if event.state() != ShortcutState::Pressed {
                    return;
                }
                if current_capture_shortcut(&state).as_ref() == Some(shortcut) {
                    show_capture_for(app, MODE_TASK);
                } else if current_note_shortcut(&state).as_ref() == Some(shortcut) {
                    show_capture_for(app, MODE_NOTE);
                } else if current_daily_shortcut(&state).as_ref() == Some(shortcut) {
                    show_capture_for(app, MODE_DAILY);
                } else if current_show_main_shortcut(&state).as_ref() == Some(shortcut) {
                    open_pwa_home_from_tray(app);
                }
            })
            .build(),
    )?;
    if let Err(error) = app.global_shortcut().register(capture_shortcut) {
        eprintln!("Could not register the Quick Add shortcut: {error}");
    }
    if let Err(error) = app.global_shortcut().register(daily_shortcut) {
        eprintln!("Could not register the daily note shortcut: {error}");
    }
    if let Err(error) = app.global_shortcut().register(note_shortcut) {
        eprintln!("Could not register the note shortcut: {error}");
    }
    if let Err(error) = app.global_shortcut().register(show_main_shortcut) {
        eprintln!("Could not register the OpenTodo shortcut: {error}");
    }

    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Page {
    Capture,
    Planner,
    Settings,
    Account,
}

impl Page {
    fn size(self) -> (f64, f64) {
        match self {
            Page::Capture => (CAPTURE_WIDTH, CAPTURE_HEIGHT),
            // One size for every page, so that moving between them keeps the window still.
            Page::Planner | Page::Settings | Page::Account => PAGE_LIMIT,
        }
    }
}

fn current_page(state: &DesktopState) -> Page {
    state.page.lock().map_or(Page::Capture, |page| *page)
}

/// Marks the Settings just shown as opened from the Planner's window.
pub(crate) fn settings_came_from_planner(app: &AppHandle) {
    app.state::<DesktopState>()
        .settings_from_planner
        .store(true, Ordering::Release);
}

/// Leaving Settings that were opened from the Planner's window brings that
/// window forward. False when they were opened any other way.
#[tauri::command]
pub async fn return_to_planner_window(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<bool, String> {
    require_capture_window(&window)?;
    if !app
        .state::<DesktopState>()
        .settings_from_planner
        .swap(false, Ordering::AcqRel)
    {
        return Ok(false);
    }
    planner_window::open(&app, None)?;
    Ok(true)
}

/// Opens the floating window on one of its pages.
pub(crate) fn show_page(app: &AppHandle, page: Page) {
    app.state::<DesktopState>()
        .settings_from_planner
        .store(false, Ordering::Release);
    if page == Page::Planner && planner_window::preferred(app) {
        // Off the event handler: creating a window there can deadlock on Windows.
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = planner_window::open(&app, None) {
                eprintln!("{error}");
            }
        });
        return;
    }
    if let Ok(mut requested) = app.state::<DesktopState>().requested_page.lock() {
        *requested = Some(page);
    }
    show_capture_window(app);
}

/// Where the floating window sits: the spot the user chose by dragging it, and
/// the one it was last given, to tell the two apart. Both are the horizontal
/// center and the top edge, in physical pixels.
#[derive(Clone, Copy, Debug, Default)]
struct Anchor {
    chosen: Option<(i32, i32)>,
    placed: Option<(i32, i32)>,
}

/// How far the window's top center moved, in logical pixels, so that the page can
/// animate from where the previous one was on screen.
#[derive(Debug, Default, Serialize)]
pub struct Shift {
    dx: f64,
    dy: f64,
}

/// The top-left corner for a window of `size` whose top center should be at
/// `chosen`, kept inside the work area. Without a choice, every page shares the
/// top edge that centers the largest one, so that pages grow downward in place.
fn place(
    chosen: Option<(i32, i32)>,
    size: (i32, i32),
    largest_height: i32,
    area: (i32, i32, i32, i32),
) -> (i32, i32) {
    let (left, top, width, height) = area;
    let (center, wanted_top) = chosen.unwrap_or((
        left + width / 2,
        top + (height - largest_height.min(height)) / 2,
    ));
    (
        (center - size.0 / 2).min(left + width - size.0).max(left),
        wanted_top.min(top + height - size.1).max(top),
    )
}

/// Sizes the floating window for a page, within the screen it is on, and places it.
fn fit_page(window: &WebviewWindow, page: Page) -> Shift {
    let state = window.state::<DesktopState>();
    if let Ok(mut current) = state.page.lock() {
        *current = page;
    }
    let (mut width, mut height) = page.size();
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.set_size(LogicalSize::new(width, height));
        return Shift::default();
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let logical = area.size.to_logical::<f64>(scale);
    width = width.min(logical.width - 24.0);
    height = height.min(logical.height - 24.0);
    let physical = |value: f64| (value * scale).round() as i32;
    let before = window
        .outer_position()
        .ok()
        .zip(window.outer_size().ok())
        .map(|(position, size)| (position.x + size.width as i32 / 2, position.y));
    let Ok(mut anchor) = state.anchor.lock() else {
        return Shift::default();
    };
    // A window that is no longer where it was put has been dragged.
    if let (Some(now), Some(placed)) = (before, anchor.placed) {
        if (now.0 - placed.0).abs() > 4 || (now.1 - placed.1).abs() > 4 {
            anchor.chosen = Some(now);
        }
    }
    let size = (physical(width), physical(height));
    let (x, y) = place(
        anchor.chosen,
        size,
        physical(PAGE_LIMIT.1.min(logical.height - 24.0)),
        (
            area.position.x,
            area.position.y,
            area.size.width as i32,
            area.size.height as i32,
        ),
    );
    let after = (x + size.0 / 2, y);
    anchor.placed = Some(after);
    drop(anchor);
    let _ = window.set_size(LogicalSize::new(width, height));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    before.map_or_else(Shift::default, |before| Shift {
        dx: f64::from(before.0 - after.0) / scale,
        dy: f64::from(before.1 - after.1) / scale,
    })
}

/// Fits the window to what it was asked to show, before it appears. The page
/// corrects this if it keeps what it had.
fn fit_requested(window: &WebviewWindow) {
    let requested = window
        .state::<DesktopState>()
        .requested_page
        .lock()
        .ok()
        .and_then(|page| *page);
    fit_page(window, requested.unwrap_or(Page::Capture));
}

#[tauri::command]
pub fn set_capture_page(window: WebviewWindow, page: Page) -> Result<Shift, String> {
    require_capture_window(&window)?;
    Ok(fit_page(&window, page))
}

#[tauri::command]
pub fn take_requested_page(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<Option<Page>, String> {
    require_capture_window(&window)?;
    Ok(state
        .requested_page
        .lock()
        .map_err(|_| "Could not read the requested page")?
        .take())
}

const MODE_NONE: u8 = 0;
const MODE_TASK: u8 = 1;
const MODE_NOTE: u8 = 2;
const MODE_DAILY: u8 = 3;

/// Opens Quick Add for what the shortcut that was pressed stands for.
fn show_capture_for(app: &AppHandle, mode: u8) {
    app.state::<DesktopState>()
        .requested_mode
        .store(mode, Ordering::Release);
    show_capture_window(app);
}

/// The script that tells the page it was shown, and by which shortcut. It takes
/// the mode, so that a later opening from the tray does not inherit it.
fn activation_script(app: &AppHandle) -> String {
    let mode = match app
        .state::<DesktopState>()
        .requested_mode
        .swap(MODE_NONE, Ordering::AcqRel)
    {
        MODE_TASK => "task",
        MODE_NOTE => "note",
        MODE_DAILY => "daily",
        _ => "",
    };
    format!("window.__buddyCaptureMode = '{mode}'; {CAPTURE_ACTIVATION_SCRIPT}")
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
            .max_inner_size(PAGE_LIMIT.0, PAGE_LIMIT.1)
            .resizable(false)
            .maximizable(false)
            .decorations(false)
            .transparent(true)
            // The window is larger than the card; Windows would outline all of it.
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .center()
            .initialization_script("window.__BUDDY_CAPTURE__ = true;")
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
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let opened = match current_server_origin(&app.state::<DesktopState>()) {
            Ok(url) => open_server_url(app.clone(), url).await,
            Err(error) => Err(error),
        };
        if let Err(error) = opened {
            eprintln!("Could not open OpenTodo: {error}");
        }
    });
}

/// Opens an address of the server in its installed app, unless the user prefers
/// the browser or there is none. Looking for it reads the disk, so it runs apart
/// from the main thread.
async fn open_server_url(app: AppHandle, url: Url) -> Result<(), String> {
    let prefers_app = prefers_installed_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        require_web_address(&url)?;
        if prefers_app && installed_app::open(&url) {
            return Ok(());
        }
        open_external_url(&url)
    })
    .await
    .map_err(|_| "Could not open the OpenTodo web page.".to_owned())?
}

fn prefers_installed_app(app: &AppHandle) -> bool {
    read_shortcut(app, LINK_TARGET_FILE).is_none_or(|value| value != "browser")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkTarget {
    prefers_app: bool,
    app_found: bool,
}

#[tauri::command]
pub async fn get_link_target(app: AppHandle, window: WebviewWindow) -> Result<LinkTarget, String> {
    require_capture_window(&window)?;
    let server = current_server_origin(&app.state::<DesktopState>()).ok();
    let app_found = tauri::async_runtime::spawn_blocking(move || {
        server.is_some_and(|server| installed_app::exists(&server))
    })
    .await
    .map_err(|_| "Could not look for the installed app".to_owned())?;
    Ok(LinkTarget {
        prefers_app: prefers_installed_app(&app),
        app_found,
    })
}

#[tauri::command]
pub async fn set_link_target(
    app: AppHandle,
    window: WebviewWindow,
    prefers_app: bool,
) -> Result<LinkTarget, String> {
    require_capture_window(&window)?;
    let value = if prefers_app { "app" } else { "browser" };
    write_setting(&app, LINK_TARGET_FILE, value)?;
    get_link_target(app, window).await
}

fn show_capture_panel_window(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let dispatcher = app.clone();
        let app = app.clone();
        let window = window.clone();
        dispatcher
            .run_on_main_thread(move || {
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
        fit_requested(window);
        window
            .set_always_on_top(true)
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show and focus Quick Add".to_owned())?;
        window
            .eval(activation_script(app))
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
    fit_requested(window);
    panel.show_and_make_key();
    if let Err(error) = window.eval(activation_script(app)) {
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
    require_web_address(url)?;
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the OpenTodo web page.".to_owned())
}

fn require_web_address(url: &Url) -> Result<(), String> {
    if !matches!(url.scheme(), "https" | "http")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Only a valid OpenTodo web address can be opened.".into());
    }
    Ok(())
}

fn current_server_origin(state: &DesktopState) -> Result<Url, String> {
    state
        .server_origin
        .lock()
        .map_err(|_| "Could not read the configured OpenTodo server")?
        .clone()
        .ok_or_else(|| "Connect an OpenTodo account before opening the PWA.".into())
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
    require_capture_window(&window)?;
    Ok(shows_completed_in_search(&app))
}

#[tauri::command]
pub fn set_search_completed(
    app: AppHandle,
    window: WebviewWindow,
    show: bool,
) -> Result<bool, String> {
    require_capture_window(&window)?;
    let path = settings_path(&app, SEARCH_COMPLETED_FILE)?;
    let value = if show { "show" } else { "hide" };
    write_atomic(&path, value, "Could not save the search setting")?;
    Ok(show)
}

/// The floating window, or the Planner's own window.
pub(crate) fn is_task_window(label: &str) -> bool {
    label == CAPTURE_WINDOW || label == planner_window::LABEL
}

pub(crate) fn require_task_window(window: &WebviewWindow) -> Result<(), String> {
    if is_task_window(window.label()) {
        Ok(())
    } else {
        Err("This is available only in the OpenTodo window.".into())
    }
}

/// Account and preferences are pages of the floating window.
pub(crate) fn require_capture_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == CAPTURE_WINDOW {
        Ok(())
    } else {
        Err("This is available only in the OpenTodo window.".into())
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

fn current_note_shortcut(state: &DesktopState) -> Option<Shortcut> {
    let value = state.note_shortcut.lock().ok()?.clone()?;
    Shortcut::from_str(&value).ok()
}

fn current_daily_shortcut(state: &DesktopState) -> Option<Shortcut> {
    let value = state.daily_shortcut.lock().ok()?.clone()?;
    Shortcut::from_str(&value).ok()
}

fn current_show_main_shortcut(state: &DesktopState) -> Option<Shortcut> {
    let value = state.show_main_shortcut.lock().ok()?.clone()?;
    Shortcut::from_str(&value).ok()
}

/// Gives each of the four global shortcuts (Quick Add, the window, a note, the
/// note of the day, in that order) one that no other has. A valid choice the
/// user stored is kept, the earlier action winning a tie; an action left without
/// one takes its default, and a spare when another action already holds that.
fn settle_shortcuts(stored: [Option<String>; 4]) -> [String; 4] {
    let defaults = [
        default_capture_shortcut_text(),
        default_show_main_shortcut_text(),
        default_note_shortcut_text(),
        default_daily_shortcut_text(),
    ];
    let mut chosen: [Option<String>; 4] = [None, None, None, None];
    for (slot, value) in stored.iter().enumerate() {
        let Some(shortcut) = value
            .as_deref()
            .and_then(|text| Shortcut::from_str(text).ok())
        else {
            continue;
        };
        let text = shortcut.to_string();
        if !chosen.iter().flatten().any(|taken| *taken == text) {
            chosen[slot] = Some(text);
        }
    }
    let spares = [Code::KeyK, Code::KeyL, Code::KeyM, Code::KeyN].map(|code| {
        #[cfg(target_os = "macos")]
        let modifiers = Modifiers::SUPER | Modifiers::ALT;
        #[cfg(not(target_os = "macos"))]
        let modifiers = Modifiers::CONTROL | Modifiers::ALT;
        Shortcut::new(Some(modifiers), code).to_string()
    });
    for slot in 0..4 {
        if chosen[slot].is_some() {
            continue;
        }
        let free = |text: &String, chosen: &[Option<String>; 4]| {
            !chosen.iter().flatten().any(|taken| taken == text)
        };
        let text = std::iter::once(&defaults[slot])
            .chain(spares.iter())
            .find(|text| free(text, &chosen))
            .cloned()
            .unwrap_or_else(|| defaults[slot].clone());
        chosen[slot] = Some(text);
    }
    chosen.map(Option::unwrap_or_default)
}

fn default_capture_shortcut_text() -> String {
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    shortcut.to_string()
}

fn default_note_shortcut_text() -> String {
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::ALT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    shortcut.to_string()
}

fn default_daily_shortcut_text() -> String {
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::ALT), Code::KeyJ);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyJ);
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
    others: &[&Mutex<Option<String>>],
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
    if others.iter().any(|other| {
        current_shortcut_text(other)
            .ok()
            .and_then(|value| Shortcut::from_str(&value).ok())
            == Some(parsed)
    }) {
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

    use super::{
        default_capture_shortcut_text, default_daily_shortcut_text, default_note_shortcut_text,
        default_show_main_shortcut_text, replace_shortcut_registration, settle_shortcuts,
    };

    #[test]
    fn default_shortcuts_are_distinct() {
        let all = [
            default_capture_shortcut_text(),
            default_note_shortcut_text(),
            default_daily_shortcut_text(),
            default_show_main_shortcut_text(),
        ];
        let unique: HashSet<_> = all.iter().collect();
        assert_eq!(unique.len(), all.len());
        assert!(all[1].parse::<Shortcut>().is_ok());
    }

    #[test]
    fn every_action_gets_its_own_shortcut() {
        let text = |modifiers, code| Shortcut::new(Some(modifiers), code).to_string();
        #[cfg(target_os = "macos")]
        let base = Modifiers::SUPER | Modifiers::ALT;
        #[cfg(not(target_os = "macos"))]
        let base = Modifiers::CONTROL | Modifiers::ALT;
        // Nothing stored: the defaults.
        let plain = settle_shortcuts([None, None, None, None]);
        assert_eq!(plain[3], default_daily_shortcut_text());
        // Quick Add stored on the daily default: it keeps it, and the daily note moves.
        let daily = text(base, Code::KeyJ);
        let moved = settle_shortcuts([Some(daily.clone()), None, None, None]);
        assert_eq!(moved[0], daily);
        let unique: HashSet<_> = moved.iter().collect();
        assert_eq!(unique.len(), 4);
        // The same shortcut stored twice: the earlier action keeps it.
        let twin = settle_shortcuts([None, Some(daily.clone()), None, Some(daily.clone())]);
        assert_eq!(twin[1], daily);
        assert_ne!(twin[3], daily);
        let unique: HashSet<_> = twin.iter().collect();
        assert_eq!(unique.len(), 4);
        // An unreadable value falls back.
        let junk = settle_shortcuts([Some("nonsense".into()), None, None, None]);
        assert_eq!(junk[0], default_capture_shortcut_text());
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

#[cfg(test)]
mod placement_tests {
    #[test]
    fn pages_share_a_top_edge_and_stay_on_screen() {
        let area = (0, 40, 2000, 1000);
        assert_eq!(super::place(None, (760, 520), 760, area), (620, 160));
        assert_eq!(super::place(None, (1120, 760), 760, area), (440, 160));
        // A dragged window keeps its spot until the page would leave the screen.
        let dragged = Some((1800, 600));
        assert_eq!(super::place(dragged, (400, 200), 760, area), (1600, 600));
        assert_eq!(super::place(dragged, (1120, 760), 760, area), (880, 280));
    }
}
