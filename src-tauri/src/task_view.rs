//! A single task shown inside Quick Add. Only tasks listed by the current search
//! can be read or changed, so the WebView cannot ask for arbitrary ones.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::{
    account, calendar, desktop, habits, lookup, opentodo_api, opentodo_api::OccurrenceWrite,
    opentodo_api::Owner, planner, search, tray_tasks, ActiveAccount, AppState,
};

const MAX_LABELS: usize = 64;
const MAX_TITLE_CHARS: usize = 500;
const MAX_DUE_WORDS_CHARS: usize = 40;
/// More than this is not a task but a project, and is left to OpenTodo.
const MAX_DELETED: usize = 200;
const REPEATING_DATES: &str = "Change the dates of a repeating task in OpenTodo.";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDetail {
    pub id: String,
    pub title: String,
    /// The saved text followed by anything appended and not yet merged into it.
    pub description: String,
    /// Replacing the text is offered only when nothing is waiting to be merged.
    pub description_editable: bool,
    pub body_version: Option<String>,
    pub completed: bool,
    pub due: Option<String>,
    pub deadline: Option<String>,
    /// The day the task becomes relevant; until then OpenTodo keeps it out of Today.
    pub start: Option<String>,
    /// Drawn across the days from its start to its do date.
    pub multi_day: bool,
    pub priority: u8,
    pub project_id: Option<String>,
    pub label_ids: Vec<String>,
    pub recurrence: Option<String>,
    pub subtask: bool,
    /// The account the task is assigned to.
    pub assignee_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(
    tag = "field",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TaskEdit {
    Title {
        value: String,
    },
    Description {
        value: String,
        body_version: String,
    },
    Priority {
        value: u8,
    },
    Project {
        id: Option<String>,
    },
    /// A member of the task's project, or nobody. The server refuses anyone else.
    Assignee {
        id: Option<String>,
    },
    Label {
        id: String,
        selected: bool,
    },
    /// A calendar date, or words such as "tomorrow" for OpenTodo to read.
    DueDate {
        value: String,
    },
    DueTime {
        value: Option<String>,
    },
    DueClear,
    /// A calendar date or date words, as for the do date.
    Deadline {
        value: Option<String>,
    },
    /// The day the task becomes relevant, as a date or date words; `None` clears it.
    Start {
        value: Option<String>,
    },
    /// Draw the task across the days from its start to its do date, or back to one day.
    MultiDay {
        on: bool,
    },
    /// Words such as "every weekday" for OpenTodo to read into its own rule, or `None`
    /// to stop repeating.
    Repeat {
        value: Option<String>,
    },
}

#[derive(Serialize)]
pub struct TaskChange {
    /// False when the task had changed elsewhere and nothing was written.
    pub applied: bool,
    pub task: TaskDetail,
}

#[derive(Serialize)]
pub struct CompletionChange {
    applied: bool,
    task: TaskDetail,
    /// Today's count, when completing added to a habit counted by amount.
    progress: Option<String>,
    /// Open subtasks completed with the task, or reopened with it.
    subtasks: usize,
}

pub fn task_detail(task: &Value) -> Result<TaskDetail, String> {
    let invalid = || "OpenTodo returned an invalid task.".to_owned();
    let text = |key: &str| task.get(key).and_then(Value::as_str);
    let present = |key: &str| task.get(key).is_some_and(|value| !value.is_null());
    if present("deleted_at") {
        return Err("This task is in the Trash.".into());
    }
    Ok(TaskDetail {
        id: text("id")
            .filter(|id| opentodo_api::valid_path_id(id))
            .ok_or_else(invalid)?
            .to_owned(),
        title: text("title").ok_or_else(invalid)?.to_owned(),
        description: visible_text(task),
        description_editable: appends(task).next().is_none(),
        body_version: text("body_version").map(str::to_owned),
        completed: present("completed_at"),
        due: opentodo_api::due_text(task),
        deadline: text("deadline").map(|date| date.chars().take(10).collect()),
        start: text("start").map(|date| date.chars().take(10).collect()),
        multi_day: task.get("span") == Some(&Value::Bool(true)),
        priority: task
            .get("priority")
            .and_then(Value::as_u64)
            .filter(|priority| (1..=4).contains(priority))
            .map_or(4, |priority| priority as u8),
        project_id: text("project_id").map(str::to_owned),
        label_ids: task
            .get("labels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .take(MAX_LABELS)
            .map(str::to_owned)
            .collect(),
        recurrence: text("recurrence")
            .filter(|rule| !rule.is_empty())
            .map(|rule| rule.chars().take(200).collect()),
        subtask: present("parent_id"),
        assignee_id: text("assignee_id")
            .filter(|id| opentodo_api::valid_path_id(id))
            .map(str::to_owned),
    })
}

fn appends(task: &Value) -> impl Iterator<Item = &str> {
    task.get("appends")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|append| append.get("text").and_then(Value::as_str))
}

fn visible_text(task: &Value) -> String {
    let saved = task.get("description").and_then(Value::as_str);
    saved
        .into_iter()
        .chain(appends(task))
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn is_date(value: &str) -> bool {
    value.len() == 10 && chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok()
}

fn is_time(value: &str) -> bool {
    value.len() == 5 && chrono::NaiveTime::parse_from_str(value, "%H:%M").is_ok()
}

/// Words such as "tomorrow" or "3 Feb" need OpenTodo to read them; anything
/// shaped like a written calendar date does not.
fn is_date_words(value: &str) -> bool {
    let year = value.bytes().take_while(u8::is_ascii_digit).count();
    !(year == 4 && value.as_bytes().get(4) == Some(&b'-'))
}

fn resolve_date(value: &str, parsed_due: Option<&Value>) -> Result<String, String> {
    if is_date(value) {
        return Ok(value.to_owned());
    }
    parsed_due
        .filter(|_| is_date_words(value))
        .and_then(|due| due.get("date"))
        .and_then(Value::as_str)
        .filter(|date| is_date(date))
        .map(str::to_owned)
        .ok_or_else(|| "That is not a valid date.".to_owned())
}

const NOT_A_RULE: &str =
    "OpenTodo did not read that as a repeat. Try “every weekday” or “every 2 weeks”.";
const MAX_RULE_CHARS: usize = 500;

/// The fields that make a task repeat, from OpenTodo's reading (`parsed`, the `fields`
/// of its Quick Add parser) of the words. Buddy never builds a rule itself.
fn repeat_fields(
    words: Option<&str>,
    task: &Value,
    parsed: Option<&Value>,
) -> Result<Value, String> {
    let Some(words) = words else {
        return Ok(json!({ "recurrence": null }));
    };
    if words.trim().is_empty() {
        return Err(NOT_A_RULE.into());
    }
    let rule = parsed
        .and_then(|fields| fields.get("recurrence"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|rule| !rule.is_empty() && rule.chars().count() <= MAX_RULE_CHARS)
        .ok_or_else(|| NOT_A_RULE.to_owned())?;
    let mut fields = json!({ "recurrence": rule });
    // A rule counts from a day: a task with no do date takes the one OpenTodo read.
    if !task.get("due").is_some_and(Value::is_object) {
        if let Some(due) = parsed
            .and_then(|fields| fields.get("due"))
            .filter(|due| due.is_object())
        {
            fields["due"] = due.clone();
        }
    }
    Ok(fields)
}

/// The fields to write for an edit, based on the task as it is now.
/// `parsed_due` is OpenTodo's reading of date words.
fn edit_fields(edit: &TaskEdit, task: &Value, parsed_due: Option<&Value>) -> Result<Value, String> {
    let current = task.get("due").filter(|due| due.is_object());
    let reschedule = |due: Value| {
        let date = due.get("date").and_then(Value::as_str);
        if calendar::written_span(task)
            .zip(date)
            .is_some_and(|((start, _), date)| date < start.format("%Y-%m-%d").to_string().as_str())
        {
            return Err(
                "That date is before this task’s first day. Move its bar on the calendar instead."
                    .to_owned(),
            );
        }
        if task
            .get("recurrence")
            .and_then(Value::as_str)
            .is_some_and(|rule| !rule.is_empty())
        {
            Err(REPEATING_DATES.to_owned())
        } else {
            Ok(json!({ "due": due }))
        }
    };
    let valid_id = |id: &str| {
        opentodo_api::valid_path_id(id)
            .then_some(())
            .ok_or_else(|| "The identifier is invalid.".to_owned())
    };
    match edit {
        TaskEdit::Title { value } => {
            let title = value.trim();
            if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS {
                return Err("A title needs 1 to 500 characters.".into());
            }
            Ok(json!({ "title": title }))
        }
        TaskEdit::Description { value, .. } => {
            opentodo_api::validate_description(value)?;
            Ok(json!({ "description": value }))
        }
        TaskEdit::Priority { value } if (1..=4).contains(value) => Ok(json!({ "priority": value })),
        TaskEdit::Priority { .. } => Err("Choose a priority from 1 to 4.".into()),
        TaskEdit::Project { id } => {
            if let Some(id) = id {
                valid_id(id)?;
            }
            Ok(json!({ "project_id": id }))
        }
        TaskEdit::Assignee { id } => {
            if let Some(id) = id {
                valid_id(id)?;
            }
            Ok(json!({ "assignee_id": id }))
        }
        TaskEdit::Label { id, selected } => {
            valid_id(id)?;
            let mut labels: Vec<&str> = task
                .get("labels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|label| label != id)
                .collect();
            if *selected {
                labels.push(id);
            }
            Ok(json!({ "labels": labels }))
        }
        TaskEdit::DueDate { value } => {
            // A new date keeps the time and zone the task already had.
            let mut due = current.cloned().unwrap_or_else(|| json!({}));
            due["date"] = json!(resolve_date(value, parsed_due)?);
            // Words such as "fri at 15:00" carry a time as well.
            let time = parsed_due
                .filter(|_| is_date_words(value))
                .and_then(|parsed| parsed.get("time"))
                .and_then(Value::as_str);
            if let Some(time) = time.filter(|time| is_time(time)) {
                due["time"] = json!(time);
            }
            reschedule(due)
        }
        TaskEdit::DueTime { value } => {
            let mut due = current
                .cloned()
                .ok_or_else(|| "Choose a date before the time.".to_owned())?;
            match value {
                Some(time) if is_time(time) => due["time"] = json!(time),
                Some(_) => return Err("The time is invalid.".into()),
                None => {
                    if let Some(due) = due.as_object_mut() {
                        due.remove("time");
                        due.remove("tz");
                    }
                }
            }
            reschedule(due)
        }
        TaskEdit::DueClear => reschedule(Value::Null),
        // Written by `repeat_fields`, which needs OpenTodo's reading of the words.
        TaskEdit::Repeat { .. } => Err("Choose how the task repeats.".into()),
        TaskEdit::Start { value } => match value {
            Some(value) => {
                let date = resolve_date(value, parsed_due)?;
                let due = current
                    .and_then(|due| due.get("date"))
                    .and_then(Value::as_str);
                if due.is_some_and(|due| calendar::is_after(&date, due)) {
                    return Err("The start date cannot be after the do date.".into());
                }
                Ok(json!({ "start": date }))
            }
            None => Ok(json!({ "start": null, "span": false })),
        },
        TaskEdit::MultiDay { on: false } => Ok(json!({ "span": false })),
        TaskEdit::MultiDay { on: true } => {
            if task
                .get("recurrence")
                .and_then(Value::as_str)
                .is_some_and(|rule| !rule.is_empty())
            {
                return Err("Change the days of a repeating task in OpenTodo.".into());
            }
            let due = current
                .and_then(|due| due.get("date"))
                .and_then(Value::as_str)
                .ok_or("Give the task a do date first.")?;
            // Without a start before its do date, the range begins the day before, as in OpenTodo.
            let start = task
                .get("start")
                .and_then(Value::as_str)
                .map(|start| start.chars().take(10).collect::<String>())
                .filter(|start| !calendar::is_after(start, due) && start != due)
                .or_else(|| calendar::day_before(due))
                .ok_or("The do date is invalid.")?;
            Ok(json!({ "span": true, "start": start }))
        }
        TaskEdit::Deadline { value } => {
            let date = match value {
                Some(value) => Some(resolve_date(value, parsed_due)?),
                None => None,
            };
            Ok(json!({ "deadline": date }))
        }
    }
}

/// Only the floating window, and only for a task it has opened, or search or the
/// Planner lists.
pub fn require_open(window: &WebviewWindow, state: &AppState, task_id: &str) -> Result<(), String> {
    if !desktop::is_task_window(window.label()) {
        return Err("Tasks can be viewed from the OpenTodo window only.".into());
    }
    let account = state.require_active_account()?;
    // A task already opened stays reachable after the search list is released.
    if state
        .require_created(&account, Owner::Task, task_id)
        .is_err()
    {
        let app = window.app_handle();
        search::require_listed(app, &account.key(), task_id).or_else(|problem| {
            planner::require_listed(app, &account.key(), task_id)
                .or_else(|_| lookup::require_listed(&account.key(), task_id))
                .map_err(|_| problem)
        })?;
    }
    Ok(())
}

struct Fetched {
    account: ActiveAccount,
    token: String,
    raw: Value,
    task: TaskDetail,
}

async fn fetch(window: &WebviewWindow, state: &AppState, task_id: &str) -> Result<Fetched, String> {
    require_open(window, state, task_id)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let raw = opentodo_api::get_task(&account.server_origin, &token, task_id).await?;
    let task = task_detail(&raw)?;
    Ok(Fetched {
        account,
        token,
        raw,
        task,
    })
}

fn updated(app: &AppHandle, response: &Value) -> Result<TaskDetail, String> {
    let task = task_detail(response)?;
    search::refresh(app, &task, desktop::shows_completed_in_search(app));
    tray_tasks::wake(app);
    Ok(task)
}

/// Someone a task can be given to.
#[derive(Serialize, Debug, PartialEq)]
pub struct Person {
    id: String,
    name: String,
    you: bool,
}

/// The people listed by a project, you first and the rest by name. Only names go to the window,
/// never the addresses the list also carries. You are always there: a personal task can only be yours.
fn people(members: &Value, me: &str) -> Vec<Person> {
    let mut others: Vec<Person> = members
        .get("members")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|member| {
            let id = member.get("userId").and_then(Value::as_str)?;
            if !opentodo_api::valid_path_id(id) {
                return None;
            }
            let name = member
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or("Member");
            Some(Person {
                id: id.to_owned(),
                name: name.chars().take(80).collect(),
                you: id == me,
            })
        })
        .take(200)
        .collect();
    others.sort_by(|a, b| {
        b.you
            .cmp(&a.you)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    others.dedup_by(|a, b| a.id == b.id);
    if !others.iter().any(|person| person.you) {
        others.insert(
            0,
            Person {
                id: me.to_owned(),
                name: "You".into(),
                you: true,
            },
        );
    }
    others
}

/// Who the task can be assigned to: the members of its project, or only you for a task that is not in a shared project.
#[tauri::command]
pub async fn task_people(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Vec<Person>, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let me = fetched.account.user_id.clone();
    let members = match &fetched.task.project_id {
        Some(project) => opentodo_api::list_project_members(
            &fetched.account.server_origin,
            &fetched.token,
            project,
        )
        .await
        .unwrap_or(Value::Null),
        None => Value::Null,
    };
    Ok(people(&members, &me))
}

#[tauri::command]
pub async fn get_task(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<TaskDetail, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    // A task opened here may receive attachments.
    state.remember_created(&fetched.account, Owner::Task, &fetched.task.id)?;
    Ok(fetched.task)
}

#[tauri::command]
pub async fn update_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    edit: TaskEdit,
) -> Result<TaskDetail, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let origin = &fetched.account.server_origin;
    let mut parsed_due = None;
    let mut parsed_fields = None;
    if let TaskEdit::Repeat { value: Some(words) } = &edit {
        if words.chars().count() > MAX_DUE_WORDS_CHARS {
            return Err(NOT_A_RULE.into());
        }
        let parsed =
            opentodo_api::parse_quick_add(origin, &fetched.token, &format!("task {words}")).await?;
        parsed_fields = parsed.get("fields").cloned();
    }
    let date = match &edit {
        TaskEdit::DueDate { value }
        | TaskEdit::Deadline {
            value: Some(value), ..
        }
        | TaskEdit::Start {
            value: Some(value), ..
        } => Some(value),
        _ => None,
    };
    if let Some(words) = date.filter(|value| is_date_words(value)) {
        if words.chars().count() > MAX_DUE_WORDS_CHARS {
            return Err("The date is invalid.".into());
        }
        let line = format!("task {words}");
        let parsed = opentodo_api::parse_quick_add(origin, &fetched.token, &line).await?;
        parsed_due = parsed
            .get("fields")
            .and_then(|fields| fields.get("due"))
            .cloned();
    }
    if matches!(edit, TaskEdit::Project { .. }) {
        // The API moves one task; its subtasks would be left behind.
        let list = opentodo_api::list_tasks(origin, &fetched.token).await?;
        if has_subtasks(&list, &task_id) {
            return Err("This task has subtasks. Move it in OpenTodo.".into());
        }
    }
    let version = match &edit {
        TaskEdit::Description { body_version, .. } => {
            if !fetched.task.description_editable {
                return Err("Text is waiting to be merged. Edit it in OpenTodo.".into());
            }
            Some(body_version.as_str())
        }
        _ => None,
    };
    let fields = match &edit {
        TaskEdit::Repeat { value } => {
            repeat_fields(value.as_deref(), &fetched.raw, parsed_fields.as_ref())?
        }
        _ => edit_fields(&edit, &fetched.raw, parsed_due.as_ref())?,
    };
    let response =
        opentodo_api::patch_task(origin, &fetched.token, &task_id, &fields, version).await?;
    updated(&app, &response)
}

fn has_subtasks(list: &Value, task_id: &str) -> bool {
    list.get("tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .any(|task| {
            task.get("parent_id").and_then(Value::as_str) == Some(task_id)
                && task.get("deleted_at").is_none_or(Value::is_null)
        })
}

#[tauri::command]
pub async fn add_task_link(
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    url: String,
    idempotency_key: String,
) -> Result<(), String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    opentodo_api::add_task_link(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        url.trim(),
        &idempotency_key,
    )
    .await
}

/// Places the task, changes its length, or both. Nothing is written when either
/// no longer reads as shown.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn move_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    expected_due: Option<String>,
    date: Option<String>,
    time: Option<String>,
    length: Option<calendar::Length>,
    span: Option<calendar::Span>,
) -> Result<TaskChange, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let current = fetched.task;
    let estimate = fetched.raw.get("estimate_minutes").and_then(Value::as_u64);
    if current.completed
        || current.due != expected_due
        || length.is_some_and(|length| length.from != estimate)
        || span.as_ref().is_some_and(|span| {
            span.from.as_deref().is_some_and(|from| {
                calendar::written_span(&fetched.raw).is_none()
                    || fetched.raw.get("start").and_then(Value::as_str) != Some(from)
            })
        })
    {
        return Ok(TaskChange {
            applied: false,
            task: current,
        });
    }
    let fields = calendar::placement_fields(
        &fetched.raw,
        date.as_deref(),
        time.as_deref(),
        length,
        span.as_ref(),
        &chrono::Local,
    )?;
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &fields,
        None,
    )
    .await?;
    Ok(TaskChange {
        applied: true,
        task: updated(&app, &response)?,
    })
}

