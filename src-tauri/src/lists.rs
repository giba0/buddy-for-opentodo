//! One project or label, as the Planner's sidebar opens it, the tasks that wait
//! for any time, and the counts the sidebar shows.

use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    opentodo_api::{self, CaptureSuggestions},
    planner::{self, Row},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Project,
    Label,
    Anytime,
}

#[derive(Debug, Deserialize)]
pub struct ListRef {
    pub kind: Kind,
    pub id: String,
}

#[derive(Debug, Serialize)]
pub struct Group {
    key: String,
    name: String,
    /// Tasks deferred to a later day or to Someday.
    later: bool,
    rows: Vec<Row>,
}

#[derive(Debug, Serialize)]
pub struct List {
    kind: Kind,
    id: String,
    groups: Vec<Group>,
    /// Open tasks, before the list was bounded.
    open: usize,
    done: usize,
}

impl List {
    pub fn task_ids(&self) -> impl Iterator<Item = String> + '_ {
        self.groups
            .iter()
            .flat_map(|group| group.rows.iter().map(|row| row.id.clone()))
    }
}

/// Open tasks of each project, without deferred ones, and of each label.
#[derive(Debug, Default, Serialize)]
pub struct Counts {
    projects: HashMap<String, usize>,
    labels: HashMap<String, usize>,
}

