//! Overdue and today's tasks for the tray panel. The list is bounded, held only
//! in memory, and sent to that panel alone.

use std::{
    collections::HashSet,
    sync::Mutex,
    time::{Duration, Instant},
};

use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tokio::sync::Notify;

use crate::{
    account, desktop, habits, opentodo_api, opentodo_api::Owner, planner, search, task_view,
    time_format, timer, tray_panel, ActiveAccount, AppState,
};

const REFRESH_FILE: &str = "tray-refresh.txt";
const REFRESH_CHOICES: [u32; 5] = [0, 1, 5, 15, 30];
const DEFAULT_MINUTES: u32 = 5;
const MAX_PER_GROUP: usize = 30;
const MIN_GAP: Duration = Duration::from_secs(2);
const STALE_AFTER: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct TrayTasks {
    snapshot: Mutex<Option<Snapshot>>,
    /// A task chosen in the panel, waiting for Quick Add to show it.
    requested: Mutex<Option<String>>,
    /// Tasks completed from the panel, which it may reopen.
    reopenable: Mutex<HashSet<String>>,
    wake: Notify,
}

struct Snapshot {
    account_key: String,
    groups: Groups,
    projects: Vec<opentodo_api::CaptureProjectSuggestion>,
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
    /// The do date as shown, to notice a change made elsewhere before completing.
    due: Option<String>,
    recurring: bool,
    project_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelData {
    enabled: bool,
    connected: bool,
    overdue: Vec<Row>,
    today: Vec<Row>,
    overdue_total: usize,
    today_total: usize,
    updated: Option<String>,
    failed: bool,
    shortcut: String,
    timer: Option<timer::Running>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    id: String,
    title: String,
    priority: u64,
    date: String,
    time: Option<String>,
    recurring: bool,
    project: Option<String>,
    project_color: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TrayAction {
    Open { id: String },
    Complete { id: String },
    Reopen { id: String },
    StartTimer { id: String },
    StopTimer { id: String },
    Refresh,
    Planner,
    QuickAdd,
    OpenApp,
    Settings,
    Hide,
    Quit,
}

#[derive(Default, Serialize)]
pub struct ActionResult {
    message: Option<String>,
    /// A task that was just completed and can be reopened.
    undo: Option<String>,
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
            priority: task
                .get("priority")
                .and_then(Value::as_u64)
                .filter(|priority| (1..=4).contains(priority))
                .unwrap_or(4),
            due: opentodo_api::due_text(task),
            recurring: text("recurrence").is_some_and(|rule| !rule.is_empty()),
            project_id: text("project_id").map(str::to_owned),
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

fn rows(tasks: &[TrayTask], projects: &[opentodo_api::CaptureProjectSuggestion]) -> Vec<Row> {
    tasks
        .iter()
        .take(MAX_PER_GROUP)
        .map(|task| {
            let project = task
                .project_id
                .as_deref()
                .and_then(|id| projects.iter().find(|project| project.id == id));
            Row {
                id: task.id.clone(),
                title: task.title.clone(),
                priority: task.priority,
                date: task.date.format("%Y-%m-%d").to_string(),
                time: task.time.clone(),
                recurring: task.recurring,
                project: project.map(|project| project.name.clone()),
                project_color: project.and_then(|project| project.color.clone()),
            }
        })
        .collect()
}

fn refresh_minutes(app: &AppHandle) -> u32 {
    desktop::read_setting(app, REFRESH_FILE)
        .and_then(|value| value.parse().ok())
        .filter(|minutes| REFRESH_CHOICES.contains(minutes))
        .unwrap_or(DEFAULT_MINUTES)
}

/// Keeps the list current.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let minutes = refresh_minutes(&app);
            // The time format rides along, so it is read rarely (time_format.rs).
            tokio::join!(refresh(&app, minutes > 0), time_format::refresh(&app));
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
        let groups = group(&list, &account.user_id, Local::now().date_naive())?;
        // Project names are a courtesy; the list stands without them.
        let projects = opentodo_api::list_capture_suggestions(&account.server_origin, &token)
            .await
            .map(|suggestions| suggestions.projects)
            .unwrap_or_default();
        Ok::<_, String>((groups, projects))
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
            Ok((groups, projects)) => Snapshot {
                account_key: key,
                groups,
                projects,
                fetched: Some((Instant::now(), Local::now().format("%H:%M").to_string())),
                failed: false,
            },
            Err(_) => Snapshot {
                failed: true,
                ..previous.unwrap_or(Snapshot {
                    account_key: key,
                    groups: Groups::default(),
                    projects: Vec::new(),
                    fetched: None,
                    failed: true,
                })
            },
        });
    }
    render(app);
}

