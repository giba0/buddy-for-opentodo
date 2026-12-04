//! Overdue and today's tasks in the native tray menu. The list is bounded, held
//! only in memory, and never sent to a WebView; choosing a task opens it alone.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use chrono::{Local, NaiveDate};
use serde_json::Value;
use tauri::{
    menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem},
    AppHandle, Manager, State, WebviewWindow, Wry,
};
use tokio::sync::Notify;

use crate::{account, desktop, opentodo_api, opentodo_api::Owner, AppState};

const REFRESH_FILE: &str = "tray-refresh.txt";
const REFRESH_CHOICES: [u32; 5] = [0, 1, 5, 15, 30];
const DEFAULT_MINUTES: u32 = 5;
const MAX_PER_GROUP: usize = 10;
const MAX_TITLE_CHARS: usize = 48;
const MIN_GAP: Duration = Duration::from_secs(2);
const STALE_AFTER: Duration = Duration::from_secs(60);
/// The tasks go after Quick Add and its separator.
const MENU_POSITION: usize = 2;
const TASK_PREFIX: &str = "tray-task:";

#[derive(Default)]
pub struct TrayTasks {
    snapshot: Mutex<Option<Snapshot>>,
    menu: Mutex<Option<TrayMenu>>,
    /// A task chosen in the tray, waiting for Quick Add to show it.
    requested: Mutex<Option<String>>,
    wake: Notify,
}

struct TrayMenu {
    menu: Menu<Wry>,
    inserted: usize,
}

struct Snapshot {
    account_key: String,
    groups: Groups,
    /// The last successful fetch, and its time of day for the menu.
    fetched: Option<(Instant, String)>,
    failed: bool,
}

#[derive(Debug, Default, PartialEq)]
struct Groups {
    overdue: Vec<TrayTask>,
    today: Vec<TrayTask>,
}

#[derive(Debug, PartialEq)]
struct TrayTask {
    id: String,
    title: String,
    date: NaiveDate,
    time: Option<String>,
    priority: u64,
}

#[derive(Debug, PartialEq)]
enum Entry {
    Note(String),
    Task { id: String, text: String },
    More(usize),
    Refresh,
    Separator,
}

/// Open tasks of this user that are due, or have a deadline, today or earlier.
fn group(response: &Value, user_id: &str, today: NaiveDate) -> Result<Groups, String> {
    let tasks = response
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or("The OpenTodo server returned an invalid task list.")?;
    let day = |value: Option<&Value>| {
        value
            .and_then(Value::as_str)
            .and_then(|date| NaiveDate::parse_from_str(date, "%Y-%m-%d").ok())
    };
    let mut groups = Groups::default();
    for task in tasks {
        let text = |key: &str| task.get(key).and_then(Value::as_str);
        let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
        if present("completed_at")
            || present("deleted_at")
            || text("assignee_id").is_some_and(|assignee| assignee != user_id)
        {
            continue;
        }
        let due = task.get("due").filter(|due| due.is_object());
        let due_date = day(due.and_then(|due| due.get("date")));
        let Some(date) = [due_date, day(task.get("deadline"))]
            .into_iter()
            .flatten()
            .min()
        else {
            continue;
        };
        let (Some(id), Some(title)) = (
            text("id").filter(|id| opentodo_api::valid_path_id(id)),
            text("title"),
        ) else {
            continue;
        };
        if date > today {
            continue;
        }
        let entry = TrayTask {
            id: id.to_owned(),
            title: title.chars().take(300).collect(),
            date,
            time: due
                .filter(|_| due_date == Some(date))
                .and_then(|due| due.get("time"))
                .and_then(Value::as_str)
                .map(|time| time.chars().take(5).collect()),
            priority: task.get("priority").and_then(Value::as_u64).unwrap_or(4),
        };
        if date < today {
            groups.overdue.push(entry);
        } else {
            groups.today.push(entry);
        }
    }
    groups
        .overdue
        .sort_by(|a, b| (a.date, a.priority, &a.title).cmp(&(b.date, b.priority, &b.title)));
    // Timed tasks first, in order.
    groups.today.sort_by(|a, b| {
        (a.time.is_none(), &a.time, a.priority, &a.title).cmp(&(
            b.time.is_none(),
            &b.time,
            b.priority,
            &b.title,
        ))
    });
    Ok(groups)
}

