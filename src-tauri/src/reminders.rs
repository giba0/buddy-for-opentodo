//! Reminders that come due while the companion runs, shown in a small card of its
//! own that does not take the keyboard. The server keeps the firing times; this
//! reads them, and writes only what the person chooses on the card.

use std::{collections::HashSet, sync::Mutex, time::Duration};

use chrono::{Days, Local, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tokio::sync::Notify;

use crate::{
    account, desktop, habits, opentodo_api, opentodo_api::Owner, search, task_view, timer,
    tray_tasks, ActiveAccount, AppState,
};

pub const LABEL: &str = "reminder";
const SETTING_FILE: &str = "reminders.txt";
const POLL: Duration = Duration::from_secs(60);
const MIN_GAP: Duration = Duration::from_secs(1);
/// Older firings are not brought up after the companion was closed or asleep.
const LATE_LIMIT_MS: i64 = 12 * 60 * 60 * 1000;
/// A delivery this long after the stored firing is a later day of a repeating
/// task. Days are at least 23 hours apart, even across a clock change.
const REPEAT_GAP_MS: i64 = 20 * 60 * 60 * 1000;
const MAX_CARDS: usize = 10;
const WIDTH: f64 = 372.0;
const MARGIN: f64 = 6.0;

#[derive(Default)]
pub struct Reminders {
    inner: Mutex<Inner>,
    wake: Notify,
}

#[derive(Default)]
struct Inner {
    account_key: String,
    cards: Vec<Card>,
    /// Firings already shown, as reminder and instant, so each appears once.
    handled: HashSet<(String, i64)>,
    height: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Card {
    id: String,
    task_id: String,
    fire_at: i64,
    title: String,
    due: Option<String>,
    priority: u64,
    recurring: bool,
    project: Option<String>,
    project_color: Option<String>,
}

#[derive(Debug, PartialEq)]
struct Reminder {
    id: String,
    task_id: String,
    fire_at: i64,
    answered: bool,
}

/// Time reminders of the list. Location reminders fire on phones only.
fn parse(response: &Value) -> Result<Vec<Reminder>, String> {
    let list = response
        .get("reminders")
        .and_then(Value::as_array)
        .ok_or("The OpenTodo server returned an invalid reminder list.")?;
    Ok(list
        .iter()
        .filter_map(|reminder| {
            let text = |key: &str| reminder.get(key).and_then(Value::as_str);
            let number = |key: &str| reminder.get(key).and_then(Value::as_i64);
            if number("deleted_at").is_some() || matches!(text("kind"), Some("arrive" | "leave")) {
                return None;
            }
            let stored = number("fire_at")?;
            // A repeating task left open fires again on its later days. The server
            // works that out and stores only when it delivered, not a new time.
            let fire_at = number("delivered_at")
                .filter(|at| text("kind") == Some("relative") && at - stored >= REPEAT_GAP_MS)
                .unwrap_or(stored);
            Some(Reminder {
                id: text("id")
                    .filter(|id| opentodo_api::valid_path_id(id))?
                    .to_owned(),
                task_id: text("task_id")
                    .filter(|id| opentodo_api::valid_path_id(id))?
                    .to_owned(),
                fire_at,
                // A dismissal older than the firing belongs to an earlier one.
                answered: number("dismissed_at").is_some_and(|at| at >= fire_at),
            })
        })
        .collect())
}

/// Firings to bring up now, oldest first.
fn due<'a>(
    reminders: &'a [Reminder],
    now: i64,
    handled: &HashSet<(String, i64)>,
) -> Vec<&'a Reminder> {
    let mut due: Vec<&Reminder> = reminders
        .iter()
        .filter(|reminder| {
            !reminder.answered
                && reminder.fire_at <= now
                && reminder.fire_at > now - LATE_LIMIT_MS
                && !handled.contains(&(reminder.id.clone(), reminder.fire_at))
        })
        .collect();
    due.sort_by_key(|reminder| reminder.fire_at);
    due
}

