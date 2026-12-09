//! The comments of the task on screen: read, added, edited, and deleted.
//! Only the task shown can be read, and only comments last listed can be changed.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

use crate::{account, opentodo_api, task_view, AppState};

/// The most a thread shows; the server lists them all.
const MAX_SHOWN: usize = 200;
/// A comment's text is bounded before it is sent.
const MAX_BODY: usize = 10_000;

/// The server, task, and the comments of this user last listed.
static LISTED: Mutex<Option<(String, String, Vec<String>)>> = Mutex::new(None);

/// Forgets the listing, after signing out.
pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    id: String,
    /// The comment this replies to; none for one that starts a thread.
    parent_id: Option<String>,
    body: String,
    /// Written by this account, which alone can edit it.
    mine: bool,
    /// Unix milliseconds.
    created_at: Option<i64>,
    edited: bool,
}

fn parse(list: &Value, user_id: &str) -> Vec<Comment> {
    list.get("comments")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|comment| comment.get("deleted_at").is_none_or(Value::is_null))
        .filter_map(|comment| {
            let text = |key: &str| comment.get(key).and_then(Value::as_str);
            Some(Comment {
                id: text("id")
                    .filter(|id| opentodo_api::valid_path_id(id))?
                    .to_owned(),
                parent_id: text("parent_id")
                    .filter(|id| opentodo_api::valid_path_id(id))
                    .map(str::to_owned),
                body: text("body")?.chars().take(MAX_BODY).collect(),
                mine: text("author_id") == Some(user_id),
                created_at: comment.get("created_at").and_then(Value::as_i64),
                edited: comment.get("edited_at").is_some_and(|at| !at.is_null()),
            })
        })
        .take(MAX_SHOWN)
        .collect()
}

/// The text to send, trimmed, or why it cannot be.
fn clean(body: &str) -> Result<String, String> {
    let body = body.trim();
    if body.is_empty() {
        return Err("Write something first.".into());
    }
    if body.chars().count() > MAX_BODY {
        return Err("A comment can have up to 10,000 characters.".into());
    }
    Ok(body.to_owned())
}

fn require_listed(origin: &str, task_id: &str, comment_id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the comments.")?
        .as_ref()
        .is_some_and(|(server, task, ids)| {
            server == origin && task == task_id && ids.iter().any(|id| id == comment_id)
        });
    if listed {
        Ok(())
    } else {
        Err("Reload the task to change this comment.".into())
    }
}

#[tauri::command]
pub async fn task_comments(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Vec<Comment>, String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let list = opentodo_api::list_task_comments(&account.server_origin, &token, &task_id).await?;
    let found = parse(&list, &account.user_id);
    *LISTED.lock().map_err(|_| "Could not read the comments.")? = Some((
        account.server_origin.clone(),
        task_id,
        found
            .iter()
            .filter(|comment| comment.mine)
            .map(|comment| comment.id.clone())
            .collect(),
    ));
    Ok(found)
}

#[tauri::command]
pub async fn add_comment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    body: String,
    parent_id: Option<String>,
    idempotency_key: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let mut fields = json!({ "body": clean(&body)? });
    if let Some(parent) = parent_id {
        if !opentodo_api::valid_path_id(&parent) {
            return Err("The comment identifier is invalid.".into());
        }
        fields["parent_id"] = Value::String(parent);
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::create_comment(
        &account.server_origin,
        &token,
        &task_id,
        &fields,
        &idempotency_key,
    )
    .await
}

#[tauri::command]
pub async fn edit_comment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    comment_id: String,
    body: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &comment_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::patch_comment(
        &account.server_origin,
        &token,
        &comment_id,
        &json!({ "body": clean(&body)? }),
    )
    .await
}

#[tauri::command]
pub async fn delete_comment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    comment_id: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &comment_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::delete_comment(&account.server_origin, &token, &comment_id).await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{clean, parse};

    #[test]
    fn lists_live_comments_in_thread_order_and_marks_mine() {
        let list = json!({ "comments": [
            { "id": "a", "author_id": "me", "body": "First", "parent_id": null, "created_at": 10, "edited_at": null },
            { "id": "b", "author_id": "bob", "body": "Reply", "parent_id": "a", "created_at": 20, "edited_at": 25 },
            { "id": "c", "author_id": "bob", "body": "Gone", "deleted_at": 30 },
            { "id": "bad id!", "author_id": "bob", "body": "Skipped" }
        ] });
        let found = parse(&list, "me");
        let ids: Vec<_> = found.iter().map(|comment| comment.id.as_str()).collect();
        assert_eq!(ids, ["a", "b"]);
        assert!(found[0].mine && !found[1].mine);
        assert_eq!(found[1].parent_id.as_deref(), Some("a"));
        assert!(found[1].edited && !found[0].edited);
    }

    #[test]
    fn only_real_text_is_sent() {
        assert_eq!(clean("  hello \n").unwrap(), "hello");
        assert!(clean("   ").is_err());
        assert!(clean(&"x".repeat(10_001)).is_err());
    }
}
