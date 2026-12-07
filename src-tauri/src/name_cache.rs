//! Project and label names, kept for a few minutes in this process so that each
//! read of the Planner, the tray, and Quick Add does not download them again.
//! Names only, never tasks, and nothing is written to disk.

use std::{
    collections::{hash_map::DefaultHasher, HashSet},
    hash::{Hash, Hasher},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use serde_json::Value;

use crate::opentodo_api::CaptureSuggestions;

const KEPT_FOR: Duration = Duration::from_secs(5 * 60);

struct Entry {
    account: u64,
    read_at: Instant,
    names: CaptureSuggestions,
    /// Every identifier the server listed, archived ones included.
    ids: HashSet<String>,
}

#[derive(Default)]
struct Cache {
    entry: Option<Entry>,
    /// Counts the times the names were forgotten, so that a read begun before
    /// one of them does not put old names back.
    generation: u64,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache {
    entry: None,
    generation: 0,
});

fn cache() -> MutexGuard<'static, Cache> {
    CACHE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Tells one account from another without keeping its token.
fn account(server_origin: &str, token: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    (server_origin, token).hash(&mut hasher);
    hasher.finish()
}

/// The names read for this account a short while ago, and the generation to
/// give back with a new read.
pub fn get(server_origin: &str, token: &str) -> (Option<CaptureSuggestions>, u64) {
    let cache = cache();
    let names = cache
        .entry
        .as_ref()
        .filter(|entry| {
            entry.account == account(server_origin, token) && entry.read_at.elapsed() < KEPT_FOR
        })
        .map(|entry| entry.names.clone());
    (names, cache.generation)
}

pub fn put(
    server_origin: &str,
    token: &str,
    generation: u64,
    names: &CaptureSuggestions,
    ids: HashSet<String>,
) {
    let mut cache = cache();
    if cache.generation == generation {
        cache.entry = Some(Entry {
            account: account(server_origin, token),
            read_at: Instant::now(),
            names: names.clone(),
            ids,
        });
    }
}

/// The next read asks the server again.
pub fn forget() {
    let mut cache = cache();
    cache.entry = None;
    cache.generation += 1;
}

/// The identifiers of a list of projects or labels as the server sent it.
pub fn listed<'a>(response: &'a Value, key: &str) -> impl Iterator<Item = String> + 'a {
    response[key]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry["id"].as_str().map(str::to_owned))
}

fn names_all(tasks: &Value, ids: &HashSet<String>) -> bool {
    tasks["tasks"].as_array().into_iter().flatten().all(|task| {
        task["project_id"]
            .as_str()
            .into_iter()
            .chain(
                task["labels"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str),
            )
            .all(|id| id.is_empty() || ids.contains(id))
    })
}

/// Whether the kept names cover every project and label these tasks mention.
/// A new one made elsewhere is a reason to read them again.
pub fn covers(tasks: &Value) -> bool {
    cache()
        .entry
        .as_ref()
        .is_none_or(|entry| names_all(tasks, &entry.ids))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn notices_a_project_or_label_it_has_not_seen() {
        let ids: HashSet<String> = listed(&json!({ "projects": [{ "id": "work" }] }), "projects")
            .chain(listed(&json!({ "labels": [{ "id": "call" }] }), "labels"))
            .collect();
        let tasks = |task: Value| json!({ "tasks": [task] });
        assert!(names_all(
            &tasks(json!({ "project_id": "work", "labels": ["call"] })),
            &ids
        ));
        assert!(names_all(&tasks(json!({ "project_id": null })), &ids));
        assert!(!names_all(&tasks(json!({ "project_id": "new" })), &ids));
        assert!(!names_all(&tasks(json!({ "labels": ["new"] })), &ids));
    }
}
