//! Reading standalone notes for the Planner. The text is read when a note is
//! shown, sent to that window only, and never stored.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState};

const MAX_NOTES: usize = 500;
const EXCERPT_CHARS: usize = 300;
const MAX_TITLE_CHARS: usize = 500;

/// The account and notes last listed: only those can be read.
static LISTED: Mutex<Option<(String, Vec<String>)>> = Mutex::new(None);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    id: String,
    title: String,
    /// The first characters of the text, as Markdown.
    excerpt: String,
    project_id: Option<String>,
    workspace_id: Option<String>,
    /// Milliseconds since 1970; the API gives no time of the last change.
    created_at: i64,
}

#[derive(Debug, Serialize)]
pub struct List {
    notes: Vec<Row>,
    /// Older notes beyond the number listed.
    more: usize,
}

#[derive(Debug, Serialize)]
pub struct Note {
    id: String,
    title: String,
    text: String,
}

fn string(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn created(note: &Value) -> i64 {
    match note.get("created_at") {
        Some(Value::Number(number)) => number.as_i64().unwrap_or(0),
        Some(Value::String(text)) => {
            chrono::DateTime::parse_from_rfc3339(text).map_or(0, |time| time.timestamp_millis())
        }
        _ => 0,
    }
}

fn title(note: &Value) -> String {
    string(note, "title")
        .unwrap_or_default()
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect()
}

/// The text a person sees: the description, then what was appended and no device
/// has added to the document yet.
fn text(note: &Value) -> String {
    let appends = note
        .get("appends")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|append| string(append, "text"));
    string(note, "description")
        .into_iter()
        .chain(appends)
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Newest first.
fn list(response: &Value) -> Result<List, String> {
    let all = response
        .get("notes")
        .and_then(Value::as_array)
        .ok_or("The server sent no list of notes.")?;
    let mut notes: Vec<Row> = all
        .iter()
        .filter(|note| note.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|note| {
            Some(Row {
                id: string(note, "id").filter(|id| opentodo_api::valid_path_id(id))?,
                title: title(note),
                excerpt: text(note).chars().take(EXCERPT_CHARS).collect(),
                project_id: string(note, "project_id"),
                workspace_id: string(note, "workspace_id"),
                created_at: created(note),
            })
        })
        .collect();
    notes.sort_by_key(|note| std::cmp::Reverse(note.created_at));
    let more = notes.len().saturating_sub(MAX_NOTES);
    notes.truncate(MAX_NOTES);
    Ok(List { notes, more })
}

#[tauri::command]
pub async fn list_notes(app: AppHandle, window: WebviewWindow) -> Result<List, String> {
    desktop::require_capture_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let found = list(&opentodo_api::list_notes(&account.server_origin, &token).await?)?;
    *LISTED.lock().map_err(|_| "Could not read the notes.")? = Some((
        account.key(),
        found.notes.iter().map(|note| note.id.clone()).collect(),
    ));
    Ok(found)
}

#[tauri::command]
pub async fn read_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<Note, String> {
    desktop::require_capture_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the notes.")?
        .as_ref()
        .is_some_and(|(owner, ids)| *owner == account.key() && ids.contains(&note_id));
    if !listed {
        return Err("This note is no longer listed. Refresh the Planner.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let note = opentodo_api::get_note(&account.server_origin, &token, &note_id).await?;
    Ok(Note {
        title: title(&note),
        text: text(&note),
        id: note_id,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn lists_live_notes_newest_first_with_their_appends() {
        let found = list(&json!({ "notes": [
            { "id": "a", "title": "Old", "description": "x", "created_at": 1 },
            { "id": "b", "title": "New", "created_at": 2, "project_id": "p1",
              "description": "Start", "appends": [{ "id": "1", "text": "More" }] },
            { "id": "c", "title": "Gone", "deleted_at": 5 },
            { "id": "../d", "title": "Odd" },
        ] }))
        .unwrap();
        let ids: Vec<&str> = found.notes.iter().map(|note| note.id.as_str()).collect();
        assert_eq!(ids, ["b", "a"]);
        assert_eq!(found.notes[0].excerpt, "Start\n\nMore");
        assert_eq!(found.more, 0);
        assert!(list(&json!({})).is_err());
    }
}
