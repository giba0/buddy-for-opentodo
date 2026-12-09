//! The in-app notifications of the OpenTodo account (assigned to you, mentioned,
//! invited), read on demand and marked read one by one.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState, Owner};

/// The server keeps at most this many; a shorter list is shown.
const MAX_SHOWN: usize = 100;
const MAX_TEXT: usize = 140;

/// The server and the ids last listed: only these can be marked read.
static LISTED: Mutex<Option<(String, Vec<String>)>> = Mutex::new(None);

/// Forgets the listing, after signing out.
pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    id: String,
    text: String,
    /// The project, or the start of a comment.
    detail: Option<String>,
    /// The task it is about, when it has one.
    task_id: Option<String>,
    /// Unix milliseconds.
    at: Option<i64>,
    read: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Notifications {
    unread: u64,
    items: Vec<Item>,
}

fn short(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut shown: String = text.chars().take(MAX_TEXT).collect();
    if text.chars().count() > MAX_TEXT {
        shown.push('…');
    }
    shown
}

fn describe(notification: &Value) -> Option<Item> {
    let id = notification
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| opentodo_api::valid_path_id(id))?;
    let payload = notification.get("payload");
    let text = |key: &str| {
        payload
            .and_then(|payload| payload.get(key))
            .and_then(Value::as_str)
            .map(short)
            .filter(|value| !value.is_empty())
    };
    let who = text("actorName").unwrap_or_else(|| "Someone".into());
    let task = text("taskTitle").map_or_else(|| "a task".to_owned(), |title| format!("“{title}”"));
    let (line, detail) = match notification.get("kind").and_then(Value::as_str)? {
        "assigned" => (format!("{who} assigned {task} to you"), text("projectName")),
        "mentioned" => (
            format!("{who} mentioned you in {task}"),
            text("excerpt").or_else(|| text("projectName")),
        ),
        "member_invitation" => ("You were invited to join a project".to_owned(), None),
        _ => ("A new notification".to_owned(), None),
    };
    Some(Item {
        id: id.to_owned(),
        text: line,
        detail,
        task_id: payload
            .and_then(|payload| payload.get("taskId"))
            .and_then(Value::as_str)
            .filter(|task| opentodo_api::valid_path_id(task))
            .map(str::to_owned),
        at: notification.get("createdAt").and_then(Value::as_i64),
        read: notification.get("readAt").is_some_and(|at| !at.is_null()),
    })
}

fn parse(response: &Value) -> Notifications {
    let items: Vec<Item> = response
        .get("notifications")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(describe)
        .take(MAX_SHOWN)
        .collect();
    let unread = response
        .get("unread")
        .and_then(Value::as_u64)
        .unwrap_or_else(|| items.iter().filter(|item| !item.read).count() as u64);
    Notifications { unread, items }
}

#[tauri::command]
pub async fn list_notifications(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Notifications, String> {
    desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let response = opentodo_api::list_notifications(&account.server_origin, &token).await?;
    let found = parse(&response);
    // The tasks they name can be opened from here.
    for task in found
        .items
        .iter()
        .filter_map(|item| item.task_id.as_deref())
    {
        state.remember_created(&account, Owner::Task, task)?;
    }
    *LISTED
        .lock()
        .map_err(|_| "Could not read the notifications.")? = Some((
        account.server_origin.clone(),
        found.items.iter().map(|item| item.id.clone()).collect(),
    ));
    Ok(found)
}

#[tauri::command]
pub async fn mark_notification_read(
    window: WebviewWindow,
    state: State<'_, AppState>,
    notification_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the notifications.")?
        .as_ref()
        .is_some_and(|(server, ids)| {
            *server == account.server_origin && ids.contains(&notification_id)
        });
    if !listed {
        return Err("Reload the notifications first.".into());
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::mark_notification_read(&account.server_origin, &token, &notification_id).await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::parse;

    #[test]
    fn describes_the_kinds_and_counts_unread() {
        let response = json!({ "unread": 2, "notifications": [
            { "id": "a", "kind": "assigned", "createdAt": 10, "readAt": null,
              "payload": { "actorName": "Bob", "taskId": "t1", "taskTitle": "Plan", "projectName": "Home" } },
            { "id": "b", "kind": "mentioned", "createdAt": 20, "readAt": 25,
              "payload": { "actorName": "Ana", "taskId": "t2", "taskTitle": "Ship", "excerpt": "Can you  look   at this?" } },
            { "id": "c", "kind": "member_invitation", "createdAt": 30, "payload": {} },
            { "id": "bad id!", "kind": "assigned", "payload": {} },
            { "id": "d", "createdAt": 40, "payload": {} }
        ] });
        let found = parse(&response);
        assert_eq!(found.unread, 2);
        let texts: Vec<_> = found.items.iter().map(|item| item.text.as_str()).collect();
        assert_eq!(
            texts,
            [
                "Bob assigned “Plan” to you",
                "Ana mentioned you in “Ship”",
                "You were invited to join a project"
            ]
        );
        assert_eq!(found.items[0].detail.as_deref(), Some("Home"));
        assert_eq!(
            found.items[1].detail.as_deref(),
            Some("Can you look at this?")
        );
        assert!(found.items[1].read && !found.items[0].read);
        assert_eq!(found.items[2].task_id, None);
    }
}
