//! The Habits screen: today's progress of each habit, and logging or correcting a
//! day. The server computes every state and number; nothing is stored here.

use std::sync::Mutex;

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{account, desktop, opentodo_api, tray_tasks, AppState};

/// Each listed habit costs one more request for its days.
const MAX_HABITS: usize = 40;
const AT_ONCE: usize = 6;
const DAYS_SHOWN: u64 = 14;
const MAX_AMOUNT: f64 = 1_000_000.0;

/// The account and habits last listed: only those can be written.
static LISTED: Mutex<Option<(String, Vec<String>)>> = Mutex::new(None);

#[derive(Debug, Serialize)]
pub struct Day {
    date: String,
    state: String,
    amount: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Habit {
    id: String,
    title: String,
    unit: String,
    project_id: Option<String>,
    /// The day's goal, for a habit counted by amount.
    amount: Option<f64>,
    step: Option<f64>,
    today_amount: Option<f64>,
    /// The date of the occurrence that is open.
    current: Option<String>,
    pending: bool,
    /// Check-ins wanted per `period`, and how many it holds.
    target: Option<u64>,
    period: Option<String>,
    kept: u64,
    days: Vec<Day>,
}

#[derive(Debug, Serialize)]
pub struct Board {
    today: String,
    habits: Vec<Habit>,
    /// Habits beyond the number shown here.
    more: usize,
}

pub fn forget() {
    if let Ok(mut listed) = LISTED.lock() {
        *listed = None;
    }
}

fn habit(raw: &Value) -> Option<Habit> {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_owned);
    let written = |key: &str| text(raw.get("untrusted_text").and_then(|words| words.get(key)));
    let positive = |key: &str| raw.get(key).and_then(Value::as_f64).filter(|n| *n > 0.0);
    let amount = positive("amount");
    Some(Habit {
        id: text(raw.get("id")).filter(|id| opentodo_api::valid_path_id(id))?,
        title: written("title")?,
        unit: written("unit").unwrap_or_default(),
        project_id: text(raw.get("project_id")),
        amount,
        step: amount.map(|_| positive("step").unwrap_or(1.0)),
        today_amount: amount.map(|_| positive("today_amount").unwrap_or(0.0)),
        current: text(raw.get("current_date")),
        pending: raw.get("pending") == Some(&Value::Bool(true)),
        target: raw.get("target").and_then(Value::as_u64).filter(|n| *n > 0),
        period: text(raw.get("period")),
        kept: raw.get("kept").and_then(Value::as_u64).unwrap_or(0),
        days: Vec::new(),
    })
}

/// The scheduled days of one habit, as the server lists them: newest first.
fn days(response: &Value) -> Vec<Day> {
    response
        .get("days")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(DAYS_SHOWN as usize)
        .filter_map(|day| {
            Some(Day {
                date: day.get("date")?.as_str()?.to_owned(),
                state: day.get("state")?.as_str()?.to_owned(),
                amount: day.get("amount").and_then(Value::as_f64),
            })
        })
        .collect()
}

