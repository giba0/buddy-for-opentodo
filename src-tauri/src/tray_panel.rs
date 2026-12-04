//! The window under the tray icon that lists the tasks due. It hides as soon as
//! another window takes focus.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Rect, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::{desktop, timer, tray_tasks};

pub const LABEL: &str = "tray-panel";
const WIDTH: f64 = 376.0;
const MIN_HEIGHT: f64 = 140.0;
const MAX_HEIGHT: f64 = 640.0;
const MARGIN: f64 = 4.0;
/// A click on the icon takes focus from the panel before it is reported.
const REOPEN_GUARD: Duration = Duration::from_millis(300);

#[derive(Default)]
pub struct TrayPanel(Mutex<Placement>);

#[derive(Default)]
struct Placement {
    icon: Option<Area>,
    height: Option<f64>,
    hidden_at: Option<Instant>,
}

#[derive(Clone, Copy, Debug)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Centers the panel on the icon, below a top bar or above a bottom one, inside
/// the work area. Without a known icon it takes the top right corner.
fn place(icon: Option<Area>, size: (f64, f64), work: Area) -> (f64, f64) {
    let (width, height) = size;
    let right = (work.x + work.width - width - MARGIN).max(work.x);
    let Some(icon) = icon else {
        return (right, work.y + MARGIN);
    };
    let x = (icon.x + icon.width / 2.0 - width / 2.0).clamp(work.x, right);
    let below = icon.y + icon.height / 2.0 < work.y + work.height / 2.0;
    let y = if below {
        (icon.y + icon.height).max(work.y) + MARGIN
    } else {
        icon.y.min(work.y + work.height) - height - MARGIN
    };
    (x, y)
}

pub fn create(app: &AppHandle) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("OpenTodo Tasks")
        .inner_size(WIDTH, 480.0)
        // GTK cannot resize a fixed window; without a frame there is no handle anyway.
        .resizable(cfg!(target_os = "linux"))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .initialization_script("window.__OPEN_TODO_DESKTOP_TRAY__ = true;")
        .build()
        .map_err(|_| "Could not create the tray panel")?;
    #[cfg(target_os = "macos")]
    desktop::configure_floating_panel(&window)?;
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

fn arrange(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<TrayPanel>();
    let Ok(placement) = state.0.lock() else {
        return;
    };
    let (icon, height) = (placement.icon, placement.height.unwrap_or(480.0));
    drop(placement);
    let monitor = icon
        .and_then(|icon| app.monitor_from_point(icon.x, icon.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let _ = window.set_size(LogicalSize::new(WIDTH, height));
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let work = Area {
        x: f64::from(area.position.x),
        y: f64::from(area.position.y),
        width: f64::from(area.size.width),
        height: f64::from(area.size.height),
    };
    let (x, y) = place(icon, (WIDTH * scale, height * scale), work);
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn show(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    tray_tasks::wake_if_stale(app);
    timer::wake(app);
    let handle = app.clone();
    let shown = app.run_on_main_thread(move || {
        arrange(&handle, &window);
        let _ = window.eval("window.dispatchEvent(new Event('opentodo-desktop-activate-tray'));");
        if desktop::show_floating_panel(&handle, &window).is_err() {
            eprintln!("Could not show the tray panel");
        }
    });
    if shown.is_err() {
        eprintln!("Could not schedule the tray panel");
    }
}

pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    if let Ok(mut placement) = app.state::<TrayPanel>().0.lock() {
        placement.hidden_at = Some(Instant::now());
    }
    let _ = window.hide();
}

/// Opens or closes the panel from a click on the tray icon.
#[cfg_attr(target_os = "linux", allow(dead_code))]
pub fn toggle(app: &AppHandle, icon: Rect) {
    let position = icon.position.to_physical::<f64>(1.0);
    let size = icon.size.to_physical::<f64>(1.0);
    let visible = app
        .get_webview_window(LABEL)
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    let just_hidden = {
        let state = app.state::<TrayPanel>();
        let Ok(mut placement) = state.0.lock() else {
            return;
        };
        placement.icon = Some(Area {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        });
        placement
            .hidden_at
            .is_some_and(|at| at.elapsed() < REOPEN_GUARD)
    };
    if visible {
        hide(app);
    } else if !just_hidden {
        show(app);
    }
}

pub fn notify(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval("window.dispatchEvent(new Event('opentodo-desktop-tray-updated'));");
    }
}

/// Fits the window to the list the panel has drawn.
#[tauri::command]
pub fn tray_panel_resize(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, TrayPanel>,
    height: f64,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Only the tray panel can be resized.".into());
    }
    if !height.is_finite() {
        return Err("The height is invalid.".into());
    }
    state
        .0
        .lock()
        .map_err(|_| "Could not resize the tray panel")?
        .height = Some(height.clamp(MIN_HEIGHT, MAX_HEIGHT));
    arrange(&app, &window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{place, Area};

    #[test]
    fn stays_by_the_icon_and_inside_the_screen() {
        let work = Area {
            x: 0.0,
            y: 25.0,
            width: 1000.0,
            height: 800.0,
        };
        let top = Area {
            x: 960.0,
            y: 0.0,
            width: 30.0,
            height: 25.0,
        };
        assert_eq!(place(Some(top), (376.0, 400.0), work), (620.0, 29.0));
        let bottom = Area {
            x: 500.0,
            y: 830.0,
            width: 20.0,
            height: 20.0,
        };
        assert_eq!(place(Some(bottom), (376.0, 400.0), work), (322.0, 421.0));
        assert_eq!(place(None, (376.0, 400.0), work), (620.0, 29.0));
    }
}
