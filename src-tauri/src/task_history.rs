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

/// A teammate's name as the server resolved it, shortened, or a stand-in.
fn actor_name(event: &Value, user_id: &str) -> String {
    if event
        .get("device")
        .and_then(Value::as_str)
        .is_some_and(|device| device.starts_with("agent"))
    {
        return "An assistant".into();
    }
    if event.get("actor").and_then(Value::as_str) == Some(user_id) {
        return "You".into();
    }
    let name: String = event
        .get("actorName")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .chars()
        .take(60)
        .collect();
    if name.is_empty() {
        "A teammate".into()
    } else {
        name
    }
}

/// What an event did, as a verb phrase that a title can follow.
fn verb(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "created" => "added",
        "completed" => "completed",
        "reopened" => "reopened",
        "deleted" => "moved to the Trash",
        "restored" => "restored",
        "rescheduled" => "rescheduled",
        "assigned" => "assigned",
        "unassigned" => "unassigned",
        "moved" => "moved",
        "archived" => "archived",
        "unarchived" => "unarchived",
        "edited" => "edited",
        "commented" => "commented on",
        "comment_edited" => "edited a comment on",
        "comment_deleted" => "deleted a comment on",
        _ => return None,
    })
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    /// Unix milliseconds.
    at: Option<i64>,
    /// "Ada completed “Milk”"; for a task's own list, without the title.
    text: String,
    lines: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    /// Newest first.
    events: Vec<Event>,
    more: bool,
}

fn parse_activity(response: &Value, user_id: &str, with_title: bool) -> Activity {
    let events = response
        .get("events")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|event| {
            let verb = verb(event.get("kind").and_then(Value::as_str)?)?;
            let who = actor_name(event, user_id);
            let title: String = event
                .get("taskTitle")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(80)
                .collect();
            let text = if with_title && !title.is_empty() {
                format!("{who} {verb} “{title}”")
            } else {
                format!("{who} {verb}")
            };
            let mut lines: Vec<String> = event
                .get("changes")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(describe)
                .collect();
            lines.dedup();
            lines.truncate(MAX_LINES);
            Some(Event {
                at: event.get("ts").and_then(Value::as_i64),
                text,
                lines,
            })
        })
        .take(MAX_SETS)
        .collect();
    Activity {
        events,
        more: response.get("more") == Some(&Value::Bool(true)),
    }
}

/// What people did on the task on screen, its comments included.
#[tauri::command]
pub async fn task_activity(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Activity, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response =
        opentodo_api::activity(&account.server_origin, &token, "tasks", &task_id).await?;
    Ok(parse_activity(&response, &account.user_id, false))
}

/// What people did in a project: its tasks, their comments, and the project.
#[tauri::command]
pub async fn project_activity(
    window: WebviewWindow,
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Activity, String> {
    crate::desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response =
        opentodo_api::activity(&account.server_origin, &token, "projects", &project_id).await?;
    Ok(parse_activity(&response, &account.user_id, true))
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

    use super::{parse, parse_activity, History};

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
    fn activity_names_who_did_what_and_skips_unknown_kinds() {
        let response = json!({ "more": true, "events": [
            { "kind": "completed", "actor": "bob", "actorName": "Bob", "taskTitle": "Milk", "ts": 9,
              "changes": [{ "field": "completed_at", "from": null, "to": 9 }] },
            { "kind": "commented", "actor": "me", "actorName": "Me", "taskTitle": "Milk", "ts": 8, "changes": [] },
            { "kind": "something_new", "actor": "bob", "ts": 7, "changes": [] },
            { "kind": "edited", "actor": "x", "device": "agent:1", "taskTitle": "Eggs", "ts": 6, "changes": [] }
        ] });
        let project = parse_activity(&response, "me", true);
        assert!(project.more);
        assert_eq!(project.events.len(), 3);
        assert_eq!(project.events[0].text, "Bob completed “Milk”");
        assert_eq!(project.events[0].lines, ["Completed"]);
        assert_eq!(project.events[1].text, "You commented on “Milk”");
        assert_eq!(project.events[2].text, "An assistant edited “Eggs”");
        assert_eq!(
            parse_activity(&response, "me", false).events[0].text,
            "Bob completed"
        );
    }

    #[test]
    fn long_values_are_shortened() {
        let response = json!({ "changeSets": [ { "ts": 1, "userId": "me", "changes": [
            { "field": "title", "from": "a", "to": "x".repeat(200) } ] } ] });
        let line = &parse(&response, "me").entries[0].lines[0];
        assert!(line.chars().count() < 90 && line.ends_with('…'));
    }
}
