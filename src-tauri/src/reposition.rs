//! Moving a label or a section to another place in its list, by writing only its sort
//! `position`, the way OpenTodo's own app does and the way tasks are moved. The window
//! sends the neighbours it dropped the item between, never a position: Rust reads theirs.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, name_cache, opentodo_api, task_view, AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    /// Where it sat, so Undo can put it back.
    from: f64,
    to: f64,
}

fn collection(kind: &str) -> Result<&'static str, String> {
    match kind {
        "label" => Ok("labels"),
        "section" => Ok("sections"),
        _ => Err("This cannot be reordered.".into()),
    }
}

fn position_of(item: &Value) -> Option<f64> {
    item.get("position")
        .and_then(Value::as_f64)
        .filter(|position| position.is_finite())
}

/// Moves a label or section between two others of its list; `None` is an end.
#[tauri::command]
pub async fn place_item(
    app: AppHandle,
    window: WebviewWindow,
    kind: String,
    id: String,
    previous: Option<String>,
    next: Option<String>,
) -> Result<Placed, String> {
    desktop::require_task_window(&window)?;
    let collection = collection(&kind)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let read = |id: String| {
        let (origin, token) = (account.server_origin.clone(), token.clone());
        async move {
            let item = opentodo_api::get_list_item(&origin, &token, collection, &id).await?;
            position_of(&item).ok_or_else(|| "This list cannot be reordered here.".to_owned())
        }
    };
    let mut neighbours = [None, None];
    for (slot, neighbour) in neighbours.iter_mut().zip([&previous, &next]) {
        if let Some(neighbour) = neighbour {
            if neighbour == &id {
                return Err("An item cannot go next to itself.".into());
            }
            *slot = Some(read(neighbour.clone()).await?);
        }
    }
    let from = read(id.clone()).await?;
    let to = task_view::midway(neighbours[0], neighbours[1])?;
    let written =
        opentodo_api::write_list_position(&account.server_origin, &token, collection, &id, to)
            .await;
    // Even a failed answer may follow a write that happened.
    name_cache::forget();
    written?;
    Ok(Placed { from, to })
}

/// Undo of `place_item`, only while the item is still where it was put.
#[tauri::command]
pub async fn restore_item(
    app: AppHandle,
    window: WebviewWindow,
    kind: String,
    id: String,
    expected: f64,
    position: f64,
) -> Result<bool, String> {
    desktop::require_task_window(&window)?;
    if !expected.is_finite() || !position.is_finite() {
        return Err("That position is not valid.".into());
    }
    let collection = collection(&kind)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let item = opentodo_api::get_list_item(&account.server_origin, &token, collection, &id).await?;
    if position_of(&item) != Some(expected) {
        return Ok(false);
    }
    let written = opentodo_api::write_list_position(
        &account.server_origin,
        &token,
        collection,
        &id,
        position,
    )
    .await;
    name_cache::forget();
    written?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn only_labels_and_sections_are_reordered_here() {
        assert_eq!(super::collection("label"), Ok("labels"));
        assert_eq!(super::collection("section"), Ok("sections"));
        assert!(super::collection("project").is_err());
    }

    #[test]
    fn a_position_must_be_a_finite_number() {
        assert_eq!(super::position_of(&json!({ "position": 2.5 })), Some(2.5));
        assert_eq!(super::position_of(&json!({ "position": "2" })), None);
        assert_eq!(super::position_of(&json!({})), None);
    }
}
