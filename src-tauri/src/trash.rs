//! The Trash: tasks and notes that were deleted, to put back or delete for good.
//! Read on demand and held only as a list of the ids shown, so that nothing else can
//! be restored or purged from here. Deleting for good cannot be undone.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, WebviewWindow};

use crate::{account, desktop, opentodo_api, search, tray_tasks, AppState};
use tauri::Manager;

const MAX_ITEMS: usize = 200;
const MAX_TITLE_CHARS: usize = 200;

/// The account and the items last listed: only those can be changed here.
type Listed = Option<(String, Vec<(Kind, String)>)>;
static LISTED: Mutex<Listed> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Task,
    Note,
}

impl Kind {
    fn collection(self) -> &'static str {
        match self {
            Kind::Task => "tasks",
            Kind::Note => "notes",
        }
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    kind: Kind,
    id: String,
    title: String,
    /// Unix milliseconds, as the server wrote it.
    deleted_at: i64,
}

#[derive(Debug, Serialize)]
pub struct Trash {
    items: Vec<Item>,
    /// Items beyond the number shown here.
    more: usize,
}

pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

fn items(response: &Value, key: &str, kind: Kind, fallback: &str) -> Vec<Item> {
    response
        .get(key)
        .and_then(Value::as_array)
        .map(|all| {
            all.iter()
                .filter_map(|raw| {
                    let deleted_at = raw.get("deleted_at").and_then(Value::as_i64)?;
                    let id = raw
                        .get("id")
                        .and_then(Value::as_str)
                        .filter(|id| opentodo_api::valid_path_id(id))?;
                    let title = raw
                        .get("title")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|title| !title.is_empty())
                        .unwrap_or(fallback);
                    Some(Item {
                        kind,
                        id: id.to_owned(),
                        title: title.chars().take(MAX_TITLE_CHARS).collect(),
                        deleted_at,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Newest deletion first.
fn list(tasks: &Value, notes: &Value) -> Trash {
    let mut all = items(tasks, "tasks", Kind::Task, "Untitled task");
    all.extend(items(notes, "notes", Kind::Note, "Untitled note"));
    all.sort_by_key(|item| std::cmp::Reverse(item.deleted_at));
    let more = all.len().saturating_sub(MAX_ITEMS);
    all.truncate(MAX_ITEMS);
    Trash { items: all, more }
}

fn require_listed(account_key: &str, kind: Kind, id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the Trash.")?
        .as_ref()
        .is_some_and(|(owner, items)| {
            owner == account_key && items.iter().any(|(k, i)| *k == kind && i == id)
        });
    if listed {
        Ok(())
    } else {
        Err("This item is no longer listed. Refresh the Trash.".into())
    }
}

fn changed(app: &AppHandle) {
    search::clear(app);
    crate::planner::release(app);
    crate::lookup::release();
    tray_tasks::wake(app);
}

#[tauri::command]
pub async fn trash_list(app: AppHandle, window: WebviewWindow) -> Result<Trash, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let tasks = opentodo_api::list_tasks_with_trash(&account.server_origin, &token).await?;
    let notes = opentodo_api::list_notes(&account.server_origin, &token).await?;
    let trash = list(&tasks, &notes);
    if let Ok(mut listed) = LISTED.lock() {
        *listed = Some((
            account.key(),
            trash.items.iter().map(|i| (i.kind, i.id.clone())).collect(),
        ));
    }
    Ok(trash)
}

/// Puts an item back where it was.
#[tauri::command]
pub async fn trash_restore(
    app: AppHandle,
    window: WebviewWindow,
    kind: Kind,
    id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), kind, &id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let change = json!({ "deleted_at": null });
    match kind {
        Kind::Task => opentodo_api::patch_task(&account.server_origin, &token, &id, &change, None)
            .await
            .map(|_| ()),
        Kind::Note => opentodo_api::patch_note(&account.server_origin, &token, &id, &change).await,
    }?;
    changed(&app);
    Ok(())
}

/// Deletes one item for good. This cannot be undone.
#[tauri::command]
pub async fn trash_purge(
    app: AppHandle,
    window: WebviewWindow,
    kind: Kind,
    id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    require_listed(&account.key(), kind, &id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::purge_item(&account.server_origin, &token, kind.collection(), &id).await?;
    changed(&app);
    Ok(())
}

#[derive(Serialize)]
pub struct Emptied {
    /// How many items the server deleted for good.
    count: u64,
}

/// Deletes everything in the Trash for good. This cannot be undone.
#[tauri::command]
pub async fn trash_empty(app: AppHandle, window: WebviewWindow) -> Result<Emptied, String> {
    desktop::require_task_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let purged = opentodo_api::empty_trash(&account.server_origin, &token).await;
    forget();
    changed(&app);
    let purged = purged?;
    let count = purged
        .get("purged")
        .and_then(Value::as_object)
        .map(|counts| {
            ["tasks", "projects", "notes"]
                .iter()
                .filter_map(|key| counts.get(*key).and_then(Value::as_u64))
                .sum()
        })
        .unwrap_or(0);
    Ok(Emptied { count })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_only_deleted_items_newest_first() {
        let tasks = json!({ "tasks": [
            { "id": "a", "title": "Old", "deleted_at": 10 },
            { "id": "b", "title": "Alive" },
            { "id": "c", "title": "Alive too", "deleted_at": null },
            { "id": "../x", "title": "Bad id", "deleted_at": 99 },
        ]});
        let notes = json!({ "notes": [
            { "id": "n", "title": " ", "deleted_at": 20 },
            { "id": "m", "title": "Kept" },
        ]});
        let trash = list(&tasks, &notes);
        let shown: Vec<_> = trash
            .items
            .iter()
            .map(|i| (i.kind, i.id.as_str(), i.title.as_str()))
            .collect();
        assert_eq!(
            shown,
            [(Kind::Note, "n", "Untitled note"), (Kind::Task, "a", "Old")]
        );
        assert_eq!(trash.more, 0);
    }

    #[test]
    fn shows_at_most_two_hundred() {
        let tasks: Vec<Value> = (0..250)
            .map(|n| json!({ "id": format!("t{n}"), "title": "x", "deleted_at": n }))
            .collect();
        let trash = list(&json!({ "tasks": tasks }), &json!({ "notes": [] }));
        assert_eq!(trash.items.len(), 200);
        assert_eq!(trash.more, 50);
        assert_eq!(trash.items[0].id, "t249");
    }

    #[test]
    fn only_listed_items_can_be_changed() {
        forget();
        assert!(require_listed("acct", Kind::Task, "a").is_err());
        *LISTED.lock().unwrap() = Some(("acct".into(), vec![(Kind::Task, "a".into())]));
        assert!(require_listed("acct", Kind::Task, "a").is_ok());
        assert!(require_listed("acct", Kind::Note, "a").is_err());
        assert!(require_listed("other", Kind::Task, "a").is_err());
        forget();
    }
}