/// Takes the do date away again, to undo planning a task that had none.
#[tauri::command]
pub async fn unplan_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    expected_due: Option<String>,
) -> Result<TaskChange, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let current = fetched.task;
    if current.completed || current.due != expected_due {
        return Ok(TaskChange {
            applied: false,
            task: current,
        });
    }
    let fields = edit_fields(&TaskEdit::DueClear, &fetched.raw, None)?;
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &fields,
        None,
    )
    .await?;
    Ok(TaskChange {
        applied: true,
        task: updated(&app, &response)?,
    })
}

/// The account, task, and subtasks last moved to the Trash here: only those come back.
static DELETED: std::sync::Mutex<Option<(String, String, Vec<String>)>> =
    std::sync::Mutex::new(None);

/// Forgets what was deleted, after signing out.
pub fn forget_deleted() {
    if let Ok(mut deleted) = DELETED.lock() {
        *deleted = None;
    }
}

/// The ids of the task and of everything under it that is not deleted yet,
/// the task last. The REST API writes only what it is sent, so the web's
/// cascade is made here.
fn with_subtasks(tasks: &Value, root: &str) -> Vec<String> {
    let live = |task: &&Value| task.get("deleted_at").is_none_or(Value::is_null);
    // The list comes as `{ "tasks": [...] }`.
    let all: Vec<&Value> = tasks
        .get("tasks")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter(live).collect())
        .unwrap_or_default();
    let mut found = vec![root.to_owned()];
    let mut next = 0;
    while next < found.len() && found.len() <= MAX_DELETED {
        let parent = found[next].clone();
        for task in &all {
            let id = task.get("id").and_then(Value::as_str);
            let under = task.get("parent_id").and_then(Value::as_str) == Some(parent.as_str());
            if let (true, Some(id)) = (under, id) {
                if !found.iter().any(|known| known == id) {
                    found.push(id.to_owned());
                }
            }
        }
        next += 1;
    }
    // The task itself goes last, so that a failure never leaves subtasks without it.
    found.rotate_left(1);
    found
}