/// How many tasks are overdue or due today.
// Windows shows no text beside the tray icon, so nothing there counts them.
#[cfg(not(target_os = "windows"))]
pub fn due_count(app: &AppHandle) -> usize {
    app.state::<TrayTasks>()
        .snapshot
        .lock()
        .ok()
        .and_then(|snapshot| {
            let groups = &snapshot.as_ref()?.groups;
            Some(groups.overdue.len() + groups.today.len())
        })
        .unwrap_or_default()
}

/// Updates the text beside the icon and tells the panel to read again.
fn render(app: &AppHandle) {
    timer::refresh_tray_label(app);
    notify_panel(app);
}

pub fn notify_panel(app: &AppHandle) {
    tray_panel::notify(app);
    planner::notify(app);
}

/// The listed task, if it belongs to the connected account.
fn listed(
    app: &AppHandle,
    account: &ActiveAccount,
    task_id: &str,
) -> Result<Option<String>, String> {
    app.state::<TrayTasks>()
        .snapshot
        .lock()
        .map_err(|_| "Could not read the tray tasks")?
        .as_ref()
        .filter(|snapshot| snapshot.account_key == account.key())
        .and_then(|snapshot| {
            let groups = &snapshot.groups;
            groups
                .overdue
                .iter()
                .chain(&groups.today)
                .find(|task| task.id == task_id)
        })
        .map(|task| task.due.clone())
        .ok_or_else(|| "The task is no longer listed.".into())
}

fn forget(app: &AppHandle, task_id: &str) {
    if let Ok(mut slot) = app.state::<TrayTasks>().snapshot.lock() {
        if let Some(snapshot) = slot.as_mut() {
            snapshot.groups.overdue.retain(|task| task.id != task_id);
            snapshot.groups.today.retain(|task| task.id != task_id);
        }
    }
    render(app);
}

fn open(app: &AppHandle, task_id: &str) -> Result<(), String> {
    let app_state = app.state::<AppState>();
    let account = app_state.require_active_account()?;
    // The task being timed is shown in the panel even when it is not due.
    if timer::current(app).is_none_or(|running| running.task_id != task_id) {
        listed(app, &account, task_id)?;
    }
    // A task chosen here may be opened and changed in Quick Add.
    app_state.remember_created(&account, Owner::Task, task_id)?;
    request(app, task_id)
}

/// Has Quick Add show a task the caller has already allowed it to open.
pub fn request(app: &AppHandle, task_id: &str) -> Result<(), String> {
    *app.state::<TrayTasks>()
        .requested
        .lock()
        .map_err(|_| "Could not request the task")? = Some(task_id.to_owned());
    desktop::show_capture_window(app);
    Ok(())
}

