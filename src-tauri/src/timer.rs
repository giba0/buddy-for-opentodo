//! The running time entry, shown beside the tray icon, in the tray panel, and on
//! the task screen. The server owns the timer; this only reads and switches it.

use std::{sync::Mutex, time::Duration};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tokio::sync::Notify;

use crate::{account, desktop, opentodo_api, task_view, tray_tasks, ActiveAccount, AppState};

/// The server offers this reading for panels that poll it.
const POLL: Duration = Duration::from_secs(60);
const MIN_GAP: Duration = Duration::from_secs(1);
const MAX_TITLE_CHARS: usize = 24;
const HIDDEN_FILE: &str = "timer-in-tray.txt";
const TOOLTIP: &str = "OpenTodo Companion (Unofficial)";

#[derive(Default)]
pub struct Timer {
    running: Mutex<Option<(String, Running)>>,
    wake: Notify,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Running {
    pub task_id: String,
    pub title: String,
    /// Unix milliseconds on this computer's clock.
    pub started_at: i64,
    /// When a countdown or Pomodoro session is planned to end.
    pub planned_end_at: Option<i64>,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Reads `{entry, serverTime}`, moving the times onto the local clock.
fn running_entry(response: &Value, now: i64) -> Option<Running> {
    let entry = response.get("entry").filter(|entry| entry.is_object())?;
    let skew = response
        .get("serverTime")
        .and_then(Value::as_i64)
        .map_or(0, |server| now.saturating_sub(server));
    let task_id = entry
        .get("taskId")
        .and_then(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))?;
    Some(Running {
        task_id: task_id.to_owned(),
        title: entry
            .get("taskTitle")
            .and_then(Value::as_str)
            .filter(|title| !title.is_empty())
            .unwrap_or("Running timer")
            .chars()
            .take(300)
            .collect(),
        started_at: entry
            .get("startedAt")
            .and_then(Value::as_i64)?
            .saturating_add(skew),
        planned_end_at: entry
            .get("focus")
            .and_then(|focus| focus.get("plannedEndAt"))
            .and_then(Value::as_i64)
            .filter(|end| *end > 0)
            .map(|end| end.saturating_add(skew)),
    })
}

fn duration_text(ms: i64) -> String {
    let minutes = ms.max(0) / 60_000;
    if minutes < 60 {
        format!("{minutes}m")
    } else {
        format!("{}h {}m", minutes / 60, minutes % 60)
    }
}

/// "Title · 19m", or the time left while a planned session runs.
fn tray_text(running: &Running, now: i64) -> String {
    let mut title: String = running.title.chars().take(MAX_TITLE_CHARS).collect();
    if title.len() < running.title.len() {
        title = format!("{}…", title.trim_end());
    }
    let time = match running.planned_end_at.filter(|end| *end > now) {
        // Rounded up, so that the last minute does not read as nothing left.
        Some(end) => format!("{} left", duration_text(end - now + 59_999)),
        None => duration_text(now - running.started_at),
    };
    format!("{title} · {time}")
}

pub fn shows_in_tray(app: &AppHandle) -> bool {
    desktop::read_setting(app, HIDDEN_FILE).is_none_or(|value| value != "hide")
}

/// The running timer of the connected account.
pub fn current(app: &AppHandle) -> Option<Running> {
    let account = app.state::<AppState>().require_active_account().ok()?;
    app.state::<Timer>()
        .running
        .lock()
        .ok()?
        .as_ref()
        .filter(|(key, _)| *key == account.key())
        .map(|(_, running)| running.clone())
}

/// The text beside the tray icon: the running timer, or else the tasks due.
pub fn refresh_tray_label(app: &AppHandle) {
    let timer = current(app).filter(|_| shows_in_tray(app));
    let text = timer.map(|running| tray_text(&running, now_ms()));
    let Some(icon) = app.tray_by_id("main-tray") else {
        return;
    };
    // Windows has no text beside the icon, so the tooltip carries the timer.
    let tooltip = text.clone().unwrap_or_else(|| TOOLTIP.to_owned());
    if icon.set_tooltip(Some(tooltip)).is_err() {
        eprintln!("Could not update the tray tooltip");
    }
    #[cfg(not(target_os = "windows"))]
    {
        // The count of tasks due is a macOS habit; Linux panels have little room.
        let count = if cfg!(target_os = "macos") {
            tray_tasks::due_count(app)
        } else {
            0
        };
        let title = text.unwrap_or_else(|| {
            if count > 0 {
                count.to_string()
            } else {
                String::new()
            }
        });
        if icon.set_title(Some(title)).is_err() {
            eprintln!("Could not update the tray title");
        }
    }
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            poll(&app).await;
            tokio::time::sleep(MIN_GAP).await;
            let _ = tokio::time::timeout(POLL, app.state::<Timer>().wake.notified()).await;
        }
    });
}

