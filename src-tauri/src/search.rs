//! On-demand task search. The task list is fetched when search opens, held only in
//! memory, filtered here, and dropped when search or Quick Add closes. The WebView
//! receives no more than the few best matches.

use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

use crate::{account, desktop, opentodo_api, task_view::TaskDetail, AppState};

const MAX_INDEXED_TASKS: usize = 20_000;
const MAX_RESULTS: usize = 8;
const MAX_QUERY_CHARS: usize = 200;

#[derive(Default)]
pub struct SearchState {
    index: Mutex<Option<Index>>,
    // Advances whenever the index is discarded, so a late response cannot restore it.
    generation: AtomicU64,
}

struct Index {
    account_key: String,
    tasks: Vec<IndexedTask>,
}

pub(crate) struct IndexedTask {
    result: SearchResult,
    title: String,
    description: String,
    hidden: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    id: String,
    title: String,
    completed: bool,
    due: Option<String>,
    priority: u8,
    project_id: Option<String>,
    workspace_id: Option<String>,
}

/// Lowercases and removes accents so that "resume" finds "Résumé".
pub(crate) fn fold(text: &str) -> String {
    text.nfd()
        .filter(|character| !is_combining_mark(*character))
        .flat_map(char::to_lowercase)
        .collect()
}

pub(crate) fn index_tasks(response: &Value) -> Result<Vec<IndexedTask>, String> {
    let tasks = response
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or("The OpenTodo server returned an invalid task list.")?;
    Ok(tasks
        .iter()
        .filter_map(index_task)
        .take(MAX_INDEXED_TASKS)
        .collect())
}

fn index_task(task: &Value) -> Option<IndexedTask> {
    let text = |key: &str| task.get(key).and_then(Value::as_str);
    let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
    if present("deleted_at") || task.get("skipped") == Some(&Value::Bool(true)) {
        return None;
    }
    let id = text("id").filter(|id| opentodo_api::valid_path_id(id))?;
    let title = text("title")?;
    Some(IndexedTask {
        result: SearchResult {
            id: id.to_owned(),
            title: title.chars().take(300).collect(),
            completed: present("completed_at"),
            due: opentodo_api::due_text(task),
            priority: task
                .get("priority")
                .and_then(Value::as_u64)
                .filter(|priority| (1..=4).contains(priority))
                .map_or(4, |priority| priority as u8),
            project_id: text("project_id").map(str::to_owned),
            workspace_id: text("workspace_id").map(str::to_owned),
        },
        title: fold(title),
        description: fold(text("description").unwrap_or_default()),
        hidden: false,
    })
}

/// Every word must appear. Open tasks come first, then matches in the title, then
/// the earliest due date.
fn find(tasks: &[IndexedTask], query: &str) -> Vec<SearchResult> {
    find_up_to(tasks, query, MAX_RESULTS)
}

fn find_up_to(tasks: &[IndexedTask], query: &str, limit: usize) -> Vec<SearchResult> {
    let query = fold(query.trim());
    let words: Vec<&str> = query.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut matches: Vec<(bool, u8, bool, &str, &IndexedTask)> = tasks
        .iter()
        .filter(|task| !task.hidden)
        .filter(|task| {
            words
                .iter()
                .all(|word| task.title.contains(word) || task.description.contains(word))
        })
        .map(|task| {
            let place = if task.title.starts_with(&query) {
                0
            } else if words.iter().all(|word| task.title.contains(word)) {
                1
            } else {
                2
            };
            let due = task.result.due.as_deref();
            (
                task.result.completed,
                place,
                due.is_none(),
                due.unwrap_or(""),
                task,
            )
        })
        .collect();
    matches.sort_by(|left, right| {
        (left.0, left.1, left.2, left.3, &left.4.title).cmp(&(
            right.0,
            right.1,
            right.2,
            right.3,
            &right.4.title,
        ))
    });
    matches
        .into_iter()
        .take(limit)
        .map(|entry| entry.4.result.clone())
        .collect()
}

impl SearchResult {
    pub(crate) fn completed(&self) -> bool {
        self.completed
    }
}

impl IndexedTask {
    pub(crate) fn id(&self) -> &str {
        &self.result.id
    }
}

/// The matches of a query; before anything is typed, the open tasks due first.
pub(crate) fn suggest(tasks: &[IndexedTask], query: &str, limit: usize) -> Vec<SearchResult> {
    if !query.trim().is_empty() {
        return find_up_to(tasks, query, limit);
    }
    let mut open: Vec<&IndexedTask> = tasks.iter().filter(|task| !task.result.completed).collect();
    open.sort_by_key(|task| (task.result.due.is_none(), task.result.due.clone()));
    open.into_iter()
        .take(limit)
        .map(|task| task.result.clone())
        .collect()
}

