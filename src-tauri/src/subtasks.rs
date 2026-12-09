//! Subtasks of the task on screen: listed, added, and completed with their
//! parent. The REST API writes only the fields it is sent, so what the web does
//! to a whole subtree is done here, one task at a time.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State, WebviewWindow};

use crate::{account, opentodo_api, planner, task_view, tray_tasks, AppState, Owner};

/// More than anyone lists under one task; the rest are counted, not shown.
const MAX_SHOWN: usize = 100;
/// More than this is a project's worth of work, not a task's.
const MAX_COMPLETED: usize = 200;
const MAX_TITLE_CHARS: usize = 500;

/// The server, task, and subtasks last completed together here: only those
/// are reopened with it.
static COMPLETED_WITH: Mutex<Option<(String, String, Vec<String>)>> = Mutex::new(None);

/// Forgets what was completed together, after signing out.
pub fn forget() {
    if let Ok(mut completed) = COMPLETED_WITH.lock() {
        *completed = None;
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Subtask {
    id: String,
    title: String,
    completed: bool,
    /// As the task screen reads it, so that completing one writes only what was shown.
    due: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Subtasks {
    items: Vec<Subtask>,
    done: usize,
    total: usize,
}

fn live(task: &Value) -> bool {
    task.get("deleted_at").is_none_or(Value::is_null)
}

fn text<'a>(task: &'a Value, key: &str) -> Option<&'a str> {
    task.get(key).and_then(Value::as_str)
}

fn all_tasks(list: &Value) -> Vec<&Value> {
    list.get("tasks")
        .and_then(Value::as_array)
        .map(|tasks| tasks.iter().filter(|task| live(task)).collect())
        .unwrap_or_default()
}

/// The tasks directly under `parent`, in the order the web lists them. A
/// subtask's own subtasks count toward it, not toward its parent.
fn direct(list: &Value, parent: &str) -> Subtasks {
    let mut found: Vec<&Value> = all_tasks(list)
        .into_iter()
        .filter(|task| text(task, "parent_id") == Some(parent))
        .collect();
    let position = |task: &Value| {
        task.get("position")
            .and_then(Value::as_f64)
            .unwrap_or_default()
    };
    found.sort_by(|a, b| position(a).total_cmp(&position(b)));
    let completed = |task: &Value| task.get("completed_at").is_some_and(|at| !at.is_null());
    let done = found.iter().filter(|task| completed(task)).count();
    let items = found
        .iter()
        .filter_map(|task| {
            Some(Subtask {
                id: text(task, "id")?.to_owned(),
                title: text(task, "title").unwrap_or_default().to_owned(),
                completed: completed(task),
                due: task_view::task_detail(task)
                    .ok()
                    .and_then(|detail| detail.due),
            })
        })
        .take(MAX_SHOWN)
        .collect();
    Subtasks {
        items,
        done,
        total: found.len(),
    }
}

/// Everything under `root`, at any depth, that is still open and does not
/// repeat (completing a repeating task only moves it on).
fn open_under(list: &Value, root: &str) -> Vec<String> {
    let tasks = all_tasks(list);
    let mut found = vec![root.to_owned()];
    let mut next = 0;
    while next < found.len() && found.len() <= MAX_COMPLETED {
        let parent = found[next].clone();
        for task in &tasks {
            let id = text(task, "id");
            if let (true, Some(id)) = (text(task, "parent_id") == Some(parent.as_str()), id) {
                if !found.iter().any(|known| known == id) {
                    found.push(id.to_owned());
                }
            }
        }
        next += 1;
    }
    found
        .into_iter()
        .skip(1)
        .filter(|id| {
            tasks.iter().any(|task| {
                text(task, "id") == Some(id.as_str())
                    && task.get("completed_at").is_none_or(Value::is_null)
                    && text(task, "recurrence").is_none_or(str::is_empty)
            })
        })
        .collect()
}

/// Completes the open subtasks of a parent just completed, as the web does by
/// default. Returns how many were completed.
pub async fn complete_with_parent(origin: &str, token: &str, parent: &str) -> usize {
    let Ok(list) = opentodo_api::list_tasks(origin, token).await else {
        return 0;
    };
    let open = open_under(&list, parent);
    // An account that keeps open subtasks leaves them alone; asked only when
    // there are some, so the common case costs no request.
    if !open.is_empty()
        && opentodo_api::keeps_open_subtasks(origin, token)
            .await
            .unwrap_or(false)
    {
        if let Ok(mut completed) = COMPLETED_WITH.lock() {
            *completed = None;
        }
        return 0;
    }
    let mut done = Vec::new();
    for id in open {
        if opentodo_api::set_task_completed(origin, token, &id, true)
            .await
            .is_ok()
        {
            done.push(id);
        }
    }
    let count = done.len();
    if let Ok(mut completed) = COMPLETED_WITH.lock() {
        *completed = (count > 0).then(|| (origin.to_owned(), parent.to_owned(), done));
    }
    count
}

/// Reopens the subtasks that were completed with a parent that is reopened now.
pub async fn reopen_with_parent(origin: &str, token: &str, parent: &str) {
    let ids = COMPLETED_WITH
        .lock()
        .ok()
        .and_then(|mut completed| match completed.take() {
            Some((server, root, ids)) if server == origin && root == parent => Some(ids),
            other => {
                *completed = other;
                None
            }
        });
    for id in ids.into_iter().flatten() {
        let _ = opentodo_api::set_task_completed(origin, token, &id, false).await;
    }
}

/// The direct subtasks of the task on screen.
#[tauri::command]
pub async fn subtasks(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Subtasks, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let list = opentodo_api::list_tasks(&account.server_origin, &token).await?;
    let found = direct(&list, &task_id);
    // A subtask shown here may be opened and completed from the same window.
    for subtask in &found.items {
        state.remember_created(&account, Owner::Task, &subtask.id)?;
    }
    Ok(found)
}

/// Adds a subtask under the task on screen, in its project.
#[tauri::command]
pub async fn add_subtask(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    title: String,
    idempotency_key: String,
) -> Result<Subtask, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let title = title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS {
        return Err("The title must be between 1 and 500 characters.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let parent = opentodo_api::get_task(&account.server_origin, &token, &task_id).await?;
    let parent = task_view::task_detail(&parent)?;
    let id = opentodo_api::create_subtask(
        &account.server_origin,
        &token,
        &task_id,
        parent.project_id.as_deref(),
        title,
        &idempotency_key,
    )
    .await?;
    state.remember_created(&account, Owner::Task, &id)?;
    planner::release(&app);
    tray_tasks::wake(&app);
    planner::notify(&app);
    Ok(Subtask {
        id,
        title: title.to_owned(),
        completed: false,
        due: None,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{direct, open_under};

    fn tasks() -> serde_json::Value {
        json!({ "tasks": [
            { "id": "p" },
            { "id": "b", "parent_id": "p", "title": "Book", "position": 2.0 },
            { "id": "a", "parent_id": "p", "title": "Pack", "position": 1.0, "completed_at": 5 },
            { "id": "gone", "parent_id": "p", "deleted_at": 7 },
            { "id": "deep", "parent_id": "b", "title": "Deep" },
            { "id": "loop", "parent_id": "b", "recurrence": "every day" },
            { "id": "other", "parent_id": "z" }
        ] })
    }

    #[test]
    fn lists_direct_subtasks_in_order_with_progress() {
        let found = direct(&tasks(), "p");
        let titles: Vec<_> = found.items.iter().map(|item| item.title.as_str()).collect();
        assert_eq!(titles, ["Pack", "Book"]);
        assert_eq!((found.done, found.total), (1, 2));
        assert!(found.items[0].completed && !found.items[1].completed);
        assert_eq!(direct(&tasks(), "nothing").total, 0);
    }

    #[test]
    fn completing_a_parent_takes_open_descendants_only() {
        // "a" is done, "gone" is deleted, "loop" only moves on when completed.
        assert_eq!(open_under(&tasks(), "p"), ["b", "deep"]);
        assert!(open_under(&tasks(), "other").is_empty());
    }
}