fn tasks(response: &Value) -> Result<&Vec<Value>, String> {
    response
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or_else(|| "The OpenTodo server returned an invalid task list.".into())
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// Parked in Someday, or waiting for its start date.
fn deferred(task: &Value, today: NaiveDate) -> bool {
    text(task, "start").is_some_and(|start| {
        start == "someday"
            || NaiveDate::parse_from_str(start, "%Y-%m-%d").is_ok_and(|day| day > today)
    })
}

/// A task over several days stays among the others before its first day.
fn waits(task: &Value, today: NaiveDate) -> bool {
    let spans = task.get("span") == Some(&Value::Bool(true))
        && text(task, "start")
            .zip(task.get("due").and_then(|due| text(due, "date")))
            .is_some_and(|(start, due)| start != "someday" && due > start);
    !spans && deferred(task, today)
}

pub fn counts(
    response: &Value,
    today: NaiveDate,
    suggestions: &CaptureSuggestions,
) -> Result<Counts, String> {
    let mut counts = Counts::default();
    for task in tasks(response)? {
        let Some(row) = planner::row(task, suggestions) else {
            continue;
        };
        if row.completed {
            continue;
        }
        if let Some(project) = text(task, "project_id") {
            if !deferred(task, today) {
                *counts.projects.entry(project.to_owned()).or_default() += 1;
            }
        }
        for label in task
            .get("labels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<HashSet<_>>()
        {
            if suggestions.labels.iter().any(|known| known.id == label) {
                *counts.labels.entry(label.to_owned()).or_default() += 1;
            }
        }
    }
    Ok(counts)
}

struct Entry<'a> {
    task: &'a Value,
    row: Row,
}

/// The manual order, with every subtask right under its parent.
fn nested(mut entries: Vec<Entry>) -> Vec<Row> {
    entries.sort_by(|a, b| {
        a.row
            .position
            .total_cmp(&b.row.position)
            .then_with(|| a.row.id.cmp(&b.row.id))
    });
    let present: HashSet<String> = entries.iter().map(|entry| entry.row.id.clone()).collect();
    let mut children: HashMap<Option<String>, Vec<Row>> = HashMap::new();
    for entry in entries {
        let parent = text(entry.task, "parent_id")
            .filter(|parent| present.contains(*parent))
            .map(str::to_owned);
        children.entry(parent).or_default().push(entry.row);
    }
    let mut pending: Vec<(Row, u8)> = Vec::new();
    let push = |pending: &mut Vec<(Row, u8)>, rows: Option<Vec<Row>>, depth: u8| {
        pending.extend(rows.into_iter().flatten().rev().map(|row| (row, depth)));
    };
    push(&mut pending, children.remove(&None), 0);
    let mut ordered = Vec::new();
    while let Some((mut row, depth)) = pending.pop() {
        row.depth = depth;
        push(
            &mut pending,
            children.remove(&Some(row.id.clone())),
            depth.saturating_add(1),
        );
        ordered.push(row);
    }
    ordered
}

/// Whether a task, or one it sits under, is parked or deferred; subtasks go with it.
fn held(task: &Value, by_id: &HashMap<&str, &Value>, today: NaiveDate) -> bool {
    let mut current = Some(task);
    let mut seen = HashSet::new();
    while let Some(task) = current {
        if deferred(task, today) {
            return true;
        }
        current = text(task, "parent_id")
            .filter(|parent| seen.insert(*parent))
            .and_then(|parent| by_id.get(parent).copied());
    }
    false
}

/// No do date, deadline, start, or time sector: to be done whenever there is time.
fn any_time(task: &Value) -> bool {
    ["due", "deadline", "start", "sector"]
        .iter()
        .all(|key| task.get(*key).is_none_or(Value::is_null))
}

/// The sections of a project, in their order. The Inbox's have no project.
pub fn section_names(response: &Value, project: &str) -> Result<Vec<(String, String)>, String> {
    let mut sections: Vec<(f64, String, String)> = response
        .get("sections")
        .and_then(Value::as_array)
        .ok_or("The OpenTodo server returned an invalid section list.")?
        .iter()
        .filter(|section| {
            text(section, "project_id").unwrap_or_default() == project
                && section.get("deleted_at").is_none_or(Value::is_null)
        })
        .filter_map(|section| {
            let id = text(section, "id").filter(|id| opentodo_api::valid_path_id(id))?;
            let name = text(section, "name")?.trim();
            let position = section.get("position").and_then(Value::as_f64);
            Some((
                position.unwrap_or_default(),
                id.to_owned(),
                name.chars().take(200).collect(),
            ))
        })
        .collect();
    sections.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    Ok(sections
        .into_iter()
        .map(|(_, id, name)| (id, name))
        .collect())
}

/// Reads one list out of the tasks. A project needs its sections.
pub fn list(
    response: &Value,
    sections: Option<&Value>,
    wanted: &ListRef,
    user_id: &str,
    today: NaiveDate,
    suggestions: &CaptureSuggestions,
) -> Result<List, String> {
    let id = wanted.id.as_str();
    let known = match wanted.kind {
        Kind::Project => suggestions.projects.iter().any(|project| project.id == id),
        Kind::Label => suggestions.labels.iter().any(|label| label.id == id),
        Kind::Anytime => id.is_empty(),
    };
    if !known {
        return Err("This project or label is no longer available.".into());
    }
    // The headings in order; the empty key collects what belongs under no other.
    let headings: Vec<(String, String)> = match wanted.kind {
        Kind::Project => {
            let sections = sections.ok_or("The sections of this project were not read.")?;
            std::iter::once((String::new(), "No section".to_owned()))
                .chain(section_names(sections, id)?)
                .collect()
        }
        Kind::Label | Kind::Anytime => std::iter::once((String::new(), "Inbox".to_owned()))
            .chain(
                suggestions
                    .projects
                    .iter()
                    .map(|project| (project.id.clone(), project.name.clone())),
            )
            .collect(),
    };
    let by_id: HashMap<&str, &Value> = tasks(response)?
        .iter()
        .filter_map(|task| Some((text(task, "id")?, task)))
        .collect();
    let counts = planner::child_counts(tasks(response)?);
    let mut grouped: HashMap<String, Vec<Entry>> = HashMap::new();
    let mut later = Vec::new();
    let (mut open, mut done) = (0, 0);
    for task in tasks(response)? {
        let belongs = match wanted.kind {
            Kind::Project => text(task, "project_id") == Some(id),
            Kind::Label => task
                .get("labels")
                .and_then(Value::as_array)
                .is_some_and(|labels| labels.iter().any(|label| label.as_str() == Some(id))),
            // Tasks assigned to someone else wait in their project.
            Kind::Anytime => {
                planner::is_mine(task, user_id) && any_time(task) && !held(task, &by_id, today)
            }
        };
        if !belongs {
            continue;
        }
        let Some(row) = planner::row(task, suggestions).map(|row| row.counted(&counts)) else {
            continue;
        };
        if row.completed {
            done += 1;
            continue;
        }
        open += 1;
        let entry = Entry { task, row };
        if wanted.kind == Kind::Project && waits(task, today) {
            later.push(entry);
            continue;
        }
        let heading = match wanted.kind {
            Kind::Project => text(task, "section_id"),
            Kind::Label | Kind::Anytime => text(task, "project_id"),
        };
        let key = heading
            .filter(|key| headings.iter().any(|(known, _)| known == key))
            .unwrap_or_default();
        grouped.entry(key.to_owned()).or_default().push(entry);
    }
    let mut groups: Vec<Group> = headings
        .into_iter()
        .filter_map(|(key, name)| {
            let rows = match grouped.remove(&key) {
                Some(entries) => nested(entries),
                None if wanted.kind == Kind::Project && !key.is_empty() => Vec::new(),
                None => return None,
            };
            Some(Group {
                key: if key.is_empty() { "none".into() } else { key },
                name,
                later: false,
                rows,
            })
        })
        .collect();
    if !later.is_empty() {
        groups.push(Group {
            key: "later".into(),
            name: "Later".into(),
            later: true,
            rows: nested(later),
        });
    }
    let mut room = planner::MAX_ROWS;
    groups.retain_mut(|group| {
        group.rows.truncate(room);
        room -= group.rows.len();
        // Only a section is listed without rows.
        !group.rows.is_empty() || (wanted.kind == Kind::Project && group.key != "none")
    });
    Ok(List {
        kind: wanted.kind,
        id: id.to_owned(),
        groups,
        open,
        done,
    })
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use serde_json::json;

    use super::{counts, list, Kind, List, ListRef};
    use crate::opentodo_api::{
        CaptureLabelSuggestion, CaptureProjectSuggestion, CaptureSuggestions,
    };

    fn suggestions() -> CaptureSuggestions {
        let project = |id: &str, name: &str| CaptureProjectSuggestion {
            id: id.into(),
            name: name.into(),
            parent_id: None,
            color: None,
            workspace_id: None,
        };
        CaptureSuggestions {
            projects: vec![project("work", "Work"), project("home", "Home")],
            labels: vec![CaptureLabelSuggestion {
                id: "call".into(),
                name: "call".into(),
                color: None,
                workspace_id: None,
            }],
        }
    }

    fn account() -> serde_json::Value {
        json!({ "tasks": [
            { "id": "second", "title": "Second", "project_id": "work", "position": 2.0 },
            { "id": "first", "title": "First", "project_id": "work", "position": 1.0, "labels": ["call"] },
            { "id": "child", "title": "Child", "project_id": "work", "parent_id": "first", "position": 9.0 },
            { "id": "filed", "title": "Filed", "project_id": "work", "section_id": "s1" },
            { "id": "orphan", "title": "Orphan section", "project_id": "work", "section_id": "gone", "position": 3.0 },
            { "id": "parked", "title": "Parked", "project_id": "work", "start": "someday", "labels": ["call"] },
            { "id": "waiting", "title": "Waiting", "project_id": "work", "start": "2026-12-09" },
            { "id": "range", "title": "Range", "project_id": "work", "start": "2026-12-09", "span": true,
              "due": { "date": "2026-12-11" }, "position": 4.0 },
            { "id": "done", "title": "Done", "project_id": "work", "completed_at": 1, "labels": ["call"] },
            { "id": "loose", "title": "Loose", "labels": ["call"] },
            { "id": "house", "title": "House", "project_id": "home", "labels": ["call", "call"] },
            { "id": "removed", "title": "Removed", "project_id": "work", "deleted_at": 2 },
        ] })
    }

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 5).unwrap()
    }

    fn shape(list: &List) -> Vec<(String, Vec<(String, u8)>)> {
        list.groups
            .iter()
            .map(|group| {
                let rows = group.rows.iter().map(|row| (row.id.clone(), row.depth));
                (group.name.clone(), rows.collect())
            })
            .collect()
    }

    fn rows(ids: &[(&str, u8)]) -> Vec<(String, u8)> {
        ids.iter()
            .map(|(id, depth)| ((*id).into(), *depth))
            .collect()
    }

    #[test]
    fn groups_a_project_by_section_with_later_tasks_last() {
        let sections = json!({ "sections": [
            { "id": "s2", "name": "Empty", "project_id": "work", "position": 1.0 },
            { "id": "s1", "name": "Doing", "project_id": "work", "position": 2.0 },
            { "id": "s3", "name": "Elsewhere", "project_id": "home" },
        ] });
        let wanted = ListRef {
            kind: Kind::Project,
            id: "work".into(),
        };
        let found = list(
            &account(),
            Some(&sections),
            &wanted,
            "me",
            today(),
            &suggestions(),
        )
        .unwrap();
        assert_eq!(
            shape(&found),
            [
                (
                    "No section".to_owned(),
                    rows(&[
                        ("first", 0),
                        ("child", 1),
                        ("second", 0),
                        ("orphan", 0),
                        ("range", 0)
                    ])
                ),
                // A section without tasks is still listed.
                ("Empty".to_owned(), rows(&[])),
                ("Doing".to_owned(), rows(&[("filed", 0)])),
                ("Later".to_owned(), rows(&[("parked", 0), ("waiting", 0)])),
            ]
        );
        assert_eq!((found.open, found.done), (8, 1));
    }

    #[test]
    fn groups_a_label_by_project_with_the_inbox_first() {
        let wanted = ListRef {
            kind: Kind::Label,
            id: "call".into(),
        };
        let found = list(&account(), None, &wanted, "me", today(), &suggestions()).unwrap();
        assert_eq!(
            shape(&found),
            [
                ("Inbox".to_owned(), rows(&[("loose", 0)])),
                ("Work".to_owned(), rows(&[("parked", 0), ("first", 0)])),
                ("Home".to_owned(), rows(&[("house", 0)])),
            ]
        );
        let missing = ListRef {
            kind: Kind::Label,
            id: "gone".into(),
        };
        assert!(list(&account(), None, &missing, "me", today(), &suggestions()).is_err());
    }

    #[test]
    fn lists_undated_tasks_for_any_time() {
        let account = json!({ "tasks": [
            { "id": "loose", "title": "Loose" },
            { "id": "work", "title": "Work", "project_id": "work" },
            { "id": "dated", "title": "Dated", "due": { "date": "2026-12-09" } },
            { "id": "due", "title": "Deadline", "deadline": "2026-12-09" },
            { "id": "started", "title": "Started", "start": "2026-12-01" },
            { "id": "season", "title": "Sector", "sector": "2026-Q4" },
            { "id": "parked", "title": "Parked", "start": "someday" },
            { "id": "under", "title": "Under parked", "parent_id": "parked" },
            { "id": "step", "title": "Under dated", "parent_id": "dated" },
            { "id": "theirs", "title": "Theirs", "assignee_id": "other" },
            { "id": "done", "title": "Done", "completed_at": 1 },
        ] });
        let wanted = ListRef {
            kind: Kind::Anytime,
            id: String::new(),
        };
        let found = list(&account, None, &wanted, "me", today(), &suggestions()).unwrap();
        assert_eq!(
            shape(&found),
            [
                ("Inbox".to_owned(), rows(&[("loose", 0), ("step", 0)])),
                ("Work".to_owned(), rows(&[("work", 0)])),
            ]
        );
    }

    #[test]
    fn counts_projects_without_deferred_tasks_and_labels_with_them() {
        let found = counts(&account(), today(), &suggestions()).unwrap();
        assert_eq!(found.projects.get("work"), Some(&5));
        assert_eq!(found.projects.get("home"), Some(&1));
        assert_eq!(found.labels.get("call"), Some(&4));
    }
}