/// Only tasks that the current search holds may be opened.
pub fn require_listed(app: &AppHandle, account_key: &str, task_id: &str) -> Result<(), String> {
    let state = app.state::<SearchState>();
    let index = state
        .index
        .lock()
        .map_err(|_| "Could not read the search")?;
    let listed = index.as_ref().is_some_and(|index| {
        index.account_key == account_key && index.tasks.iter().any(|task| task.result.id == task_id)
    });
    if listed {
        Ok(())
    } else {
        Err("Search for the task again to open it.".into())
    }
}

/// Reflects a change made from Quick Add. A completed task that search hides stays
/// listed, so that it can be reopened, but no longer matches.
pub fn refresh(app: &AppHandle, task: &TaskDetail, show_completed: bool) {
    let state = app.state::<SearchState>();
    if let Ok(mut index) = state.index.lock() {
        if let Some(entry) = index.as_mut().and_then(|index| {
            index
                .tasks
                .iter_mut()
                .find(|entry| entry.result.id == task.id)
        }) {
            entry.result.completed = task.completed;
            entry.result.due.clone_from(&task.due);
            entry.result.priority = task.priority;
            entry.result.project_id.clone_from(&task.project_id);
            entry.title = fold(&task.title);
            entry.result.title.clone_from(&task.title);
            entry.description = fold(&task.description);
            entry.hidden = task.completed && !show_completed;
        }
    };
}

pub fn clear(app: &AppHandle) {
    let state = app.state::<SearchState>();
    state.generation.fetch_add(1, Ordering::AcqRel);
    crate::lookup::release();
    if let Ok(mut index) = state.index.lock() {
        *index = None;
    };
}

fn require_capture(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "capture" {
        Ok(())
    } else {
        Err("Tasks can be searched from Quick Add only.".into())
    }
}

/// Fetches the tasks to search and returns how many there are.
#[tauri::command]
pub async fn load_search_index(
    window: WebviewWindow,
    app_state: State<'_, AppState>,
    state: State<'_, SearchState>,
) -> Result<usize, String> {
    require_capture(&window)?;
    let account = app_state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let generation = state.generation.load(Ordering::Acquire);
    let response = opentodo_api::list_tasks(&account.server_origin, &token).await?;
    let mut tasks = index_tasks(&response)?;
    if !desktop::shows_completed_in_search(window.app_handle()) {
        tasks.retain(|task| !task.result.completed);
    }
    let count = tasks.len();
    let mut index = state
        .index
        .lock()
        .map_err(|_| "Could not prepare the search")?;
    if state.generation.load(Ordering::Acquire) == generation {
        *index = Some(Index {
            account_key: account.key(),
            tasks,
        });
    }
    Ok(count)
}

#[tauri::command]
pub fn search_tasks(
    window: WebviewWindow,
    app_state: State<'_, AppState>,
    state: State<'_, SearchState>,
    query: String,
) -> Result<Vec<SearchResult>, String> {
    require_capture(&window)?;
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err("The search is too long.".into());
    }
    let account = app_state.require_active_account()?;
    let index = state.index.lock().map_err(|_| "Could not search")?;
    Ok(index
        .as_ref()
        .filter(|index| index.account_key == account.key())
        .map_or_else(Vec::new, |index| find(&index.tasks, &query)))
}

#[tauri::command]
pub fn clear_search_index(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    require_capture(&window)?;
    clear(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{find, index_tasks};

    #[test]
    fn finds_open_title_matches_first_and_ignores_accents() {
        let tasks = index_tasks(&json!({ "tasks": [
            { "id": "done", "title": "Résumé archive", "completed_at": 1 },
            { "id": "note", "title": "Plan", "description": "agenda for the resume" },
            { "id": "later", "title": "Résumé B", "due": { "date": "2026-12-20" } },
            { "id": "soon", "title": "Résumé A", "due": { "date": "2026-12-05", "time": "09:00" } },
            { "id": "gone", "title": "Résumé removed", "deleted_at": 1 },
        ] }))
        .unwrap();
        let ids: Vec<String> = find(&tasks, "RESUME")
            .into_iter()
            .map(|task| task.id)
            .collect();
        assert_eq!(ids, ["soon", "later", "note", "done"]);
        assert_eq!(find(&tasks, "agenda plan").len(), 1);
        assert!(find(&tasks, "  ").is_empty());
    }
}
