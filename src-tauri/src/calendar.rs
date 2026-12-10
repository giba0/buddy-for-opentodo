//! The Day, Week, Month, Quarter, and Plan calendar of the Planner: this user's dated tasks, the
//! read-only events of their other calendars, and the coming dates of repeating
//! tasks as the server computes them. Read on demand and never stored.

use std::collections::HashMap;

use chrono::{
    DateTime, Duration, Local, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike,
};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    opentodo_api::{self, CaptureSuggestions},
    planner::{self, Row},
};

/// Six weeks, the longest Month.
/// A calendar quarter is the longest range shown.
const MAX_RANGE_DAYS: i64 = 92;
const MAX_TASKS: usize = 1500;
const MAX_EVENTS: usize = 3000;
/// The server refuses event requests longer than 92 days, and each is padded.
const EVENT_WINDOW_DAYS: i64 = 60;
/// The server lists a bounded number of coming dates per request; a long range
/// of a frequent series takes a few.
const MAX_PAGES: usize = 4;
/// Each repeating task costs one request.
const MAX_SERIES: usize = 40;
const SERIES_AT_ONCE: usize = 8;
const MAX_TEXT_CHARS: usize = 300;
/// A block without a length of its own, as in OpenTodo.
const DEFAULT_MINUTES: i64 = 30;
const DAY_MINUTES: u32 = 24 * 60;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Range {
    from: NaiveDate,
    to: NaiveDate,
}

impl Range {
    pub fn parse(from: &str, to: &str) -> Result<Self, String> {
        let range = parse_date(from)
            .zip(parse_date(to))
            .map(|(from, to)| Self { from, to });
        range
            .filter(|range| (0..MAX_RANGE_DAYS).contains(&(range.to - range.from).num_days()))
            .ok_or_else(|| "The calendar range is invalid.".into())
    }

    fn contains(&self, day: NaiveDate) -> bool {
        (self.from..=self.to).contains(&day)
    }

    /// The range in consecutive parts short enough for one event request.
    fn event_windows(&self) -> Vec<Self> {
        let mut found = Vec::new();
        let mut from = self.from;
        while from <= self.to {
            let to = self.to.min(from + Duration::days(EVENT_WINDOW_DAYS - 1));
            found.push(Self { from, to });
            from = to + Duration::days(1);
        }
        found
    }
}

