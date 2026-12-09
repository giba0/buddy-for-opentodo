//! What changed in the task on screen, read from the server's history. Nothing is
//! written, and nothing is kept: the entries are described here and sent to the
//! window that asked.

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::{account, notes, opentodo_api, task_view, AppState};

/// The newest change sets shown; older ones stay in OpenTodo.
const MAX_SETS: usize = 50;
/// The most lines one change set shows.
const MAX_LINES: usize = 8;
/// A value is shortened to this many characters.
const MAX_VALUE: usize = 60;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Unix milliseconds.
    at: Option<i64>,
    /// "You", "A teammate", or "An assistant".
    who: String,
    lines: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    /// Newest first.
    entries: Vec<Entry>,
    /// The server has older changes than these.
    more: bool,
}

/// A readable name for a field the server records.
fn label(field: &str) -> Option<&'static str> {
    Some(match field {
        "title" => "Title",
        "priority" => "Priority",
        "due" => "Due",
        "deadline" => "Deadline",
        "start" => "Start",
        "estimate_minutes" => "Estimate",
        "recurrence" => "Repeats",
        "labels" => "Labels",
        "project_id" => "Project",
        "section_id" => "Section",
        "assignee_id" => "Assignee",
        "parent_id" => "Parent task",
        "day" => "Day",
        "description" => "Description",
        "notes_doc" => "Description",
        "completed_at" => "Completed",
        "deleted_at" => "Trash",
        "skipped" => "Skipped",
        _ => return None,
    })
}

fn is_empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(text) => text.is_empty(),
        Value::Array(items) => items.is_empty(),
        _ => false,
    }
}

/// A value for display, or none when it is not worth showing.
fn show(value: &Value) -> Option<String> {
    let text = match value {
        Value::Null => return Some("none".into()),
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        Value::Bool(flag) => if *flag { "yes" } else { "no" }.into(),
        Value::Array(items) => items
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(", "),
        // A date with a time, or anything structured, is shown by its text parts.
        Value::Object(map) => ["date", "time"]
            .iter()
            .filter_map(|key| map.get(*key).and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(" "),
    };
    if text.is_empty() {
        return Some("none".into());
    }
    let mut shown: String = text.chars().take(MAX_VALUE).collect();
    if text.chars().count() > MAX_VALUE {
        shown.push('…');
    }
    Some(shown)
}

/// One line for a change, or none for one that is lost, unknown, or empty.
fn describe(change: &Value) -> Option<String> {
    if change.get("lost") == Some(&Value::Bool(true)) {
        return None;
    }
    let field = change.get("field").and_then(Value::as_str)?;
    let name = label(field)?;
    let null = Value::Null;
    let (from, to) = (
        change.get("from").unwrap_or(&null),
        change.get("to").unwrap_or(&null),
    );
    Some(match field {
        // Their text can be long and private to read at a glance.
        "description" | "notes_doc" => format!("{name} changed"),
        "completed_at" => if is_empty(to) {
            "Reopened"
        } else {
            "Completed"
        }
        .into(),
        "deleted_at" => if is_empty(to) {
            "Restored from the Trash"
        } else {
            "Moved to the Trash"
        }
        .into(),
        // Identifiers mean nothing on their own.
        "project_id" | "section_id" | "assignee_id" | "parent_id" => format!("{name} changed"),
        _ => format!("{name}: {} → {}", show(from)?, show(to)?),
    })
}

fn who(set: &Value, user_id: &str) -> String {
    let device = set
        .get("device")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if device.starts_with("agent") {
        "An assistant".into()
    } else if set.get("userId").and_then(Value::as_str) == Some(user_id) {
        "You".into()
    } else {
        "A teammate".into()
    }
}

fn parse(response: &Value, user_id: &str) -> History {
    let mut entries: Vec<Entry> = response
        .get("changeSets")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|set| {
            let mut lines: Vec<String> = set
                .get("changes")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(describe)
                .collect();
            lines.dedup();
            if lines.is_empty() {
                return None;
            }
            lines.truncate(MAX_LINES);
            Some(Entry {
                at: set.get("ts").and_then(Value::as_i64),
                who: who(set, user_id),
                lines,
            })
        })
        .collect();
    // The server lists the oldest first.
    entries.reverse();
    entries.truncate(MAX_SETS);
    History {
        entries,
        more: response.get("more") == Some(&Value::Bool(true)),
    }
}

#[tauri::command]
pub async fn task_history(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<History, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response = opentodo_api::history(&account.server_origin, &token, "tasks", &task_id).await?;
    Ok(parse(&response, &account.user_id))
}

/// What changed in a note, with the same description as a task's.
#[tauri::command]
pub async fn note_history(
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: String,
) -> Result<History, String> {
    crate::desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    notes::require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response = opentodo_api::history(&account.server_origin, &token, "notes", &note_id).await?;
    Ok(parse(&response, &account.user_id))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{parse, History};

    #[test]
    fn describes_changes_newest_first_and_skips_the_unreadable() {
        let response = json!({ "more": true, "changeSets": [
            { "ts": 10, "userId": "me", "device": "server:1", "changes": [
                { "field": "title", "from": null, "to": "Draft" } ] },
            { "ts": 20, "userId": "bob", "device": "server:1", "changes": [
                { "field": "priority", "from": 4, "to": 1 },
                { "field": "description", "from": "a", "to": "b" },
                { "field": "completed_at", "from": null, "to": 99 },
                { "field": "title", "from": "x", "to": "y", "lost": true },
                { "field": "something_new", "from": 1, "to": 2 } ] },
            { "ts": 30, "userId": "me", "device": "agent:7", "changes": [
                { "field": "something_new", "from": 1, "to": 2 } ] },
            { "ts": 40, "userId": "me", "device": "agent:7", "changes": [
                { "field": "project_id", "from": "p1", "to": "p2" },
                { "field": "due", "from": null, "to": { "date": "2026-12-10", "time": "09:00" } } ] }
        ] });
        let History { entries, more } = parse(&response, "me");
        assert!(more);
        // The newest first; the set whose changes are all unknown is left out.
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].who, "An assistant");
        assert_eq!(
            entries[0].lines,
            ["Project changed", "Due: none → 2026-12-10 09:00"]
        );
        assert_eq!(entries[1].who, "A teammate");
        assert_eq!(
            entries[1].lines,
            ["Priority: 4 → 1", "Description changed", "Completed"]
        );
        assert_eq!(entries[2].who, "You");
        assert_eq!(entries[2].lines, ["Title: none → Draft"]);
    }

    #[test]
    fn long_values_are_shortened() {
        let response = json!({ "changeSets": [ { "ts": 1, "userId": "me", "changes": [
            { "field": "title", "from": "a", "to": "x".repeat(200) } ] } ] });
        let line = &parse(&response, "me").entries[0].lines[0];
        assert!(line.chars().count() < 90 && line.ends_with('…'));
    }
}
