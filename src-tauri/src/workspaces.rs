//! Workspaces: the rooms an account keeps apart. The server lists projects, labels,
//! and tasks of every workspace together, so the Planner narrows what it shows to
//! the workspace the user chose. Nothing here is written.

use std::collections::HashMap;

use serde::Serialize;
use serde_json::Value;

use crate::opentodo_api::{self, CaptureSuggestions};

/// The choice that shows every workspace together.
pub const ALL: &str = "all";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    name: String,
    color: Option<String>,
    pub default: bool,
    /// False where an owner or admin switched the feature off.
    calendar: bool,
    time_tracking: bool,
    /// Open Inbox tasks and tasks due today or earlier, for the switcher.
    pub inbox: usize,
    pub today: usize,
}

/// What the Planner shows.
#[derive(Debug, Clone, PartialEq)]
pub enum Scope {
    /// One workspace, or none worth choosing between.
    Everything,
    All,
    One(String),
}

impl Scope {
    /// The choice as the window keeps it; empty when there is nothing to choose.
    pub fn name(&self) -> &str {
        match self {
            Scope::Everything => "",
            Scope::All => ALL,
            Scope::One(id) => id,
        }
    }
}

pub struct Scoped {
    pub tasks: Value,
    pub suggestions: CaptureSuggestions,
    /// Tasks the calendar may draw, when it leaves some workspaces out.
    pub calendar_tasks: Option<Value>,
}

/// The account's workspaces, default first. A server without them, or a token that
/// cannot list them, gives none.
pub fn parse(response: &Value) -> Vec<Workspace> {
    let mut found: Vec<Workspace> = response
        .get("workspaces")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|workspace| {
            let id = workspace.get("id")?.as_str()?;
            let name = workspace.get("name")?.as_str()?.trim();
            if !opentodo_api::valid_path_id(id) || name.is_empty() {
                return None;
            }
            let on = |key: &str| {
                workspace
                    .get("features")
                    .and_then(|features| features.get(key))
                    != Some(&Value::Bool(false))
            };
            Some(Workspace {
                id: id.to_owned(),
                name: name.chars().take(100).collect(),
                color: workspace.get("color").and_then(opentodo_api::safe_color),
                default: workspace.get("default") == Some(&Value::Bool(true)),
                calendar: on("calendar"),
                time_tracking: on("time-tracking"),
                inbox: 0,
                today: 0,
            })
        })
        .collect();
    found.sort_by_key(|workspace| !workspace.default);
    found
}

pub fn scope(workspaces: &[Workspace], wanted: Option<&str>) -> Scope {
    if workspaces.len() < 2 {
        return Scope::Everything;
    }
    match wanted {
        Some(ALL) => Scope::All,
        Some(id) if workspaces.iter().any(|workspace| workspace.id == id) => {
            Scope::One(id.to_owned())
        }
        _ => Scope::One(workspaces[0].id.clone()),
    }
}

fn default_id(workspaces: &[Workspace]) -> &str {
    workspaces
        .first()
        .map(|workspace| workspace.id.as_str())
        .unwrap_or_default()
}

/// The workspace a record names, the default one when it names none.
fn of<'a>(named: Option<&'a String>, default: &'a str) -> &'a str {
    named.map_or(default, String::as_str)
}

/// Tasks of the workspaces `keep` accepts. A task with a project follows its project.
pub fn tasks_where(
    response: &Value,
    suggestions: &CaptureSuggestions,
    default: &str,
    keep: impl Fn(&str) -> bool,
) -> Value {
    let projects: HashMap<&str, &str> = suggestions
        .projects
        .iter()
        .map(|project| {
            (
                project.id.as_str(),
                of(project.workspace_id.as_ref(), default),
            )
        })
        .collect();
    let tasks: Vec<Value> = response
        .get("tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|task| {
            let workspace = match task.get("project_id").and_then(Value::as_str) {
                Some(project) => projects.get(project).copied().unwrap_or(default),
                None => task
                    .get("workspace_id")
                    .and_then(Value::as_str)
                    .unwrap_or(default),
            };
            keep(workspace)
        })
        .cloned()
        .collect();
    serde_json::json!({ "tasks": tasks })
}

/// The projects and labels of one workspace.
pub fn narrow(
    suggestions: &CaptureSuggestions,
    workspace: &str,
    default: &str,
) -> CaptureSuggestions {
    CaptureSuggestions {
        projects: suggestions
            .projects
            .iter()
            .filter(|project| of(project.workspace_id.as_ref(), default) == workspace)
            .cloned()
            .collect(),
        labels: suggestions
            .labels
            .iter()
            .filter(|label| of(label.workspace_id.as_ref(), default) == workspace)
            .cloned()
            .collect(),
    }
}