/// A task on a day of the range, at its local time when it has one.
#[derive(Debug, Serialize)]
pub struct Entry {
    #[serde(flatten)]
    row: Row,
    day: String,
    /// Minutes after local midnight.
    start: Option<u32>,
    /// The date as the series or task writes it, which may differ from `day`
    /// for one kept in another zone. Actions on one date name it.
    occurrence: Option<String>,
    /// The first local day of a task over several days; `day` is its last.
    first: Option<String>,
    /// Its start date as written, which a move checks and shifts.
    starts: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    key: String,
    day: String,
    /// Absent for an event that fills the day.
    start: Option<u32>,
    end: Option<u32>,
    title: String,
    location: Option<String>,
    calendar_id: String,
    free: bool,
    /// The whole event in local time, for its details.
    begins: String,
    ends: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Feed {
    id: String,
    name: String,
    color: Option<String>,
}

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum EventsState {
    #[default]
    Ready,
    /// The server offers no calendar feeds.
    Off,
    Failed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Calendar {
    from: String,
    to: String,
    tasks: Vec<Entry>,
    events: Vec<Event>,
    repeats: Vec<Entry>,
    /// Open tasks on the day they must be finished by.
    deadlines: Vec<Entry>,
    calendars: Vec<Feed>,
    events_state: EventsState,
    /// Some coming dates of repeating tasks could not be listed.
    repeats_partial: bool,
    /// Tasks or events left out to keep the list bounded.
    truncated: bool,
}

impl Calendar {
    pub fn task_ids(&self) -> impl Iterator<Item = String> + '_ {
        self.tasks
            .iter()
            .chain(&self.repeats)
            .chain(&self.deadlines)
            .map(|entry| entry.row.id.clone())
    }
}

fn parse_date(value: &str) -> Option<NaiveDate> {
    (value.len() == 10)
        .then(|| NaiveDate::parse_from_str(value, "%Y-%m-%d").ok())
        .flatten()
}

fn parse_time(value: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(value.get(..5)?, "%H:%M").ok()
}

/// The day before a `YYYY-MM-DD` date.
pub fn day_before(date: &str) -> Option<String> {
    parse_date(date)?
        .checked_sub_signed(Duration::days(1))
        .map(date_text)
}

/// Whether `a` is a later calendar day than `b`, both `YYYY-MM-DD`.
pub fn is_after(a: &str, b: &str) -> bool {
    matches!((parse_date(a), parse_date(b)), (Some(a), Some(b)) if a > b)
}

fn date_text(day: NaiveDate) -> String {
    day.format("%Y-%m-%d").to_string()
}

/// The first instant a local time stands for; a time skipped by a clock change
/// counts as the hour after it.
fn instant<Z: TimeZone>(zone: &Z, local: NaiveDateTime) -> Option<DateTime<Z>> {
    match zone.from_local_datetime(&local) {
        LocalResult::Single(at) | LocalResult::Ambiguous(at, _) => Some(at),
        LocalResult::None => zone
            .from_local_datetime(&(local + Duration::hours(1)))
            .earliest(),
    }
}

/// A date and time written for `tz` (floating without one) as they read in `target`.
fn shown_in<Z: TimeZone>(local: NaiveDateTime, tz: Option<&str>, target: &Z) -> NaiveDateTime {
    tz.and_then(|name| name.parse::<Tz>().ok())
        .and_then(|zone| instant(&zone, local))
        .map_or(local, |at| at.with_timezone(target).naive_local())
}

/// The day and time of a `{date, time?, tz?}` value as read in `target`.
fn moment<Z: TimeZone>(value: &Value, target: &Z) -> Option<(NaiveDate, Option<NaiveTime>)> {
    let text = |key: &str| value.get(key).and_then(Value::as_str);
    let date = parse_date(text("date")?)?;
    match text("time").and_then(parse_time) {
        Some(time) => {
            let shown = shown_in(date.and_time(time), text("tz"), target);
            Some((shown.date(), Some(shown.time())))
        }
        None => Some((date, None)),
    }
}

fn written_date(value: &Value) -> Option<String> {
    parse_date(value.get("date")?.as_str()?).map(date_text)
}

fn minutes(time: NaiveTime) -> u32 {
    time.hour() * 60 + time.minute()
}

/// The `due` to write when a task is placed on a local day and time. A task kept
/// in a time zone stays in it, and one without a time loses its zone.
pub fn due_for<Z: TimeZone>(
    current: Option<&Value>,
    date: &str,
    time: Option<&str>,
    local: &Z,
) -> Result<Value, String> {
    let day = parse_date(date).ok_or("That is not a valid date.")?;
    let mut due = current
        .filter(|due| due.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    let had_time = due.get("time").is_some_and(Value::is_string);
    let zone = due
        .get("tz")
        .and_then(Value::as_str)
        .filter(|_| had_time)
        .and_then(|name| name.parse::<Tz>().ok());
    let fields = due.as_object_mut().ok_or("The date is invalid.")?;
    let Some(time) = time else {
        fields.remove("time");
        fields.remove("tz");
        fields.insert("date".into(), json!(date_text(day)));
        return Ok(due);
    };
    let time = (time.len() == 5)
        .then(|| parse_time(time))
        .flatten()
        .ok_or("The time is invalid.")?;
    let mut written = day.and_time(time);
    match zone {
        Some(zone) => {
            if let Some(at) = instant(local, written) {
                written = at.with_timezone(&zone).naive_local();
            }
        }
        None if !had_time => {
            fields.remove("tz");
        }
        None => {}
    }
    fields.insert("date".into(), json!(date_text(written.date())));
    fields.insert("time".into(), json!(written.format("%H:%M").to_string()));
    Ok(due)
}

/// The first and last day, as written, of a task drawn over several days.
pub fn written_span(task: &Value) -> Option<(NaiveDate, NaiveDate)> {
    (task.get("span") == Some(&Value::Bool(true))).then_some(())?;
    let start = parse_date(task.get("start")?.as_str()?)?;
    let due = parse_date(task.get("due")?.get("date")?.as_str()?)?;
    (start <= due).then_some((start, due))
}

/// The start of a task over several days as shown, and the days it is to take
/// before its last one. Without `from`, a task of one day becomes a range;
/// without `days`, a range goes back to one day.
#[derive(Clone, Debug, Deserialize)]
pub struct Span {
    pub from: Option<String>,
    pub days: Option<i64>,
}

/// The longest range written from here, in days before the last.
const MAX_SPAN_DAYS: i64 = 366;

/// An estimate as shown, and what it becomes; `None` is no estimate.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Length {
    pub from: Option<u64>,
    pub to: Option<u64>,
}

/// The longest estimate the server accepts, in minutes.
const MAX_ESTIMATE: u64 = 10_080;

/// The fields that place a task (`date`, with or without `time`), change its
/// length, or both. A series keeps its dates here: one date is changed alone.
pub fn placement_fields<Z: TimeZone>(
    task: &Value,
    date: Option<&str>,
    time: Option<&str>,
    length: Option<Length>,
    span: Option<&Span>,
    local: &Z,
) -> Result<Value, String> {
    let text = |key: &str| task.get(key).and_then(Value::as_str);
    // Moving only the last day of a range could put it before the first.
    let ranged = span.is_some_and(|span| span.from.is_some());
    if written_span(task).is_some() != ranged && date.is_some() {
        return Err("This task’s days have changed. Refresh and try again.".into());
    }
    let series =
        text("recurrence").is_some_and(|rule| !rule.is_empty()) && text("series_id").is_none();
    let mut fields = serde_json::Map::new();
    if let Some(date) = date {
        if series {
            return Err("Change one date of a repeating task, or the series in OpenTodo.".into());
        }
        let due = due_for(task.get("due"), date, time, local)?;
        if let Some(span) = span {
            // A start date set in OpenTodo is never overwritten.
            if span.from.is_none() && text("start").is_some_and(|start| !start.is_empty()) {
                return Err(
                    "This task has a start date in OpenTodo. Change its days there.".into(),
                );
            }
            match span.days {
                Some(days) => {
                    let last = due.get("date").and_then(Value::as_str).and_then(parse_date);
                    let shortest = i64::from(span.from.is_none());
                    let start = last
                        .filter(|_| (shortest..=MAX_SPAN_DAYS).contains(&days))
                        .and_then(|last| last.checked_sub_signed(Duration::days(days)))
                        .ok_or("The days are invalid.")?;
                    fields.insert("start".into(), json!(date_text(start)));
                    if span.from.is_none() {
                        fields.insert("span".into(), json!(true));
                    }
                }
                None if span.from.is_some() => {
                    fields.insert("start".into(), Value::Null);
                    fields.insert("span".into(), json!(false));
                }
                None => return Err("The days are invalid.".into()),
            }
        }
        fields.insert("due".into(), due);
    }
    if let Some(length) = length {
        if length
            .to
            .is_some_and(|to| !(1..=MAX_ESTIMATE).contains(&to))
        {
            return Err("The length is invalid.".into());
        }
        fields.insert("estimate_minutes".into(), json!(length.to));
    }
    if fields.is_empty() {
        return Err("There is nothing to change.".into());
    }
    Ok(Value::Object(fields))
}

fn list<'a>(response: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    response
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

/// This user's tasks whose do date falls in the range, completed ones included.
fn entries<Z: TimeZone>(
    tasks: &Value,
    user_id: &str,
    range: Range,
    suggestions: &CaptureSuggestions,
    local: &Z,
) -> Vec<Entry> {
    let mut found: Vec<Entry> = list(tasks, "tasks")
        .filter(|task| planner::is_mine(task, user_id))
        .filter_map(|task| {
            let (day, time) = moment(task.get("due")?, local)?;
            // A zone that moves the last day moves the first one with it.
            let span = written_span(task).map(|(start, due)| (start, day - (due - start)));
            let first = span.map_or(day, |(_, first)| first);
            (first <= range.to && day >= range.from).then_some(())?;
            Some(Entry {
                row: planner::row(task, suggestions)?,
                day: date_text(day),
                start: time.map(minutes),
                occurrence: written_date(task.get("due")?),
                first: span.map(|(_, first)| date_text(first)),
                starts: span.map(|(start, _)| date_text(start)),
            })
        })
        .collect();
    found.sort_by(|a, b| (&a.day, a.start, &a.row.id).cmp(&(&b.day, b.start, &b.row.id)));
    found
}

/// This user's open tasks whose deadline falls in the range. A deadline is a
/// bare date, so no time zone moves it.
fn deadlines(
    tasks: &Value,
    user_id: &str,
    range: Range,
    suggestions: &CaptureSuggestions,
) -> Vec<Entry> {
    let mut found: Vec<Entry> = list(tasks, "tasks")
        .filter(|task| planner::is_mine(task, user_id))
        .filter_map(|task| {
            let day = parse_date(task.get("deadline")?.as_str()?)?;
            range.contains(day).then_some(())?;
            let row = planner::row(task, suggestions).filter(|row| !row.completed)?;
            Some(Entry {
                row,
                day: date_text(day),
                start: None,
                occurrence: None,
                first: None,
                starts: None,
            })
        })
        .collect();
    found.sort_by(|a, b| (&a.day, &a.row.id).cmp(&(&b.day, &b.row.id)));
    found
}

fn bounded(value: Option<&Value>) -> Option<String> {
    let text = value?.as_str()?.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_TEXT_CHARS).collect())
}

