//! Finding tasks and notes by name, for links in a note and the notes that link
//! to a task. Both lists are read when first needed, held in memory for a short
//! while, and dropped with the window. The WebView receives only the best matches.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, notes, opentodo_api, search, ActiveAccount, AppState};

/// More than is shown, because the window narrows them to its workspace.
const MAX_RESULTS: usize = 40;
const MAX_LINKED: usize = 20;
const MAX_QUERY_CHARS: usize = 200;
const FRESH_FOR: Duration = Duration::from_secs(60);

static HELD: Mutex<Option<Held>> = Mutex::new(None);

struct Held {
    account_key: String,
    read_at: Instant,
    tasks: Vec<search::IndexedTask>,
    notes: Vec<IndexedNote>,
}

struct IndexedNote {
    found: Found,
    title: String,
    text: String,
    /// As written, for the links in it.
    written: String,
    created_at: i64,
}

#[derive(Clone, Serialize)]
pub struct Found {
    id: String,
    title: String,
    /// Where the words appear in the text, when the title does not have them all.
    snippet: Option<String>,
    #[serde(rename = "projectId")]
    project_id: Option<String>,
    #[serde(rename = "workspaceId")]
    workspace_id: Option<String>,
}

#[derive(Serialize)]
pub struct Matches {
    tasks: Vec<search::SearchResult>,
    notes: Vec<Found>,
}

fn owner(note: &Value, key: &str) -> Option<String> {
    note.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn index_notes(response: &Value) -> Vec<IndexedNote> {
    let mut found: Vec<IndexedNote> = response
        .get("notes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|note| note.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|note| {
            let id = note
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| opentodo_api::valid_path_id(id))?;
            let title = notes::title(note);
            let written = notes::text(note);
            Some(IndexedNote {
                title: search::fold(&title),
                text: search::fold(&written),
                written,
                created_at: notes::created(note),
                found: Found {
                    id: id.to_owned(),
                    title,
                    snippet: None,
                    project_id: owner(note, "project_id"),
                    workspace_id: owner(note, "workspace_id"),
                },
            })
        })
        .collect();
    found.sort_by_key(|note| std::cmp::Reverse(note.created_at));
    found
}

/// The text around the first word found, on one line.
fn snippet(written: &str, words: &[&str]) -> Option<String> {
    let characters: Vec<char> = written.chars().collect();
    // Folding can change the length, so each folded byte remembers its character.
    let mut folded = String::new();
    let mut origin = Vec::new();
    for (index, character) in characters.iter().enumerate() {
        folded.push_str(&search::fold(&character.to_string()));
        origin.resize(folded.len(), index);
    }
    let at = words.iter().filter_map(|word| folded.find(word)).min()?;
    let found = origin[at];
    let from = found.saturating_sub(30);
    let to = characters.len().min(found + 90);
    let piece: String = characters[from..to].iter().collect();
    let line = piece.split_whitespace().collect::<Vec<_>>().join(" ");
    let before = if from > 0 { "…" } else { "" };
    let after = if to < characters.len() { "…" } else { "" };
    Some(format!("{before}{line}{after}"))
}

/// Every word must appear; matches in the title come first, then the newest.
fn find_notes(all: &[IndexedNote], query: &str) -> Vec<Found> {
    let query = search::fold(query.trim());
    let words: Vec<&str> = query.split_whitespace().collect();
    let in_title = |note: &IndexedNote| words.iter().all(|word| note.title.contains(word));
    let mut matches: Vec<&IndexedNote> = all
        .iter()
        .filter(|note| {
            words
                .iter()
                .all(|word| note.title.contains(word) || note.text.contains(word))
        })
        .collect();
    matches.sort_by_key(|note| !in_title(note));
    matches
        .into_iter()
        .take(MAX_RESULTS)
        .map(|note| Found {
            snippet: (!in_title(note))
                .then(|| snippet(&note.written, &words))
                .flatten(),
            ..note.found.clone()
        })
        .collect()
}

fn linking_to(all: &[IndexedNote], task_id: &str) -> Vec<Found> {
    let link = format!("](?task={task_id})");
    all.iter()
        .filter(|note| note.written.contains(&link))
        .take(MAX_LINKED)
        .map(|note| note.found.clone())
        .collect()
}