/// Completes a listed task after reading it, so that a task changed elsewhere,
/// such as a repeating one already moved on, is not completed again.
async fn complete(app: &AppHandle, task_id: &str) -> Result<ActionResult, String> {
    let account = app.state::<AppState>().require_active_account()?;
    let shown_due = listed(app, &account, task_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let raw = opentodo_api::get_task(&account.server_origin, &token, task_id).await?;
    let current = task_view::task_detail(&raw)?;
    if current.completed || current.due != shown_due {
        wake(app);
        return Ok(ActionResult {
            message: Some("This task had changed. Nothing was written.".into()),
            undo: None,
        });
    }
    let done = habits::complete(&account.server_origin, &token, task_id, &raw).await?;
    let task = task_view::task_detail(&done.task)?;
    search::refresh(app, &task, desktop::shows_completed_in_search(app));
    if let Some(progress) = done.progress {
        // The day may still be open, so the refresh decides whether it stays listed.
        wake(app);
        return Ok(ActionResult {
            message: Some(format!("Checked in: {progress}.")),
            undo: None,
        });
    }
    forget(app, task_id);
    wake(app);
    if !task.completed {
        let next = task.due.unwrap_or_else(|| "no date".into());
        return Ok(ActionResult {
            message: Some(format!("Done. Next: {next}")),
            undo: None,
        });
    }
    app.state::<TrayTasks>()
        .reopenable
        .lock()
        .map_err(|_| "Could not track the completed task")?
        .insert(format!("{}\n{task_id}", account.key()));
    Ok(ActionResult {
        message: Some("Task completed.".into()),
        undo: Some(task_id.to_owned()),
    })
}

async fn reopen(app: &AppHandle, task_id: &str) -> Result<ActionResult, String> {
    let account = app.state::<AppState>().require_active_account()?;
    let key = format!("{}\n{task_id}", account.key());
    let known = app
        .state::<TrayTasks>()
        .reopenable
        .lock()
        .map_err(|_| "Could not read the completed task")?
        .remove(&key);
    if !known {
        return Err("Open the task to reopen it.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::set_task_completed(&account.server_origin, &token, task_id, false).await?;
    crate::subtasks::reopen_with_parent(&account.server_origin, &token, task_id).await;
    wake(app);
    Ok(ActionResult {
        message: Some("Task reopened.".into()),
        undo: None,
    })
}

fn require_panel(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == tray_panel::LABEL {
        Ok(())
    } else {
        Err("The task list is available to the tray panel only.".into())
    }
}

#[tauri::command]
pub fn tray_panel_data(app: AppHandle, window: WebviewWindow) -> Result<PanelData, String> {
    require_panel(&window)?;
    let account = app.state::<AppState>().require_active_account().ok();
    let state = app.state::<TrayTasks>();
    let slot = state
        .snapshot
        .lock()
        .map_err(|_| "Could not read the tray tasks")?;
    let snapshot = slot.as_ref().filter(|snapshot| {
        account
            .as_ref()
            .is_some_and(|account| account.key() == snapshot.account_key)
    });
    Ok(PanelData {
        enabled: refresh_minutes(&app) > 0,
        connected: account.is_some(),
        overdue: snapshot.map_or_else(Vec::new, |s| rows(&s.groups.overdue, &s.projects)),
        today: snapshot.map_or_else(Vec::new, |s| rows(&s.groups.today, &s.projects)),
        overdue_total: snapshot.map_or(0, |s| s.groups.overdue.len()),
        today_total: snapshot.map_or(0, |s| s.groups.today.len()),
        updated: snapshot.and_then(|s| s.fetched.as_ref().map(|(_, time)| time.clone())),
        failed: snapshot.is_some_and(|s| s.failed),
        shortcut: desktop::capture_shortcut_text(&app),
        timer: timer::current(&app),
    })
}

#[tauri::command]
pub async fn tray_panel_action(
    app: AppHandle,
    window: WebviewWindow,
    action: TrayAction,
) -> Result<ActionResult, String> {
    require_panel(&window)?;
    match action {
        TrayAction::Complete { id } => return complete(&app, &id).await,
        TrayAction::Reopen { id } => return reopen(&app, &id).await,
        TrayAction::StartTimer { id } => {
            let account = app.state::<AppState>().require_active_account()?;
            listed(&app, &account, &id)?;
            timer::switch(&app, &id, true).await?;
        }
        TrayAction::StopTimer { id } => timer::switch(&app, &id, false).await?,
        TrayAction::Refresh => {
            wake(&app);
            timer::wake(&app);
        }
        TrayAction::Hide => tray_panel::hide(&app),
        TrayAction::Open { id } => {
            tray_panel::hide(&app);
            open(&app, &id)?;
        }
        TrayAction::Planner => {
            tray_panel::hide(&app);
            desktop::show_page(&app, desktop::Page::Planner);
        }
        TrayAction::QuickAdd => {
            tray_panel::hide(&app);
            desktop::show_capture_window(&app);
        }
        TrayAction::OpenApp => {
            tray_panel::hide(&app);
            desktop::open_pwa_home_from_tray(&app);
        }
        TrayAction::Settings => {
            tray_panel::hide(&app);
            desktop::show_page(&app, desktop::Page::Settings);
        }
        TrayAction::Quit => app.exit(0),
    }
    Ok(ActionResult::default())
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
    desktop::require_capture_window(&window)?;
    Ok(refresh_minutes(&app))
}

#[tauri::command]
pub fn set_tray_refresh(
    app: AppHandle,
    window: WebviewWindow,
    minutes: u32,
) -> Result<u32, String> {
    desktop::require_capture_window(&window)?;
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

    use super::{group, rows};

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
        let overdue = rows(&groups.overdue, &[]);
        assert_eq!(overdue[0].id, "late");
        assert_eq!(overdue[0].date, "2026-12-01");
        assert!(overdue[0].project.is_none() && !overdue[0].recurring);
        assert_eq!(rows(&groups.today, &[])[0].time.as_deref(), Some("09:00"));
    }
}
