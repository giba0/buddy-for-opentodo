//! The time entries of the task on screen: listed, corrected, removed, and put
//! back. Only closed entries of the task shown, last listed, can be changed.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{account, opentodo_api, task_view, AppState};

/// The newest entries shown; older ones stay in OpenTodo.
const MAX_SHOWN: usize = 50;
/// A note is bounded before it is sent.
const MAX_NOTE: usize = 1_000;

/// The server, the task, and the closed entries last listed.
static LISTED: Mutex<Option<(String, String, Vec<String>)>> = Mutex::new(None);

/// Forgets the listing, after signing out.
pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: String,
    /// Unix milliseconds.
    started_at: i64,
    /// None while it runs.
    ended_at: Option<i64>,
    note: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Log {
    /// Newest first.
    entries: Vec<Entry>,
    /// Minutes in the closed entries shown.
    minutes: i64,
}

fn number(entry: &Value, camel: &str, snake: &str) -> Option<i64> {
    entry
        .get(camel)
        .or_else(|| entry.get(snake))
        .and_then(Value::as_i64)
}

fn parse(response: &Value) -> Log {
    let list = response
        .as_array()
        .or_else(|| response.get("entries").and_then(Value::as_array))
        .or_else(|| response.get("timeEntries").and_then(Value::as_array));
    let mut entries: Vec<Entry> = list
        .into_iter()
        .flatten()
        .filter(|entry| {
            entry
                .get("deletedAt")
                .or_else(|| entry.get("deleted_at"))
                .is_none_or(Value::is_null)
        })
        .filter_map(|entry| {
            Some(Entry {
                id: entry
                    .get("id")
                    .and_then(Value::as_str)
                    .filter(|id| opentodo_api::valid_path_id(id))?
                    .to_owned(),
                started_at: number(entry, "startedAt", "started_at")?,
                ended_at: number(entry, "endedAt", "ended_at"),
                note: entry
                    .get("note")
                    .and_then(Value::as_str)
                    .filter(|note| !note.trim().is_empty())
                    .map(|note| note.chars().take(MAX_NOTE).collect()),
            })
        })
        .collect();
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.started_at));
    entries.truncate(MAX_SHOWN);
    let minutes = entries
        .iter()
        .filter_map(|entry| Some((entry.ended_at? - entry.started_at).max(0) / 60_000))
        .sum();
    Log { entries, minutes }
}

/// The times and note to write, or why they cannot be.
fn checked(
    started_at: i64,
    ended_at: i64,
    note: Option<String>,
) -> Result<(i64, i64, Option<String>), String> {
    if started_at <= 0 || ended_at <= started_at {
        return Err("The end must be after the start.".into());
    }
    let note = note
        .map(|note| note.trim().to_owned())
        .filter(|note| !note.is_empty());
    if note
        .as_ref()
        .is_some_and(|note| note.chars().count() > MAX_NOTE)
    {
        return Err("A note can have up to 1,000 characters.".into());
    }
    Ok((started_at, ended_at, note))
}

fn require_listed(origin: &str, task_id: &str, entry_id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the time entries.")?
        .as_ref()
        .is_some_and(|(server, task, ids)| {
            server == origin && task == task_id && ids.iter().any(|id| id == entry_id)
        });
    if listed {
        Ok(())
    } else {
        Err("Reload the task to change this time entry.".into())
    }
}

#[tauri::command]
pub async fn time_entries(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Log, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response =
        opentodo_api::task_time_entries(&account.server_origin, &token, &task_id).await?;
    let log = parse(&response);
    *LISTED
        .lock()
        .map_err(|_| "Could not read the time entries.")? = Some((
        account.server_origin.clone(),
        task_id,
        log.entries
            .iter()
            .filter(|entry| entry.ended_at.is_some())
            .map(|entry| entry.id.clone())
            .collect(),
    ));
    Ok(log)
}

#[tauri::command]
pub async fn edit_time_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    entry_id: String,
    started_at: i64,
    ended_at: i64,
    note: Option<String>,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &entry_id)?;
    let (started_at, ended_at, note) = checked(started_at, ended_at, note)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::patch_time_entry(
        &account.server_origin,
        &token,
        &entry_id,
        &json!({ "startedAt": started_at, "endedAt": ended_at, "note": note.unwrap_or_default() }),
    )
    .await
}

#[tauri::command]
pub async fn delete_time_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    entry_id: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &entry_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::delete_time_entry(&account.server_origin, &token, &entry_id).await
}

/// Puts back an entry that was just deleted, with the same times and note.
#[tauri::command]
pub async fn restore_time_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    started_at: i64,
    ended_at: i64,
    note: Option<String>,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let (started_at, ended_at, note) = checked(started_at, ended_at, note)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::log_time_entry(
        &account.server_origin,
        &token,
        &task_id,
        started_at,
        ended_at,
        note.as_deref(),
    )
    .await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{checked, parse};

    #[test]
    fn lists_closed_and_running_entries_newest_first_with_the_total() {
        let response = json!({ "entries": [
            { "id": "a", "startedAt": 1_000_000, "endedAt": 1_000_000 + 45 * 60_000, "note": "Draft" },
            { "id": "b", "started_at": 9_000_000, "ended_at": null },
            { "id": "c", "startedAt": 500_000, "endedAt": 500_000 + 15 * 60_000, "deletedAt": 5 },
            { "id": "bad id!", "startedAt": 1, "endedAt": 2 }
        ] });
        let log = parse(&response);
        let ids: Vec<_> = log.entries.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, ["b", "a"]);
        assert_eq!(log.minutes, 45);
        assert_eq!(log.entries[1].note.as_deref(), Some("Draft"));
        assert!(log.entries[0].ended_at.is_none());
    }

    #[test]
    fn only_a_forward_span_is_written() {
        assert!(checked(10, 20, Some("  ".into())).unwrap().2.is_none());
        assert!(checked(20, 20, None).is_err());
        assert!(checked(0, 20, None).is_err());
        assert!(checked(1, 2, Some("x".repeat(1_001))).is_err());
    }
}
