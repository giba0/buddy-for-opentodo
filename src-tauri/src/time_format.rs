//! The account's time format: `time_format` of OpenTodo's `GET /api/v1/me`,
//! "12h", "24h" or "system". It is read with the tray's refresh (at start, on
//! its interval and after a change made here), never once per time shown, and
//! kept for the active account; windows ask for the kept value when they are
//! shown. Without a value, such as offline or from a server that does not send
//! the field, windows follow the system's clock.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, opentodo_api, reminders, tray_panel, AppState};

/// The format changes rarely, so a read younger than this is not repeated, however
/// often the tray's loop wakes.
const FRESH_FOR: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct TimeFormat {
    /// The account it was read for, the format, and when it was read.
    kept: Mutex<Option<(String, &'static str, Instant)>>,
}

/// Reads the format for the active account unless a read for it is recent; a
/// failed read keeps the last one.
pub async fn refresh(app: &AppHandle) {
    let Ok(account) = app.state::<AppState>().require_active_account() else {
        return;
    };
    let fresh = app
        .state::<TimeFormat>()
        .kept
        .lock()
        .ok()
        .is_some_and(|kept| {
            kept.as_ref()
                .is_some_and(|(key, _, at)| *key == account.key() && at.elapsed() < FRESH_FOR)
        });
    if fresh {
        return;
    }
    let Ok(token) = account::token_for_api(&account.server_origin, &account.user_id) else {
        return;
    };
    let Ok(format) = opentodo_api::time_format(&account.server_origin, &token).await else {
        return;
    };
    if let Ok(mut kept) = app.state::<TimeFormat>().kept.lock() {
        *kept = Some((account.key(), format, Instant::now()));
    }
}

#[tauri::command]
pub fn time_format(app: AppHandle, window: WebviewWindow) -> Result<&'static str, String> {
    if !matches!(
        window.label(),
        "capture" | crate::planner_window::LABEL | tray_panel::LABEL | reminders::LABEL
    ) {
        return Err("The time format is available to Buddy's windows only.".into());
    }
    let active = app
        .state::<AppState>()
        .require_active_account()
        .ok()
        .map(|account| account.key());
    let kept = app
        .state::<TimeFormat>()
        .kept
        .lock()
        .map_err(|_| "Could not read the time format")?
        .clone();
    Ok(match (kept, active) {
        (Some((key, format, _)), Some(active)) if key == active => format,
        _ => "system",
    })
}