/// A task and its subtasks in the Trash.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trashed {
    count: usize,
}

/// Moves a task, with its subtasks, to the OpenTodo Trash.
#[tauri::command]
pub async fn delete_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Trashed, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let (origin, token) = (&fetched.account.server_origin, &fetched.token);
    let tasks = opentodo_api::list_tasks(origin, token).await?;
    let ids = with_subtasks(&tasks, &task_id);
    let mut done: Vec<&String> = Vec::new();
    for id in &ids {
        if let Err(error) = opentodo_api::delete_task(origin, token, id).await {
            // Nothing is left half deleted.
            for back in done.iter().rev() {
                let _ = opentodo_api::patch_task(
                    origin,
                    token,
                    back,
                    &json!({ "deleted_at": null }),
                    None,
                )
                .await;
            }
            return Err(error);
        }
        done.push(id);
    }
    // The task first when it comes back.
    let mut order = ids.clone();
    order.rotate_right(1);
    *DELETED.lock().map_err(|_| "Could not read the Trash.")? =
        Some((fetched.account.key(), task_id, order));
    search::clear(&app);
    planner::release(&app);
    tray_tasks::wake(&app);
    crate::timer::wake(&app);
    Ok(Trashed { count: ids.len() })
}

/// Takes the last deletion made here back, with its subtasks.
#[tauri::command]
pub async fn restore_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    if !desktop::is_task_window(window.label()) {
        return Err("Tasks can be restored from the OpenTodo window only.".into());
    }
    let account = state.require_active_account()?;
    let ids = DELETED
        .lock()
        .map_err(|_| "Could not read the Trash.")?
        .as_ref()
        .filter(|(owner, root, _)| *owner == account.key() && *root == task_id)
        .map(|(_, _, ids)| ids.clone())
        .ok_or("Restore this task from the Trash in OpenTodo.")?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let mut failed = 0;
    for id in &ids {
        let restored = opentodo_api::patch_task(
            &account.server_origin,
            &token,
            id,
            &json!({ "deleted_at": null }),
            None,
        )
        .await;
        if restored.is_err() {
            failed += 1;
        }
    }
    search::clear(&app);
    planner::release(&app);
    tray_tasks::wake(&app);
    if failed == 0 {
        Ok(())
    } else {
        Err(format!(
            "{failed} of {} could not be restored. Find them in the Trash in OpenTodo.",
            ids.len()
        ))
    }
}