/// One menu line. An ampersand would otherwise mark a keyboard mnemonic.
fn menu_text(title: &str) -> String {
    let flat = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut short: String = flat.chars().take(MAX_TITLE_CHARS).collect();
    if short.len() < flat.len() {
        short.push('…');
    }
    short.replace('&', "&&")
}

fn entries(groups: &Groups, fetched: Option<&str>, failed: bool) -> Vec<Entry> {
    let mut entries = Vec::new();
    let mut hidden = 0;
    for (name, tasks, overdue) in [
        ("Overdue", &groups.overdue, true),
        ("Today", &groups.today, false),
    ] {
        if tasks.is_empty() {
            continue;
        }
        entries.push(Entry::Note(format!("{name} ({})", tasks.len())));
        for task in tasks.iter().take(MAX_PER_GROUP) {
            let title = menu_text(&task.title);
            let text = if overdue {
                format!("{title} — {}", task.date.format("%b %-d"))
            } else if let Some(time) = &task.time {
                format!("{time}  {title}")
            } else {
                title
            };
            entries.push(Entry::Task {
                id: task.id.clone(),
                text,
            });
        }
        hidden += tasks.len().saturating_sub(MAX_PER_GROUP);
    }
    if hidden > 0 {
        entries.push(Entry::More(hidden));
    }
    if fetched.is_some() && entries.is_empty() {
        entries.push(Entry::Note("Nothing due today".into()));
    }
    entries.push(Entry::Note(match (fetched, failed) {
        (Some(time), false) => format!("Updated {time}"),
        (Some(time), true) => format!("Could not update · showing {time}"),
        (None, true) => "Could not load your tasks".into(),
        (None, false) => "Loading tasks…".into(),
    }));
    entries.push(Entry::Refresh);
    entries.push(Entry::Separator);
    entries
}

fn refresh_minutes(app: &AppHandle) -> u32 {
    desktop::read_setting(app, REFRESH_FILE)
        .and_then(|value| value.parse().ok())
        .filter(|minutes| REFRESH_CHOICES.contains(minutes))
        .unwrap_or(DEFAULT_MINUTES)
}

/// Hands over the tray menu and keeps its task section current.
pub fn start(app: &AppHandle, menu: Menu<Wry>) {
    if let Ok(mut slot) = app.state::<TrayTasks>().menu.lock() {
        *slot = Some(TrayMenu { menu, inserted: 0 });
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let minutes = refresh_minutes(&app);
            refresh(&app, minutes > 0).await;
            tokio::time::sleep(MIN_GAP).await;
            let state = app.state::<TrayTasks>();
            if minutes == 0 {
                state.wake.notified().await;
            } else {
                let wait = Duration::from_secs(u64::from(minutes) * 60);
                let _ = tokio::time::timeout(wait, state.wake.notified()).await;
            }
        }
    });
}

/// Asks for an update soon, such as after a change made here.
pub fn wake(app: &AppHandle) {
    app.state::<TrayTasks>().wake.notify_one();
}

pub fn wake_if_stale(app: &AppHandle) {
    let fresh = app
        .state::<TrayTasks>()
        .snapshot
        .lock()
        .ok()
        .and_then(|snapshot| snapshot.as_ref()?.fetched.as_ref().map(|(at, _)| *at))
        .is_some_and(|at| at.elapsed() < STALE_AFTER);
    if !fresh {
        wake(app);
    }
}

