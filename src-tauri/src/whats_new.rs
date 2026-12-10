//! Whether the "What's new" screen still has something to show. It appears once
//! to people who update, never on a new installation.

use tauri::{AppHandle, WebviewWindow};

use crate::{desktop, planner_window};

const FILE: &str = "whats-new-seen.txt";
/// The release the screen describes. A patch release leaves it alone, so the
/// same news is not shown twice.
const EDITION: &str = "0.10";

fn unseen(saved: Option<&str>) -> bool {
    saved.map(str::trim) != Some(EDITION)
}

pub fn due(app: &AppHandle) -> bool {
    unseen(desktop::read_setting(app, FILE).as_deref())
}

pub fn mark_seen(app: &AppHandle) {
    if let Err(error) = desktop::write_setting(app, FILE, EDITION) {
        eprintln!("{error}");
    }
}

fn require(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == planner_window::LABEL {
        return Ok(());
    }
    desktop::require_capture_window(window)
}

#[tauri::command]
pub fn whats_new_due(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    require(&window)?;
    Ok(due(&app))
}

#[tauri::command]
pub fn whats_new_seen(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    require(&window)?;
    mark_seen(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_each_edition_once() {
        assert!(unseen(None));
        assert!(unseen(Some("0.9")));
        assert!(!unseen(Some("0.10\n")));
    }
}