/// The section a task is filed under; none for "No section".
fn section_of(task: &Value) -> Option<&str> {
    task.get("section_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
}

/// Files a task under a section, or under none. Nothing is written, and the
/// answer is `false`, when the task is no longer where the window showed it.
/// The server refuses a section of another project.
#[tauri::command]
pub async fn file_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    expected: Option<String>,
    section: Option<String>,
) -> Result<bool, String> {
    if section
        .as_deref()
        .is_some_and(|id| !opentodo_api::valid_path_id(id))
    {
        return Err("This section is no longer available. Refresh the Planner.".into());
    }
    let fetched = fetch(&window, &state, &task_id).await?;
    if section_of(&fetched.raw) != expected.as_deref() {
        return Ok(false);
    }
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &serde_json::json!({ "section_id": section }),
        None,
    )
    .await?;
    updated(&app, &response)?;
    Ok(true)
}

/// The sort position between two neighbours, the way OpenTodo's own app moves a task: the number
/// midway between them, one past the last at the end, one before the first at the top.
pub(crate) fn midway(previous: Option<f64>, next: Option<f64>) -> Result<f64, String> {
    const STALE: &str = "The list changed elsewhere. Refresh the Planner and try again.";
    let position = match (previous, next) {
        (Some(before), Some(after)) if before < after => (before + after) / 2.0,
        (Some(_), Some(_)) | (None, None) => return Err(STALE.into()),
        (Some(before), None) => before + 1.0,
        (None, Some(after)) => after - 1.0,
    };
    let between = previous.is_none_or(|before| position > before)
        && next.is_none_or(|after| position < after);
    if position.is_finite() && between {
        Ok(position)
    } else {
        Err(STALE.into())
    }
}

