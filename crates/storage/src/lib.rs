use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use opentodo_core::sync::Clock;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

const SCHEMA_VERSION: i64 = 1;
const MAX_TITLE_BYTES: usize = 64 * 1024;
const INBOX_PAGE_SIZE: i64 = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxTask {
    pub id: String,
    pub title: String,
    pub priority: i64,
    pub created_at: i64,
    pub position: f64,
    pub pending_sync: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Operation<'a> {
    id: String,
    entity: &'static str,
    #[serde(rename = "entityId")]
    entity_id: &'a str,
    field: &'a str,
    value: &'a Value,
    ts: i64,
    device: &'a str,
}

pub struct LocalStore {
    connection: Connection,
}

impl LocalStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let connection = Connection::open(path).map_err(|_| "Could not open local task storage")?;
        connection
            .busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|_| "Could not configure local task storage")?;
        let mut store = Self { connection };
        store.migrate()?;
        Ok(store)
    }

    pub fn create_inbox_task(
        &mut self,
        server_origin: &str,
        user_id: &str,
        title: &str,
    ) -> Result<InboxTask, String> {
        let title = title.trim();
        if title.is_empty() {
            return Err("Enter a task title".into());
        }
        if title.len() > MAX_TITLE_BYTES {
            return Err("The task title is too long".into());
        }
        if server_origin.is_empty() || user_id.is_empty() {
            return Err("A verified account is required to save tasks".into());
        }

        let tx = self.connection.transaction().map_err(storage_error)?;
        ensure_sync_state(&tx, server_origin, user_id)?;
        let device = installation_device_id(&tx)?;
        let (last, offset) = tx
            .query_row(
                "SELECT clock_last, clock_offset FROM sync_state WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .map_err(storage_error)?;
        let now = unix_time_millis()?;
        let mut clock = Clock::new(last, offset);
        let timestamp = clock
            .tick(now)
            .map_err(|_| "The local clock could not advance")?;
        let position = next_position(&tx, server_origin, user_id, now)?;
        let task_id = Uuid::new_v4().to_string();

        let fields = task_fields(title, now, position);
        let clocks = fields
            .keys()
            .map(|field| (field.clone(), json!({ "ts": timestamp, "device": device })))
            .collect::<Map<String, Value>>();

        tx.execute(
            "INSERT INTO entities (server_origin, user_id, entity_type, entity_id, fields_json, clocks_json) VALUES (?1, ?2, 'task', ?3, ?4, ?5)",
            params![
                server_origin,
                user_id,
                task_id,
                serde_json::to_string(&fields).map_err(|_| "Could not encode the task")?,
                serde_json::to_string(&clocks).map_err(|_| "Could not encode task ordering metadata")?,
            ],
        )
        .map_err(storage_error)?;

        for (field, value) in &fields {
            let operation = Operation {
                id: Uuid::new_v4().to_string(),
                entity: "task",
                entity_id: &task_id,
                field,
                value,
                ts: timestamp,
                device: &device,
            };
            tx.execute(
                "INSERT INTO outbox (op_id, server_origin, user_id, entity_type, entity_id, field, value_json, ts, device, state) VALUES (?1, ?2, ?3, 'task', ?4, ?5, ?6, ?7, ?8, 'pending')",
                params![
                    operation.id,
                    server_origin,
                    user_id,
                    task_id,
                    field,
                    serde_json::to_string(value).map_err(|_| "Could not encode the pending task change")?,
                    timestamp,
                    device,
                ],
            )
            .map_err(storage_error)?;
        }

        tx.execute(
            "UPDATE sync_state SET clock_last = ?3 WHERE server_origin = ?1 AND user_id = ?2",
            params![server_origin, user_id, clock.last()],
        )
        .map_err(storage_error)?;
        tx.commit().map_err(storage_error)?;

        Ok(InboxTask {
            id: task_id,
            title: title.to_owned(),
            priority: 4,
            created_at: now,
            position,
            pending_sync: true,
        })
    }

    pub fn list_inbox_tasks(
        &self,
        server_origin: &str,
        user_id: &str,
    ) -> Result<Vec<InboxTask>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT e.entity_id, json_extract(e.fields_json, '$.title'), COALESCE(json_extract(e.fields_json, '$.priority'), 4), COALESCE(json_extract(e.fields_json, '$.created_at'), 0), CAST(json_extract(e.fields_json, '$.position') AS REAL), EXISTS(SELECT 1 FROM outbox o WHERE o.server_origin = e.server_origin AND o.user_id = e.user_id AND o.entity_type = e.entity_type AND o.entity_id = e.entity_id AND o.state = 'pending') FROM entities e WHERE e.server_origin = ?1 AND e.user_id = ?2 AND e.entity_type = 'task' AND json_extract(e.fields_json, '$.project_id') IS NULL AND json_extract(e.fields_json, '$.parent_id') IS NULL AND json_extract(e.fields_json, '$.completed_at') IS NULL AND json_extract(e.fields_json, '$.deleted_at') IS NULL ORDER BY CAST(json_extract(e.fields_json, '$.position') AS REAL), e.entity_id LIMIT ?3",
            )
            .map_err(storage_error)?;
        let rows = statement
            .query_map(params![server_origin, user_id, INBOX_PAGE_SIZE], |row| {
                Ok(InboxTask {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    priority: row.get(2)?,
                    created_at: row.get(3)?,
                    position: row.get(4)?,
                    pending_sync: row.get(5)?,
                })
            })
            .map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    fn migrate(&mut self) -> Result<(), String> {
        let version: i64 = self
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(storage_error)?;
        if version > SCHEMA_VERSION {
            return Err("Local task storage was created by a newer application version".into());
        }
        if version == SCHEMA_VERSION {
            return Ok(());
        }

        let tx = self.connection.transaction().map_err(storage_error)?;
        tx.execute_batch(
            "CREATE TABLE local_metadata (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
             CREATE TABLE sync_state (
                 server_origin TEXT NOT NULL,
                 user_id TEXT NOT NULL,
                 cursor INTEGER NOT NULL DEFAULT 0,
                 generation TEXT,
                 clock_last INTEGER NOT NULL DEFAULT 0,
                 clock_offset INTEGER NOT NULL DEFAULT 0,
                 PRIMARY KEY (server_origin, user_id)
             );
             CREATE TABLE entities (
                 server_origin TEXT NOT NULL,
                 user_id TEXT NOT NULL,
                 entity_type TEXT NOT NULL,
                 entity_id TEXT NOT NULL,
                 fields_json TEXT NOT NULL,
                 clocks_json TEXT NOT NULL,
                 PRIMARY KEY (server_origin, user_id, entity_type, entity_id)
             );
             CREATE TABLE outbox (
                 op_id TEXT PRIMARY KEY NOT NULL,
                 server_origin TEXT NOT NULL,
                 user_id TEXT NOT NULL,
                 entity_type TEXT NOT NULL,
                 entity_id TEXT NOT NULL,
                 field TEXT NOT NULL,
                 value_json TEXT NOT NULL,
                 ts INTEGER NOT NULL,
                 device TEXT NOT NULL,
                 state TEXT NOT NULL DEFAULT 'pending'
             );
             CREATE INDEX outbox_account_pending ON outbox (server_origin, user_id, state, ts, op_id);
             PRAGMA user_version = 1;",
        )
        .map_err(storage_error)?;
        tx.commit().map_err(storage_error)
    }
}