fn feeds(response: &Value) -> Vec<Feed> {
    list(response, "subscriptions")
        .filter(|feed| feed.get("enabled") != Some(&Value::Bool(false)))
        .filter_map(|feed| {
            Some(Feed {
                id: bounded(feed.get("id"))?,
                name: bounded(feed.get("name")).unwrap_or_else(|| "Calendar".into()),
                color: bounded(feed.get("color")).filter(|color| {
                    color.len() == 7
                        && color.starts_with('#')
                        && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
                }),
            })
        })
        .take(64)
        .collect()
}

/// One piece for each day of the range an event covers. All-day ends are exclusive.
fn pieces<Z: TimeZone>(event: &Value, index: usize, range: Range, local: &Z) -> Option<Vec<Event>> {
    let (first_day, first_time) = moment(event.get("start")?, local)?;
    let (end_day, end_time) = event
        .get("end")
        .and_then(|end| moment(end, local))
        .unwrap_or((first_day, None));
    let all_day = event.get("allDay") == Some(&Value::Bool(true)) || first_time.is_none();
    let (begins, ends, last_day, times) = if all_day {
        let last = end_day.pred_opt()?.max(first_day);
        (date_text(first_day), date_text(last), last, None)
    } else {
        let start = first_day.and_time(first_time?);
        let given = end_time.map(|time| end_day.and_time(time));
        let end = given
            .filter(|end| *end > start)
            .unwrap_or_else(|| start + Duration::minutes(DEFAULT_MINUTES));
        // Ending at midnight does not reach into the next day.
        let last = (end - Duration::minutes(1)).date();
        let text = |at: NaiveDateTime| at.format("%Y-%m-%d %H:%M").to_string();
        (text(start), text(end), last, Some((start, end)))
    };
    let title = bounded(event.get("summary")).unwrap_or_else(|| "Busy".into());
    let location = bounded(event.get("location"));
    let calendar_id = bounded(event.get("subscriptionId"))?;
    let free = event.get("free") == Some(&Value::Bool(true));
    let mut day = first_day.max(range.from);
    let mut found = Vec::new();
    while day <= last_day.min(range.to) {
        let (mut start, mut end) = (None, None);
        if let Some((from, until)) = times {
            let low = if from.date() == day {
                minutes(from.time())
            } else {
                0
            };
            let high = if until.date() == day {
                minutes(until.time())
            } else {
                DAY_MINUTES
            };
            // A day covered from end to end reads as an all-day event.
            if (low, high) != (0, DAY_MINUTES) {
                (start, end) = (Some(low), Some(high));
            }
        }
        found.push(Event {
            key: format!("e{index}-{}", date_text(day)),
            day: date_text(day),
            start,
            end,
            title: title.clone(),
            location: location.clone(),
            calendar_id: calendar_id.clone(),
            free,
            begins: begins.clone(),
            ends: ends.clone(),
        });
        day = day.succ_opt()?;
    }
    Some(found)
}