fn next_firing(reminders: &[Reminder], now: i64) -> Option<i64> {
    reminders
        .iter()
        .filter(|reminder| !reminder.answered && reminder.fire_at > now)
        .map(|reminder| reminder.fire_at)
        .min()
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Snooze {
    TenMinutes,
    OneHour,
    Tomorrow,
}

/// The new firing instant, on a whole minute. Tomorrow means 09:00 local time.
fn snooze_until<Zone: TimeZone>(choice: Snooze, now: chrono::DateTime<Zone>) -> Option<i64> {
    let whole_minute = |ms: i64| (ms + 59_999).div_euclid(60_000) * 60_000;
    match choice {
        Snooze::TenMinutes => Some(whole_minute(now.timestamp_millis() + 10 * 60_000)),
        Snooze::OneHour => Some(whole_minute(now.timestamp_millis() + 60 * 60_000)),
        Snooze::Tomorrow => {
            let morning = now
                .date_naive()
                .checked_add_days(Days::new(1))?
                .and_time(NaiveTime::from_hms_opt(9, 0, 0)?);
            now.timezone()
                .from_local_datetime(&morning)
                .earliest()
                .map(|instant| instant.timestamp_millis())
        }
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn enabled(app: &AppHandle) -> bool {
    desktop::read_setting(app, SETTING_FILE).is_none_or(|value| value != "off")
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let next = check(&app).await;
            tokio::time::sleep(MIN_GAP).await;
            let until_next = next
                .map(|at| Duration::from_millis(u64::try_from(at - now_ms()).unwrap_or_default()));
            let wait = until_next.map_or(POLL, |wait| wait.min(POLL));
            let _ = tokio::time::timeout(wait, app.state::<Reminders>().wake.notified()).await;
        }
    });
}

pub fn wake(app: &AppHandle) {
    app.state::<Reminders>().wake.notify_one();
}

/// Reads the reminders, brings up those that are due, and returns the next firing.
async fn check(app: &AppHandle) -> Option<i64> {
    let account = app.state::<AppState>().require_active_account().ok();
    let Some(account) = account.filter(|_| enabled(app)) else {
        clear(app);
        return None;
    };
    let token = account::token_for_api(&account.server_origin, &account.user_id).ok()?;
    let response = opentodo_api::list_reminders(&account.server_origin, &token)
        .await
        .ok()?;
    let reminders = parse(&response).ok()?;
    let now = now_ms();
    let candidates: Vec<(String, String, i64)> = {
        let state = app.state::<Reminders>();
        let mut inner = state.inner.lock().ok()?;
        if inner.account_key != account.key() {
            *inner = Inner {
                account_key: account.key(),
                ..Inner::default()
            };
        }
        // A card answered, moved, or removed elsewhere leaves.
        inner.cards.retain(|card| {
            reminders.iter().any(|reminder| {
                reminder.id == card.id && reminder.fire_at == card.fire_at && !reminder.answered
            })
        });
        inner.handled.retain(|(_, at)| *at > now - LATE_LIMIT_MS);
        let room = MAX_CARDS.saturating_sub(inner.cards.len());
        due(&reminders, now, &inner.handled)
            .into_iter()
            .take(room)
            .map(|reminder| {
                (
                    reminder.id.clone(),
                    reminder.task_id.clone(),
                    reminder.fire_at,
                )
            })
            .collect()
    };
    let projects = if candidates.is_empty() {
        None
    } else {
        // Without the project list a reminder is still shown, just unnamed.
        opentodo_api::list_capture_suggestions(&account.server_origin, &token)
            .await
            .ok()
            .map(|suggestions| suggestions.projects)
    };
    for (id, task_id, fire_at) in candidates {
        let Ok(response) = opentodo_api::get_task(&account.server_origin, &token, &task_id).await
        else {
            continue;
        };
        let Ok(task) = task_view::task_detail(&response) else {
            continue;
        };
        let present = |key: &str| response.get(key).is_some_and(|value| !value.is_null());
        // A graduated habit stays quiet, as in OpenTodo.
        let gone = present("deleted_at") || present("habit_graduated_at");
        let project = match (&task.project_id, &projects) {
            (Some(wanted), Some(projects)) => {
                match projects.iter().find(|project| &project.id == wanted) {
                    Some(project) => Some(project),
                    // Archived or trashed: it may fire once the project returns.
                    None => continue,
                }
            }
            _ => None,
        };
        let state = app.state::<Reminders>();
        let mut inner = state.inner.lock().ok()?;
        if inner.account_key != account.key() {
            return None;
        }
        inner.handled.insert((id.clone(), fire_at));
        if task.completed || gone {
            continue;
        }
        inner.cards.retain(|card| card.id != id);
        inner.cards.push(Card {
            id,
            task_id,
            fire_at,
            title: task.title.chars().take(300).collect(),
            due: task.due,
            priority: u64::from(task.priority),
            recurring: task.recurrence.is_some(),
            project: project.map(|project| project.name.clone()),
            project_color: project.and_then(|project| project.color.clone()),
        });
    }
    render(app);
    next_firing(&reminders, now_ms())
}

