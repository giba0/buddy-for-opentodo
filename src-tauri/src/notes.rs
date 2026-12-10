//! Standalone notes for the Planner. The text is read when a note is shown,
//! sent to that window only, and never stored. Writing replaces the text only
//! while it is the version that was read.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, WebviewWindow,
};

use crate::{account, desktop, opentodo_api, AppState, Owner};

const MAX_NOTES: usize = 500;
const EXCERPT_CHARS: usize = 300;
const MAX_TITLE_CHARS: usize = 500;
const MAX_ATTACHMENTS: usize = 100;
/// More than anyone puts on one note; a longer list is not rewritten here.
const MAX_LABELS: usize = 50;
/// A drawing is a PNG that keeps its editable scene.
const DRAWING_SUFFIX: &str = ".excalidraw.png";
/// A picture larger than this could be stored but not opened again.
const MAX_DRAWING_BYTES: usize = 10 * 1024 * 1024;
/// The longest text the API accepts.
const MAX_TEXT_CHARS: usize = 20_000;

/// The account, note, and text last shown: only its links can be opened.
static SHOWN: Mutex<Option<(String, String, String)>> = Mutex::new(None);

/// The account and notes last listed: only those can be read.
static LISTED: Mutex<Option<(String, Vec<String>)>> = Mutex::new(None);

/// The account and note last moved to the Trash here: only that one comes back.
static TRASHED: Mutex<Option<(String, String)>> = Mutex::new(None);

/// The account, note, and task of the last note turned into a task here.
static CONVERTED: Mutex<Option<(String, String, String)>> = Mutex::new(None);