fn events<Z: TimeZone>(response: &Value, range: Range, local: &Z) -> (Vec<Feed>, Vec<Event>) {
    let feeds = feeds(response);
    let mut found: Vec<Event> = list(response, "events")
        .enumerate()
        .filter_map(|(index, event)| pieces(event, index, range, local))
        .flatten()
        .filter(|event| feeds.iter().any(|feed| feed.id == event.calendar_id))
        .collect();
    found.sort_by(|a, b| {
        (&a.day, a.start, a.end, &a.title).cmp(&(&b.day, b.start, b.end, &b.title))
    });
    (feeds, found)
}

/// Open repeating tasks that may have coming dates inside the range, nearest first.
fn series(
    tasks: &Value,
    user_id: &str,
    range: Range,
    today: NaiveDate,
    suggestions: &CaptureSuggestions,
) -> Vec<Row> {
    if range.to < today {
        return Vec::new();
    }
    let mut found: Vec<(NaiveDate, Row)> = list(tasks, "tasks")
        .filter(|task| planner::is_mine(task, user_id))
        .filter_map(|task| {
            let day = parse_date(task.get("due")?.get("date")?.as_str()?)?;
            let row = planner::row(task, suggestions)?;
            // A zone can move a date by a day.
            (row.recurring && !row.completed && day <= range.to + Duration::days(1))
                .then_some((day, row))
        })
        .collect();
    found.sort_by(|a, b| (a.0, &a.1.id).cmp(&(b.0, &b.1.id)));
    found.into_iter().map(|(_, row)| row).collect()
}

/// The dates the server projects for a series. Dates with a record of their own
/// are tasks already, and the current one is the series itself.
fn projected<Z: TimeZone>(
    response: &Value,
    row: &Row,
    range: Range,
    today: NaiveDate,
    local: &Z,
) -> Vec<Entry> {
    list(response, "occurrences")
        .filter(|occurrence| occurrence.get("state").and_then(Value::as_str) == Some("projected"))
        .filter_map(|occurrence| {
            let (day, time) = moment(occurrence, local)?;
            (range.contains(day) && day >= today).then(|| Entry {
                row: row.clone(),
                day: date_text(day),
                start: time.map(minutes),
                occurrence: written_date(occurrence),
                // The list of coming dates carries no start.
                first: None,
                starts: None,
            })
        })
        .take(MAX_RANGE_DAYS as usize)
        .collect()
}

/// Where to go on reading when the server could not list every date up to `to`.
fn next_page(response: &Value, to: NaiveDate) -> Option<NaiveDate> {
    if response.get("capped") != Some(&Value::Bool(true)) {
        return None;
    }
    list(response, "occurrences")
        .filter_map(|occurrence| parse_date(occurrence.get("date")?.as_str()?))
        .max()
        .and_then(|last| last.succ_opt())
        .filter(|next| *next <= to)
}

