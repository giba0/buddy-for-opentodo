//! The account's API tokens: which exist, when each was last used, and revoking one.
//! Secrets never appear: the server does not list them, and creating a token needs a
//! confirmed session in OpenTodo, so it is not offered here.

use serde::Serialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use crate::{account, desktop, opentodo_api, AppState};

/// The most tokens listed, and the longest name shown.
const MAX_TOKENS: usize = 100;
const MAX_NAME: usize = 80;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    id: String,
    name: String,
    scope: String,
    /// Unix milliseconds.
    created_at: Option<i64>,
    last_used_at: Option<i64>,
    /// The one Buddy itself uses.
    current: bool,
}

/// The tokens in the server's answer, most recently used first, marking `current`.
fn parse(response: &Value, current: Option<&str>) -> Vec<Token> {
    let mut tokens: Vec<Token> = response
        .get("tokens")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|token| {
            let id = token.get("id").and_then(Value::as_str)?;
            if !opentodo_api::valid_path_id(id) {
                return None;
            }
            let text = |key: &str| token.get(key).and_then(Value::as_str).unwrap_or_default();
            let name: String = text("name").trim().chars().take(MAX_NAME).collect();
            Some(Token {
                id: id.to_owned(),
                name: if name.is_empty() {
                    "Unnamed token".into()
                } else {
                    name
                },
                scope: text("scope").chars().take(20).collect(),
                created_at: token.get("createdAt").and_then(Value::as_i64),
                last_used_at: token.get("lastUsedAt").and_then(Value::as_i64),
                current: current == Some(id),
            })
        })
        .collect();
    tokens.sort_by_key(|token| std::cmp::Reverse(token.last_used_at.unwrap_or(0)));
    tokens.truncate(MAX_TOKENS);
    tokens
}

#[tauri::command]
pub async fn list_api_tokens(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<Token>, String> {
    desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    let secret = account::token_for_api(&account.server_origin, &account.user_id)?;
    let current = opentodo_api::current_token_id(&account.server_origin, &secret)
        .await
        .unwrap_or(None);
    let response = opentodo_api::list_tokens(&account.server_origin, &secret).await?;
    Ok(parse(&response, current.as_deref()))
}

/// Revokes a token other than the one Buddy uses, which would sign Buddy out.
#[tauri::command]
pub async fn revoke_api_token(
    window: WebviewWindow,
    state: State<'_, AppState>,
    token_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let account = state.require_active_account()?;
    let secret = account::token_for_api(&account.server_origin, &account.user_id)?;
    let current = opentodo_api::current_token_id(&account.server_origin, &secret).await?;
    if current.as_deref() == Some(token_id.as_str()) {
        return Err("Buddy uses this token. Sign out of Buddy instead.".into());
    }
    opentodo_api::revoke_token(&account.server_origin, &secret, &token_id).await
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::parse;

    #[test]
    fn tokens_are_listed_by_use_and_the_one_in_use_is_marked() {
        let response = json!({ "tokens": [
            { "id": "a1", "name": "old", "scope": "read", "createdAt": 1, "lastUsedAt": 5 },
            { "id": "b2", "name": "  ", "scope": "full", "createdAt": 2, "lastUsedAt": 9 },
            { "id": "bad id!", "name": "x", "scope": "full" },
            { "id": "c3", "name": "never", "scope": "agent", "createdAt": 3 }
        ] });
        let tokens = parse(&response, Some("b2"));
        let ids: Vec<_> = tokens.iter().map(|token| token.id.as_str()).collect();
        assert_eq!(ids, ["b2", "a1", "c3"]);
        assert!(tokens[0].current && !tokens[1].current);
        assert_eq!(tokens[0].name, "Unnamed token");
        assert_eq!(tokens[2].last_used_at, None);
    }
}
