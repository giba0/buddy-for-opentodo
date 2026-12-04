//! A single task shown inside Quick Add. Only tasks listed by the current search
//! can be read or changed, so the WebView cannot ask for arbitrary ones.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::{account, desktop, opentodo_api, search, AppState};

const MAX_LABELS: usize = 64;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDetail {
    pub id: String,
    pub title: String,
    pub description: String,
    pub completed: bool,
    pub due: Option<String>,
    pub deadline: Option<String>,
    pub priority: u8,
    pub project_id: Option<String>,
    pub label_ids: Vec<String>,
    pub recurrence: Option<String>,
}

#[derive(Serialize)]
pub struct TaskChange {
    /// False when the task had changed elsewhere and nothing was written.
    pub applied: bool,
    pub task: TaskDetail,
}

pub fn task_detail(task: &Value) -> Result<TaskDetail, String> {
    let invalid = || "OpenTodo returned an invalid task.".to_owned();
    let text = |key: &str| task.get(key).and_then(Value::as_str);
    let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
    if present("deleted_at") {
        return Err("This task is in the Trash.".into());
    }
    Ok(TaskDetail {
        id: text("id")
            .filter(|id| opentodo_api::valid_path_id(id))
            .ok_or_else(invalid)?
            .to_owned(),
        title: text("title")
            .ok_or_else(invalid)?
            .chars()
            .take(1000)
            .collect(),
        description: text("description").unwrap_or_default().to_owned(),
        completed: present("completed_at"),
        due: opentodo_api::due_text(task),
        deadline: text("deadline").map(|date| date.chars().take(10).collect()),
        priority: task
            .get("priority")
            .and_then(Value::as_u64)
            .filter(|priority| (1..=4).contains(priority))
            .map_or(4, |priority| priority as u8),
        project_id: text("project_id").map(str::to_owned),
        label_ids: task
            .get("labels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .take(MAX_LABELS)
            .map(str::to_owned)
            .collect(),
        recurrence: text("recurrence")
            .filter(|rule| !rule.is_empty())
            .map(|rule| rule.chars().take(200).collect()),
    })
}

async fn fetch(
    window: &WebviewWindow,
    state: &AppState,
    task_id: &str,
) -> Result<(String, String, TaskDetail), String> {
    if window.label() != "capture" {
        return Err("Tasks can be viewed from Quick Add only.".into());
    }
    let account = state.require_active_account()?;
    search::require_listed(window.app_handle(), &account.key(), task_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let task = opentodo_api::get_task(&account.server_origin, &token, task_id).await?;
    Ok((account.server_origin, token, task_detail(&task)?))
}

#[tauri::command]
pub async fn get_task(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<TaskDetail, String> {
    Ok(fetch(&window, &state, &task_id).await?.2)
}

/// Completes or reopens the task as it was shown. Reading it first keeps a retry
/// from completing the next occurrence of a recurring task.
#[tauri::command]
pub async fn set_task_completed(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    completed: bool,
    expected_due: Option<String>,
) -> Result<TaskChange, String> {
    let (origin, token, current) = fetch(&window, &state, &task_id).await?;
    if current.completed == completed || current.due != expected_due {
        return Ok(TaskChange {
            applied: false,
            task: current,
        });
    }
    let updated = opentodo_api::set_task_completed(&origin, &token, &task_id, completed).await?;
    let task = task_detail(&updated)?;
    let show_completed = desktop::shows_completed_in_search(&app);
    search::refresh(&app, &task, show_completed);
    Ok(TaskChange {
        applied: true,
        task,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::task_detail;

    #[test]
    fn reads_only_the_shown_fields() {
        let task = task_detail(&json!({
            "id": "t1", "title": "Pay rent", "description": "**now**", "priority": 2,
            "due": { "date": "2026-12-05", "time": "09:00" }, "labels": ["l1", 3],
            "recurrence": "", "completed_at": null, "notes_doc": "secret"
        }))
        .unwrap();
        assert_eq!(task.due.as_deref(), Some("2026-12-05 09:00"));
        assert_eq!(task.label_ids, ["l1"]);
        assert!(!task.completed && task.recurrence.is_none());
        assert!(task_detail(&json!({ "id": "t1", "title": "x", "deleted_at": 1 })).is_err());
    }
}