fn task_fields(title: &str, timestamp: i64, position: f64) -> Map<String, Value> {
    let mut fields = Map::new();
    fields.insert("title".into(), json!(title));
    fields.insert("description".into(), json!(""));
    fields.insert("project_id".into(), Value::Null);
    fields.insert("parent_id".into(), Value::Null);
    fields.insert("priority".into(), json!(4));
    fields.insert("due".into(), Value::Null);
    fields.insert("labels".into(), json!([]));
    fields.insert("position".into(), json!(position));
    fields.insert("created_at".into(), json!(timestamp));
    fields.insert("completed_at".into(), Value::Null);
    fields.insert("deleted_at".into(), Value::Null);
    fields.insert("estimate_minutes".into(), Value::Null);
    fields.insert("workspace_id".into(), Value::Null);
    fields
}

fn next_position(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    now: i64,
) -> Result<f64, String> {
    let last: Option<f64> = tx
        .query_row(
            "SELECT MAX(CAST(json_extract(fields_json, '$.position') AS REAL)) FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND json_extract(fields_json, '$.deleted_at') IS NULL",
            params![server_origin, user_id],
            |row| row.get(0),
        )
        .map_err(storage_error)?;
    Ok(last
        .filter(|value| *value >= now as f64)
        .map_or(now as f64, |value| value + 1.0))
}

fn ensure_sync_state(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
) -> Result<(), String> {
    tx.execute(
        "INSERT OR IGNORE INTO sync_state (server_origin, user_id) VALUES (?1, ?2)",
        params![server_origin, user_id],
    )
    .map_err(storage_error)?;
    Ok(())
}

fn installation_device_id(tx: &Transaction<'_>) -> Result<String, String> {
    if let Some(device) = tx
        .query_row(
            "SELECT value FROM local_metadata WHERE key = 'device_id'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(storage_error)?
    {
        return Ok(device);
    }
    let device = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO local_metadata (key, value) VALUES ('device_id', ?1)",
        params![device],
    )
    .map_err(storage_error)?;
    Ok(device)
}

fn unix_time_millis() -> Result<i64, String> {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "The system clock is before the Unix epoch")?;
    i64::try_from(elapsed.as_millis()).map_err(|_| "The system clock value is out of range".into())
}

fn storage_error<E>(_error: E) -> String {
    "Could not access local task storage".into()
}