fn date(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .filter(|_| value.len() == 10)
        .ok_or_else(|| "That is not a date.".to_owned())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Entry {
    Done,
    Skipped,
    Clear,
    /// Adds to the day's amount.
    Add(f64),
    /// Sets the day's total.
    Set(f64),
}

fn body(day: &str, entry: &Entry) -> Result<Value, String> {
    date(day)?;
    let amount = |value: f64, least: f64| {
        (value.is_finite() && value >= least && value <= MAX_AMOUNT)
            .then_some(value)
            .ok_or_else(|| "Enter an amount, such as 2 or 0.5.".to_owned())
    };
    let mut body = match *entry {
        Entry::Done => json!({ "state": "done" }),
        Entry::Skipped => json!({ "state": "skipped" }),
        Entry::Clear => json!({ "state": "clear" }),
        Entry::Add(value) => json!({ "amount": amount(value, 0.001)? }),
        Entry::Set(value) => json!({ "set_amount": amount(value, 0.0)? }),
    };
    body["date"] = day.into();
    Ok(body)
}

#[tauri::command]
pub async fn habit_board(app: AppHandle, window: WebviewWindow) -> Result<Board, String> {
    desktop::require_capture_window(&window)?;
    let account = app.state::<AppState>().require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    // Without a zone the server may count another day as today.
    let zone = iana_time_zone::get_timezone().ok();
    let list = opentodo_api::list_habits(&account.server_origin, &token, zone.as_deref()).await?;
    let today = list
        .get("today")
        .and_then(Value::as_str)
        .ok_or("The server sent no habits list.")?
        .to_owned();
    let all: Vec<Habit> = list
        .get("habits")
        .and_then(Value::as_array)
        .ok_or("The server sent no habits list.")?
        .iter()
        .filter_map(habit)
        .collect();
    let more = all.len().saturating_sub(MAX_HABITS);
    let mut habits: Vec<Habit> = all.into_iter().take(MAX_HABITS).collect();
    let from = date(&today)?
        .checked_sub_days(Days::new(DAYS_SHOWN - 1))
        .ok_or("That is not a date.")?
        .format("%Y-%m-%d")
        .to_string();
    for chunk in habits.chunks_mut(AT_ONCE) {
        let reads: Vec<_> = chunk
            .iter()
            .map(|habit| {
                let (origin, token) = (account.server_origin.clone(), token.clone());
                let (id, from, to) = (habit.id.clone(), from.clone(), today.clone());
                let zone = zone.clone();
                tauri::async_runtime::spawn(async move {
                    opentodo_api::get_habit(&origin, &token, &id, &from, &to, zone.as_deref()).await
                })
            })
            .collect();
        for (habit, read) in chunk.iter_mut().zip(reads) {
            let response = read.await.map_err(|_| "Could not read the habits.")??;
            habit.days = days(&response);
        }
    }
    *LISTED.lock().map_err(|_| "Could not read the habits.")? = Some((
        account.key(),
        habits.iter().map(|habit| habit.id.clone()).collect(),
    ));
    Ok(Board {
        today,
        habits,
        more,
    })
}

#[tauri::command]
pub async fn log_habit_day(
    app: AppHandle,
    window: WebviewWindow,
    habit_id: String,
    day: String,
    entry: Entry,
) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    let mut body = body(&day, &entry)?;
    let account = app.state::<AppState>().require_active_account()?;
    let listed = LISTED
        .lock()
        .map_err(|_| "Could not read the habits.")?
        .as_ref()
        .is_some_and(|(owner, ids)| *owner == account.key() && ids.contains(&habit_id));
    if !listed {
        return Err("This habit is no longer listed. Refresh the Planner.".into());
    }
    if let Ok(zone) = iana_time_zone::get_timezone() {
        body["timezone"] = zone.into();
    }
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::log_habit(&account.server_origin, &token, &habit_id, &body).await?;
    tray_tasks::wake(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_server_says_of_a_habit() {
        let water = habit(&json!({
            "id": "h1", "current_date": "2026-12-07", "pending": true, "amount": 8,
            "today_amount": 3, "untrusted_text": { "title": "Water", "unit": "glasses" }
        }))
        .unwrap();
        assert_eq!((water.step, water.today_amount), (Some(1.0), Some(3.0)));
        let run = habit(&json!({
            "id": "h2", "target": 3, "period": "week", "kept": 2,
            "untrusted_text": { "title": "Run" }
        }))
        .unwrap();
        assert_eq!(
            (run.amount, run.step, run.target, run.kept),
            (None, None, Some(3), 2)
        );
        assert!(habit(&json!({ "id": "../x", "untrusted_text": { "title": "x" } })).is_none());
        let found = days(&json!({ "days": [
            { "date": "2026-12-07", "state": "partial", "amount": 3 }, { "date": "2026-12-06" }
        ] }));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].amount, Some(3.0));
    }

    #[test]
    fn writes_one_documented_field_for_a_day() {
        let day = "2026-12-07";
        assert_eq!(
            body(day, &Entry::Done).unwrap(),
            json!({ "state": "done", "date": day })
        );
        let entry: Entry = serde_json::from_value(json!({ "kind": "add", "value": 2 })).unwrap();
        assert_eq!(
            body(day, &entry).unwrap(),
            json!({ "amount": 2.0, "date": day })
        );
        assert_eq!(
            body(day, &Entry::Set(0.0)).unwrap(),
            json!({ "set_amount": 0.0, "date": day })
        );
        assert!(body(day, &Entry::Add(0.0)).is_err());
        assert!(body(day, &Entry::Set(f64::NAN)).is_err());
        assert!(body("tomorrow", &Entry::Done).is_err());
    }
}
