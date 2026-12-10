//! The Planner as an ordinary window, for those who choose it: it can be moved,
//! resized, minimised, and left open beside other programs.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};

use crate::{
    desktop::{self, Page},
    planner,
};

pub const LABEL: &str = "planner";
const SETTING: &str = "planner-opens-in.txt";
const PLACE: &str = "planner-window-place.txt";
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

/// Where the window was, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

impl Place {
    fn parse(saved: &str) -> Option<Self> {
        let mut parts = saved.split(',');
        let place = Self {
            x: parts.next()?.parse().ok()?,
            y: parts.next()?.parse().ok()?,
            width: parts.next()?.parse().ok()?,
            height: parts.next()?.parse().ok()?,
            maximized: parts.next()? == "1",
        };
        let sensible = |side: u32| (200..=20_000).contains(&side);
        (parts.next().is_none() && sensible(place.width) && sensible(place.height)).then_some(place)
    }

    fn write(self) -> String {
        format!(
            "{},{},{},{},{}",
            self.x,
            self.y,
            self.width,
            self.height,
            u8::from(self.maximized)
        )
    }

    /// Whether the title bar would be on this screen, so it can be grabbed.
    fn reachable(self, left: i32, top: i32, width: u32, height: u32) -> bool {
        let middle = self.x.saturating_add(self.width as i32 / 2);
        middle >= left
            && middle < left.saturating_add(width as i32)
            && self.y >= top
            && self.y < top.saturating_add(height as i32 - 40)
    }
}

#[derive(Default)]
pub struct PlannerWindowState {
    place: Mutex<Option<Place>>,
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
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Buddy for OpenTodo")
        .inner_size(width, height)
        .min_inner_size(SMALLEST.0.min(width), SMALLEST.1.min(height))
        .center()
        .visible(false)
        .initialization_script("window.__BUDDY_PLANNER__ = true;")
        .build()
        .map_err(|_| "Could not create the Planner window.".to_owned())?;
    restore(app, &window);
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|_| "Could not show the Planner window.".to_owned())
}

/// Puts the window where it was, if a screen still shows that spot.
fn restore(app: &AppHandle, window: &WebviewWindow) {
    let Some(place) = desktop::read_setting(app, PLACE).and_then(|saved| Place::parse(&saved))
    else {
        return;
    };
    let seen = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|monitor| {
            let area = monitor.work_area();
            place.reachable(
                area.position.x,
                area.position.y,
                area.size.width,
                area.size.height,
            )
        });
    if !seen {
        return;
    }
    let _ = window.set_position(PhysicalPosition::new(place.x, place.y));
    let _ = window.set_size(PhysicalSize::new(place.width, place.height));
    if place.maximized {
        let _ = window.maximize();
    }
}

/// Keeps the place as it is moved; minimised and full screen are not places.
fn note_place(window: &Window) {
    if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let state = window.state::<PlannerWindowState>();
    let Ok(mut place) = state.place.lock() else {
        return;
    };
    // A maximised window keeps the size it returns to.
    if maximized {
        if let Some(place) = place.as_mut() {
            place.maximized = true;
            return;
        }
    }
    let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    *place = Some(Place {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized,
    });
}

/// Writes the place down, when the window closes or the app quits.
pub fn remember(app: &AppHandle) {
    let place = app
        .state::<PlannerWindowState>()
        .place
        .lock()
        .ok()
        .and_then(|place| *place);
    if let Some(place) = place {
        if let Err(error) = desktop::write_setting(app, PLACE, &place.write()) {
            eprintln!("{error}");
        }
    }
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

/// A click on the icon of the running app, as in the Dock, opens the window for
/// those who chose it. Only macOS reports that click.
pub fn handle_run_event(app: &AppHandle, event: RunEvent) {
    #[cfg(target_os = "macos")]
    if matches!(event, RunEvent::Reopen { .. }) && preferred(app) {
        desktop::show_page(app, Page::Planner);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, event);
}

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != LABEL {
        return;
    }
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => note_place(window),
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
            remember(app);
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
        desktop::settings_came_from_planner(&app);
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

/// Quitting asks first when the Planner window holds unsaved work.
pub fn quit(app: &AppHandle) {
    if !hold_for_unsaved(app) {
        remember(app);
        app.exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_place_that_can_be_reached() {
        let place = Place {
            x: 100,
            y: 50,
            width: 1200,
            height: 800,
            maximized: false,
        };
        assert_eq!(Place::parse(&place.write()), Some(place));
        assert_eq!(Place::parse("1,2,3,4,0"), None);
        assert_eq!(Place::parse("nonsense"), None);
        assert!(place.reachable(0, 0, 2560, 1440));
        // The screen it was on is gone.
        assert!(!place.reachable(2560, 0, 1920, 1080));
    }
}