/// Forgets everything kept about notes, after signing out.
pub fn forget() {
    if let Ok(mut shown) = SHOWN.lock() {
        *shown = None;
    }
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
    if let Ok(mut trashed) = TRASHED.lock() {
        *trashed = None;
    }
    if let Ok(mut converted) = CONVERTED.lock() {
        *converted = None;
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    id: String,
    title: String,
    /// The first characters of the text, as Markdown.
    excerpt: String,
    project_id: Option<String>,
    workspace_id: Option<String>,
    labels: Vec<String>,
    /// Milliseconds since 1970; the API gives no time of the last change.
    created_at: i64,
    /// The day of a daily note, `YYYY-MM-DD`.
    day: Option<String>,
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
    /// Names the text read; writing is refused once it changes.
    version: Option<String>,
    /// Why the text cannot be written here, when it cannot.
    locked: Option<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct Peek {
    title: String,
    text: String,
}

#[derive(Debug, Serialize)]
pub struct Saved {
    /// False when the note changed elsewhere and nothing was written.
    applied: bool,
    version: Option<String>,
}

pub(crate) fn locked(note: &Value) -> Option<&'static str> {
    let appended = note
        .get("appends")
        .and_then(Value::as_array)
        .is_some_and(|appends| !appends.is_empty());
    if appended {
        Some("Text was added to this note and OpenTodo has not merged it yet. Open it there once to edit it here.")
    } else if string(note, "description").is_some_and(|text| text.chars().count() > MAX_TEXT_CHARS)
    {
        Some("This note is longer than the 20,000 characters the API accepts. Edit it in OpenTodo.")
    } else if string(note, "body_version").is_none() {
        Some("The server named no version of this text. Edit it in OpenTodo.")
    } else {
        None
    }
}

pub(crate) fn string(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

pub(crate) fn created(note: &Value) -> i64 {
    match note.get("created_at") {
        Some(Value::Number(number)) => number.as_i64().unwrap_or(0),
        Some(Value::String(text)) => {
            chrono::DateTime::parse_from_rfc3339(text).map_or(0, |time| time.timestamp_millis())
        }
        _ => 0,
    }
}

pub(crate) fn title(note: &Value) -> String {
    string(note, "title")
        .unwrap_or_default()
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect()
}

/// The text a person sees: the description, then what was appended and no device
/// has added to the document yet.
pub(crate) fn text(note: &Value) -> String {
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

fn labels(note: &Value) -> Vec<String> {
    note.get("labels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))
        .map(str::to_owned)
        .collect()
}

/// The write that files a note. Absent labels or an unknown id are refused, so
/// that nothing is taken off by accident.
fn filing(project_id: Option<&str>, labels: &[String]) -> Result<Value, String> {
    if labels.len() > MAX_LABELS
        || !labels.iter().all(|id| opentodo_api::valid_path_id(id))
        || project_id.is_some_and(|id| !opentodo_api::valid_path_id(id))
    {
        return Err("The note's project or labels are invalid.".into());
    }
    Ok(json!({ "project_id": project_id, "labels": labels }))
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
                labels: labels(note),
                created_at: created(note),
                day: string(note, "day").filter(|day| desktop::is_day(day)),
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
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let found = list(&opentodo_api::list_notes(&account.server_origin, &token).await?)?;
    *LISTED.lock().map_err(|_| "Could not read the notes.")? = Some((
        account.key(),
        found.notes.iter().map(|note| note.id.clone()).collect(),
    ));
    Ok(found)
}

/// Creates an empty note with a title, from the Notes page.
#[tauri::command]
pub async fn add_note(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    project_id: Option<String>,
    labels: Vec<String>,
    idempotency_key: String,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let note = opentodo_api::NewNote {
        title,
        body: String::new(),
        project_id,
        label_ids: labels,
        has_attachments: false,
    };
    let created =
        opentodo_api::create_note(&account.server_origin, &token, &note, &idempotency_key).await?;
    Ok(created.id)
}

#[tauri::command]
pub async fn rename_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    title: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let title = title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS {
        return Err("A note title accepts 1 to 500 characters.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let change = json!({ "title": title });
    opentodo_api::patch_note(&account.server_origin, &token, &note_id, &change).await
}

#[tauri::command]
pub async fn file_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    project_id: Option<String>,
    labels: Vec<String>,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let change = filing(project_id.as_deref(), &labels)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::patch_note(&account.server_origin, &token, &note_id, &change).await
}

#[tauri::command]
pub async fn trash_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::delete_note(&account.server_origin, &token, &note_id).await?;
    *TRASHED.lock().map_err(|_| "Could not read the notes.")? = Some((account.key(), note_id));
    Ok(())
}

/// Makes a task with the note's title, text, project, and labels; the server
/// moves the note to the Trash in the same write.
#[tauri::command]
pub async fn note_to_task(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    task_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let state = app.state::<AppState>();
    let account = state.require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::note_to_task(&account.server_origin, &token, &note_id, &task_id).await?;
    state.remember_created(&account, Owner::Task, &task_id)?;
    *CONVERTED.lock().map_err(|_| "Could not read the notes.")? =
        Some((account.key(), note_id, task_id));
    Ok(())
}

/// Takes the last conversion back: the note returns and the new task goes.
#[tauri::command]
pub async fn undo_note_to_task(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    let task_id = CONVERTED
        .lock()
        .map_err(|_| "Could not read the notes.")?
        .as_ref()
        .filter(|(owner, note, _)| *owner == account.key() && *note == note_id)
        .map(|(_, _, task)| task.clone())
        .ok_or("Restore this note from the Trash in OpenTodo.")?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    // The note first, so that a failure never leaves neither.
    let change = json!({ "deleted_at": null });
    opentodo_api::patch_note(&account.server_origin, &token, &note_id, &change).await?;
    opentodo_api::delete_task(&account.server_origin, &token, &task_id).await
}

/// Undoes the last move to the Trash made here.
#[tauri::command]
pub async fn restore_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    let trashed = TRASHED
        .lock()
        .map_err(|_| "Could not read the notes.")?
        .as_ref()
        .is_some_and(|(owner, id)| *owner == account.key() && *id == note_id);
    if !trashed {
        return Err("Restore this note from the Trash in OpenTodo.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let change = json!({ "deleted_at": null });
    opentodo_api::patch_note(&account.server_origin, &token, &note_id, &change).await
}

pub(crate) fn require_listed(account_key: &str, note_id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the notes.")?
        .as_ref()
        .is_some_and(|(owner, ids)| owner == account_key && ids.iter().any(|id| id == note_id));
    if listed {
        Ok(())
    } else {
        Err("This note is no longer listed. Refresh the Planner.".into())
    }
}

/// A note shown as a card inside another. Unlike reading one, it leaves the
/// links of the note shown as the ones that open.
#[tauri::command]
pub async fn peek_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<Peek, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let note = opentodo_api::get_note(&account.server_origin, &token, &note_id).await?;
    Ok(Peek {
        title: title(&note),
        text: text(&note).chars().take(MAX_TEXT_CHARS).collect(),
    })
}

#[tauri::command]
pub async fn read_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<Note, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let note = opentodo_api::get_note(&account.server_origin, &token, &note_id).await?;
    let body = text(&note);
    *SHOWN.lock().map_err(|_| "Could not read the notes.")? =
        Some((account.key(), note_id.clone(), body.clone()));
    Ok(Note {
        title: title(&note),
        text: body,
        version: string(&note, "body_version"),
        locked: locked(&note),
        id: note_id,
    })
}

/// Replaces a note's text, only while it is still the version read.
#[tauri::command]
pub async fn save_note(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    text: String,
    version: String,
) -> Result<Saved, String> {
    desktop::require_task_window(&window)?;
    crate::lookup::release();
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err("A note written here can have at most 20,000 characters.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let written =
        opentodo_api::write_note_text(&account.server_origin, &token, &note_id, &text, &version)
            .await?;
    let Some(note) = written else {
        return Ok(Saved {
            applied: false,
            version: None,
        });
    };
    if let Some(shown) = SHOWN
        .lock()
        .map_err(|_| "Could not read the note.")?
        .as_mut()
    {
        if shown.0 == account.key() && shown.1 == note_id {
            shown.2 = text;
        }
    }
    Ok(Saved {
        applied: true,
        version: string(&note, "body_version"),
    })
}

/// Opens a link written in the note shown.
#[tauri::command]
pub async fn open_note_link(
    app: AppHandle,
    window: WebviewWindow,
    link: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let written = SHOWN
        .lock()
        .map_err(|_| "Could not read the note.")?
        .as_ref()
        .is_some_and(|(owner, _, text)| *owner == account.key() && text.contains(&link));
    if link.is_empty() || !written {
        return Err("This link is not in the note shown.".into());
    }
    desktop::open_link(app, &link).await
}

#[derive(Debug, Serialize)]
pub struct Attachment {
    pub(crate) id: String,
    name: String,
    size: u64,
    drawing: bool,
}

/// The files of a note; links are left to OpenTodo.
pub(crate) fn attachments(response: &Value) -> Vec<Attachment> {
    response
        .get("attachments")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|file| string(file, "url").is_none())
        .filter(|file| file.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|file| {
            let name: String = string(file, "name")?.chars().take(255).collect();
            Some(Attachment {
                id: string(file, "id").filter(|id| opentodo_api::valid_path_id(id))?,
                drawing: name.ends_with(DRAWING_SUFFIX),
                size: file.get("size").and_then(Value::as_u64).unwrap_or(0),
                name,
            })
        })
        .take(MAX_ATTACHMENTS)
        .collect()
}

#[tauri::command]
pub async fn note_attachments(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
) -> Result<Vec<Attachment>, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let found = opentodo_api::note_attachments(&account.server_origin, &token, &note_id).await?;
    Ok(attachments(&found))
}

/// Attaches a drawing to a note. The bytes are the body of the call.
#[tauri::command]
pub async fn save_note_drawing(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The drawing could not be read.".into());
    };
    if !bytes.starts_with(b"\x89PNG") {
        return Err("The drawing could not be read.".into());
    }
    if bytes.len() > MAX_DRAWING_BYTES {
        return Err("This drawing is over 10 MB. Remove some pictures from it.".into());
    }
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
            .ok_or_else(|| "The drawing details are missing.".to_owned())
    };
    let note_id = header("x-note-id")?;
    let file_name = crate::percent_decode(&header("x-file-name")?)?;
    if !file_name.ends_with(DRAWING_SUFFIX) {
        return Err("The drawing name is invalid.".into());
    }
    let idempotency_key = header("x-idempotency-key")?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::upload_attachment(
        &account.server_origin,
        &token,
        opentodo_api::Owner::Note,
        &note_id,
        opentodo_api::NewAttachment {
            file_name,
            content_type: "image/png".into(),
            bytes: bytes.clone(),
        },
        &idempotency_key,
    )
    .await
}

