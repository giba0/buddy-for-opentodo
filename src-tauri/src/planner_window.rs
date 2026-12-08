//! The Planner as an ordinary window, for those who choose it: it can be moved,
//! resized, minimised, and left open beside other programs.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};

use crate::{
    desktop::{self, Page},
    planner,
};

pub const LABEL: &str = "planner";
const SETTING: &str = "planner-opens-in.txt";
const SIZE: (f64, f64) = (1180.0, 780.0);
const SMALLEST: (f64, f64) = (900.0, 560.0);
const VIEWS: &[&str] = &[
    "today",
    "upcoming",
    "inbox",
    "anytime",
    "agenda",
    "day",
    "week",
    "month",
    "quarter",
    "plan",
    "workspaces",
];

/// What the Planner asks the floating window to do.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Handoff {
    to: Destination,
    /// A day or a list's name for the new line.
    context: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Destination {
    Add,
    Search,
    Settings,
}

#[derive(Default)]
pub struct PlannerWindowState {
    view: Mutex<Option<String>>,
    handoff: Mutex<Option<Handoff>>,
    unsaved: AtomicBool,
}

pub fn preferred(app: &AppHandle) -> bool {
    desktop::read_setting(app, SETTING).is_some_and(|value| value == "window")
}

pub fn exists(app: &AppHandle) -> bool {
    app.get_webview_window(LABEL).is_some()
}

fn has_unsaved(app: &AppHandle) -> bool {
    app.state::<PlannerWindowState>()
        .unsaved
        .load(Ordering::Acquire)
}

fn run_in(window: &WebviewWindow, event: &str) {
    let _ = window.eval(format!("window.dispatchEvent(new Event('{event}'));"));
}

/// Brings the window forward, making it first if needed. A view is shown when
/// one is asked for; otherwise the window stays where it was.
pub fn open(app: &AppHandle, view: Option<&str>) -> Result<(), String> {
    let state = app.state::<PlannerWindowState>();
    if let Some(view) = view.filter(|view| VIEWS.contains(view)) {
        if let Ok(mut requested) = state.view.lock() {
            *requested = Some(view.to_owned());
        }
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|_| "Could not show the Planner window.")?;
        run_in(&window, "buddy-for-opentodo-view");
        return Ok(());
    }
    state.unsaved.store(false, Ordering::Release);
    let (mut width, mut height) = SIZE;
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let area = monitor
            .work_area()
            .size
            .to_logical::<f64>(monitor.scale_factor());
        width = width.min(area.width - 40.0);
        height = height.min(area.height - 40.0);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Buddy for OpenTodo")
        .inner_size(width, height)
        .min_inner_size(SMALLEST.0.min(width), SMALLEST.1.min(height))
        .center()
        .initialization_script("window.__BUDDY_PLANNER__ = true;")
        .build()
        .and_then(|window| window.set_focus())
        .map_err(|_| "Could not create the Planner window.".to_owned())
}

/// Closes the window, unless it holds something not saved.
pub fn close_if_saved(app: &AppHandle) {
    if !has_unsaved(app) {
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.destroy();
        }
    }
}

/// Asks in the window before unsaved work is lost. False when nothing is at stake.
pub fn hold_for_unsaved(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window(LABEL) else {
        return false;
    };
    if !has_unsaved(app) {
        return false;
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    run_in(&window, "buddy-for-opentodo-confirm-close");
    true
}

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != LABEL {
        return;
    }
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            if hold_for_unsaved(window.app_handle()) {
                api.prevent_close();
            }
        }
        WindowEvent::Destroyed => {
            let app = window.app_handle();
            app.state::<PlannerWindowState>()
                .unsaved
                .store(false, Ordering::Release);
            planner::release(app);
        }
        _ => {}
    }
}

fn require_planner(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == LABEL {
        Ok(())
    } else {
        Err("This is available only in the Planner window.".into())
    }
}

/// Opens the window if that is how the user wants the Planner. False means the
/// floating window shows it.
// Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn open_planner_window(
    app: AppHandle,
    window: WebviewWindow,
    view: Option<String>,
) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    if !preferred(&app) {
        return Ok(false);
    }
    open(&app, view.as_deref())?;
    Ok(true)
}

#[tauri::command]
pub fn take_planner_view(
    window: WebviewWindow,
    state: State<'_, PlannerWindowState>,
) -> Result<Option<String>, String> {
    require_planner(&window)?;
    Ok(state
        .view
        .lock()
        .map_err(|_| "Could not read the requested view")?
        .take())
}

#[tauri::command]
pub fn set_planner_unsaved(
    window: WebviewWindow,
    state: State<'_, PlannerWindowState>,
    unsaved: bool,
) -> Result<(), String> {
    require_planner(&window)?;
    state.unsaved.store(unsaved, Ordering::Release);
    Ok(())
}

/// Closes after the user chose to discard what was not saved.
#[tauri::command]
pub fn close_planner_window(window: WebviewWindow) -> Result<(), String> {
    require_planner(&window)?;
    window
        .destroy()
        .map_err(|_| "Could not close the Planner window.".to_owned())
}

#[tauri::command]
pub async fn planner_handoff(
    app: AppHandle,
    window: WebviewWindow,
    to: Destination,
    context: Option<String>,
) -> Result<(), String> {
    require_planner(&window)?;
    if to == Destination::Settings {
        desktop::show_page(&app, Page::Settings);
        return Ok(());
    }
    let context = context.filter(|text| text.chars().count() <= 200);
    if let Ok(mut handoff) = app.state::<PlannerWindowState>().handoff.lock() {
        *handoff = Some(Handoff { to, context });
    }
    desktop::show_capture_window(&app);
    Ok(())
}

#[tauri::command]
pub fn take_handoff(
    window: WebviewWindow,
    state: State<'_, PlannerWindowState>,
) -> Result<Option<Handoff>, String> {
    desktop::require_capture_window(&window)?;
    Ok(state
        .handoff
        .lock()
        .map_err(|_| "Could not read the request")?
        .take())
}

#[tauri::command]
pub fn get_planner_window(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    Ok(preferred(&app))
}

#[tauri::command]
pub fn set_planner_window(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    desktop::write_setting(&app, SETTING, if enabled { "window" } else { "panel" })?;
    if !enabled {
        close_if_saved(&app);
    }
    Ok(preferred(&app))
}