fn position_of(task: &Value) -> Option<f64> {
    task.get("position")
        .and_then(Value::as_f64)
        .filter(|position| position.is_finite())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    /// Where the task sat, so Undo can put it back.
    from: f64,
    to: f64,
}

/// Puts a task between two neighbours of its list. The window names the neighbours; their positions
/// are read here, never taken from the window. Only `position` is written.
#[tauri::command]
pub async fn place_task(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    previous: Option<String>,
    next: Option<String>,
) -> Result<Placed, String> {
    let mut neighbours = [None, None];
    for (slot, id) in neighbours.iter_mut().zip([&previous, &next]) {
        if let Some(id) = id {
            if id == &task_id {
                return Err("A task cannot go next to itself.".into());
            }
            let fetched = fetch(&window, &state, id).await?;
            *slot = Some(
                position_of(&fetched.raw)
                    .ok_or_else(|| "This list cannot be reordered here.".to_string())?,
            );
        }
    }
    let fetched = fetch(&window, &state, &task_id).await?;
    let from = position_of(&fetched.raw).ok_or("This task cannot be reordered here.")?;
    let to = midway(neighbours[0], neighbours[1])?;
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &serde_json::json!({ "position": to }),
        None,
    )
    .await?;
    updated(&app, &response)?;
    Ok(Placed { from, to })
}