async fn refresh(app: &AppHandle, enabled: bool) {
    let account = enabled
        .then(|| app.state::<AppState>().require_active_account().ok())
        .flatten();
    let Some(account) = account else {
        if let Ok(mut snapshot) = app.state::<TrayTasks>().snapshot.lock() {
            *snapshot = None;
        }
        render(app);
        return;
    };
    let key = account.key();
    let result = async {
        let token = account::token_for_api(&account.server_origin, &account.user_id)?;
        let list = opentodo_api::list_tasks(&account.server_origin, &token).await?;
        group(&list, &account.user_id, Local::now().date_naive())
    }
    .await;
    // The account may have changed while the request ran.
    if app
        .state::<AppState>()
        .require_active_account()
        .map_or(true, |current| current.key() != key)
    {
        return;
    }
    if let Ok(mut slot) = app.state::<TrayTasks>().snapshot.lock() {
        let previous = slot.take().filter(|snapshot| snapshot.account_key == key);
        *slot = Some(match result {
            Ok(groups) => Snapshot {
                account_key: key,
                groups,
                fetched: Some((Instant::now(), Local::now().format("%H:%M").to_string())),
                failed: false,
            },
            Err(_) => Snapshot {
                failed: true,
                ..previous.unwrap_or(Snapshot {
                    account_key: key,
                    groups: Groups::default(),
                    fetched: None,
                    failed: true,
                })
            },
        });
    }
    render(app);
}

fn render(app: &AppHandle) {
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            if apply(&handle).is_err() {
                eprintln!("Could not update the tray tasks");
            }
        })
        .is_err()
    {
        eprintln!("Could not schedule the tray update");
    }
}