/// Attaches a file dropped on a note. The note must be one this window listed.
#[tauri::command]
pub async fn attach_note_file(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<String, String> {
    desktop::require_task_window(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file could not be read.".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
            .ok_or_else(|| "The file details are missing.".to_owned())
    };
    let note_id = header("x-note-id")?;
    let file_name = crate::percent_decode(&header("x-file-name")?)?;
    let content_type = header("x-content-type")?;
    let idempotency_key = header("x-idempotency-key")?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::upload_attachment(
        &account.server_origin,
        &token,
        opentodo_api::Owner::Note,
        &note_id,
        opentodo_api::NewAttachment {
            file_name,
            content_type,
            bytes: bytes.clone(),
        },
        &idempotency_key,
    )
    .await
}

/// Removes one file from a note the window listed, when the user asks. The
/// server cannot take it back, so the page asks first.
#[tauri::command]
pub async fn remove_note_file(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    attachment_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let found = opentodo_api::note_attachments(&account.server_origin, &token, &note_id).await?;
    if !attachments(&found)
        .iter()
        .any(|file| file.id == attachment_id)
    {
        return Err("That file is not on this note.".into());
    }
    opentodo_api::delete_attachment(&account.server_origin, &token, &attachment_id).await
}

/// Removes a drawing that a newer one replaced. Nothing else can be removed.
#[tauri::command]
pub async fn remove_note_drawing(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    attachment_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), &note_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let found = opentodo_api::note_attachments(&account.server_origin, &token, &note_id).await?;
    if !attachments(&found)
        .iter()
        .any(|file| file.drawing && file.id == attachment_id)
    {
        return Err("That is not a drawing of this note.".into());
    }
    opentodo_api::delete_attachment(&account.server_origin, &token, &attachment_id).await
}