fn clear(app: &AppHandle) {
    if let Ok(mut inner) = app.state::<Reminders>().inner.lock() {
        inner.cards.clear();
        inner.handled.clear();
    }
    render(app);
}

/// Hides the window without cards, and otherwise has it read them. It appears
/// once it has drawn them and reported its height.
fn render(app: &AppHandle) {
    let empty = app
        .state::<Reminders>()
        .inner
        .lock()
        .map_or(true, |inner| inner.cards.is_empty());
    let handle = app.clone();
    let scheduled = app.run_on_main_thread(move || {
        let window = handle.get_webview_window(LABEL);
        match (window, empty) {
            (Some(window), true) => {
                let _ = window.hide();
            }
            (Some(window), false) => {
                let _ =
                    window.eval("window.dispatchEvent(new Event('buddy-for-opentodo-reminders'));");
            }
            (None, false) => {
                if let Err(error) = create(&handle) {
                    eprintln!("{error}");
                }
            }
            (None, true) => {}
        }
    });
    if scheduled.is_err() {
        eprintln!("Could not schedule the reminder window");
    }
}

fn create(app: &AppHandle) -> Result<(), String> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("OpenTodo Reminder")
        .inner_size(WIDTH, 200.0)
        // GTK cannot resize a fixed window; without a frame there is no handle anyway.
        .resizable(cfg!(target_os = "linux"))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .accept_first_mouse(true)
        .visible(false)
        .initialization_script("window.__BUDDY_REMINDER__ = true;");
    // A reminder must not take the keyboard from whatever is being typed.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.focusable(false);
    let window = builder
        .build()
        .map_err(|_| "Could not create the reminder window")?;
    #[cfg(target_os = "macos")]
    desktop::configure_floating_panel(&window)?;
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

/// The top right corner of a work area, or the bottom right beside a bottom bar.
fn corner(work: (f64, f64, f64, f64), size: (f64, f64), bottom: bool) -> (f64, f64) {
    let (x, y, width, height) = work;
    let left = (x + width - size.0 - MARGIN).max(x);
    let top = if bottom {
        (y + height - size.1 - MARGIN).max(y)
    } else {
        y + MARGIN
    };
    (left, top)
}

fn arrange(app: &AppHandle, window: &WebviewWindow, height: f64) {
    let _ = window.set_size(LogicalSize::new(WIDTH, height));
    // Once visible it stays put; otherwise it appears on the screen in use.
    let monitor = if window.is_visible().unwrap_or(false) {
        window.current_monitor().ok().flatten()
    } else {
        app.cursor_position()
            .ok()
            .and_then(|at| app.monitor_from_point(at.x, at.y).ok().flatten())
            .or_else(|| app.primary_monitor().ok().flatten())
    };
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (x, y) = corner(
        (
            f64::from(area.position.x),
            f64::from(area.position.y),
            f64::from(area.size.width),
            f64::from(area.size.height),
        ),
        (WIDTH * scale, height * scale),
        cfg!(target_os = "windows"),
    );
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderData {
    card: Option<Card>,
    waiting: usize,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ReminderAction {
    Done { id: String },
    Snooze { id: String, choice: Snooze },
    Dismiss { id: String },
    StartTimer { id: String },
    Open { id: String },
}

impl ReminderAction {
    fn id(&self) -> &str {
        match self {
            Self::Done { id }
            | Self::Snooze { id, .. }
            | Self::Dismiss { id }
            | Self::StartTimer { id }
            | Self::Open { id } => id,
        }
    }
}

fn require_card(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == LABEL {
        Ok(())
    } else {
        Err("Reminders are available to their own window only.".into())
    }
}

#[tauri::command]
pub fn reminder_data(app: AppHandle, window: WebviewWindow) -> Result<ReminderData, String> {
    require_card(&window)?;
    let state = app.state::<Reminders>();
    let inner = state
        .inner
        .lock()
        .map_err(|_| "Could not read the reminders")?;
    Ok(ReminderData {
        card: inner.cards.first().cloned(),
        waiting: inner.cards.len().saturating_sub(1),
    })
}

/// Fits the window to the card drawn and shows it, without taking the keyboard.
#[tauri::command]
pub fn reminder_resize(app: AppHandle, window: WebviewWindow, height: f64) -> Result<(), String> {
    require_card(&window)?;
    if !height.is_finite() {
        return Err("The height is invalid.".into());
    }
    let height = height.clamp(100.0, 420.0);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<Reminders>();
        let Ok(mut inner) = state.inner.lock() else {
            return;
        };
        if inner.cards.is_empty() {
            return;
        }
        inner.height = Some(height);
        drop(inner);
        arrange(&handle, &window, height);
        if !window.is_visible().unwrap_or(false)
            && desktop::show_without_focus(&handle, &window).is_err()
        {
            eprintln!("Could not show the reminder");
        }
    })
    .map_err(|_| "Could not resize the reminder".to_owned())
}