fn apply(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<TrayTasks>();
    let (list, count) = state
        .snapshot
        .lock()
        .ok()
        .and_then(|snapshot| {
            let snapshot = snapshot.as_ref()?;
            let fetched = snapshot.fetched.as_ref().map(|(_, time)| time.as_str());
            Some((
                entries(&snapshot.groups, fetched, snapshot.failed),
                snapshot.groups.overdue.len() + snapshot.groups.today.len(),
            ))
        })
        .unwrap_or_default();
    let Ok(mut slot) = state.menu.lock() else {
        return Ok(());
    };
    let Some(tray) = slot.as_mut() else {
        return Ok(());
    };
    while tray.inserted > 0 {
        tray.menu.remove_at(MENU_POSITION)?;
        tray.inserted -= 1;
    }
    for entry in list {
        let item: Box<dyn IsMenuItem<Wry>> = match entry {
            Entry::Note(text) => Box::new(MenuItem::new(app, text, false, None::<&str>)?),
            Entry::Task { id, text } => Box::new(MenuItem::with_id(
                app,
                format!("{TASK_PREFIX}{id}"),
                text,
                true,
                None::<&str>,
            )?),
            Entry::More(count) => Box::new(MenuItem::with_id(
                app,
                "open-pwa",
                format!("{count} more in OpenTodo"),
                true,
                None::<&str>,
            )?),
            Entry::Refresh => Box::new(MenuItem::with_id(
                app,
                "tray-refresh",
                "Refresh tasks",
                true,
                None::<&str>,
            )?),
            Entry::Separator => Box::new(PredefinedMenuItem::separator(app)?),
        };
        tray.menu
            .insert(item.as_ref(), MENU_POSITION + tray.inserted)?;
        tray.inserted += 1;
    }
    // Only macOS shows a count beside the icon.
    #[cfg(target_os = "macos")]
    if let Some(icon) = app.tray_by_id("main-tray") {
        let title = if count > 0 {
            count.to_string()
        } else {
            String::new()
        };
        icon.set_title(Some(title))?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = count;
    Ok(())
}

/// Handles the tray menu events of this module.
pub fn handle_menu_event(app: &AppHandle, id: &str) {
    if id == "tray-refresh" {
        wake(app);
    } else if let Some(task_id) = id.strip_prefix(TASK_PREFIX) {
        if let Err(error) = open(app, task_id) {
            eprintln!("Could not open the task: {error}");
        }
    }
}

fn open(app: &AppHandle, task_id: &str) -> Result<(), String> {
    let app_state = app.state::<AppState>();
    let account = app_state.require_active_account()?;
    let state = app.state::<TrayTasks>();
    let listed = state
        .snapshot
        .lock()
        .map_err(|_| "Could not read the tray tasks")?
        .as_ref()
        .filter(|snapshot| snapshot.account_key == account.key())
        .is_some_and(|snapshot| {
            let groups = &snapshot.groups;
            groups
                .overdue
                .iter()
                .chain(&groups.today)
                .any(|task| task.id == task_id)
        });
    if !listed {
        return Err("The task is no longer listed.".into());
    }
    // A task chosen here may be opened and changed in Quick Add.
    app_state.remember_created(&account, Owner::Task, task_id)?;
    *state
        .requested
        .lock()
        .map_err(|_| "Could not request the task")? = Some(task_id.to_owned());
    desktop::show_capture_window(app);
    Ok(())
}

#[tauri::command]
pub fn take_requested_task(
    window: WebviewWindow,
    state: State<'_, TrayTasks>,
) -> Result<Option<String>, String> {
    if window.label() != "capture" {
        return Err("Tasks can be viewed from Quick Add only.".into());
    }
    Ok(state
        .requested
        .lock()
        .map_err(|_| "Could not read the requested task")?
        .take())
}

#[tauri::command]
pub fn get_tray_refresh(app: AppHandle, window: WebviewWindow) -> Result<u32, String> {
    desktop::require_settings_window(&window)?;
    Ok(refresh_minutes(&app))
}

#[tauri::command]
pub fn set_tray_refresh(
    app: AppHandle,
    window: WebviewWindow,
    minutes: u32,
) -> Result<u32, String> {
    desktop::require_settings_window(&window)?;
    if !REFRESH_CHOICES.contains(&minutes) {
        return Err("Choose one of the listed intervals.".into());
    }
    desktop::write_setting(&app, REFRESH_FILE, &minutes.to_string())?;
    wake(&app);
    Ok(minutes)
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use serde_json::json;

    use super::{entries, group, menu_text, Entry};

    #[test]
    fn lists_my_open_tasks_due_by_today() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 4).unwrap();
        let groups = group(
            &json!({ "tasks": [
                { "id": "untimed", "title": "B", "due": { "date": "2026-12-04" } },
                { "id": "timed", "title": "C", "due": { "date": "2026-12-04", "time": "09:00" } },
                { "id": "late", "title": "A & B", "due": { "date": "2026-12-01" } },
                { "id": "deadline", "title": "D", "due": { "date": "2026-12-20" }, "deadline": "2026-12-04" },
                { "id": "future", "title": "E", "due": { "date": "2026-12-05" } },
                { "id": "done", "title": "F", "due": { "date": "2026-12-04" }, "completed_at": 1 },
                { "id": "theirs", "title": "G", "due": { "date": "2026-12-04" }, "assignee_id": "other" },
                { "id": "none", "title": "H" },
            ] }),
            "me",
            today,
        )
        .unwrap();
        let ids: Vec<&str> = groups.today.iter().map(|task| task.id.as_str()).collect();
        assert_eq!(ids, ["timed", "untimed", "deadline"]);
        let list = entries(&groups, Some("14:32"), false);
        assert_eq!(list[0], Entry::Note("Overdue (1)".into()));
        assert_eq!(
            list[1],
            Entry::Task {
                id: "late".into(),
                text: "A && B — Dec 1".into()
            }
        );
        assert!(list.contains(&Entry::Note("Updated 14:32".into())));
        assert_eq!(menu_text(&"x".repeat(60)).chars().count(), 49);
        assert_eq!(
            entries(&Default::default(), None, true)[0],
            Entry::Note("Could not load your tasks".into())
        );
    }
}