/// Undo of `place_task`: writes the old position back, only while the task is still where it was put.
#[tauri::command]
pub async fn restore_position(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    expected: f64,
    position: f64,
) -> Result<bool, String> {
    if !expected.is_finite() || !position.is_finite() {
        return Err("That position is not valid.".into());
    }
    let fetched = fetch(&window, &state, &task_id).await?;
    if position_of(&fetched.raw) != Some(expected) {
        return Ok(false);
    }
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &serde_json::json!({ "position": position }),
        None,
    )
    .await?;
    updated(&app, &response)?;
    Ok(true)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum DateAction {
    Complete,
    Skip,
    Move { day: String, time: Option<String> },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateChange {
    applied: bool,
    /// The record written for the date; absent when the series moved on.
    record: Option<DateRecord>,
    /// Where the series stands after moving on.
    series_due: Option<String>,
    /// Today's count, when the date was a habit counted by amount.
    progress: Option<String>,
}

#[derive(Serialize)]
struct DateRecord {
    id: String,
    due: Option<String>,
}

/// Completes, skips, or moves one date of a repeating task, from its current
/// date on. The series must read as shown, so a retry cannot reach another date.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn change_date(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    expected_due: Option<String>,
    date: String,
    action: DateAction,
) -> Result<DateChange, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let current = &fetched.task;
    if current.completed || current.due != expected_due {
        return Ok(DateChange {
            applied: false,
            record: None,
            series_due: None,
            progress: None,
        });
    }
    if current.recurrence.is_none() {
        return Err("This task does not repeat.".into());
    }
    if matches!(action, DateAction::Complete) && habits::step(&fetched.raw).is_some() {
        // The amount belongs to today, whichever date the series stands on.
        if date != chrono::Local::now().format("%Y-%m-%d").to_string()
            && current.due.as_deref().and_then(|due| due.get(..10)) != Some(date.as_str())
        {
            return Err("Log other days of this habit in OpenTodo.".into());
        }
        let done = habits::complete(
            &fetched.account.server_origin,
            &fetched.token,
            &task_id,
            &fetched.raw,
        )
        .await?;
        let series = updated(&app, &done.task)?;
        return Ok(DateChange {
            applied: true,
            record: None,
            series_due: series.due,
            progress: done.progress,
        });
    }
    let moved;
    let write = match &action {
        DateAction::Complete => OccurrenceWrite::Complete,
        DateAction::Skip => OccurrenceWrite::Skip,
        DateAction::Move { day, time } => {
            let due =
                calendar::due_for(fetched.raw.get("due"), day, time.as_deref(), &chrono::Local)?;
            moved = json!({ "due": due });
            OccurrenceWrite::Change(&moved)
        }
    };
    let response = opentodo_api::write_occurrence(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &date,
        write,
    )
    .await?;
    let answer = task_detail(&response)?;
    if answer.id == task_id {
        let series = updated(&app, &response)?;
        return Ok(DateChange {
            applied: true,
            record: None,
            series_due: series.due,
            progress: None,
        });
    }
    // The record may be undone before any list shows it.
    state.remember_created(&fetched.account, Owner::Task, &answer.id)?;
    updated(&app, &response)?;
    Ok(DateChange {
        applied: true,
        record: Some(DateRecord {
            id: answer.id,
            due: answer.due,
        }),
        series_due: None,
        progress: None,
    })
}