fn card(app: &AppHandle, account: &ActiveAccount, reminder_id: &str) -> Result<Card, String> {
    let state = app.state::<Reminders>();
    let inner = state
        .inner
        .lock()
        .map_err(|_| "Could not read the reminders")?;
    inner
        .cards
        .iter()
        .find(|card| card.id == reminder_id && inner.account_key == account.key())
        .cloned()
        .ok_or_else(|| "This reminder is no longer shown.".into())
}

fn remove(app: &AppHandle, reminder_id: &str) {
    if let Ok(mut inner) = app.state::<Reminders>().inner.lock() {
        inner.cards.retain(|card| card.id != reminder_id);
    }
    render(app);
}

#[tauri::command]
pub async fn reminder_action(
    app: AppHandle,
    window: WebviewWindow,
    action: ReminderAction,
) -> Result<(), String> {
    require_card(&window)?;
    let app_state = app.state::<AppState>();
    let account = app_state.require_active_account()?;
    let shown = card(&app, &account, action.id())?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let origin = &account.server_origin;
    let dismissal = json!({ "dismissed_at": now_ms() });
    match &action {
        ReminderAction::Done { .. } => {
            // Read first, so that a repeating task already moved on is left alone.
            let raw = opentodo_api::get_task(origin, &token, &shown.task_id).await?;
            let current = task_view::task_detail(&raw)?;
            if !current.completed && current.due == shown.due {
                let done = habits::complete(origin, &token, &shown.task_id, &raw).await?;
                let task = task_view::task_detail(&done.task)?;
                // A habit counted by amount may stay due, so answer this firing too. The
                // amount is written already: a failure here must not offer Done again.
                if done.progress.is_some() && task.due == shown.due {
                    let _ =
                        opentodo_api::patch_reminder(origin, &token, &shown.id, &dismissal).await;
                }
                search::refresh(&app, &task, desktop::shows_completed_in_search(&app));
                tray_tasks::wake(&app);
                timer::wake(&app);
            } else {
                opentodo_api::patch_reminder(origin, &token, &shown.id, &dismissal).await?;
            }
        }
        ReminderAction::Snooze { choice, .. } => {
            let fire_at =
                snooze_until(*choice, Local::now()).ok_or("Could not work out the new time.")?;
            opentodo_api::patch_reminder(
                origin,
                &token,
                &shown.id,
                &json!({ "fire_at": fire_at, "delivered_at": null, "dismissed_at": null }),
            )
            .await?;
        }
        ReminderAction::Dismiss { .. } => {
            opentodo_api::patch_reminder(origin, &token, &shown.id, &dismissal).await?;
        }
        ReminderAction::StartTimer { .. } => {
            timer::switch(&app, &shown.task_id, true).await?;
            opentodo_api::patch_reminder(origin, &token, &shown.id, &dismissal).await?;
        }
        // Opening is not an answer; the reminder stays unanswered on the server.
        ReminderAction::Open { .. } => {
            app_state.remember_created(&account, Owner::Task, &shown.task_id)?;
            tray_tasks::request(&app, &shown.task_id)?;
        }
    }
    remove(&app, &shown.id);
    wake(&app);
    Ok(())
}

