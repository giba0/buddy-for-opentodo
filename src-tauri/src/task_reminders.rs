//! The reminders of the task on screen: listed, added, changed, and removed.
//! Only reminders of the task shown can be touched, and only those last listed.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, State, WebviewWindow};

use crate::{account, opentodo_api, reminders, task_view, AppState};

/// The server's own limit for one task.
const MAX_SHOWN: usize = 10;
/// A year, in minutes, as the server allows.
const MAX_OFFSET: i64 = 525_600;

/// The server, task, and reminders last listed: only those can be changed.
static LISTED: Mutex<Option<(String, String, Vec<String>)>> = Mutex::new(None);

/// Forgets the listing, after signing out.
pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    id: String,
    /// `relative`, `deadline`, `absolute`, or a location kind that only the phone app handles.
    kind: String,
    offset_minutes: Option<i64>,
    /// When it fires, in Unix milliseconds; none while its task has no date.
    fire_at: Option<i64>,
    /// Location reminders are shown but not changed here.
    editable: bool,
}

fn parse(list: &Value, task_id: &str) -> Vec<Reminder> {
    let mut found: Vec<Reminder> = list
        .get("reminders")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|reminder| {
            reminder.get("task_id").and_then(Value::as_str) == Some(task_id)
                && reminder.get("deleted_at").is_none_or(Value::is_null)
        })
        .filter_map(|reminder| {
            let kind = reminder
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("absolute");
            Some(Reminder {
                id: reminder.get("id").and_then(Value::as_str)?.to_owned(),
                kind: kind.to_owned(),
                offset_minutes: reminder.get("offset_minutes").and_then(Value::as_i64),
                fire_at: reminder.get("fire_at").and_then(Value::as_i64),
                editable: matches!(kind, "relative" | "deadline" | "absolute"),
            })
        })
        .collect();
    // Those that fire first come first; one without a date goes last.
    found.sort_by_key(|reminder| reminder.fire_at.unwrap_or(i64::MAX));
    found.truncate(MAX_SHOWN);
    found
}

/// The body that adds a reminder of this kind, or why it cannot be.
fn new_body(
    task_id: &str,
    kind: &str,
    offset_minutes: Option<i64>,
    fire_at: Option<i64>,
) -> Result<Value, String> {
    match (kind, offset_minutes, fire_at) {
        ("relative" | "deadline", Some(offset), None) if (-MAX_OFFSET..=0).contains(&offset) => {
            Ok(json!({ "task_id": task_id, "kind": kind, "offset_minutes": offset }))
        }
        ("absolute", None, Some(at)) if at > 0 && at % 60_000 == 0 => {
            Ok(json!({ "task_id": task_id, "kind": "absolute", "fire_at": at }))
        }
        _ => Err("This reminder is not valid.".into()),
    }
}

/// The fields that change a reminder; its kind never changes.
fn change_body(offset_minutes: Option<i64>, fire_at: Option<i64>) -> Result<Value, String> {
    match (offset_minutes, fire_at) {
        (Some(offset), None) if (-MAX_OFFSET..=0).contains(&offset) => {
            Ok(json!({ "offset_minutes": offset }))
        }
        (None, Some(at)) if at > 0 && at % 60_000 == 0 => Ok(json!({ "fire_at": at })),
        _ => Err("This reminder is not valid.".into()),
    }
}

fn require_listed(origin: &str, task_id: &str, reminder_id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the reminders.")?
        .as_ref()
        .is_some_and(|(server, task, ids)| {
            server == origin && task == task_id && ids.iter().any(|id| id == reminder_id)
        });
    if listed {
        Ok(())
    } else {
        Err("Reload the task to change this reminder.".into())
    }
}

#[tauri::command]
pub async fn task_reminders(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Vec<Reminder>, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let list = opentodo_api::list_reminders(&account.server_origin, &token).await?;
    let found = parse(&list, &task_id);
    *LISTED.lock().map_err(|_| "Could not read the reminders.")? = Some((
        account.server_origin.clone(),
        task_id,
        found.iter().map(|reminder| reminder.id.clone()).collect(),
    ));
    Ok(found)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn add_reminder(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    kind: String,
    offset_minutes: Option<i64>,
    fire_at: Option<i64>,
    idempotency_key: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let body = new_body(&task_id, &kind, offset_minutes, fire_at)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::create_task_reminder(&account.server_origin, &token, &body, &idempotency_key)
        .await?;
    reminders::wake(&app);
    Ok(())
}

#[tauri::command]
pub async fn change_reminder(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    reminder_id: String,
    offset_minutes: Option<i64>,
    fire_at: Option<i64>,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &reminder_id)?;
    let change = change_body(offset_minutes, fire_at)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::patch_reminder(&account.server_origin, &token, &reminder_id, &change).await?;
    reminders::wake(&app);
    Ok(())
}

#[tauri::command]
pub async fn remove_reminder(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    reminder_id: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &reminder_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::delete_reminder(&account.server_origin, &token, &reminder_id).await?;
    reminders::wake(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{change_body, new_body, parse};

    #[test]
    fn lists_only_this_tasks_live_reminders_by_firing_time() {
        let list = json!({ "reminders": [
            { "id": "late", "task_id": "t", "kind": "relative", "offset_minutes": 0, "fire_at": 900 },
            { "id": "early", "task_id": "t", "kind": "absolute", "fire_at": 100 },
            { "id": "none", "task_id": "t", "kind": "relative", "offset_minutes": -30, "fire_at": null },
            { "id": "gone", "task_id": "t", "kind": "absolute", "fire_at": 1, "deleted_at": 5 },
            { "id": "other", "task_id": "u", "kind": "absolute", "fire_at": 1 },
            { "id": "place", "task_id": "t", "kind": "arrive", "fire_at": null }
        ] });
        let found = parse(&list, "t");
        let ids: Vec<_> = found.iter().map(|reminder| reminder.id.as_str()).collect();
        assert_eq!(ids, ["early", "late", "none", "place"]);
        assert!(found[0].editable && !found[3].editable);
    }

    #[test]
    fn only_valid_reminders_are_written() {
        assert!(new_body("t", "relative", Some(-30), None).is_ok());
        assert!(new_body("t", "deadline", Some(0), None).is_ok());
        assert!(new_body("t", "absolute", None, Some(120_000)).is_ok());
        // After the due time, a fraction of a minute, no time, or a place.
        assert!(new_body("t", "relative", Some(5), None).is_err());
        assert!(new_body("t", "relative", Some(-600_000), None).is_err());
        assert!(new_body("t", "absolute", None, Some(90_000)).is_err());
        assert!(new_body("t", "absolute", None, None).is_err());
        assert!(new_body("t", "arrive", None, None).is_err());
        assert!(change_body(Some(-10), None).is_ok());
        assert!(change_body(None, Some(60_000)).is_ok());
        assert!(change_body(Some(-10), Some(60_000)).is_err());
    }
}