/// The occurrences of one series from `from` to `to`, and whether some are missing.
async fn read_series(
    server_origin: &str,
    token: &str,
    task_id: &str,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<(Vec<Value>, bool), String> {
    let mut found = Vec::new();
    let mut start = from;
    for _ in 0..MAX_PAGES {
        let response = opentodo_api::list_occurrences(
            server_origin,
            token,
            task_id,
            &date_text(start),
            &date_text(to),
        )
        .await?;
        let next = next_page(&response, to);
        found.push(response);
        match next {
            // A page that would not advance cannot be read past.
            Some(next) if next <= start => break,
            Some(next) => start = next,
            None => return Ok((found, false)),
        }
    }
    Ok((found, true))
}

async fn read_repeats(
    server_origin: &str,
    token: &str,
    series: Vec<Row>,
    range: Range,
    today: NaiveDate,
) -> (Vec<Entry>, bool) {
    let mut partial = series.len() > MAX_SERIES;
    let series: Vec<Row> = series.into_iter().take(MAX_SERIES).collect();
    // A day either side, for series kept in another zone.
    let from = range.from.max(today) - Duration::days(1);
    let to = range.to + Duration::days(1);
    let mut found = Vec::new();
    for group in series.chunks(SERIES_AT_ONCE) {
        let requests: Vec<_> = group
            .iter()
            .map(|row| {
                let (origin, token, id) =
                    (server_origin.to_owned(), token.to_owned(), row.id.clone());
                tauri::async_runtime::spawn(async move {
                    read_series(&origin, &token, &id, from, to).await
                })
            })
            .collect();
        for (row, request) in group.iter().zip(requests) {
            match request.await {
                Ok(Ok((pages, missing))) => {
                    partial |= missing;
                    for page in &pages {
                        found.extend(projected(page, row, range, today, &Local));
                    }
                }
                _ => partial = true,
            }
        }
    }
    found.sort_by(|a, b| (&a.day, a.start, &a.row.id).cmp(&(&b.day, b.start, &b.row.id)));
    (found, partial)
}

/// Events of the range, each part clipped to its own days so none repeats.
/// `None` when the server has no calendar feeds.
async fn read_events(
    server_origin: &str,
    token: &str,
    range: Range,
) -> Result<Option<(Vec<Feed>, Vec<Event>)>, String> {
    let mut calendars = Vec::new();
    let mut found = Vec::new();
    for window in range.event_windows() {
        let before = date_text(window.from - Duration::days(1));
        let after = date_text(window.to + Duration::days(1));
        let Some(response) =
            opentodo_api::list_calendar_events(server_origin, token, &before, &after).await?
        else {
            return Ok(None);
        };
        let (feeds, events) = events(&response, window, &Local);
        calendars = feeds;
        found.extend(events);
    }
    Ok(Some((calendars, found)))
}

/// Builds the calendar around a task list already read. Events and coming dates
/// that cannot be read are reported, never fatal.
/// What is on today at a time, for the sidebar's Now and Next lines.
#[derive(Serialize)]
pub struct Today {
    tasks: Vec<Entry>,
    events: Vec<Event>,
}

const MAX_TODAY: usize = 100;

/// Events that cannot be read are left out; the lines then show tasks only.
pub async fn load_today(
    server_origin: &str,
    token: &str,
    user_id: &str,
    today: NaiveDate,
    tasks: &Value,
    suggestions: &CaptureSuggestions,
) -> Today {
    let range = Range {
        from: today,
        to: today,
    };
    let mut events = match read_events(server_origin, token, range).await {
        Ok(Some((_, events))) => events,
        _ => Vec::new(),
    };
    events.retain(|event| event.start.is_some());
    let mut tasks = entries(tasks, user_id, range, suggestions, &Local);
    tasks.retain(|entry| entry.start.is_some() && entry.first.is_none() && !entry.row.completed);
    events.truncate(MAX_TODAY);
    tasks.truncate(MAX_TODAY);
    Today { tasks, events }
}

pub async fn load(
    server_origin: &str,
    token: &str,
    user_id: &str,
    range: Range,
    today: NaiveDate,
    tasks: &Value,
    suggestions: &CaptureSuggestions,
) -> Calendar {
    let repeating = series(tasks, user_id, range, today, suggestions);
    let (feed_response, (repeats, repeats_partial)) = tokio::join!(
        read_events(server_origin, token, range),
        read_repeats(server_origin, token, repeating, range, today),
    );
    let (events_state, (calendars, mut events)) = match feed_response {
        Ok(Some(found)) => (EventsState::Ready, found),
        Ok(None) => (EventsState::Off, Default::default()),
        Err(_) => (EventsState::Failed, Default::default()),
    };
    let mut deadlines = deadlines(tasks, user_id, range, suggestions);
    let mut tasks = entries(tasks, user_id, range, suggestions, &Local);
    let truncated =
        tasks.len() > MAX_TASKS || events.len() > MAX_EVENTS || deadlines.len() > MAX_TASKS;
    deadlines.truncate(MAX_TASKS);
    tasks.truncate(MAX_TASKS);
    events.truncate(MAX_EVENTS);
    // A moved or edited date is a task of its own; it is not drawn twice.
    let mut taken: HashMap<(&str, &str), ()> = HashMap::new();
    for entry in &tasks {
        taken.insert((&entry.row.id, &entry.day), ());
    }
    let repeats = repeats
        .into_iter()
        .filter(|entry| !taken.contains_key(&(entry.row.id.as_str(), entry.day.as_str())))
        .collect();
    Calendar {
        from: date_text(range.from),
        to: date_text(range.to),
        tasks,
        events,
        repeats,
        deadlines,
        calendars,
        events_state,
        repeats_partial,
        truncated,
    }
}

#[cfg(test)]
mod tests {
    use chrono::{FixedOffset, NaiveDate};
    use serde_json::json;

    use super::{
        deadlines, due_for, entries, events, next_page, placement_fields, projected, series,
        Length, Range, Span,
    };
    use crate::opentodo_api::CaptureSuggestions;

    fn suggestions() -> CaptureSuggestions {
        CaptureSuggestions {
            projects: Vec::new(),
            labels: Vec::new(),
        }
    }

    /// UTC-3 all year, whatever machine runs the tests.
    fn local() -> FixedOffset {
        FixedOffset::west_opt(3 * 3600).unwrap()
    }

    fn week() -> Range {
        Range::parse("2026-11-30", "2026-12-06").unwrap()
    }

    fn day(day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, day).unwrap()
    }

    #[test]
    fn accepts_up_to_a_quarter() {
        assert!(Range::parse("2026-12-04", "2026-12-04").is_ok());
        assert!(Range::parse("2026-10-01", "2026-12-31").is_ok());
        for (from, to) in [
            ("2026-12-04", "2026-12-03"),
            ("2026-10-01", "2027-01-01"),
            ("soon", "2026-12-08"),
        ] {
            assert!(Range::parse(from, to).is_err(), "{from} {to}");
        }
    }

    #[test]
    fn reads_the_events_of_a_long_range_in_parts() {
        let parts = |from, to| -> Vec<(String, String)> {
            Range::parse(from, to)
                .unwrap()
                .event_windows()
                .iter()
                .map(|part| (part.from.to_string(), part.to.to_string()))
                .collect()
        };
        let pair = |from: &str, to: &str| (from.to_owned(), to.to_owned());
        assert_eq!(
            parts("2026-11-30", "2026-12-06"),
            [pair("2026-11-30", "2026-12-06")]
        );
        assert_eq!(
            parts("2026-10-01", "2026-12-31"),
            [
                pair("2026-10-01", "2026-11-29"),
                pair("2026-11-30", "2026-12-31")
            ]
        );
    }

    #[test]
    fn keeps_tasks_over_several_days_that_cross_the_range() {
        let task = |id: &str, start: &str, due: &str, span: bool| json!({ "id": id, "title": id, "start": start, "span": span, "due": { "date": due } });
        let list = json!({ "tasks": [
            task("into", "2026-11-28", "2026-12-01", true),
            task("beyond", "2026-12-05", "2026-12-10", true),
            task("around", "2026-11-01", "2027-01-15", true),
            task("deferred", "2026-12-01", "2026-12-10", false),
            task("past", "2026-11-20", "2026-11-29", true),
        ] });
        let found = entries(&list, "me", week(), &suggestions(), &local());
        let placed: Vec<_> = found
            .iter()
            .map(|entry| {
                (
                    entry.row.id.as_str(),
                    entry.first.as_deref(),
                    entry.day.as_str(),
                )
            })
            .collect();
        assert_eq!(
            placed,
            [
                ("into", Some("2026-11-28"), "2026-12-01"),
                ("beyond", Some("2026-12-05"), "2026-12-10"),
                ("around", Some("2026-11-01"), "2027-01-15"),
            ]
        );
    }

    #[test]
    fn moves_both_ends_of_a_task_over_several_days() {
        let task = json!({ "span": true, "start": "2026-12-01", "due": { "date": "2026-12-03" } });
        let span = |days| Span {
            from: Some("2026-12-01".into()),
            days: Some(days),
        };
        let place = |date, span: Option<&Span>| {
            placement_fields(&task, Some(date), None, None, span, &local())
        };
        assert_eq!(
            place("2026-11-29", Some(&span(2))).unwrap(),
            json!({ "start": "2026-11-27", "due": { "date": "2026-11-29" } })
        );
        assert_eq!(
            place("2026-12-03", Some(&span(0))).unwrap()["start"],
            "2026-12-03"
        );
        assert!(place("2026-11-29", None).is_err());
        assert!(place("2026-11-29", Some(&span(-1))).is_err());
        let plain = json!({ "due": { "date": "2026-12-03" } });
        assert!(placement_fields(
            &plain,
            Some("2026-12-04"),
            None,
            None,
            Some(&span(1)),
            &local()
        )
        .is_err());
    }

    #[test]
    fn makes_a_range_of_one_day_and_takes_it_back() {
        let plain = json!({ "due": { "date": "2026-12-03" } });
        let make = |task: &serde_json::Value, days| {
            let span = Span {
                from: None,
                days: Some(days),
            };
            placement_fields(task, Some("2026-12-05"), None, None, Some(&span), &local())
        };
        assert_eq!(
            make(&plain, 2).unwrap(),
            json!({ "span": true, "start": "2026-12-03", "due": { "date": "2026-12-05" } })
        );
        assert!(make(&plain, 0).is_err());
        for start in ["2026-12-01", "someday"] {
            let started = json!({ "start": start, "due": { "date": "2026-12-03" } });
            assert!(make(&started, 2).is_err());
        }
        let range = json!({ "span": true, "start": "2026-12-03", "due": { "date": "2026-12-05" } });
        let back = Span {
            from: Some("2026-12-03".into()),
            days: None,
        };
        assert_eq!(
            placement_fields(
                &range,
                Some("2026-12-03"),
                None,
                None,
                Some(&back),
                &local()
            )
            .unwrap(),
            json!({ "span": false, "start": null, "due": { "date": "2026-12-03" } })
        );
    }

    #[test]
    fn lists_open_deadlines_of_the_range() {
        let list = json!({ "tasks": [
            { "id": "due", "title": "due", "deadline": "2026-12-02" },
            { "id": "done", "title": "done", "deadline": "2026-12-02", "completed_at": 1 },
            { "id": "later", "title": "later", "deadline": "2026-12-20" },
            { "id": "theirs", "title": "theirs", "deadline": "2026-12-02", "assignee_id": "them" },
        ] });
        let found = deadlines(&list, "me", week(), &suggestions());
        let ids: Vec<_> = found
            .iter()
            .map(|entry| (entry.row.id.as_str(), entry.day.as_str()))
            .collect();
        assert_eq!(ids, [("due", "2026-12-02")]);
    }

    #[test]
    fn places_tasks_by_their_local_do_date() {
        let list = json!({ "tasks": [
            { "id": "zoned", "title": "Call", "due": { "date": "2026-12-05", "time": "01:00", "tz": "Europe/Zurich" } },
            { "id": "floating", "title": "Run", "due": { "date": "2026-12-04", "time": "07:30" } },
            { "id": "dated", "title": "Pay", "due": { "date": "2026-12-04" }, "completed_at": 5 },
            { "id": "deadline", "title": "Only a deadline", "deadline": "2026-12-04" },
            { "id": "later", "title": "Later", "due": { "date": "2026-12-20" } },
            { "id": "theirs", "title": "Theirs", "assignee_id": "other", "due": { "date": "2026-12-04" } },
            { "id": "skipped", "title": "Skipped", "skipped": true, "due": { "date": "2026-12-04" } },
        ] });
        let found = entries(&list, "me", week(), &suggestions(), &local());
        let placed: Vec<_> = found
            .iter()
            .map(|entry| (entry.row.id.as_str(), entry.day.as_str(), entry.start))
            .collect();
        assert_eq!(
            placed,
            [
                ("dated", "2026-12-04", None),
                ("floating", "2026-12-04", Some(450)),
                ("zoned", "2026-12-04", Some(21 * 60)),
            ]
        );
    }

    #[test]
    fn splits_events_into_days() {
        let response = json!({
            "subscriptions": [
                { "id": "a", "name": "Family", "color": "#ea580c", "enabled": true },
                { "id": "off", "name": "Off", "color": "red", "enabled": false },
            ],
            "events": [
                { "subscriptionId": "a", "summary": "Visit", "allDay": true,
                  "start": { "date": "2026-12-05" }, "end": { "date": "2026-12-07" } },
                { "subscriptionId": "a", "summary": "Night", "free": true,
                  "start": { "date": "2026-12-01", "time": "23:00" }, "end": { "date": "2026-12-02", "time": "01:00" } },
                { "subscriptionId": "a", "summary": "Abroad",
                  "start": { "date": "2026-12-03", "time": "12:00", "tz": "UTC" }, "end": { "date": "2026-12-03", "time": "13:00", "tz": "UTC" } },
                { "subscriptionId": "off", "summary": "Hidden", "start": { "date": "2026-12-03" }, "end": { "date": "2026-12-04" } },
            ],
        });
        let (feeds, found) = events(&response, week(), &local());
        assert_eq!(feeds.len(), 1);
        let placed: Vec<_> = found
            .iter()
            .map(|event| {
                (
                    event.title.as_str(),
                    event.day.as_str(),
                    event.start,
                    event.end,
                )
            })
            .collect();
        assert_eq!(
            placed,
            [
                ("Night", "2026-12-01", Some(1380), Some(1440)),
                ("Night", "2026-12-02", Some(0), Some(60)),
                ("Abroad", "2026-12-03", Some(540), Some(600)),
                ("Visit", "2026-12-05", None, None),
                ("Visit", "2026-12-06", None, None),
            ]
        );
        assert_eq!(found[3].ends, "2026-12-06");
    }

    #[test]
    fn draws_only_projected_dates_from_today() {
        let list = json!({ "tasks": [
            { "id": "s", "title": "Study", "recurrence": "every day", "due": { "date": "2026-12-04", "time": "18:00" } },
            { "id": "far", "title": "Far", "recurrence": "every day", "due": { "date": "2026-12-20" } },
            { "id": "once", "title": "Once", "due": { "date": "2026-12-04" } },
        ] });
        let found = series(&list, "me", week(), day(4), &suggestions());
        assert_eq!(found.len(), 1);
        assert!(series(&list, "me", week(), day(10), &suggestions()).is_empty());
        let response = json!({ "occurrences": [
            { "date": "2026-12-04", "time": "18:00", "state": "current" },
            { "date": "2026-12-05", "time": "18:00", "state": "projected" },
            { "date": "2026-12-06", "state": "skipped" },
            { "date": "2026-12-09", "state": "projected" },
        ] });
        let coming = projected(&response, &found[0], week(), day(4), &local());
        assert_eq!(coming.len(), 1);
        assert_eq!(
            (coming[0].day.as_str(), coming[0].start),
            ("2026-12-05", Some(1080))
        );
    }

    #[test]
    fn reads_on_after_a_capped_list() {
        let listed = |capped: bool| json!({ "capped": capped, "occurrences": [{ "date": "2026-12-30" }, { "date": "2026-12-31" }] });
        assert_eq!(next_page(&listed(true), day(31)), None);
        assert_eq!(
            next_page(&listed(true), NaiveDate::from_ymd_opt(2027, 1, 10).unwrap()),
            NaiveDate::from_ymd_opt(2027, 1, 1)
        );
        assert_eq!(
            next_page(
                &listed(false),
                NaiveDate::from_ymd_opt(2027, 1, 10).unwrap()
            ),
            None
        );
    }

    #[test]
    fn keeps_a_zoned_task_in_its_zone() {
        let zoned = json!({ "date": "2026-12-04", "time": "13:00", "tz": "UTC" });
        assert_eq!(
            due_for(Some(&zoned), "2026-12-04", Some("22:30"), &local()).unwrap(),
            json!({ "date": "2026-12-05", "time": "01:30", "tz": "UTC" })
        );
        assert_eq!(
            due_for(Some(&zoned), "2026-12-06", None, &local()).unwrap(),
            json!({ "date": "2026-12-06" })
        );
        let dated = json!({ "date": "2026-12-04", "tz": "UTC" });
        assert_eq!(
            due_for(Some(&dated), "2026-12-04", Some("09:00"), &local()).unwrap(),
            json!({ "date": "2026-12-04", "time": "09:00" })
        );
        assert!(due_for(None, "2026-12-04", Some("25:00"), &local()).is_err());
        assert!(due_for(None, "soon", None, &local()).is_err());
    }

    #[test]
    fn places_and_resizes_without_touching_a_series_dates() {
        let longer = Some(Length {
            from: Some(60),
            to: Some(90),
        });
        let task = json!({ "due": { "date": "2026-12-04", "time": "14:00" } });
        assert_eq!(
            placement_fields(
                &task,
                Some("2026-12-05"),
                Some("15:00"),
                longer,
                None,
                &local()
            )
            .unwrap(),
            json!({ "due": { "date": "2026-12-05", "time": "15:00" }, "estimate_minutes": 90 })
        );
        let series = json!({ "recurrence": "every day", "due": { "date": "2026-12-04" } });
        assert!(placement_fields(&series, Some("2026-12-05"), None, None, None, &local()).is_err());
        assert_eq!(
            placement_fields(&series, None, None, longer, None, &local()).unwrap(),
            json!({ "estimate_minutes": 90 })
        );
        // A date moved alone is a task of its own.
        let record =
            json!({ "recurrence": "every day", "series_id": "s", "due": { "date": "2026-12-04" } });
        assert!(placement_fields(&record, Some("2026-12-05"), None, None, None, &local()).is_ok());
        let cleared = Some(Length {
            from: Some(60),
            to: None,
        });
        assert_eq!(
            placement_fields(&task, None, None, cleared, None, &local()).unwrap(),
            json!({ "estimate_minutes": null })
        );
        let zero = Some(Length {
            from: None,
            to: Some(0),
        });
        assert!(placement_fields(&task, None, None, zero, None, &local()).is_err());
        assert!(placement_fields(&task, None, None, None, None, &local()).is_err());
    }
}
