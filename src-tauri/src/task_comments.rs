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

/// The server, task, the comments of this user last listed, and every comment listed.
static LISTED: Mutex<Option<Listing>> = Mutex::new(None);

type Listing = (String, String, Vec<String>, Vec<String>);

/// The reactions OpenTodo offers, with the picture each is shown as.
const REACTIONS: [&str; 6] = ["thumbs_up", "heart", "check", "eyes", "party", "question"];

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
    /// The account that wrote it, to be shown as a name the window already knows.
    author_id: Option<String>,
    /// Written by this account, which alone can edit it.
    mine: bool,
    /// Unix milliseconds.
    created_at: Option<i64>,
    edited: bool,
    /// The reactions that someone chose, in the server's order.
    reactions: Vec<Reaction>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Reaction {
    name: &'static str,
    count: usize,
    /// This account chose it.
    mine: bool,
}

/// The reactions of a comment that at least one account chose.
fn reactions(comment: &Value, user_id: &str) -> Vec<Reaction> {
    let map = comment.get("reactions");
    let own: Vec<&str> = comment
        .get("my_reactions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    REACTIONS
        .iter()
        .filter_map(|name| {
            let chosen = map
                .and_then(|map| map.get(*name))
                .and_then(Value::as_array)?;
            let mine = own.contains(name) || chosen.iter().any(|id| id.as_str() == Some(user_id));
            (!chosen.is_empty()).then_some(Reaction {
                name,
                count: chosen.len(),
                mine,
            })
        })
        .collect()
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
                author_id: text("author_id")
                    .filter(|id| opentodo_api::valid_path_id(id))
                    .map(str::to_owned),
                mine: text("author_id") == Some(user_id),
                created_at: comment.get("created_at").and_then(Value::as_i64),
                edited: comment.get("edited_at").is_some_and(|at| !at.is_null()),
                reactions: reactions(comment, user_id),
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

/// The most people one comment names.
const MAX_MENTIONS: usize = 20;

/// The accounts to name: valid identifiers, once each. The server keeps only current members
/// of the task's shared project, so this only checks the shape.
fn clean_mentions(ids: &[String]) -> Result<Vec<&str>, String> {
    let mut chosen: Vec<&str> = Vec::new();
    for id in ids {
        if !opentodo_api::valid_path_id(id) {
            return Err("This person is no longer available. Reload the task.".into());
        }
        if !chosen.contains(&id.as_str()) {
            chosen.push(id);
        }
    }
    if chosen.len() > MAX_MENTIONS {
        return Err(format!("A comment can name up to {MAX_MENTIONS} people."));
    }
    Ok(chosen)
}

/// Anyone who can read the task may react to any comment listed.
fn require_shown(origin: &str, task_id: &str, comment_id: &str) -> Result<(), String> {
    let shown = LISTED
        .lock()
        .map_err(|_| "Could not read the comments.")?
        .as_ref()
        .is_some_and(|(server, task, _, all)| {
            server == origin && task == task_id && all.iter().any(|id| id == comment_id)
        });
    if shown {
        Ok(())
    } else {
        Err("Reload the task to react to this comment.".into())
    }
}

/// The reactions to send: known names, once each.
fn clean_reactions(names: &[String]) -> Result<Vec<&'static str>, String> {
    let mut chosen = Vec::new();
    for name in names {
        let known = REACTIONS
            .iter()
            .find(|known| **known == name.as_str())
            .ok_or("This reaction is not offered.")?;
        if !chosen.contains(known) {
            chosen.push(*known);
        }
    }
    Ok(chosen)
}

fn require_listed(origin: &str, task_id: &str, comment_id: &str) -> Result<(), String> {
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the comments.")?
        .as_ref()
        .is_some_and(|(server, task, mine, _)| {
            server == origin && task == task_id && mine.iter().any(|id| id == comment_id)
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
        found.iter().map(|comment| comment.id.clone()).collect(),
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
    mentions: Option<Vec<String>>,
    idempotency_key: String,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let mut fields = json!({ "body": clean(&body)? });
    let mentions = mentions.unwrap_or_default();
    if !mentions.is_empty() {
        fields["mentions"] = json!(clean_mentions(&mentions)?);
    }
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
    mentions: Option<Vec<String>>,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_listed(&account.server_origin, &task_id, &comment_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let mut fields = json!({ "body": clean(&body)? });
    // Always sent with an edit, so that a name taken out of the text is taken out of the list.
    fields["mentions"] = json!(clean_mentions(&mentions.unwrap_or_default())?);
    opentodo_api::patch_comment(&account.server_origin, &token, &comment_id, &fields).await
}

/// Replaces the reactions of this account on a comment.
#[tauri::command]
pub async fn set_reactions(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    comment_id: String,
    reactions: Vec<String>,
) -> Result<(), String> {
    task_view::require_open(&window, &state, &task_id)?;
    let account = state.require_active_account()?;
    require_shown(&account.server_origin, &task_id, &comment_id)?;
    let chosen = clean_reactions(&reactions)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::put_comment_reactions(&account.server_origin, &token, &comment_id, &chosen).await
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

    use super::{clean, clean_mentions, clean_reactions, parse};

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
    fn reads_reactions_and_checks_the_names_to_send() {
        let list = json!({ "comments": [ { "id": "a", "author_id": "bob", "body": "Hi",
            "reactions": { "heart": ["me", "bob"], "eyes": [], "party": ["bob"] },
            "my_reactions": ["heart"] } ] });
        let found = parse(&list, "me");
        let names: Vec<_> = found[0]
            .reactions
            .iter()
            .map(|r| (r.name, r.count, r.mine))
            .collect();
        assert_eq!(names, [("heart", 2, true), ("party", 1, false)]);
        let chosen = clean_reactions(&["heart".into(), "heart".into(), "eyes".into()]).unwrap();
        assert_eq!(chosen, ["heart", "eyes"]);
        assert!(clean_reactions(&["thumbsdown".into()]).is_err());
    }

    #[test]
    fn names_each_person_once_and_checks_the_identifiers() {
        let ids = ["bob".to_string(), "bob".to_string(), "cy".to_string()];
        assert_eq!(clean_mentions(&ids).unwrap(), ["bob", "cy"]);
        assert!(clean_mentions(&["../x".to_string()]).is_err());
        let many: Vec<String> = (0..21).map(|n| format!("u{n}")).collect();
        assert!(clean_mentions(&many).is_err());
        assert!(clean_mentions(&[]).unwrap().is_empty());
    }

    #[test]
    fn shows_who_wrote_a_comment() {
        let list = json!({ "comments": [
            { "id": "a", "author_id": "bob", "body": "Hi" },
            { "id": "b", "author_id": "../x", "body": "Odd" },
        ] });
        let found = parse(&list, "me");
        assert_eq!(found[0].author_id.as_deref(), Some("bob"));
        assert_eq!(found[1].author_id, None);
    }

    #[test]
    fn only_real_text_is_sent() {
        assert_eq!(clean("  hello \n").unwrap(), "hello");
        assert!(clean("   ").is_err());
        assert!(clean(&"x".repeat(10_001)).is_err());
    }
}