/// Reads both lists unless they were just read.
async fn ensure(account: &ActiveAccount) -> Result<(), String> {
    let key = account.key();
    let fresh = HELD
        .lock()
        .map_err(|_| "Could not search.")?
        .as_ref()
        .is_some_and(|held| held.account_key == key && held.read_at.elapsed() < FRESH_FOR);
    if fresh {
        return Ok(());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let tasks = opentodo_api::list_tasks(&account.server_origin, &token).await?;
    let notes = opentodo_api::list_notes(&account.server_origin, &token).await?;
    *HELD.lock().map_err(|_| "Could not search.")? = Some(Held {
        account_key: key,
        read_at: Instant::now(),
        tasks: search::index_tasks(&tasks)?,
        notes: index_notes(&notes),
    });
    Ok(())
}

fn with_held<T>(account_key: &str, read: impl FnOnce(&Held) -> T) -> Result<T, String> {
    HELD.lock()
        .map_err(|_| "Could not search.")?
        .as_ref()
        .filter(|held| held.account_key == account_key)
        .map(read)
        .ok_or_else(|| "Search again.".into())
}

/// A task found here may be opened.
pub fn require_listed(account_key: &str, task_id: &str) -> Result<(), String> {
    let listed = with_held(account_key, |held| {
        held.tasks.iter().any(|task| task.id() == task_id)
    })?;
    if listed {
        Ok(())
    } else {
        Err("This task was not found.".into())
    }
}

/// Reads again next time, after a note changed here.
pub fn release() {
    if let Ok(mut held) = HELD.lock() {
        *held = None;
    }
}

#[tauri::command]
pub async fn look_up(
    app: AppHandle,
    window: WebviewWindow,
    query: String,
) -> Result<Matches, String> {
    desktop::require_task_window(&window)?;
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err("The search is too long.".into());
    }
    let account = app.state::<AppState>().require_active_account()?;
    ensure(&account).await?;
    let mut matches = with_held(&account.key(), |held| Matches {
        tasks: search::suggest(&held.tasks, &query, MAX_RESULTS),
        notes: find_notes(&held.notes, &query),
    })?;
    // The same setting as Quick Add's search.
    if !desktop::shows_completed_in_search(&app) {
        matches.tasks.retain(|task| !task.completed());
    }
    Ok(matches)
}

/// Makes a task named by a link openable, when it exists.
#[tauri::command]
pub async fn reach_task(
    app: AppHandle,
    window: WebviewWindow,
    task_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    ensure(&account).await?;
    require_listed(&account.key(), &task_id)
}

/// The notes whose text links to a task.
#[tauri::command]
pub async fn linked_notes(
    app: AppHandle,
    window: WebviewWindow,
    task_id: String,
) -> Result<Vec<Found>, String> {
    let state = app.state::<AppState>();
    crate::task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    ensure(&account).await?;
    with_held(&account.key(), |held| linking_to(&held.notes, &task_id))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn all() -> Vec<IndexedNote> {
        index_notes(&json!({ "notes": [
            { "id": "a", "title": "Trip", "description": "Book [the train](?task=t1)", "created_at": 1 },
            { "id": "b", "title": "Réunion", "description": "Talk about the trip", "created_at": 2 },
            { "id": "c", "title": "Gone", "description": "[x](?task=t1)", "deleted_at": 5 },
        ] }))
    }

    #[test]
    fn titles_come_before_text_and_accents_are_ignored() {
        let ids = |query: &str| {
            find_notes(&all(), query)
                .into_iter()
                .map(|note| note.id)
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("trip"), ["a", "b"]);
        assert_eq!(ids("reunion"), ["b"]);
        assert_eq!(ids(""), ["b", "a"]);
    }

    #[test]
    fn the_snippet_shows_where_the_text_matched() {
        let long = format!("{} Café com a equipe\nna sexta", "x ".repeat(60));
        let found = snippet(&long, &["cafe"]).unwrap();
        assert!(found.starts_with('…') && found.ends_with("Café com a equipe na sexta"));
        assert_eq!(
            find_notes(&all(), "trip")[1].snippet.as_deref(),
            Some("Talk about the trip")
        );
    }

    #[test]
    fn only_whole_task_links_of_kept_notes_count() {
        let ids = |task: &str| {
            linking_to(&all(), task)
                .into_iter()
                .map(|note| note.id)
                .collect::<Vec<_>>()
        };
        assert_eq!(ids("t1"), ["a"]);
        assert!(ids("t").is_empty());
    }
}
