//! Habits counted by amount, such as 8 glasses a day. Completing one in OpenTodo
//! adds its step to today instead of finishing the day, so Buddy logs it on the
//! habits route. Every other task, other habits included, is completed as usual.

use serde_json::{json, Value};

use crate::opentodo_api;

const MAX_UNIT_CHARS: usize = 40;

pub struct Completion {
    /// The task as it reads after the write.
    pub task: Value,
    /// Open subtasks completed with it, as the web does.
    pub subtasks: usize,
    /// Today's count, for a habit counted by amount: "3 of 8 glasses".
    pub progress: Option<String>,
}

/// What one completion adds, for a habit counted by amount.
pub fn step(task: &Value) -> Option<f64> {
    let positive = |key: &str| {
        task.get(key)
            .and_then(Value::as_f64)
            .filter(|value| *value > 0.0)
    };
    let habit = task.get("habit") == Some(&Value::Bool(true));
    (habit && positive("habit_amount").is_some()).then(|| positive("habit_step").unwrap_or(1.0))
}

fn number(value: f64) -> String {
    format!("{}", (value * 100.0).round() / 100.0)
}

fn progress(response: &Value) -> String {
    let habit = response.get("habit");
    let count = |key: &str| habit.and_then(|habit| habit.get(key)?.as_f64());
    let (Some(today), Some(goal)) = (count("today_amount"), count("amount")) else {
        return "added to today".into();
    };
    let unit: String = habit
        .and_then(|habit| habit.get("untrusted_text")?.get("unit")?.as_str())
        .unwrap_or_default()
        .trim()
        .chars()
        .take(MAX_UNIT_CHARS)
        .collect();
    format!("{} of {} {unit}", number(today), number(goal))
        .trim_end()
        .to_owned()
}

/// Completes the open task `current`, as it was just read from the server.
pub async fn complete(
    server_origin: &str,
    token: &str,
    task_id: &str,
    current: &Value,
) -> Result<Completion, String> {
    let Some(step) = step(current) else {
        let task = opentodo_api::set_task_completed(server_origin, token, task_id, true).await?;
        // A repeating task only moves on; a finished one takes its subtasks along.
        let finished = task.get("completed_at").is_some_and(|at| !at.is_null());
        let subtasks = if finished {
            crate::subtasks::complete_with_parent(server_origin, token, task_id).await
        } else {
            0
        };
        return Ok(Completion {
            task,
            subtasks,
            progress: None,
        });
    };
    let mut body = json!({ "amount": step });
    // Without a zone the server may count another day as today.
    if let Ok(zone) = iana_time_zone::get_timezone() {
        body["timezone"] = zone.into();
    }
    let logged = opentodo_api::log_habit(server_origin, token, task_id, &body).await?;
    // The amount is written: a failed read must not invite adding it twice.
    let task = opentodo_api::get_task(server_origin, token, task_id)
        .await
        .unwrap_or_else(|_| current.clone());
    Ok(Completion {
        task,
        subtasks: 0,
        progress: Some(progress(&logged)),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{progress, step};

    #[test]
    fn only_a_habit_counted_by_amount_adds_a_step() {
        let water = json!({ "habit": true, "habit_amount": 8, "habit_step": 2 });
        assert_eq!(step(&water), Some(2.0));
        assert_eq!(
            step(&json!({ "habit": true, "habit_amount": 8 })),
            Some(1.0)
        );
        assert_eq!(step(&json!({ "habit": true, "habit_target": 3 })), None);
        assert_eq!(step(&json!({ "habit": true, "habit_amount": 0 })), None);
        assert_eq!(step(&json!({ "habit": false, "habit_amount": 8 })), None);
        assert_eq!(step(&json!({ "title": "Plain" })), None);
    }

    #[test]
    fn reads_the_count_of_the_day() {
        let glasses = json!({ "habit": {
            "amount": 8, "today_amount": 3, "untrusted_text": { "unit": "glasses" }
        } });
        assert_eq!(progress(&glasses), "3 of 8 glasses");
        let plain = json!({ "habit": { "amount": 1.5, "today_amount": 0.30000000000000004 } });
        assert_eq!(progress(&plain), "0.3 of 1.5");
        assert_eq!(progress(&json!({})), "added to today");
    }
}