pub fn apply(
    tasks: Value,
    suggestions: CaptureSuggestions,
    workspaces: &[Workspace],
    scope: &Scope,
) -> Scoped {
    let default = default_id(workspaces);
    match scope {
        Scope::Everything => Scoped {
            tasks,
            suggestions,
            calendar_tasks: None,
        },
        Scope::One(id) => Scoped {
            tasks: tasks_where(&tasks, &suggestions, default, |workspace| workspace == id),
            suggestions: narrow(&suggestions, id, default),
            calendar_tasks: None,
        },
        Scope::All => {
            // The calendar leaves out workspaces that switched it off.
            let calendar_tasks =
                workspaces
                    .iter()
                    .any(|workspace| !workspace.calendar)
                    .then(|| {
                        tasks_where(&tasks, &suggestions, default, |workspace| {
                            workspaces
                                .iter()
                                .find(|candidate| candidate.id == workspace)
                                .is_none_or(|candidate| candidate.calendar)
                        })
                    });
            Scoped {
                tasks,
                suggestions,
                calendar_tasks,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{apply, parse, scope, tasks_where, Scope, ALL};
    use crate::opentodo_api::{CaptureProjectSuggestion, CaptureSuggestions};

    fn workspaces() -> Vec<super::Workspace> {
        parse(&json!({ "workspaces": [
            { "id": "w2", "name": "Family", "color": "#16a34a", "features": { "calendar": false } },
            { "id": "w1", "name": "Personal", "default": true },
        ] }))
    }

    fn suggestions() -> CaptureSuggestions {
        let project = |id: &str, workspace: Option<&str>| CaptureProjectSuggestion {
            id: id.into(),
            name: id.into(),
            parent_id: None,
            color: None,
            workspace_id: workspace.map(str::to_owned),
        };
        CaptureSuggestions {
            projects: vec![project("home", Some("w2")), project("work", None)],
            labels: Vec::new(),
        }
    }

    fn ids(response: &serde_json::Value) -> Vec<&str> {
        response["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|task| task["id"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn lists_the_default_workspace_first_and_reads_switches() {
        let found = workspaces();
        assert_eq!(found[0].id, "w1");
        assert!(found[0].calendar && found[0].time_tracking);
        assert!(!found[1].calendar && found[1].time_tracking);
        assert!(parse(&json!({ "error": "no" })).is_empty());
    }

    #[test]
    fn chooses_a_scope_only_with_two_workspaces() {
        let found = workspaces();
        assert_eq!(scope(&found, Some(ALL)), Scope::All);
        assert_eq!(scope(&found, Some("w2")), Scope::One("w2".into()));
        assert_eq!(scope(&found, Some("gone")), Scope::One("w1".into()));
        assert_eq!(scope(&found, None), Scope::One("w1".into()));
        assert_eq!(scope(&found[..1], Some("w2")), Scope::Everything);
        assert_eq!(scope(&[], None), Scope::Everything);
    }

    #[test]
    fn keeps_the_tasks_of_the_chosen_workspace() {
        let tasks = json!({ "tasks": [
            { "id": "a", "project_id": "home" },
            { "id": "b", "project_id": "work" },
            { "id": "c" },
            { "id": "d", "workspace_id": "w2" },
            { "id": "e", "workspace_id": "w1" },
        ] });
        let found = workspaces();
        let kept = apply(
            tasks.clone(),
            suggestions(),
            &found,
            &Scope::One("w2".into()),
        );
        assert_eq!(ids(&kept.tasks), ["a", "d"]);
        assert_eq!(kept.suggestions.projects.len(), 1);
        let kept = apply(
            tasks.clone(),
            suggestions(),
            &found,
            &Scope::One("w1".into()),
        );
        assert_eq!(ids(&kept.tasks), ["b", "c", "e"]);
        let everything = apply(tasks, suggestions(), &found, &Scope::All);
        assert_eq!(ids(&everything.tasks).len(), 5);
        // Family switched the calendar off.
        assert_eq!(
            ids(everything.calendar_tasks.as_ref().unwrap()),
            ["b", "c", "e"]
        );
        assert!(
            tasks_where(&json!({}), &suggestions(), "w1", |_| true)["tasks"]
                .as_array()
                .unwrap()
                .is_empty()
        );
    }
}