pub fn wake(app: &AppHandle) {
    app.state::<Timer>().wake.notify_one();
}

fn store(app: &AppHandle, account: &ActiveAccount, running: Option<Running>) {
    if let Ok(mut slot) = app.state::<Timer>().running.lock() {
        *slot = running.map(|running| (account.key(), running));
    }
}

async fn poll(app: &AppHandle) {
    let before = current(app);
    if let Ok(account) = app.state::<AppState>().require_active_account() {
        // A failed reading keeps the last one; the timer runs on the server.
        if let Ok(running) = read(&account).await {
            let unchanged_account = app
                .state::<AppState>()
                .require_active_account()
                .is_ok_and(|current| current.key() == account.key());
            if unchanged_account {
                store(app, &account, running);
            }
        }
    }
    let after = current(app);
    refresh_tray_label(app);
    if before.map(|timer| timer.task_id) != after.map(|timer| timer.task_id) {
        tray_tasks::notify_panel(app);
    }
}

async fn read(account: &ActiveAccount) -> Result<Option<Running>, String> {
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response = opentodo_api::running_timer(&account.server_origin, &token).await?;
    Ok(running_entry(&response, now_ms()))
}

/// Starts a timer on the task, ending any other, or stops the one on it.
pub async fn switch(app: &AppHandle, task_id: &str, on: bool) -> Result<(), String> {
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let running = read(&account).await?;
    let on_this_task = running
        .as_ref()
        .is_some_and(|timer| timer.task_id == task_id);
    if on && !on_this_task {
        opentodo_api::start_timer(&account.server_origin, &token, task_id).await?;
    } else if !on && on_this_task {
        opentodo_api::stop_timer(&account.server_origin, &token).await?;
    }
    let latest = read(&account).await?;
    store(app, &account, latest);
    refresh_tray_label(app);
    tray_tasks::notify_panel(app);
    Ok(())
}

fn require_capture(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "capture" {
        Ok(())
    } else {
        Err("The running timer is available to Quick Add only.".into())
    }
}

async fn read_and_show(app: &AppHandle) -> Result<Option<Running>, String> {
    let account = app.state::<AppState>().require_active_account()?;
    let running = read(&account).await?;
    store(app, &account, running.clone());
    refresh_tray_label(app);
    Ok(running)
}

#[tauri::command]
pub async fn capture_timer(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Running>, String> {
    require_capture(&window)?;
    read_and_show(&app).await
}

/// Stops whatever timer runs and returns it, or nothing when none did.
#[tauri::command]
pub async fn stop_capture_timer(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Running>, String> {
    require_capture(&window)?;
    let running = read_and_show(&app).await?;
    if let Some(timer) = &running {
        switch(&app, &timer.task_id, false).await?;
    }
    Ok(running)
}

#[tauri::command]
pub async fn task_timer(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<bool, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let running = read(&account).await?;
    let on = running
        .as_ref()
        .is_some_and(|timer| timer.task_id == task_id);
    store(&app, &account, running);
    refresh_tray_label(&app);
    Ok(on)
}

#[tauri::command]
pub async fn set_task_timer(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    running: bool,
) -> Result<bool, String> {
    task_view::require_open(&window, &state, &task_id)?;
    switch(&app, &task_id, running).await?;
    Ok(current(&app).is_some_and(|timer| timer.task_id == task_id))
}

#[tauri::command]
pub fn get_timer_in_tray(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    desktop::require_settings_window(&window)?;
    Ok(shows_in_tray(&app))
}

#[tauri::command]
pub fn set_timer_in_tray(
    app: AppHandle,
    window: WebviewWindow,
    show: bool,
) -> Result<bool, String> {
    desktop::require_settings_window(&window)?;
    desktop::write_setting(&app, HIDDEN_FILE, if show { "show" } else { "hide" })?;
    refresh_tray_label(&app);
    Ok(show)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{running_entry, tray_text};

    #[test]
    fn describes_the_running_entry_on_the_local_clock() {
        let response = json!({ "serverTime": 10_000_000, "entry": {
            "taskId": "t1", "taskTitle": "Quarterly planning review with the team", "startedAt": 5_200_000,
            "endedAt": null, "focus": null
        } });
        // This computer is one second ahead of the server.
        let running = running_entry(&response, 10_001_000).unwrap();
        assert_eq!(running.started_at, 5_201_000);
        assert_eq!(
            tray_text(&running, 5_201_000 + 79 * 60_000),
            "Quarterly planning revie… · 1h 19m"
        );
        let planned = super::Running {
            title: "Focus".into(),
            planned_end_at: Some(5_201_000 + 25 * 60_000),
            ..running
        };
        assert_eq!(tray_text(&planned, 5_201_000), "Focus · 25m left");
        assert!(running_entry(&json!({ "entry": null }), 0).is_none());
    }
}