fn is_picture(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG")
        || bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || bytes.starts_with(b"GIF8")
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP".as_slice()))
}

/// The bytes of a picture written in a note or task description.
#[tauri::command]
pub async fn attachment_picture(
    app: AppHandle,
    window: WebviewWindow,
    attachment_id: String,
) -> Result<tauri::ipc::Response, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let bytes =
        opentodo_api::attachment_content(&account.server_origin, &token, &attachment_id).await?;
    if !is_picture(&bytes) {
        return Err("This attachment is not a picture Buddy can show.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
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

    #[test]
    fn keeps_the_day_of_a_daily_note() {
        let found = list(&json!({ "notes": [
            { "id": "a", "day": "2026-12-03", "created_at": 2 },
            { "id": "b", "day": "someday", "created_at": 1 },
        ] }))
        .unwrap();
        assert_eq!(found.notes[0].day.as_deref(), Some("2026-12-03"));
        assert_eq!(found.notes[1].day, None);
    }

    #[test]
    fn edits_only_what_can_be_replaced_safely() {
        let note = |extra: Value| {
            let mut note = json!({ "description": "a", "body_version": "1:server", "appends": [] });
            note.as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            locked(&note)
        };
        assert_eq!(note(json!({})), None);
        assert!(note(json!({ "appends": [{ "id": "1", "text": "b" }] })).is_some());
        assert!(note(json!({ "description": "a".repeat(20_001) })).is_some());
        assert!(note(json!({ "body_version": "" })).is_some());
    }

    #[test]
    fn lists_files_and_knows_the_drawings() {
        let found = attachments(&json!({ "attachments": [
            { "id": "a", "name": "Plan.excalidraw.png", "size": 10 },
            { "id": "b", "name": "photo.png" },
            { "id": "c", "name": "Site", "url": "https://example.com" },
            { "id": "d", "name": "gone.png", "deleted_at": 4 },
        ] }));
        let files: Vec<(&str, bool)> = found
            .iter()
            .map(|file| (file.id.as_str(), file.drawing))
            .collect();
        assert_eq!(files, [("a", true), ("b", false)]);
    }

    #[test]
    fn shows_raster_pictures_only() {
        assert!(is_picture(b"\x89PNG\r\n"));
        assert!(is_picture(b"RIFF\0\0\0\0WEBPVP8 "));
        assert!(!is_picture(b"%PDF-1.7"));
        assert!(!is_picture(b"<svg></svg>"));
    }

    #[test]
    fn files_a_note_without_touching_its_text() {
        let change = filing(Some("project-1"), &["label-1".into()]).unwrap();
        assert_eq!(
            change,
            json!({ "project_id": "project-1", "labels": ["label-1"] })
        );
        assert_eq!(
            filing(None, &[]).unwrap(),
            json!({ "project_id": null, "labels": [] })
        );
        assert!(filing(Some("../x"), &[]).is_err());
        assert!(filing(None, &["a/b".into()]).is_err());
    }
}
