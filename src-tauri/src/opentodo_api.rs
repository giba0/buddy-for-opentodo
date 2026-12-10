use std::{
    collections::HashMap,
    sync::OnceLock,
    time::{Duration, Instant},
};

use chrono::{Local, LocalResult, NaiveDate, NaiveTime, TimeZone};
use opentodo_core::ServerOrigin;
use reqwest::{
    multipart::{Form, Part},
    redirect::Policy,
    Client, Response, StatusCode, Url,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::name_cache;

const MAX_RESPONSE_BYTES: usize = 512 * 1024;
const MAX_SUGGESTION_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
/// Every note comes with its whole text.
const MAX_NOTES_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_PICTURE_BYTES: usize = 10 * 1024 * 1024;
const TASK_FIELDS: &[&str] = &[
    "due",
    "deadline",
    "start",
    "evening",
    "day_part",
    "energy",
    "project_id",
    "priority",
    "estimate_minutes",
    "recurrence",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedTask {
    pub id: String,
    pub title: String,
    pub warnings: Vec<String>,
    pub body_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSuggestions {
    pub projects: Vec<CaptureProjectSuggestion>,
    pub labels: Vec<CaptureLabelSuggestion>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureProjectSuggestion {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub color: Option<String>,
    /// None for the default workspace.
    pub workspace_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureLabelSuggestion {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub workspace_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedCaptureLabel {
    pub id: String,
    pub name: String,
    pub token: String,
}

/// Task lists carry descriptions, so they need far more room than other responses.
const MAX_TASK_LIST_BYTES: usize = 8 * 1024 * 1024;

pub async fn list_tasks(server_origin: &str, token: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let (tasks, _) = send_json_with_limit(
        client
            .get(endpoint(server_origin, "/tasks")?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(tasks)
}

/// Every task, the ones in the Trash included.
pub async fn list_tasks_with_trash(server_origin: &str, token: &str) -> Result<Value, String> {
    let (tasks, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(server_origin, "/tasks")?)
            .query(&[("include_deleted", "true")])
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(tasks)
}

/// Deletes one item that is in the Trash for good (`kind` is `tasks` or `notes`).
pub async fn purge_item(
    server_origin: &str,
    token: &str,
    kind: &str,
    id: &str,
) -> Result<(), String> {
    if !matches!(kind, "tasks" | "notes") || !valid_path_id(id) {
        return Err("The identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .delete(endpoint(server_origin, &format!("/{kind}/{id}/purge"))?)
            .bearer_auth(token),
        token,
    )
    .await
    .map(|_| ())
}

/// Empties the Trash: every deleted item the account may delete.
pub async fn empty_trash(server_origin: &str, token: &str) -> Result<Value, String> {
    let (purged, _) = send_json(
        shared_client(server_origin)?
            .post(endpoint(server_origin, "/trash/purge")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(purged)
}

/// Events of the user's other calendars, or nothing when the server offers none.
pub async fn list_calendar_events(
    server_origin: &str,
    token: &str,
    from: &str,
    to: &str,
) -> Result<Option<Value>, String> {
    let client = shared_client(server_origin)?;
    let request = client
        .get(endpoint(server_origin, "/calendar-feeds/events")?)
        .query(&[("from", from), ("to", to)])
        .bearer_auth(token);
    match send_json_with_limit(request, token, MAX_SUGGESTION_RESPONSE_BYTES).await {
        Ok((events, _)) => Ok(Some(events)),
        Err(problem) if problem.ends_with("(HTTP 404)") => Ok(None),
        Err(problem) => Err(problem),
    }
}

/// The dates of a repeating task in a range, computed by the server.
pub async fn list_occurrences(
    server_origin: &str,
    token: &str,
    task_id: &str,
    from: &str,
    to: &str,
) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let request = client
        .get(format!(
            "{}/occurrences",
            task_endpoint(server_origin, task_id)?
        ))
        .query(&[("from", from), ("to", to)])
        .bearer_auth(token);
    let (occurrences, _) = send_json(request, token).await?;
    Ok(occurrences)
}

/// What can be done to one date of a repeating task, leaving the others.
pub enum OccurrenceWrite<'a> {
    Complete,
    Skip,
    Change(&'a Value),
}

/// Returns the record written for the date, or the series when the server moves
/// it on instead.
pub async fn write_occurrence(
    server_origin: &str,
    token: &str,
    task_id: &str,
    date: &str,
    write: OccurrenceWrite<'_>,
) -> Result<Value, String> {
    if date.len() != 10 || chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_err() {
        return Err("That is not a valid date.".into());
    }
    let url = format!(
        "{}/occurrences/{date}",
        task_endpoint(server_origin, task_id)?
    );
    let client = shared_client(server_origin)?;
    let request = match write {
        OccurrenceWrite::Complete => client.post(format!("{url}/complete")).json(&json!({})),
        OccurrenceWrite::Skip => client.post(format!("{url}/skip")).json(&json!({})),
        OccurrenceWrite::Change(fields) => client.patch(url).json(fields),
    };
    let (task, _) = send_json(request.bearer_auth(token), token).await?;
    Ok(task)
}

/// Whether the account keeps the open subtasks of a task that is completed,
/// from `GET /api/v1/me`. A server that does not send the field completes them.
pub async fn keeps_open_subtasks(server_origin: &str, token: &str) -> Result<bool, String> {
    let (me, _) = send_json(
        shared_client(server_origin)?
            .get(endpoint(server_origin, "/me")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(keeps_open_subtasks_of(&me))
}

fn keeps_open_subtasks_of(me: &Value) -> bool {
    me.get("keep_open_subtasks") == Some(&Value::Bool(true))
}

/// The public health answer of the server; no token is sent.
pub async fn server_health(server_origin: &str) -> Result<Value, String> {
    // Nothing secret is sent, so there is nothing to redact: a value that cannot
    // appear in a message stands in for the token.
    const NO_TOKEN: &str = "\u{0}none\u{0}";
    let (health, _) = send_json_with_limit(
        shared_client(server_origin)?.get(endpoint(server_origin, "/health")?),
        NO_TOKEN,
        64 * 1024,
    )
    .await?;
    Ok(health)
}

/// One label or section (`collection` is `labels` or `sections`), as the server stores it.
pub async fn get_list_item(
    server_origin: &str,
    token: &str,
    collection: &str,
    id: &str,
) -> Result<Value, String> {
    if !matches!(collection, "labels" | "sections") || !valid_path_id(id) {
        return Err("The identifier is invalid.".into());
    }
    let (item, _) = send_json(
        shared_client(server_origin)?
            .get(endpoint(server_origin, &format!("/{collection}/{id}"))?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(item)
}

/// Writes only the sort position of a label or a section.
pub async fn write_list_position(
    server_origin: &str,
    token: &str,
    collection: &str,
    id: &str,
    position: f64,
) -> Result<(), String> {
    if !matches!(collection, "labels" | "sections") || !valid_path_id(id) {
        return Err("The identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .patch(endpoint(server_origin, &format!("/{collection}/{id}"))?)
            .bearer_auth(token)
            .json(&json!({ "position": position })),
        token,
    )
    .await
    .map(|_| ())
}

/// The id of the token a request is made with, from `GET /api/v1/me`.
pub async fn current_token_id(server_origin: &str, token: &str) -> Result<Option<String>, String> {
    let (me, _) = send_json(
        shared_client(server_origin)?
            .get(endpoint(server_origin, "/me")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(me
        .get("auth")
        .and_then(|auth| auth.get("token_id"))
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned))
}

/// The account's API tokens, without secrets: `{tokens:[{id,name,scope,createdAt,lastUsedAt}]}`.
pub async fn list_tokens(server_origin: &str, token: &str) -> Result<Value, String> {
    let (tokens, _) = send_json(
        shared_client(server_origin)?
            .get(endpoint(server_origin, "/tokens")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(tokens)
}

/// Revokes one token of the account.
pub async fn revoke_token(server_origin: &str, token: &str, id: &str) -> Result<(), String> {
    if !valid_path_id(id) {
        return Err("The token identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .delete(endpoint(server_origin, &format!("/tokens/{id}"))?)
            .bearer_auth(token),
        token,
    )
    .await
    .map(|_| ())
}

/// The account's time format from `GET /api/v1/me`.
pub async fn time_format(server_origin: &str, token: &str) -> Result<&'static str, String> {
    let client = shared_client(server_origin)?;
    let (me, _) = send_json(
        client
            .get(endpoint(server_origin, "/me")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(time_format_of(&me))
}

/// "12h" or "24h" as the account chose; "system" otherwise, including a server
/// that does not send `time_format` (before OpenTodo's me-time-format change).
pub fn time_format_of(me: &Value) -> &'static str {
    match me.get("time_format").and_then(Value::as_str) {
        Some("12h") => "12h",
        Some("24h") => "24h",
        _ => "system",
    }
}

/// A task's due date as "YYYY-MM-DD" or "YYYY-MM-DD HH:MM".
pub fn due_text(task: &Value) -> Option<String> {
    let due = task.get("due")?;
    let date = due.get("date")?.as_str()?;
    let text = match due.get("time").and_then(Value::as_str) {
        Some(time) => format!("{date} {time}"),
        None => date.to_owned(),
    };
    Some(text.chars().take(16).collect())
}

fn task_endpoint(server_origin: &str, task_id: &str) -> Result<String, String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    endpoint(server_origin, &format!("/tasks/{task_id}"))
}

pub async fn get_task(server_origin: &str, token: &str, task_id: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let (task, _) = send_json(
        client
            .get(task_endpoint(server_origin, task_id)?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(task)
}

/// Writes only the given fields. With a text version, a description edited
/// elsewhere is not overwritten.
pub async fn patch_task(
    server_origin: &str,
    token: &str,
    task_id: &str,
    fields: &Value,
    body_version: Option<&str>,
) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let mut request = client
        .patch(task_endpoint(server_origin, task_id)?)
        .bearer_auth(token)
        .json(fields);
    if let Some(version) = body_version {
        if !valid_body_version(version) {
            return Err("The text version is invalid.".into());
        }
        request = request.header("If-Match", format!("\"{version}\""));
    }
    let (task, _) = send_json(request, token).await?;
    Ok(task)
}

pub async fn add_task_link(
    server_origin: &str,
    token: &str,
    task_id: &str,
    url: &str,
    idempotency_key: &str,
) -> Result<(), String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    validate_idempotency_key(idempotency_key)?;
    if url.len() > 2048 || !valid_http_url(url) {
        return Err("Enter a web address that starts with http or https.".into());
    }
    let client = shared_client(server_origin)?;
    attach_link(
        &client,
        server_origin,
        token,
        task_id,
        &json!(url),
        idempotency_key,
    )
    .await
}

/// This user's reminders, as `{reminders}`.
pub async fn list_reminders(server_origin: &str, token: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let (reminders, _) = send_json_with_limit(
        client
            .get(endpoint(server_origin, "/reminders")?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(reminders)
}

/// Adds a reminder to a task; the server checks its limits.
pub async fn create_task_reminder(
    server_origin: &str,
    token: &str,
    body: &Value,
    idempotency_key: &str,
) -> Result<(), String> {
    validate_idempotency_key(idempotency_key)?;
    send_json(
        shared_client(server_origin)?
            .post(endpoint(server_origin, "/reminders")?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(body),
        token,
    )
    .await?;
    Ok(())
}

/// Removes one of this user's reminders.
pub async fn delete_reminder(
    server_origin: &str,
    token: &str,
    reminder_id: &str,
) -> Result<(), String> {
    if !valid_path_id(reminder_id) {
        return Err("The reminder identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(
            server_origin,
            &format!("/reminders/{reminder_id}"),
        )?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// The comments of a task, in thread order.
pub async fn list_task_comments(
    server_origin: &str,
    token: &str,
    task_id: &str,
) -> Result<Value, String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    let (comments, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(
                server_origin,
                &format!("/tasks/{task_id}/comments"),
            )?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(comments)
}

/// Adds a comment to a task.
pub async fn create_comment(
    server_origin: &str,
    token: &str,
    task_id: &str,
    fields: &Value,
    idempotency_key: &str,
) -> Result<(), String> {
    validate_idempotency_key(idempotency_key)?;
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .post(endpoint(
                server_origin,
                &format!("/tasks/{task_id}/comments"),
            )?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(fields),
        token,
    )
    .await?;
    Ok(())
}

/// Changes the text of one of this user's comments.
pub async fn patch_comment(
    server_origin: &str,
    token: &str,
    comment_id: &str,
    fields: &Value,
) -> Result<(), String> {
    if !valid_path_id(comment_id) {
        return Err("The comment identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .patch(endpoint(server_origin, &format!("/comments/{comment_id}"))?)
            .bearer_auth(token)
            .json(fields),
        token,
    )
    .await?;
    Ok(())
}

/// Replaces this user's reactions to a comment (an empty list removes them).
pub async fn put_comment_reactions(
    server_origin: &str,
    token: &str,
    comment_id: &str,
    reactions: &[&str],
) -> Result<(), String> {
    if !valid_path_id(comment_id) {
        return Err("The comment identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .put(endpoint(
                server_origin,
                &format!("/comments/{comment_id}/reactions"),
            )?)
            .bearer_auth(token)
            .json(&json!({ "reactions": reactions })),
        token,
    )
    .await?;
    Ok(())
}

/// Deletes one of this user's comments.
pub async fn delete_comment(
    server_origin: &str,
    token: &str,
    comment_id: &str,
) -> Result<(), String> {
    if !valid_path_id(comment_id) {
        return Err("The comment identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(server_origin, &format!("/comments/{comment_id}"))?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// The account's in-app notifications, newest first, with the unread count.
pub async fn list_notifications(server_origin: &str, token: &str) -> Result<Value, String> {
    let (notifications, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(server_origin, "/notifications")?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(notifications)
}

/// Marks one notification read; marking it twice changes nothing.
pub async fn mark_notification_read(
    server_origin: &str,
    token: &str,
    notification_id: &str,
) -> Result<(), String> {
    if !valid_path_id(notification_id) {
        return Err("The notification identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .post(endpoint(
            server_origin,
            &format!("/notifications/{notification_id}/read"),
        )?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// The latest change sets of a task or a note (`collection` is `tasks` or
/// `notes`), oldest first.
pub async fn history(
    server_origin: &str,
    token: &str,
    collection: &str,
    id: &str,
) -> Result<Value, String> {
    if !matches!(collection, "tasks" | "notes") || !valid_path_id(id) {
        return Err("The identifier is invalid.".into());
    }
    let (history, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(
                server_origin,
                &format!("/{collection}/{id}/history?limit=50"),
            )?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(history)
}

/// The latest events of a task or a project (`collection` is `tasks` or `projects`), newest
/// first: what people did, comments included.
pub async fn activity(
    server_origin: &str,
    token: &str,
    collection: &str,
    id: &str,
) -> Result<Value, String> {
    if !matches!(collection, "tasks" | "projects") || !valid_path_id(id) {
        return Err("The identifier is invalid.".into());
    }
    let (events, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(
                server_origin,
                &format!("/{collection}/{id}/activity?limit=50"),
            )?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(events)
}

/// The live time entries of a task, newest first.
pub async fn task_time_entries(
    server_origin: &str,
    token: &str,
    task_id: &str,
) -> Result<Value, String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    let (entries, _) = send_json_with_limit(
        shared_client(server_origin)?
            .get(endpoint(
                server_origin,
                &format!("/tasks/{task_id}/time-entries"),
            )?)
            .bearer_auth(token),
        token,
        MAX_TASK_LIST_BYTES,
    )
    .await?;
    Ok(entries)
}

/// Changes the times or the note of a time entry.
pub async fn patch_time_entry(
    server_origin: &str,
    token: &str,
    entry_id: &str,
    fields: &Value,
) -> Result<(), String> {
    if !valid_path_id(entry_id) {
        return Err("The time entry identifier is invalid.".into());
    }
    send_json(
        shared_client(server_origin)?
            .patch(endpoint(
                server_origin,
                &format!("/time-entries/{entry_id}"),
            )?)
            .bearer_auth(token)
            .json(fields),
        token,
    )
    .await?;
    Ok(())
}

/// Deletes a time entry.
pub async fn delete_time_entry(
    server_origin: &str,
    token: &str,
    entry_id: &str,
) -> Result<(), String> {
    if !valid_path_id(entry_id) {
        return Err("The time entry identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(
            server_origin,
            &format!("/time-entries/{entry_id}"),
        )?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// Logs a closed time entry, with an optional note.
pub async fn log_time_entry(
    server_origin: &str,
    token: &str,
    task_id: &str,
    started_at: i64,
    ended_at: i64,
    note: Option<&str>,
) -> Result<(), String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    let mut body = json!({ "taskId": task_id, "startedAt": started_at, "endedAt": ended_at });
    if let Some(note) = note {
        body["note"] = Value::String(note.to_owned());
    }
    send_json(
        shared_client(server_origin)?
            .post(endpoint(server_origin, "/time-entries")?)
            .bearer_auth(token)
            .json(&body),
        token,
    )
    .await?;
    Ok(())
}

pub async fn patch_reminder(
    server_origin: &str,
    token: &str,
    reminder_id: &str,
    fields: &Value,
) -> Result<(), String> {
    if !valid_path_id(reminder_id) {
        return Err("The reminder identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    send_json(
        client
            .patch(endpoint(
                server_origin,
                &format!("/reminders/{reminder_id}"),
            )?)
            .bearer_auth(token)
            .json(fields),
        token,
    )
    .await?;
    Ok(())
}

/// The running time entry of this user, as `{entry, serverTime}`.
pub async fn running_timer(server_origin: &str, token: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let (running, _) = send_json(
        client
            .get(endpoint(server_origin, "/time-entries/running")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(running)
}

/// Starts a timer on a task. Another running timer ends at the same moment.
pub async fn start_timer(server_origin: &str, token: &str, task_id: &str) -> Result<(), String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    send_json(
        client
            .post(endpoint(server_origin, "/time-entries")?)
            .bearer_auth(token)
            // The server refuses unknown fields, and by itself ends a running
            // timer when a full-access token starts another.
            .json(&json!({ "taskId": task_id })),
        token,
    )
    .await?;
    Ok(())
}

pub async fn stop_timer(server_origin: &str, token: &str) -> Result<(), String> {
    let client = shared_client(server_origin)?;
    send_json(
        client
            .post(endpoint(server_origin, "/time-entries/stop")?)
            .bearer_auth(token),
        token,
    )
    .await?;
    Ok(())
}

/// Every standalone note.
pub async fn list_notes(server_origin: &str, token: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let request = client
        .get(endpoint(server_origin, "/notes")?)
        .bearer_auth(token);
    let (notes, _) = send_json_with_limit(request, token, MAX_NOTES_RESPONSE_BYTES).await?;
    Ok(notes)
}

/// One standalone note.
pub async fn get_note(server_origin: &str, token: &str, note_id: &str) -> Result<Value, String> {
    if !valid_path_id(note_id) {
        return Err("The note identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    let request = client
        .get(endpoint(server_origin, &format!("/notes/{note_id}"))?)
        .bearer_auth(token);
    let (note, _) = send_json_with_limit(request, token, MAX_SUGGESTION_RESPONSE_BYTES).await?;
    Ok(note)
}

/// Replaces a note's text with `If-Match`. `None` means the note changed since
/// that version and nothing was written.
pub async fn write_note_text(
    server_origin: &str,
    token: &str,
    note_id: &str,
    text: &str,
    version: &str,
) -> Result<Option<Value>, String> {
    if !valid_path_id(note_id) {
        return Err("The note identifier is invalid.".into());
    }
    if !valid_body_version(version) {
        return Err("The text version is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .patch(endpoint(server_origin, &format!("/notes/{note_id}"))?)
        .bearer_auth(token)
        .header("If-Match", format!("\"{version}\""))
        .json(&json!({ "description": text }))
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    let body = read_response_with_limit(response, MAX_SUGGESTION_RESPONSE_BYTES).await?;
    if status.is_success() {
        return serde_json::from_slice(&body)
            .map(Some)
            .map_err(|_| "OpenTodo sent an answer that could not be read.".into());
    }
    let code = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_str().map(str::to_owned));
    match code.as_deref() {
        Some("body_changed") => Ok(None),
        Some("note_ahead") => {
            Err("This note holds newer text than the API shows. Edit it in OpenTodo.".into())
        }
        _ => Err(describe_api_error(status, &body, token)),
    }
}

/// Changes where a note is filed: its project and labels, or whether it is in
/// the Trash. The text is never part of this write.
pub async fn patch_note(
    server_origin: &str,
    token: &str,
    note_id: &str,
    change: &Value,
) -> Result<(), String> {
    if !valid_path_id(note_id) {
        return Err("The note identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .patch(endpoint(server_origin, &format!("/notes/{note_id}"))?)
        .bearer_auth(token)
        .json(change)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    let code = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_str().map(str::to_owned));
    if code.as_deref() == Some("scope_change") {
        return Err("OpenTodo does not move a note between projects shared differently.".into());
    }
    Err(describe_api_error(status, &body, token))
}

/// Moves a note to the Trash.
pub async fn note_to_task(
    server_origin: &str,
    token: &str,
    note_id: &str,
    task_id: &str,
) -> Result<(), String> {
    if !valid_path_id(note_id) || !valid_path_id(task_id) {
        return Err("The note identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    let request = client
        .post(endpoint(
            server_origin,
            &format!("/notes/{note_id}/to-task"),
        )?)
        .bearer_auth(token)
        .json(&serde_json::json!({ "task_id": task_id }));
    send_json_with_limit(request, token, MAX_SUGGESTION_RESPONSE_BYTES).await?;
    Ok(())
}

pub async fn delete_task(server_origin: &str, token: &str, task_id: &str) -> Result<(), String> {
    if !valid_path_id(task_id) {
        return Err("The task identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(server_origin, &format!("/tasks/{task_id}"))?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

pub async fn delete_note(server_origin: &str, token: &str, note_id: &str) -> Result<(), String> {
    if !valid_path_id(note_id) {
        return Err("The note identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(server_origin, &format!("/notes/{note_id}"))?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// The attachments of a standalone note.
pub async fn note_attachments(
    server_origin: &str,
    token: &str,
    note_id: &str,
) -> Result<Value, String> {
    if !valid_path_id(note_id) {
        return Err("The note identifier is invalid.".into());
    }
    let path = format!("/notes/{note_id}/attachments");
    let request = shared_client(server_origin)?
        .get(endpoint(server_origin, &path)?)
        .bearer_auth(token);
    let (found, _) = send_json(request, token).await?;
    Ok(found)
}

pub async fn delete_attachment(
    server_origin: &str,
    token: &str,
    attachment_id: &str,
) -> Result<(), String> {
    if !valid_path_id(attachment_id) {
        return Err("The attachment identifier is invalid.".into());
    }
    let response = shared_client(server_origin)?
        .delete(endpoint(
            server_origin,
            &format!("/attachments/{attachment_id}"),
        )?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    Err(describe_api_error(status, &body, token))
}

/// The file of one attachment.
pub async fn attachment_content(
    server_origin: &str,
    token: &str,
    attachment_id: &str,
) -> Result<Vec<u8>, String> {
    if !valid_path_id(attachment_id) {
        return Err("The attachment identifier is invalid.".into());
    }
    let path = format!("/attachments/{attachment_id}/content");
    let response = shared_client(server_origin)?
        .get(endpoint(server_origin, &path)?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    let body = read_response_with_limit(response, MAX_PICTURE_BYTES).await?;
    if !status.is_success() {
        return Err(describe_api_error(status, &body, token));
    }
    Ok(body)
}

/// The open habits with their numbers.
pub async fn list_habits(
    server_origin: &str,
    token: &str,
    zone: Option<&str>,
) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let mut request = client
        .get(endpoint(server_origin, "/habits")?)
        .bearer_auth(token);
    if let Some(zone) = zone {
        request = request.query(&[("timezone", zone)]);
    }
    let (habits, _) = send_json(request, token).await?;
    Ok(habits)
}

/// One habit and its scheduled days in a range.
pub async fn get_habit(
    server_origin: &str,
    token: &str,
    habit_id: &str,
    from: &str,
    to: &str,
    zone: Option<&str>,
) -> Result<Value, String> {
    if !valid_path_id(habit_id) {
        return Err("The task identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    let mut request = client
        .get(endpoint(server_origin, &format!("/habits/{habit_id}"))?)
        .bearer_auth(token)
        .query(&[("from", from), ("to", to)]);
    if let Some(zone) = zone {
        request = request.query(&[("timezone", zone)]);
    }
    let (habit, _) = send_json(request, token).await?;
    Ok(habit)
}

/// Logs a day of a habit; the server answers with the habit and its days.
pub async fn log_habit(
    server_origin: &str,
    token: &str,
    habit_id: &str,
    body: &Value,
) -> Result<Value, String> {
    if !valid_path_id(habit_id) {
        return Err("The task identifier is invalid.".into());
    }
    let client = shared_client(server_origin)?;
    let (habit, _) = send_json(
        client
            .post(endpoint(server_origin, &format!("/habits/{habit_id}/log"))?)
            .bearer_auth(token)
            .json(body),
        token,
    )
    .await?;
    Ok(habit)
}

/// Completes or reopens a task. The server advances a recurring task itself.
pub async fn set_task_completed(
    server_origin: &str,
    token: &str,
    task_id: &str,
    completed: bool,
) -> Result<Value, String> {
    let completed_at = completed.then(|| chrono::Utc::now().timestamp_millis());
    let client = shared_client(server_origin)?;
    let (task, _) = send_json(
        client
            .patch(task_endpoint(server_origin, task_id)?)
            .bearer_auth(token)
            .json(&json!({ "completed_at": completed_at })),
        token,
    )
    .await?;
    Ok(task)
}

/// The sections of every project.
pub async fn list_sections(server_origin: &str, token: &str) -> Result<Value, String> {
    let client = shared_client(server_origin)?;
    let request = client
        .get(endpoint(server_origin, "/sections")?)
        .bearer_auth(token);
    let (sections, _) = send_json_with_limit(request, token, MAX_SUGGESTION_RESPONSE_BYTES).await?;
    Ok(sections)
}

/// Sends one change of a project, label, or section and returns its id.
pub async fn write_list(
    server_origin: &str,
    token: &str,
    write: &crate::manage::Write,
    idempotency_key: &str,
) -> Result<String, String> {
    let client = shared_client(server_origin)?;
    let url = endpoint(server_origin, &write.path)?;
    let request = if write.create {
        client.post(url).header("Idempotency-Key", idempotency_key)
    } else {
        client.patch(url)
    };
    let (saved, _) = send_json(request.bearer_auth(token).json(&write.body), token).await?;
    saved
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned)
        .ok_or_else(|| "OpenTodo did not confirm the change. Refresh to check.".into())
}

/// Entries in the order the web sidebar lists them.
fn in_order(entries: &[Value]) -> Vec<&Value> {
    let position = |entry: &Value| {
        entry
            .get("position")
            .and_then(Value::as_f64)
            .unwrap_or_default()
    };
    let mut ordered: Vec<&Value> = entries.iter().collect();
    ordered.sort_by(|a, b| position(a).total_cmp(&position(b)));
    ordered
}

pub async fn list_capture_suggestions(
    server_origin: &str,
    token: &str,
) -> Result<CaptureSuggestions, String> {
    let (kept, generation) = name_cache::get(server_origin, token);
    if let Some(names) = kept {
        return Ok(names);
    }
    let client = shared_client(server_origin)?;
    let projects_request = client
        .get(endpoint(server_origin, "/projects")?)
        .bearer_auth(token);
    let labels_request = client
        .get(endpoint(server_origin, "/labels")?)
        .bearer_auth(token);
    let ((projects, _), (labels, _)) = tokio::try_join!(
        send_json_with_limit(projects_request, token, MAX_SUGGESTION_RESPONSE_BYTES),
        send_json_with_limit(labels_request, token, MAX_SUGGESTION_RESPONSE_BYTES),
    )?;

    let names = CaptureSuggestions {
        projects: project_suggestions(&projects)?,
        labels: label_suggestions(&labels)?,
    };
    let ids = name_cache::listed(&projects, "projects")
        .chain(name_cache::listed(&labels, "labels"))
        .collect();
    name_cache::put(server_origin, token, generation, &names, ids);
    Ok(names)
}

fn project_suggestions(response: &Value) -> Result<Vec<CaptureProjectSuggestion>, String> {
    let projects = response
        .get("projects")
        .and_then(Value::as_array)
        .ok_or_else(|| "OpenTodo returned an invalid project list.".to_owned())?;
    Ok(in_order(projects)
        .into_iter()
        .filter_map(|project| {
            if project.get("archived").and_then(Value::as_bool) == Some(true)
                || project
                    .get("deleted_at")
                    .is_some_and(|deleted_at| !deleted_at.is_null())
            {
                return None;
            }
            let id = project.get("id")?.as_str()?;
            let name = project.get("name")?.as_str()?.trim();
            if !valid_path_id(id) || name.is_empty() || name.len() > 200 {
                return None;
            }
            Some(CaptureProjectSuggestion {
                id: id.to_owned(),
                name: name.to_owned(),
                parent_id: project
                    .get("parent_id")
                    .and_then(Value::as_str)
                    .filter(|parent_id| valid_path_id(parent_id))
                    .map(str::to_owned),
                color: project.get("color").and_then(safe_suggestion_color),
                workspace_id: workspace_id(project),
            })
        })
        .collect())
}

fn label_suggestions(response: &Value) -> Result<Vec<CaptureLabelSuggestion>, String> {
    let labels = response
        .get("labels")
        .and_then(Value::as_array)
        .ok_or_else(|| "OpenTodo returned an invalid label list.".to_owned())?;
    Ok(in_order(labels)
        .into_iter()
        .filter_map(|label| {
            if label
                .get("deleted_at")
                .is_some_and(|deleted_at| !deleted_at.is_null())
            {
                return None;
            }
            let id = label.get("id")?.as_str()?;
            let name = label.get("name")?.as_str()?.trim();
            if !valid_path_id(id) || name.is_empty() || name.len() > 200 {
                return None;
            }
            Some(CaptureLabelSuggestion {
                id: id.to_owned(),
                name: name.to_owned(),
                color: label.get("color").and_then(safe_suggestion_color),
                workspace_id: workspace_id(label),
            })
        })
        .collect())
}

/// The workspace a project or label names; none for the default one.
fn workspace_id(entry: &Value) -> Option<String> {
    entry
        .get("workspace_id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned)
}

/// The account's workspaces, or nothing when the server or the token has none to show.
pub async fn list_workspaces(server_origin: &str, token: &str) -> Value {
    let Ok(client) = shared_client(server_origin) else {
        return Value::Null;
    };
    let Ok(url) = endpoint(server_origin, "/workspaces") else {
        return Value::Null;
    };
    send_json_with_limit(
        client.get(url).bearer_auth(token),
        token,
        MAX_SUGGESTION_RESPONSE_BYTES,
    )
    .await
    .map_or(Value::Null, |(workspaces, _)| workspaces)
}

/// The members of a project, as OpenTodo lists them for a member of it.
pub async fn list_project_members(
    server_origin: &str,
    token: &str,
    project_id: &str,
) -> Result<Value, String> {
    if !valid_path_id(project_id) {
        return Err("This project is no longer available.".into());
    }
    let client = shared_client(server_origin)?;
    let url = endpoint(server_origin, &format!("/projects/{project_id}/members"))?;
    let (members, _) = send_json_with_limit(
        client.get(url).bearer_auth(token),
        token,
        MAX_SUGGESTION_RESPONSE_BYTES,
    )
    .await?;
    Ok(members)
}

pub fn safe_color(value: &Value) -> Option<String> {
    safe_suggestion_color(value)
}

fn safe_suggestion_color(value: &Value) -> Option<String> {
    let color = value.as_str()?;
    let digits = color.strip_prefix('#')?;
    if matches!(digits.len(), 3 | 4 | 6 | 8) && digits.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        Some(color.to_owned())
    } else {
        None
    }
}

pub async fn parse_quick_add(
    server_origin: &str,
    token: &str,
    line: &str,
) -> Result<Value, String> {
    validate_line(line)?;
    let client = shared_client(server_origin)?;
    let now = Local::now();
    let body = json!({
        "line": line,
        "today": now.format("%Y-%m-%d").to_string(),
        "now": now.format("%H:%M").to_string(),
    });
    let (parsed, _) = send_json(
        client
            .post(endpoint(server_origin, "/quick-add/parse")?)
            .bearer_auth(token)
            .json(&body),
        token,
    )
    .await?;
    if parsed.get("title").and_then(Value::as_str).is_none()
        || !parsed.get("fields").is_some_and(Value::is_object)
        || !parsed.get("chips").is_some_and(Value::is_array)
    {
        return Err("The OpenTodo server returned an invalid Quick Add preview.".into());
    }
    Ok(parsed)
}

const MAX_NOTE_TITLE_CHARS: usize = 500;
const MAX_NOTE_BODY_CHARS: usize = 20_000;
const MAX_NOTE_LABELS: usize = 8;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewNote {
    pub title: String,
    pub body: String,
    pub project_id: Option<String>,
    pub label_ids: Vec<String>,
    #[serde(default)]
    pub has_attachments: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedNote {
    pub id: String,
    pub body_version: String,
}

pub const MAX_ATTACHMENT_BYTES: usize = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(120);

pub struct NewAttachment {
    pub file_name: String,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

/// What an uploaded file belongs to.
#[derive(Clone, Copy, Debug)]
pub enum Owner {
    Note,
    Task,
}

impl Owner {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "note" => Ok(Self::Note),
            "task" => Ok(Self::Task),
            _ => Err("The file owner is invalid.".into()),
        }
    }

    pub fn collection(self) -> &'static str {
        match self {
            Self::Note => "notes",
            Self::Task => "tasks",
        }
    }
}

pub async fn upload_attachment(
    server_origin: &str,
    token: &str,
    owner: Owner,
    owner_id: &str,
    attachment: NewAttachment,
    idempotency_key: &str,
) -> Result<String, String> {
    validate_idempotency_key(idempotency_key)?;
    if !valid_path_id(owner_id) {
        return Err("The item identifier is invalid.".into());
    }
    if attachment.bytes.is_empty() || attachment.bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err("Attach a non-empty file of at most 25 MB.".into());
    }
    let part = Part::bytes(attachment.bytes)
        .file_name(safe_file_name(&attachment.file_name))
        .mime_str(safe_content_type(&attachment.content_type))
        .map_err(|_| "The file type is invalid.".to_owned())?;
    let client = shared_client(server_origin)?;
    let (created, _) = send_json(
        client
            .post(endpoint(
                server_origin,
                &format!("/{}/{owner_id}/attachments", owner.collection()),
            )?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .timeout(UPLOAD_TIMEOUT)
            .multipart(Form::new().part("file", part)),
        token,
    )
    .await?;
    created
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned)
        .ok_or_else(|| "OpenTodo stored the file but returned an invalid attachment ID.".into())
}

/// The longest phrase the server's speech service takes, in bytes and seconds.
pub const MAX_VOICE_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_VOICE_SECONDS: u64 = 60;

/// The audio types the server reads, without any codec parameters.
pub fn voice_content_type(raw: &str) -> Option<&'static str> {
    match raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "audio/webm" => Some("audio/webm"),
        "audio/ogg" => Some("audio/ogg"),
        "audio/mp4" => Some("audio/mp4"),
        "audio/wav" | "audio/x-wav" => Some("audio/wav"),
        _ => None,
    }
}

/// Turns a short recording into text through the account's own server. Nothing is kept.
pub async fn transcribe_voice(
    server_origin: &str,
    token: &str,
    audio: Vec<u8>,
    content_type: &str,
    seconds: u64,
) -> Result<String, String> {
    let content_type = voice_content_type(content_type)
        .ok_or_else(|| "This recording's format is not supported.".to_owned())?;
    if audio.is_empty() || audio.len() > MAX_VOICE_BYTES {
        return Err("A phrase can be at most 5 MB.".into());
    }
    if seconds == 0 || seconds > MAX_VOICE_SECONDS {
        return Err("A phrase can last up to 60 seconds.".into());
    }
    let client = shared_client(server_origin)?;
    let request = client
        .post(endpoint(
            server_origin,
            &format!("/voice/transcribe?seconds={seconds}"),
        )?)
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .timeout(UPLOAD_TIMEOUT)
        .body(audio);
    let response = request
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    let body = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    if !status.is_success() {
        return Err(match status.as_u16() {
            409 => "Speech to text is not set up on this OpenTodo server.".to_owned(),
            429 => "Too many phrases in a minute. Wait a moment and try again.".to_owned(),
            502 => "The server's speech service is not answering. Try again later.".to_owned(),
            403 => "Dictation needs a full-access API token.".to_owned(),
            _ => describe_api_error(status, &body, token),
        });
    }
    let text = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|value| value.get("text").and_then(Value::as_str).map(str::to_owned))
        .ok_or_else(|| "OpenTodo returned an invalid response.".to_owned())?;
    Ok(text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(2_000)
        .collect())
}

fn append_path(owner: Owner, owner_id: &str) -> String {
    match owner {
        Owner::Note => format!("/notes/{owner_id}/append"),
        Owner::Task => format!("/tasks/{owner_id}/note/append"),
    }
}

/// Adds Markdown at the end of a note, or of a task's note, without replacing what is there.
/// `append_id` makes a retry safe: the server keeps the first of two with the same id.
pub async fn append_text(
    server_origin: &str,
    token: &str,
    owner: Owner,
    owner_id: &str,
    text: &str,
    append_id: &str,
) -> Result<(), String> {
    if !valid_path_id(owner_id) || !valid_path_id(append_id) {
        return Err("The item identifier is invalid.".into());
    }
    if text.trim().is_empty() {
        return Err("Write something to add.".into());
    }
    if text.chars().count() > MAX_NOTE_BODY_CHARS {
        return Err("A line accepts up to 20,000 characters.".into());
    }
    let path = append_path(owner, owner_id);
    let client = shared_client(server_origin)?;
    send_json(
        client
            .post(endpoint(server_origin, &path)?)
            .bearer_auth(token)
            .json(&json!({ "id": append_id, "text": text })),
        token,
    )
    .await
    .map(|_| ())
    .map_err(|message| {
        if message.contains("too_many_appends") || message.contains("HTTP 409") {
            "Too many lines are waiting to be merged. Open it in OpenTodo first.".to_owned()
        } else {
            message
        }
    })
}

pub fn validate_description(text: &str) -> Result<(), String> {
    if text.chars().count() > MAX_NOTE_BODY_CHARS {
        return Err("A description accepts up to 20,000 characters.".into());
    }
    Ok(())
}

/// Replaces an item's Markdown, refusing to overwrite an edit made elsewhere.
pub async fn update_description(
    server_origin: &str,
    token: &str,
    owner: Owner,
    owner_id: &str,
    body: &str,
    body_version: &str,
) -> Result<String, String> {
    if !valid_path_id(owner_id) || !valid_body_version(body_version) {
        return Err("The item identifier is invalid.".into());
    }
    validate_description(body)?;
    let client = shared_client(server_origin)?;
    let (updated, _) = send_json(
        client
            .patch(endpoint(
                server_origin,
                &format!("/{}/{owner_id}", owner.collection()),
            )?)
            .bearer_auth(token)
            .header("If-Match", format!("\"{body_version}\""))
            .json(&json!({ "description": body })),
        token,
    )
    .await?;
    body_version_of(&updated)
}

fn body_version_of(note: &Value) -> Result<String, String> {
    note.get("body_version")
        .and_then(Value::as_str)
        .filter(|version| valid_body_version(version))
        .map(str::to_owned)
        .ok_or_else(|| "OpenTodo did not return the text version.".into())
}

fn valid_body_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 256
        && version
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b'"')
}

fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|character| !character.is_control() && !matches!(character, '/' | '\\' | '"'))
        .take(200)
        .collect();
    match cleaned.trim() {
        "" | "." | ".." => "attachment".to_owned(),
        trimmed => trimmed.to_owned(),
    }
}

fn safe_content_type(content_type: &str) -> &str {
    let token = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&byte))
    };
    match content_type.split_once('/') {
        Some((kind, subtype)) if content_type.len() <= 127 && token(kind) && token(subtype) => {
            content_type
        }
        _ => "application/octet-stream",
    }
}

/// Creates a task under another, in the same project. The server checks the pair.
pub async fn create_subtask(
    server_origin: &str,
    token: &str,
    parent_id: &str,
    project_id: Option<&str>,
    title: &str,
    idempotency_key: &str,
) -> Result<String, String> {
    validate_idempotency_key(idempotency_key)?;
    if !valid_path_id(parent_id) || project_id.is_some_and(|id| !valid_path_id(id)) {
        return Err("The task identifier is invalid.".into());
    }
    let mut body = json!({ "title": title, "parent_id": parent_id });
    if let Some(project) = project_id {
        body["project_id"] = json!(project);
    }
    let (created, _) = send_json(
        shared_client(server_origin)?
            .post(endpoint(server_origin, "/tasks")?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&body),
        token,
    )
    .await?;
    created
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned)
        .ok_or_else(|| "OpenTodo created the subtask but returned an invalid task ID.".into())
}

pub async fn create_note(
    server_origin: &str,
    token: &str,
    note: &NewNote,
    idempotency_key: &str,
) -> Result<CreatedNote, String> {
    validate_idempotency_key(idempotency_key)?;
    let body = note_create_body(note)?;
    let client = shared_client(server_origin)?;
    let (created, _) = send_json(
        client
            .post(endpoint(server_origin, "/notes")?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&body),
        token,
    )
    .await?;
    let id = created
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .ok_or_else(|| "OpenTodo created the note but returned an invalid note ID.".to_owned())?;
    Ok(CreatedNote {
        id: id.to_owned(),
        // A missing version only prevents a later text update; the note itself exists.
        body_version: body_version_of(&created).unwrap_or_default(),
    })
}

// The Markdown goes in `description`; `notes_doc` belongs to the OpenTodo apps.
fn note_create_body(note: &NewNote) -> Result<Value, String> {
    let title = note.title.trim();
    if title.is_empty() && note.body.trim().is_empty() && !note.has_attachments {
        return Err("Write a title or a body first.".into());
    }
    if title.chars().count() > MAX_NOTE_TITLE_CHARS {
        return Err("A note title accepts up to 500 characters.".into());
    }
    if note.body.chars().count() > MAX_NOTE_BODY_CHARS {
        return Err("A note body accepts up to 20,000 characters.".into());
    }
    if note.label_ids.len() > MAX_NOTE_LABELS
        || !note.label_ids.iter().all(|id| valid_path_id(id))
        || note
            .project_id
            .as_deref()
            .is_some_and(|id| !valid_path_id(id))
    {
        return Err("The note's project or labels are invalid.".into());
    }
    let mut body = json!({ "title": title, "description": note.body });
    if let Some(project_id) = &note.project_id {
        body["project_id"] = json!(project_id);
    }
    if !note.label_ids.is_empty() {
        body["labels"] = json!(note.label_ids);
    }
    Ok(body)
}

pub async fn create_quick_add(
    server_origin: &str,
    token: &str,
    line: &str,
    idempotency_key: &str,
    selected_labels: &[SelectedCaptureLabel],
    description: Option<&str>,
) -> Result<CreatedTask, String> {
    // A line can create a label, so the names are read again afterwards.
    name_cache::forget();
    validate_line(line)?;
    validate_idempotency_key(idempotency_key)?;

    let client = shared_client(server_origin)?;
    // Parse again at submission so relative dates reflect the moment the task is created.
    let parsed = parse_with_client(&client, server_origin, token, line).await?;
    let (title, mut task_body) = task_create_body(&parsed)?;
    if let Some(description) = description.filter(|text| !text.trim().is_empty()) {
        validate_description(description)?;
        task_body.insert("description".into(), json!(description));
    }
    let fields = parsed
        .get("fields")
        .and_then(Value::as_object)
        .ok_or_else(|| "The OpenTodo server returned invalid Quick Add fields.".to_owned())?;

    let selected_labels =
        validate_selected_labels(&client, server_origin, token, line, selected_labels).await?;

    let mut warnings = Vec::new();
    let mut label_ids = Vec::new();
    if let Some(labels) = fields.get("labels").and_then(Value::as_array) {
        for (index, label) in labels.iter().enumerate() {
            let selected_id = label
                .get("name")
                .and_then(Value::as_str)
                .and_then(|name| selected_labels.get(&fold_selected_label_token(name)));
            let resolved = match selected_id {
                Some(id) => Ok(id.clone()),
                None => {
                    resolve_label(
                        &client,
                        server_origin,
                        token,
                        label,
                        &format!("{idempotency_key}.label.{index}"),
                    )
                    .await
                }
            };
            match resolved {
                Ok(id) if !label_ids.contains(&id) => label_ids.push(id),
                Ok(_) => {}
                Err(error) => return Err(format!("Could not prepare a task label: {error}")),
            }
        }
    }
    if !label_ids.is_empty() {
        task_body.insert("labels".into(), json!(label_ids));
    }

    let (task, _) = send_json(
        client
            .post(endpoint(server_origin, "/tasks")?)
            .query(&[("default_reminder", wants_default_reminder(fields))])
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&Value::Object(task_body)),
        token,
    )
    .await?;
    let task_id = task
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .ok_or_else(|| "OpenTodo created the task but returned an invalid task ID.".to_owned())?
        .to_owned();
    let created_at = task.get("created_at").and_then(value_as_i64);

    if let Some(minutes) = fields.get("spent_minutes").and_then(Value::as_i64) {
        match log_spent_time(&client, server_origin, token, &task_id, created_at, minutes).await {
            Ok(()) => {}
            Err(error) => warnings.push(format!(
                "The task was created, but its elapsed time was not logged: {error}"
            )),
        }
    }

    if let Some(reminders) = fields.get("reminders").and_then(Value::as_array) {
        for (index, reminder) in reminders.iter().enumerate() {
            if let Err(error) = create_reminder(
                &client,
                server_origin,
                token,
                &task_id,
                reminder,
                &format!("{idempotency_key}.reminder.{index}"),
            )
            .await
            {
                warnings.push(format!(
                    "The task was created, but a reminder was not added: {error}"
                ));
            }
        }
    }

    if let Some(links) = fields.get("links").and_then(Value::as_array) {
        for (index, link) in links.iter().enumerate() {
            if let Err(error) = attach_link(
                &client,
                server_origin,
                token,
                &task_id,
                link,
                &format!("{idempotency_key}.link.{index}"),
            )
            .await
            {
                warnings.push(format!(
                    "The task was created, but a link was not attached: {error}"
                ));
            }
        }
    }

    Ok(CreatedTask {
        id: task_id,
        title: task
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or(&title)
            .to_owned(),
        warnings,
        // A missing version only prevents a later text update; the task itself exists.
        body_version: body_version_of(&task).unwrap_or_default(),
    })
}

async fn validate_selected_labels(
    client: &Client,
    server_origin: &str,
    token: &str,
    line: &str,
    selected_labels: &[SelectedCaptureLabel],
) -> Result<HashMap<String, String>, String> {
    if selected_labels.is_empty() {
        return Ok(HashMap::new());
    }
    if selected_labels.len() > 8 {
        return Err("Too many selected labels were submitted.".into());
    }

    let (response, _) = send_json_with_limit(
        client
            .get(endpoint(server_origin, "/labels")?)
            .bearer_auth(token),
        token,
        MAX_SUGGESTION_RESPONSE_BYTES,
    )
    .await?;
    let live_labels = label_suggestions(&response)?;
    let mut resolved = HashMap::new();

    for selected in selected_labels {
        if !valid_path_id(&selected.id) || selected.name.trim().is_empty() {
            return Err("A selected label is invalid. Refresh suggestions and try again.".into());
        }
        let expected_token = capture_label_token(&selected.name);
        if selected.token != expected_token || !line_contains_token(line, &selected.token) {
            continue;
        }
        let exists = live_labels
            .iter()
            .any(|label| label.id == selected.id && label.name == selected.name.trim());
        if !exists {
            return Err(
                "A selected label changed on the server. Refresh suggestions and try again.".into(),
            );
        }
        if let Some(name) = selected.token.strip_prefix('@') {
            resolved.insert(name.to_lowercase(), selected.id.clone());
        }
    }

    Ok(resolved)
}

fn capture_label_token(name: &str) -> String {
    format!("@{}", name.split_whitespace().collect::<Vec<_>>().join("-"))
}

fn fold_selected_label_token(name: &str) -> String {
    name.trim().trim_end_matches([',', ';']).to_lowercase()
}

fn line_contains_token(line: &str, token: &str) -> bool {
    let token = token.to_lowercase();
    line.split_whitespace()
        .any(|word| word.trim_end_matches([',', ';']).to_lowercase() == token)
}

async fn parse_with_client(
    client: &Client,
    server_origin: &str,
    token: &str,
    line: &str,
) -> Result<Value, String> {
    let now = Local::now();
    let body = json!({
        "line": line,
        "today": now.format("%Y-%m-%d").to_string(),
        "now": now.format("%H:%M").to_string(),
    });
    let (parsed, _) = send_json(
        client
            .post(endpoint(server_origin, "/quick-add/parse")?)
            .bearer_auth(token)
            .json(&body),
        token,
    )
    .await?;
    validate_parsed_task(&parsed)?;
    Ok(parsed)
}

fn validate_parsed_task(parsed: &Value) -> Result<(), String> {
    if parsed.get("title").and_then(Value::as_str).is_none()
        || !parsed.get("fields").is_some_and(Value::is_object)
    {
        return Err("The OpenTodo server returned an invalid Quick Add response.".into());
    }
    Ok(())
}

fn task_create_body(parsed: &Value) -> Result<(String, Map<String, Value>), String> {
    validate_parsed_task(parsed)?;
    let title = parsed
        .get("title")
        .and_then(Value::as_str)
        .filter(|title| !title.trim().is_empty())
        .ok_or_else(|| "Enter a task title before adding it.".to_owned())?
        .to_owned();
    let fields = parsed
        .get("fields")
        .and_then(Value::as_object)
        .ok_or_else(|| "The OpenTodo server returned invalid Quick Add fields.".to_owned())?;
    let mut body = Map::new();
    body.insert("title".into(), Value::String(title.clone()));
    for key in TASK_FIELDS {
        if let Some(value) = fields.get(*key) {
            body.insert((*key).into(), value.clone());
        }
    }
    if let Some(origin) = parsed.get("origin").filter(|origin| !origin.is_null()) {
        body.insert("origin".into(), origin.clone());
    }
    Ok((title, body))
}

async fn resolve_label(
    client: &Client,
    server_origin: &str,
    token: &str,
    label: &Value,
    idempotency_key: &str,
) -> Result<String, String> {
    if let Some(id) = label.get("id").and_then(Value::as_str) {
        if valid_path_id(id) {
            return Ok(id.to_owned());
        }
        return Err("The parser returned an invalid label ID.".into());
    }
    let name = label
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty())
        .ok_or_else(|| "The parser returned an invalid label.".to_owned())?;
    let (created, _) = send_json(
        client
            .post(endpoint(server_origin, "/labels")?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&json!({ "name": name })),
        token,
    )
    .await?;
    created
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| valid_path_id(id))
        .map(str::to_owned)
        .ok_or_else(|| "OpenTodo did not return the new label ID.".into())
}

/// Whether the server should add the person's default reminder when it creates
/// the task. OpenTodo applies the default (set under Settings, possibly none)
/// only when a client asks, and skips it for a task that already has a
/// relative reminder. Buddy adds the parsed reminders after the task exists, so
/// the server cannot see them: ask only when none of them is relative.
fn wants_default_reminder(fields: &serde_json::Map<String, Value>) -> bool {
    !fields
        .get("reminders")
        .and_then(Value::as_array)
        .is_some_and(|reminders| {
            reminders
                .iter()
                .any(|reminder| reminder.get("kind").and_then(Value::as_str) == Some("relative"))
        })
}

async fn create_reminder(
    client: &Client,
    server_origin: &str,
    token: &str,
    task_id: &str,
    reminder: &Value,
    idempotency_key: &str,
) -> Result<(), String> {
    let kind = reminder
        .get("kind")
        .and_then(Value::as_str)
        .ok_or_else(|| "The parser returned an invalid reminder.".to_owned())?;
    let mut body = json!({ "task_id": task_id, "kind": kind });
    match kind {
        "relative" => {
            let offset = reminder
                .get("offset_minutes")
                .and_then(Value::as_i64)
                .ok_or_else(|| "The parser returned an invalid reminder offset.".to_owned())?;
            body["offset_minutes"] = json!(offset);
        }
        "absolute" => {
            let date = reminder
                .get("date")
                .and_then(Value::as_str)
                .ok_or_else(|| "The parser returned an invalid reminder date.".to_owned())?;
            let time = reminder
                .get("time")
                .and_then(Value::as_str)
                .ok_or_else(|| "The parser returned an invalid reminder time.".to_owned())?;
            body["fire_at"] = json!(local_time_to_unix_millis(date, time)?);
        }
        _ => return Err("This reminder type is not supported by Buddy.".into()),
    }
    send_json(
        client
            .post(endpoint(server_origin, "/reminders")?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&body),
        token,
    )
    .await?;
    Ok(())
}

async fn attach_link(
    client: &Client,
    server_origin: &str,
    token: &str,
    task_id: &str,
    link: &Value,
    idempotency_key: &str,
) -> Result<(), String> {
    let link = link
        .as_str()
        .filter(|link| valid_http_url(link))
        .ok_or_else(|| "The parser returned an invalid link.".to_owned())?;
    let path = format!("/tasks/{task_id}/attachments");
    send_json(
        client
            .post(endpoint(server_origin, &path)?)
            .bearer_auth(token)
            .header("Idempotency-Key", idempotency_key)
            .json(&json!({ "url": link })),
        token,
    )
    .await?;
    Ok(())
}

async fn log_spent_time(
    client: &Client,
    server_origin: &str,
    token: &str,
    task_id: &str,
    created_at: Option<i64>,
    minutes: i64,
) -> Result<(), String> {
    if !(1..=1440).contains(&minutes) {
        return Err("Elapsed time must be between 1 minute and 24 hours.".into());
    }
    let ended_at = created_at.ok_or_else(|| {
        "The task response did not include its creation time, so elapsed time cannot be logged safely.".to_owned()
    })?;
    let started_at = ended_at - minutes * 60_000;
    let task_path = format!("/tasks/{task_id}/time-entries");
    let (entries, _) = send_json(
        client
            .get(endpoint(server_origin, &task_path)?)
            .bearer_auth(token),
        token,
    )
    .await?;
    if contains_time_entry(&entries, started_at, ended_at) {
        return Ok(());
    }
    send_json(
        client
            .post(endpoint(server_origin, "/time-entries")?)
            .bearer_auth(token)
            .json(&json!({
                "taskId": task_id,
                "startedAt": started_at,
                "endedAt": ended_at,
            })),
        token,
    )
    .await?;
    Ok(())
}

fn contains_time_entry(value: &Value, started_at: i64, ended_at: i64) -> bool {
    match value {
        Value::Array(values) => values
            .iter()
            .any(|value| contains_time_entry(value, started_at, ended_at)),
        Value::Object(object) => {
            let start = object
                .get("startedAt")
                .or_else(|| object.get("started_at"))
                .and_then(value_as_i64);
            let end = object
                .get("endedAt")
                .or_else(|| object.get("ended_at"))
                .and_then(value_as_i64);
            (start == Some(started_at) && end == Some(ended_at))
                || object
                    .values()
                    .any(|value| contains_time_entry(value, started_at, ended_at))
        }
        _ => false,
    }
}

fn local_time_to_unix_millis(date: &str, time: &str) -> Result<i64, String> {
    let date = NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| "The reminder date is invalid.".to_owned())?;
    let time = NaiveTime::parse_from_str(time, "%H:%M")
        .map_err(|_| "The reminder time is invalid.".to_owned())?;
    let local = date.and_time(time);
    let timestamp = match Local.from_local_datetime(&local) {
        LocalResult::Single(value) => value,
        LocalResult::Ambiguous(first, _) => first,
        LocalResult::None => {
            return Err("The reminder time does not exist in the local time zone.".into())
        }
    };
    Ok(timestamp.timestamp_millis())
}

/// One client for every request to the user's server. It keeps connections open, so a request after
/// the first does not pay for DNS, TCP, and TLS again, and, where the server offers it, shares one
/// HTTP/2 connection between requests made at the same time. The token is set on each request, never
/// on the client, and redirects stay off.
fn shared_client(server_origin: &str) -> Result<Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    // For plain HTTP on the local network: never through a proxy.
    static DIRECT: OnceLock<Result<Client, String>> = OnceLock::new();
    let direct = server_origin.starts_with("http://");
    if baseline() {
        return make_client(true, direct);
    }
    let client = if direct { &DIRECT } else { &CLIENT };
    client.get_or_init(|| make_client(false, direct)).clone()
}

fn make_client(plain: bool, direct: bool) -> Result<Client, String> {
    let builder = Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(15))
        .pool_idle_timeout(Duration::from_secs(5 * 60))
        .tcp_keepalive(Duration::from_secs(30))
        // Pings keep an idle HTTP/2 connection usable and find a dead one, as
        // after sleep, before a request waits on it.
        .http2_keep_alive_interval(Duration::from_secs(30))
        .http2_keep_alive_timeout(Duration::from_secs(10))
        .http2_keep_alive_while_idle(true);
    let builder = if direct { builder.no_proxy() } else { builder };
    // The old behaviour, for measuring against: HTTP/1.1, no compression, a new client for each request.
    let builder = if plain {
        builder.http1_only().no_gzip()
    } else {
        builder
    };
    builder
        .build()
        .map_err(|_| "Could not initialize the secure OpenTodo connection.".to_owned())
}

/// `BUDDY_BASELINE=1` makes every request as before this client was shared, so that `BUDDY_TIMING=1` can
/// compare the two in one build. For measuring only.
fn baseline() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("BUDDY_BASELINE").is_some_and(|value| value == "1"))
}

/// Whether to print how long each request takes: set `BUDDY_TIMING=1` in the environment. It prints the
/// method, the shape of the route with every segment holding a digit replaced by `:id`, the status, the
/// size of the answer, and the milliseconds. It never prints a query, a body, a header, or a token.
pub fn timing_enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("BUDDY_TIMING").is_some_and(|value| value == "1"))
}

fn route_shape(request: &reqwest::RequestBuilder) -> Option<String> {
    let built = request.try_clone()?.build().ok()?;
    let path: Vec<&str> = built
        .url()
        .path()
        .split('/')
        .map(|segment| {
            let version = segment
                .strip_prefix('v')
                .is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()));
            if !version && segment.chars().any(|c| c.is_ascii_digit()) {
                ":id"
            } else {
                segment
            }
        })
        .collect();
    Some(format!("{} {}", built.method(), path.join("/")))
}

fn endpoint(server_origin: &str, path: &str) -> Result<String, String> {
    let origin = ServerOrigin::parse(server_origin).map_err(str::to_owned)?;
    Ok(format!("{}/api/v1{path}", origin.as_str()))
}

async fn send_json(request: reqwest::RequestBuilder, token: &str) -> Result<(Value, bool), String> {
    send_json_with_limit(request, token, MAX_RESPONSE_BYTES).await
}

async fn send_json_with_limit(
    request: reqwest::RequestBuilder,
    token: &str,
    max_bytes: usize,
) -> Result<(Value, bool), String> {
    let started = Instant::now();
    let label = timing_enabled().then(|| route_shape(&request)).flatten();
    let response = request
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let idempotent_replay = response
        .headers()
        .get("Idempotent-Replayed")
        .is_some_and(|value| value == "true");
    let status = response.status();
    let version = response.version();
    let first_byte = started.elapsed();
    let body = read_response_with_limit(response, max_bytes).await?;
    if let Some(label) = label {
        eprintln!(
            "[timing] {label} {} {version:?} {} B, first byte {} ms, total {} ms",
            status.as_u16(),
            body.len(),
            first_byte.as_millis(),
            started.elapsed().as_millis()
        );
    }
    if !status.is_success() {
        return Err(describe_api_error(status, &body, token));
    }
    if body.is_empty() {
        return Ok((Value::Null, idempotent_replay));
    }
    let value = serde_json::from_slice(&body)
        .map_err(|_| "OpenTodo returned an invalid JSON response.".to_owned())?;
    Ok((value, idempotent_replay))
}

async fn read_response_with_limit(
    mut response: Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the OpenTodo response.".to_owned())?
    {
        if body.len() + chunk.len() > max_bytes {
            return Err("The OpenTodo response is too large.".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn describe_api_error(status: StatusCode, body: &[u8], token: &str) -> String {
    let message = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| {
            value
                .get("error")?
                .get("message")?
                .as_str()
                .map(str::to_owned)
        });
    match message {
        Some(message) if !message.trim().is_empty() => {
            let redacted = message.replace(token, "[redacted]");
            format!("{redacted} (HTTP {})", status.as_u16())
        }
        _ => format!("OpenTodo rejected the request (HTTP {}).", status.as_u16()),
    }
}

fn describe_transport_error(error: reqwest::Error, token: &str) -> String {
    let detail = error.without_url().to_string().replace(token, "[redacted]");
    format!("Could not reach the OpenTodo server securely: {detail}")
}

fn validate_line(line: &str) -> Result<(), String> {
    if line.trim().is_empty() {
        return Err("Enter a task title before adding it.".into());
    }
    if line.chars().count() > 2_000 {
        return Err("Quick Add accepts up to 2,000 characters.".into());
    }
    Ok(())
}

fn validate_idempotency_key(key: &str) -> Result<(), String> {
    if key.is_empty()
        || key.len() > 128
        || !key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
    {
        return Err("The task request identifier is invalid.".into());
    }
    Ok(())
}

pub fn valid_path_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_http_url(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
    })
}

fn value_as_i64(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|value| value.parse().ok()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_line_is_added_to_the_note_or_to_the_notes_of_a_task() {
        assert_eq!(
            super::append_path(super::Owner::Note, "n1"),
            "/notes/n1/append"
        );
        assert_eq!(
            super::append_path(super::Owner::Task, "t1"),
            "/tasks/t1/note/append"
        );
    }

    #[test]
    fn only_the_audio_types_the_server_reads_are_sent() {
        assert_eq!(
            super::voice_content_type("audio/webm;codecs=opus"),
            Some("audio/webm")
        );
        assert_eq!(super::voice_content_type(" Audio/MP4 "), Some("audio/mp4"));
        assert_eq!(super::voice_content_type("audio/x-wav"), Some("audio/wav"));
        assert_eq!(super::voice_content_type("video/webm"), None);
    }

    #[test]
    fn reads_whether_the_account_keeps_open_subtasks() {
        assert!(super::keeps_open_subtasks_of(
            &json!({ "keep_open_subtasks": true })
        ));
        assert!(!super::keeps_open_subtasks_of(
            &json!({ "keep_open_subtasks": false })
        ));
        // An older server sends nothing, and completes them.
        assert!(!super::keeps_open_subtasks_of(&json!({ "user": {} })));
    }

    use serde_json::json;

    use super::{
        endpoint, note_create_body, route_shape, safe_content_type, safe_file_name,
        task_create_body, time_format_of, valid_body_version, valid_http_url, valid_path_id,
        validate_idempotency_key, wants_default_reminder, NewNote,
    };

    #[test]
    fn default_reminder_is_requested_unless_quick_add_sets_a_relative_one() {
        let fields = |value: serde_json::Value| value.as_object().unwrap().clone();
        assert!(wants_default_reminder(&fields(json!({}))));
        assert!(wants_default_reminder(&fields(json!({ "reminders": [] }))));
        assert!(wants_default_reminder(&fields(json!({
            "reminders": [{ "kind": "absolute", "date": "2026-12-05", "time": "20:00" }]
        }))));
        assert!(!wants_default_reminder(&fields(json!({
            "reminders": [{ "kind": "relative", "offset_minutes": -10 }]
        }))));
    }

    #[test]
    fn the_timing_label_hides_ids_and_the_query() {
        let client = reqwest::Client::new();
        let request = client.get(
            "https://todo.example/api/v1/tasks/9f3a0c12-aaaa/occurrences/2026-12-06?q=secret&x=1",
        );
        assert_eq!(
            route_shape(&request).as_deref(),
            Some("GET /api/v1/tasks/:id/occurrences/:id")
        );
        let plain = client.get("https://todo.example/api/v1/calendar-feeds/events?from=2026-12-01");
        assert_eq!(
            route_shape(&plain).as_deref(),
            Some("GET /api/v1/calendar-feeds/events")
        );
    }

    #[test]
    fn reads_the_time_format() {
        assert_eq!(time_format_of(&json!({"time_format": "12h"})), "12h");
        assert_eq!(time_format_of(&json!({"time_format": "24h"})), "24h");
        assert_eq!(time_format_of(&json!({"time_format": "system"})), "system");
        assert_eq!(time_format_of(&json!({"time_format": "36h"})), "system");
        assert_eq!(time_format_of(&json!({"user": {}})), "system");
    }

    #[test]
    fn upload_metadata_is_reduced_to_safe_values() {
        assert_eq!(safe_file_name("../a\"b\n.png"), "..ab.png");
        assert_eq!(safe_file_name(".."), "attachment");
        assert_eq!(safe_content_type("image/png"), "image/png");
        assert_eq!(
            safe_content_type("text/html; x=y"),
            "application/octet-stream"
        );
        assert!(valid_body_version("1760000000000:server"));
        assert!(!valid_body_version("a\"b"));
    }

    fn note(title: &str, body: &str) -> NewNote {
        NewNote {
            title: title.into(),
            body: body.into(),
            project_id: None,
            label_ids: Vec::new(),
            has_attachments: false,
        }
    }

    #[test]
    fn note_body_keeps_markdown_and_omits_empty_associations() {
        let body = note_create_body(&note(" Wi-Fi ", "- network: home\n")).unwrap();
        assert_eq!(
            body,
            json!({ "title": "Wi-Fi", "description": "- network: home\n" })
        );
    }

    #[test]
    fn note_body_rejects_empty_oversized_and_unsafe_input() {
        assert!(note_create_body(&note(" ", "\n")).is_err());
        assert!(note_create_body(&note(&"a".repeat(501), "")).is_err());
        assert!(note_create_body(&note("a", &"a".repeat(20_001))).is_err());
        let mut unsafe_project = note("a", "");
        unsafe_project.project_id = Some("../x".into());
        assert!(note_create_body(&unsafe_project).is_err());
    }

    #[test]
    fn task_body_uses_parser_fields_and_ignores_unknown_fields() {
        let parsed = json!({
            "title": "Call Alex",
            "fields": {
                "due": { "date": "2026-12-05", "time": "09:00" },
                "project_id": "project-1",
                "priority": 2,
                "estimate_minutes": 30,
                "labels": [{ "name": "follow-up" }],
                "reminders": [{ "kind": "relative", "offset_minutes": -15 }],
                "links": ["https://example.com"],
                "unknown_future_field": "discarded"
            },
            "origin": { "kind": "url", "url": "https://example.com" }
        });

        let (title, body) = task_create_body(&parsed).unwrap();

        assert_eq!(title, "Call Alex");
        assert_eq!(body["due"], parsed["fields"]["due"]);
        assert_eq!(body["project_id"], "project-1");
        assert_eq!(body["priority"], 2);
        assert_eq!(body["estimate_minutes"], 30);
        assert_eq!(body["origin"], parsed["origin"]);
        assert!(body.get("labels").is_none());
        assert!(body.get("reminders").is_none());
        assert!(body.get("links").is_none());
        assert!(body.get("unknown_future_field").is_none());
    }

    #[test]
    fn api_endpoints_are_built_from_validated_https_origins() {
        assert_eq!(
            endpoint("https://todo.example.com", "/tasks").unwrap(),
            "https://todo.example.com/api/v1/tasks"
        );
        assert!(endpoint("http://todo.example.com", "/tasks").is_err());
        assert!(endpoint("https://todo.example.com/path", "/tasks").is_err());
    }

    #[test]
    fn identifiers_and_links_reject_unsafe_values() {
        assert!(validate_idempotency_key("request_1:retry-2").is_ok());
        assert!(validate_idempotency_key("request/1").is_err());
        assert!(valid_path_id("task-id_1"));
        assert!(!valid_path_id("../task"));
        assert!(valid_http_url("https://example.com/task"));
        assert!(!valid_http_url("javascript:alert(1)"));
        assert!(!valid_http_url("https://user:password@example.com/"));
    }
}