#[tauri::command]
pub fn get_reminders_enabled(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    Ok(enabled(&app))
}

#[tauri::command]
pub fn set_reminders_enabled(
    app: AppHandle,
    window: WebviewWindow,
    show: bool,
) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    desktop::write_setting(&app, SETTING_FILE, if show { "on" } else { "off" })?;
    wake(&app);
    Ok(show)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use chrono::{FixedOffset, TimeZone};
    use serde_json::json;

    use super::{corner, due, next_firing, parse, snooze_until, Snooze, LATE_LIMIT_MS};

    #[test]
    fn a_later_delivery_of_a_repeating_task_is_a_new_firing() {
        const DAY: i64 = 24 * 60 * 60 * 1000;
        let reminder = |kind: &str, delivered: i64, dismissed: i64| {
            let response = serde_json::json!({ "reminders": [{
                "id": "r", "task_id": "t", "kind": kind, "fire_at": DAY,
                "delivered_at": delivered, "dismissed_at": dismissed,
            }] });
            let found = super::parse(&response).unwrap().remove(0);
            (found.fire_at, found.answered)
        };
        // Delivered on time, then dismissed: the stored firing, answered.
        assert_eq!(reminder("relative", DAY + 5_000, DAY + 9_000), (DAY, true));
        // Two days on, the dismissal belongs to the earlier firing.
        assert_eq!(reminder("relative", 3 * DAY, DAY + 9_000), (3 * DAY, false));
        assert_eq!(reminder("relative", 3 * DAY, 3 * DAY + 1), (3 * DAY, true));
        // Only reminders relative to the due time repeat.
        assert_eq!(reminder("absolute", 3 * DAY, DAY + 9_000), (DAY, true));
    }

    #[test]
    fn brings_up_each_unanswered_firing_once() {
        let now = 100 * LATE_LIMIT_MS;
        let reminder = |id: &str, fire_at: i64, dismissed: Option<i64>| json!({ "id": id, "task_id": "t1", "kind": "absolute", "fire_at": fire_at, "dismissed_at": dismissed });
        let list = parse(&json!({ "reminders": [
            reminder("now", now - 1000, None),
            reminder("again", now - 2000, Some(now - 50_000)),
            reminder("answered", now - 1000, Some(now)),
            reminder("old", now - LATE_LIMIT_MS - 1, None),
            reminder("later", now + 5000, None),
            { "id": "place", "task_id": "t1", "kind": "arrive", "fire_at": null },
            { "id": "gone", "task_id": "t1", "fire_at": now, "deleted_at": 1 },
        ] }))
        .unwrap();
        let ids = |handled: &HashSet<(String, i64)>| -> Vec<String> {
            due(&list, now, handled)
                .iter()
                .map(|r| r.id.clone())
                .collect()
        };
        assert_eq!(ids(&HashSet::new()), ["again", "now"]);
        assert_eq!(ids(&HashSet::from([("now".into(), now - 1000)])), ["again"]);
        assert_eq!(next_firing(&list, now), Some(now + 5000));
    }

    #[test]
    fn snoozes_to_a_whole_minute_or_tomorrow_morning() {
        let zone = FixedOffset::east_opt(3600).unwrap();
        let now = zone.with_ymd_and_hms(2026, 12, 4, 22, 15, 30).unwrap();
        let at = |day, hour, minute| {
            zone.with_ymd_and_hms(2026, 12, day, hour, minute, 0)
                .unwrap()
                .timestamp_millis()
        };
        assert_eq!(snooze_until(Snooze::TenMinutes, now), Some(at(4, 22, 26)));
        assert_eq!(snooze_until(Snooze::OneHour, now), Some(at(4, 23, 16)));
        assert_eq!(snooze_until(Snooze::Tomorrow, now), Some(at(5, 9, 0)));
    }

    #[test]
    fn sits_in_a_corner_of_the_work_area() {
        let work = (0.0, 25.0, 1000.0, 800.0);
        assert_eq!(corner(work, (370.0, 200.0), false), (624.0, 31.0));
        assert_eq!(corner(work, (370.0, 200.0), true), (624.0, 619.0));
    }
}