/// Undoes completing or skipping one date: its record is open again on it.
#[tauri::command]
pub async fn reopen_date(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    if fetched
        .raw
        .get("series_id")
        .and_then(Value::as_str)
        .is_none()
    {
        return Err("This is not a date of a repeating task.".into());
    }
    let response = opentodo_api::patch_task(
        &fetched.account.server_origin,
        &fetched.token,
        &task_id,
        &json!({ "completed_at": null, "skipped": false }),
        None,
    )
    .await?;
    updated(&app, &response)?;
    Ok(())
}

/// Completes or reopens the task as it was shown. Reading it first keeps a retry
/// from completing the next occurrence of a recurring task.
#[tauri::command]
pub async fn set_task_completed(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    task_id: String,
    completed: bool,
    expected_due: Option<String>,
) -> Result<CompletionChange, String> {
    let fetched = fetch(&window, &state, &task_id).await?;
    let current = fetched.task;
    if current.completed == completed || current.due != expected_due {
        return Ok(CompletionChange {
            applied: false,
            task: current,
            progress: None,
            subtasks: 0,
        });
    }
    let (origin, token) = (&fetched.account.server_origin, &fetched.token);
    let (response, progress, subtasks) = if completed {
        let done = habits::complete(origin, token, &task_id, &fetched.raw).await?;
        (done.task, done.progress, done.subtasks)
    } else {
        let task = opentodo_api::set_task_completed(origin, token, &task_id, false).await?;
        // Reopening a parent reopens the subtasks that were completed with it.
        crate::subtasks::reopen_with_parent(origin, token, &task_id).await;
        (task, None, 0)
    };
    let task = updated(&app, &response)?;
    if subtasks > 0 {
        tray_tasks::wake(&app);
    }
    Ok(CompletionChange {
        applied: true,
        task,
        progress,
        subtasks,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_task_goes_midway_between_its_neighbours() {
        assert_eq!(super::midway(Some(1.0), Some(3.0)), Ok(2.0));
        assert_eq!(super::midway(Some(5.0), None), Ok(6.0));
        assert_eq!(super::midway(None, Some(5.0)), Ok(4.0));
    }

    #[test]
    fn neighbours_that_changed_or_have_no_room_write_nothing() {
        assert!(super::midway(None, None).is_err());
        assert!(super::midway(Some(3.0), Some(1.0)).is_err());
        assert!(super::midway(Some(2.0), Some(2.0)).is_err());
        let close = 1.0_f64;
        assert!(super::midway(Some(close), Some(f64::from_bits(close.to_bits() + 1))).is_err());
        assert!(super::midway(Some(f64::NAN), Some(2.0)).is_err());
    }

    #[test]
    fn people_are_named_without_their_addresses_and_you_come_first() {
        let members = serde_json::json!({ "members": [
            { "userId": "zed", "name": "zed", "email": "zed@example.com", "role": "editor" },
            { "userId": "me", "name": "Me", "email": "me@example.com", "role": "owner" },
            { "userId": "amy", "name": "Amy", "email": "amy@example.com", "role": "viewer" },
            { "userId": "bad id!", "name": "Nope" },
            { "userId": "blank", "name": "  " }
        ] });
        let names: Vec<_> = super::people(&members, "me")
            .into_iter()
            .map(|person| (person.id, person.name, person.you))
            .collect();
        assert_eq!(
            names,
            vec![
                ("me".into(), "Me".into(), true),
                ("amy".into(), "Amy".into(), false),
                ("blank".into(), "Member".into(), false),
                ("zed".into(), "zed".into(), false),
            ]
        );
    }

    #[test]
    fn a_task_outside_a_shared_project_can_only_be_yours() {
        let people = super::people(&serde_json::Value::Null, "me");
        assert_eq!(people.len(), 1);
        assert!(people[0].you);
    }

    #[test]
    fn deleting_takes_subtasks_and_leaves_deleted_ones() {
        let tasks = json!({ "tasks": [
            { "id": "a" },
            { "id": "b", "parent_id": "a" },
            { "id": "c", "parent_id": "b" },
            { "id": "gone", "parent_id": "a", "deleted_at": 5 },
            { "id": "other", "parent_id": "z" }
        ] });
        assert_eq!(super::with_subtasks(&tasks, "a"), ["b", "c", "a"]);
        assert_eq!(super::with_subtasks(&tasks, "other"), ["other"]);
        assert_eq!(super::with_subtasks(&json!({ "tasks": [] }), "x"), ["x"]);
    }

    use serde_json::json;

    use super::{edit_fields, has_subtasks, is_date_words, repeat_fields, task_detail, TaskEdit};

    #[test]
    fn only_written_calendar_dates_skip_the_parser() {
        for words in ["tomorrow", "next fri at 15:00", "3 Feb", "3/11", "2 weeks"] {
            assert!(is_date_words(words), "{words}");
        }
        for date in ["2026-12-31", "2026-13-40"] {
            assert!(!is_date_words(date), "{date}");
        }
    }

    #[test]
    fn writes_only_the_edited_field() {
        let task = json!({
            "labels": ["a"], "due": { "date": "2026-12-05", "time": "09:00", "tz": "Europe/Zurich" }
        });
        let edit = |value: serde_json::Value| {
            let edit: TaskEdit = serde_json::from_value(value).unwrap();
            edit_fields(&edit, &task, Some(&json!({ "date": "2026-12-07" })))
        };
        assert_eq!(
            edit(json!({ "field": "label", "id": "b", "selected": true })).unwrap(),
            json!({ "labels": ["a", "b"] })
        );
        assert_eq!(
            edit(json!({ "field": "dueDate", "value": "next week" })).unwrap(),
            json!({ "due": { "date": "2026-12-07", "time": "09:00", "tz": "Europe/Zurich" } })
        );
        assert_eq!(
            edit(json!({ "field": "dueTime", "value": null })).unwrap(),
            json!({ "due": { "date": "2026-12-05" } })
        );
        assert!(edit(json!({ "field": "deadline", "value": "2026-02-30" })).is_err());
        assert_eq!(
            edit(json!({ "field": "deadline", "value": "tomorrow" })).unwrap(),
            json!({ "deadline": "2026-12-07" })
        );
        assert_eq!(
            edit(json!({ "field": "start", "value": "2026-12-04" })).unwrap(),
            json!({ "start": "2026-12-04" })
        );
        assert!(edit(json!({ "field": "start", "value": "2026-12-06" })).is_err());
        assert_eq!(
            edit(json!({ "field": "start", "value": null })).unwrap(),
            json!({ "start": null, "span": false })
        );
        assert_eq!(
            edit(json!({ "field": "multiDay", "on": true })).unwrap(),
            json!({ "span": true, "start": "2026-12-04" })
        );
        assert_eq!(
            edit(json!({ "field": "multiDay", "on": false })).unwrap(),
            json!({ "span": false })
        );
        assert!(edit(json!({ "field": "title", "value": "  " })).is_err());
        let description = json!({ "field": "description", "value": "x", "bodyVersion": "1:a" });
        assert!(edit(description).is_ok());

        let repeating = json!({ "recurrence": "every day", "due": { "date": "2026-12-05" } });
        assert!(edit_fields(&TaskEdit::DueClear, &repeating, None).is_err());
        let list = json!({ "tasks": [{ "id": "c", "parent_id": "p" }] });
        assert!(has_subtasks(&list, "p") && !has_subtasks(&list, "c"));
    }

    #[test]
    fn reads_only_the_shown_fields() {
        let task = task_detail(&json!({
            "id": "t1", "title": "Pay rent", "description": "**now**", "priority": 2,
            "due": { "date": "2026-12-05", "time": "09:00" }, "labels": ["l1", 3],
            "recurrence": "", "completed_at": null, "notes_doc": "secret"
        }))
        .unwrap();
        assert_eq!(task.due.as_deref(), Some("2026-12-05 09:00"));
        assert_eq!(task.label_ids, ["l1"]);
        assert!(!task.completed && task.recurrence.is_none());
        assert!(task_detail(&json!({ "id": "t1", "title": "x", "deleted_at": 1 })).is_err());
    }

    #[test]
    fn a_repeat_is_the_rule_opentodo_read() {
        let task = json!({ "due": { "date": "2026-12-07" } });
        let parsed = json!({ "recurrence": "every weekday", "due": { "date": "2026-12-08" } });
        assert_eq!(
            repeat_fields(Some("every weekday"), &task, Some(&parsed)).unwrap(),
            json!({ "recurrence": "every weekday" }),
            "a task that has a day keeps it"
        );
        assert_eq!(
            repeat_fields(Some("every weekday"), &json!({}), Some(&parsed)).unwrap(),
            json!({ "recurrence": "every weekday", "due": { "date": "2026-12-08" } }),
            "a task without one takes the day OpenTodo read"
        );
        assert_eq!(
            repeat_fields(None, &task, None).unwrap(),
            json!({ "recurrence": null })
        );
    }

    #[test]
    fn words_that_are_not_a_repeat_write_nothing() {
        let task = json!({});
        assert!(repeat_fields(Some("buy milk"), &task, Some(&json!({}))).is_err());
        assert!(
            repeat_fields(Some("every day"), &task, Some(&json!({ "recurrence": "" }))).is_err()
        );
        assert!(
            repeat_fields(Some("every day"), &task, Some(&json!({ "recurrence": 3 }))).is_err()
        );
        assert!(repeat_fields(Some("  "), &task, None).is_err());
    }
}
