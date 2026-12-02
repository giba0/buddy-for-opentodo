use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use opentodo_core::sync::Clock;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

const SCHEMA_VERSION: i64 = 2;
const MAX_TITLE_BYTES: usize = 64 * 1024;
const INBOX_PAGE_SIZE: i64 = 200;
const SYNC_BATCH_SIZE: i64 = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxTask {
    pub id: String,
    pub title: String,
    pub description: String,
    pub priority: i64,
    pub created_at: i64,
    pub position: f64,
    pub pending_sync: bool,
    pub has_rich_notes: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOperation {
    pub id: String,
    pub entity: String,
    pub entity_id: String,
    pub field: String,
    pub value: Value,
    pub ts: i64,
    pub device: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seq: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRejection {
    pub id: String,
    pub reason: String,
    #[serde(default)]
    pub server_time: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurgedEntity {
    pub entity: String,
    pub entity_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMembership {
    pub project_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPage {
    #[serde(default)]
    pub applied: i64,
    #[serde(default)]
    pub duplicates: i64,
    #[serde(default)]
    pub ops: Vec<SyncOperation>,
    pub cursor: i64,
    pub has_more: bool,
    pub server_time: i64,
    #[serde(default)]
    pub generation: Option<String>,
    #[serde(default)]
    pub rejected: Vec<SyncRejection>,
    #[serde(default)]
    pub memberships: Option<Vec<ProjectMembership>>,
    #[serde(default)]
    pub workspaces: Option<Value>,
    #[serde(default)]
    pub purged: Vec<PurgedEntity>,
    #[serde(default)]
    pub trash_retention_days: Option<i64>,
    #[serde(default)]
    pub backfill_seq: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSnapshot {
    pub device_id: String,
    pub cursor: i64,
    pub generation: Option<String>,
    pub backfill_ack: i64,
    pub server_time_offset: i64,
    pub pending_count: i64,
    pub blocked_count: i64,
    pub operations: Vec<SyncOperation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncApplyResult {
    pub generation_changed: bool,
    pub pending_count: i64,
    pub blocked_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub state: String,
    pub pending_count: i64,
    pub blocked_count: i64,
    pub cursor: i64,
    pub last_synced_at: Option<i64>,
    pub message: Option<String>,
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
            tx.execute(
                "INSERT INTO outbox (op_id, server_origin, user_id, entity_type, entity_id, field, value_json, ts, device, state) VALUES (?1, ?2, ?3, 'task', ?4, ?5, ?6, ?7, ?8, 'pending')",
                params![
                    Uuid::new_v4().to_string(),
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
            description: String::new(),
            priority: 4,
            created_at: now,
            position,
            pending_sync: true,
            has_rich_notes: false,
        })
    }

    pub fn update_inbox_task(
        &mut self,
        server_origin: &str,
        user_id: &str,
        task_id: &str,
        title: &str,
        description: &str,
    ) -> Result<InboxTask, String> {
        let title = title.trim();
        if title.is_empty() {
            return Err("Enter a task title".into());
        }
        if title.len() > MAX_TITLE_BYTES {
            return Err("The task title is too long".into());
        }
        if description.len() > 1024 * 1024 {
            return Err("The task description is too long".into());
        }
        let tx = self.connection.transaction().map_err(storage_error)?;
        let mut fields = load_task_fields(&tx, server_origin, user_id, task_id, false)?;
        if fields
            .get("notes_doc")
            .and_then(Value::as_str)
            .is_some_and(|notes_doc| !notes_doc.is_empty())
            && fields.get("description") != Some(&json!(description))
        {
            return Err(
                "This task uses rich notes, which are not editable in this desktop build yet"
                    .into(),
            );
        }
        persist_task_fields(
            &tx,
            server_origin,
            user_id,
            task_id,
            &mut fields,
            &[("title", json!(title)), ("description", json!(description))],
        )?;
        let include_completed = fields
            .get("completed_at")
            .is_some_and(|value| !value.is_null());
        tx.commit().map_err(storage_error)?;
        self.get_inbox_task(server_origin, user_id, task_id, include_completed)
    }

    pub fn set_inbox_task_completed(
        &mut self,
        server_origin: &str,
        user_id: &str,
        task_id: &str,
        completed: bool,
    ) -> Result<(), String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        let mut fields = load_task_fields(&tx, server_origin, user_id, task_id, false)?;
        if completed {
            if fields
                .get("recurrence")
                .is_some_and(|value| !value.is_null() && value.as_str() != Some(""))
                || fields
                    .get("series_id")
                    .is_some_and(|value| !value.is_null() && value.as_str() != Some(""))
            {
                return Err(
                    "Recurring task completion is not supported in this desktop build yet".into(),
                );
            }
            let open_children: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND json_extract(fields_json, '$.parent_id') = ?3 AND json_extract(fields_json, '$.deleted_at') IS NULL",
                    params![server_origin, user_id, task_id],
                    |row| row.get(0),
                )
                .map_err(storage_error)?;
            if open_children > 0 {
                return Err("Subtask completion is not supported in this desktop build yet".into());
            }
            let active_entries: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'time_entry' AND json_extract(fields_json, '$.task_id') = ?3 AND json_extract(fields_json, '$.user_id') = ?2 AND json_extract(fields_json, '$.ended_at') IS NULL AND json_extract(fields_json, '$.deleted_at') IS NULL",
                    params![server_origin, user_id, task_id],
                    |row| row.get(0),
                )
                .map_err(storage_error)?;
            if active_entries > 0 {
                return Err("Stop the running time entry before completing this task".into());
            }
        }
        let completed_at = if completed {
            json!(unix_time_millis()?)
        } else {
            Value::Null
        };
        persist_task_fields(
            &tx,
            server_origin,
            user_id,
            task_id,
            &mut fields,
            &[
                ("completed_at", completed_at),
                (
                    "completed_by",
                    if completed {
                        json!(user_id)
                    } else {
                        Value::Null
                    },
                ),
            ],
        )?;
        tx.commit().map_err(storage_error)
    }

    pub fn move_inbox_task_to_trash(
        &mut self,
        server_origin: &str,
        user_id: &str,
        task_id: &str,
    ) -> Result<(), String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        let mut fields = load_task_fields(&tx, server_origin, user_id, task_id, false)?;
        if fields
            .get("recurrence")
            .is_some_and(|value| !value.is_null() && value.as_str() != Some(""))
            || fields
                .get("series_id")
                .is_some_and(|value| !value.is_null() && value.as_str() != Some(""))
        {
            return Err(
                "Recurring task deletion is not supported in this desktop build yet".into(),
            );
        }
        let child_count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND json_extract(fields_json, '$.parent_id') = ?3 AND json_extract(fields_json, '$.deleted_at') IS NULL",
                params![server_origin, user_id, task_id],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        if child_count > 0 {
            return Err("Subtask deletion is not supported in this desktop build yet".into());
        }
        persist_task_fields(
            &tx,
            server_origin,
            user_id,
            task_id,
            &mut fields,
            &[("deleted_at", json!(unix_time_millis()?))],
        )?;
        tx.commit().map_err(storage_error)
    }

    pub fn restore_inbox_task(
        &mut self,
        server_origin: &str,
        user_id: &str,
        task_id: &str,
    ) -> Result<(), String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        let mut fields = load_task_fields(&tx, server_origin, user_id, task_id, true)?;
        persist_task_fields(
            &tx,
            server_origin,
            user_id,
            task_id,
            &mut fields,
            &[("deleted_at", Value::Null)],
        )?;
        tx.commit().map_err(storage_error)
    }

    fn get_inbox_task(
        &self,
        server_origin: &str,
        user_id: &str,
        task_id: &str,
        include_completed: bool,
    ) -> Result<InboxTask, String> {
        self.connection
            .query_row(
                "SELECT e.entity_id, COALESCE(json_extract(e.fields_json, '$.title'), ''), COALESCE(json_extract(e.fields_json, '$.description'), ''), COALESCE(json_extract(e.fields_json, '$.priority'), 4), COALESCE(json_extract(e.fields_json, '$.created_at'), 0), COALESCE(CAST(json_extract(e.fields_json, '$.position') AS REAL), 0), EXISTS(SELECT 1 FROM outbox o WHERE o.server_origin = e.server_origin AND o.user_id = e.user_id AND o.entity_type = e.entity_type AND o.entity_id = e.entity_id AND o.state IN ('pending', 'blocked')), COALESCE(json_extract(e.fields_json, '$.notes_doc'), '') <> '' FROM entities e WHERE e.server_origin = ?1 AND e.user_id = ?2 AND e.entity_type = 'task' AND e.entity_id = ?3 AND json_extract(e.fields_json, '$.project_id') IS NULL AND json_extract(e.fields_json, '$.parent_id') IS NULL AND json_extract(e.fields_json, '$.deleted_at') IS NULL AND ((?4 = 1 AND json_extract(e.fields_json, '$.completed_at') IS NOT NULL) OR (?4 = 0 AND json_extract(e.fields_json, '$.completed_at') IS NULL))",
                params![server_origin, user_id, task_id, include_completed],
                |row| {
                    Ok(InboxTask {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        description: row.get(2)?,
                        priority: row.get(3)?,
                        created_at: row.get(4)?,
                        position: row.get(5)?,
                        pending_sync: row.get(6)?,
                        has_rich_notes: row.get(7)?,
                    })
                },
            )
            .optional()
            .map_err(storage_error)?
            .ok_or_else(|| "The task is no longer available in this Inbox view".into())
    }

    pub fn list_inbox_tasks(
        &self,
        server_origin: &str,
        user_id: &str,
        include_completed: bool,
        include_deleted: bool,
    ) -> Result<Vec<InboxTask>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT e.entity_id, COALESCE(json_extract(e.fields_json, '$.title'), ''), COALESCE(json_extract(e.fields_json, '$.description'), ''), COALESCE(json_extract(e.fields_json, '$.priority'), 4), COALESCE(json_extract(e.fields_json, '$.created_at'), 0), COALESCE(CAST(json_extract(e.fields_json, '$.position') AS REAL), 0), EXISTS(SELECT 1 FROM outbox o WHERE o.server_origin = e.server_origin AND o.user_id = e.user_id AND o.entity_type = e.entity_type AND o.entity_id = e.entity_id AND o.state IN ('pending', 'blocked')), COALESCE(json_extract(e.fields_json, '$.notes_doc'), '') <> '' FROM entities e WHERE e.server_origin = ?1 AND e.user_id = ?2 AND e.entity_type = 'task' AND json_extract(e.fields_json, '$.project_id') IS NULL AND json_extract(e.fields_json, '$.parent_id') IS NULL AND ((?4 = 1 AND json_extract(e.fields_json, '$.deleted_at') IS NOT NULL) OR (?4 = 0 AND json_extract(e.fields_json, '$.deleted_at') IS NULL AND ((?3 = 1 AND json_extract(e.fields_json, '$.completed_at') IS NOT NULL) OR (?3 = 0 AND json_extract(e.fields_json, '$.completed_at') IS NULL)))) ORDER BY CASE WHEN ?4 = 1 THEN json_extract(e.fields_json, '$.deleted_at') END DESC, COALESCE(CAST(json_extract(e.fields_json, '$.position') AS REAL), 0), e.entity_id LIMIT ?5",
            )
            .map_err(storage_error)?;
        let rows = statement
            .query_map(
                params![
                    server_origin,
                    user_id,
                    include_completed,
                    include_deleted,
                    INBOX_PAGE_SIZE
                ],
                |row| {
                    Ok(InboxTask {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        description: row.get(2)?,
                        priority: row.get(3)?,
                        created_at: row.get(4)?,
                        position: row.get(5)?,
                        pending_sync: row.get(6)?,
                        has_rich_notes: row.get(7)?,
                    })
                },
            )
            .map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    pub fn prepare_sync(
        &mut self,
        server_origin: &str,
        user_id: &str,
    ) -> Result<SyncSnapshot, String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        ensure_sync_state(&tx, server_origin, user_id)?;
        let device_id = installation_device_id(&tx)?;
        let (cursor, generation, backfill_ack, server_time_offset): (
            i64,
            Option<String>,
            i64,
            i64,
        ) = tx
            .query_row(
                "SELECT cursor, generation, backfill_ack, clock_offset FROM sync_state WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(storage_error)?;
        let pending_count = count_outbox(&tx, server_origin, user_id, "pending")?;
        let blocked_count = count_outbox(&tx, server_origin, user_id, "blocked")?;
        let mut statement = tx
            .prepare(
                "SELECT op_id, entity_type, entity_id, field, value_json, ts, device FROM outbox WHERE server_origin = ?1 AND user_id = ?2 AND state = 'pending' ORDER BY ts, op_id LIMIT ?3",
            )
            .map_err(storage_error)?;
        let operations = statement
            .query_map(params![server_origin, user_id, SYNC_BATCH_SIZE], |row| {
                let value_json: String = row.get(4)?;
                let value = serde_json::from_str(&value_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        value_json.len(),
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok(SyncOperation {
                    id: row.get(0)?,
                    entity: row.get(1)?,
                    entity_id: row.get(2)?,
                    field: row.get(3)?,
                    value,
                    ts: row.get(5)?,
                    device: row.get(6)?,
                    actor: None,
                    seq: None,
                })
            })
            .map_err(storage_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage_error)?;
        drop(statement);
        tx.commit().map_err(storage_error)?;
        Ok(SyncSnapshot {
            device_id,
            cursor,
            generation,
            backfill_ack,
            server_time_offset,
            pending_count,
            blocked_count,
            operations,
        })
    }

    pub fn apply_sync_page(
        &mut self,
        server_origin: &str,
        user_id: &str,
        sent: &[SyncOperation],
        page: &SyncPage,
    ) -> Result<SyncApplyResult, String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        ensure_sync_state(&tx, server_origin, user_id)?;
        let (stored_generation, clock_last, clock_offset): (Option<String>, i64, i64) = tx
            .query_row(
                "SELECT generation, clock_last, clock_offset FROM sync_state WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(storage_error)?;
        let generation_changed = matches!(
            (stored_generation.as_deref(), page.generation.as_deref()),
            (Some(stored), Some(received)) if stored != received
        );
        let rejected = page
            .rejected
            .iter()
            .map(|item| (item.id.as_str(), item))
            .collect::<std::collections::HashMap<_, _>>();

        acknowledge_sent(&tx, server_origin, user_id, sent, &rejected)?;

        if generation_changed {
            let device = installation_device_id(&tx)?;
            reseed_entities(&tx, server_origin, user_id, &device)?;
            tx.execute(
                "UPDATE sync_state SET cursor = 0, generation = ?3, backfill_ack = 0, last_synced_at = ?4, last_error = NULL, status = 'syncing' WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id, page.generation, page.server_time],
            )
            .map_err(storage_error)?;
            let pending_count = count_outbox(&tx, server_origin, user_id, "pending")?;
            let blocked_count = count_outbox(&tx, server_origin, user_id, "blocked")?;
            tx.commit().map_err(storage_error)?;
            return Ok(SyncApplyResult {
                generation_changed: true,
                pending_count,
                blocked_count,
            });
        }

        apply_incoming_ops(&tx, server_origin, user_id, &page.ops)?;
        apply_purges(&tx, server_origin, user_id, &page.purged)?;
        if let Some(memberships) = &page.memberships {
            update_memberships(&tx, server_origin, user_id, memberships)?;
        }
        if let Some(workspaces) = &page.workspaces {
            set_account_metadata(&tx, server_origin, user_id, "workspaces", workspaces)?;
        }
        if let Some(retention) = page.trash_retention_days {
            set_account_metadata(
                &tx,
                server_origin,
                user_id,
                "trashRetentionDays",
                &json!(retention),
            )?;
        }
        let server_now = unix_time_millis()?;
        let mut clock = Clock::new(clock_last, clock_offset);
        clock
            .reconcile(page.server_time, server_now)
            .map_err(|_| "The server clock could not be reconciled")?;
        clock.observe(
            page.ops
                .iter()
                .map(|operation| operation.ts)
                .max()
                .unwrap_or(0),
        );
        restamp_clock_skew(
            &tx,
            server_origin,
            user_id,
            sent,
            &page.rejected,
            &mut clock,
            server_now,
        )?;
        let pending_count = count_outbox(&tx, server_origin, user_id, "pending")?;
        let blocked_count = count_outbox(&tx, server_origin, user_id, "blocked")?;
        let status = if blocked_count > 0 {
            "needsAttention"
        } else if page.has_more || pending_count > 0 {
            "syncing"
        } else {
            "synced"
        };
        tx.execute(
            "UPDATE sync_state SET cursor = ?3, generation = COALESCE(?4, generation), backfill_ack = COALESCE(?5, backfill_ack), clock_last = ?6, clock_offset = ?7, last_synced_at = ?8, last_error = NULL, status = ?9 WHERE server_origin = ?1 AND user_id = ?2",
            params![
                server_origin,
                user_id,
                page.cursor,
                page.generation,
                page.backfill_seq,
                clock.last(),
                clock.offset(),
                page.server_time,
                status,
            ],
        )
        .map_err(storage_error)?;
        tx.commit().map_err(storage_error)?;
        Ok(SyncApplyResult {
            generation_changed: false,
            pending_count,
            blocked_count,
        })
    }

    pub fn sync_status(
        &mut self,
        server_origin: &str,
        user_id: &str,
    ) -> Result<SyncStatus, String> {
        let tx = self.connection.transaction().map_err(storage_error)?;
        ensure_sync_state(&tx, server_origin, user_id)?;
        let (cursor, last_synced_at, state, message): (i64, Option<i64>, String, Option<String>) = tx
            .query_row(
                "SELECT cursor, last_synced_at, status, last_error FROM sync_state WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(storage_error)?;
        let pending_count = count_outbox(&tx, server_origin, user_id, "pending")?;
        let blocked_count = count_outbox(&tx, server_origin, user_id, "blocked")?;
        tx.commit().map_err(storage_error)?;
        Ok(SyncStatus {
            state,
            pending_count,
            blocked_count,
            cursor,
            last_synced_at,
            message,
        })
    }

    pub fn set_sync_status(
        &self,
        server_origin: &str,
        user_id: &str,
        state: &str,
        message: Option<&str>,
    ) -> Result<(), String> {
        self.connection
            .execute(
                "INSERT OR IGNORE INTO sync_state (server_origin, user_id) VALUES (?1, ?2)",
                params![server_origin, user_id],
            )
            .map_err(storage_error)?;
        self.connection
            .execute(
                "UPDATE sync_state SET status = ?3, last_error = ?4 WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id, state, message],
            )
            .map_err(storage_error)?;
        Ok(())
    }

    pub fn retry_blocked_operations(
        &self,
        server_origin: &str,
        user_id: &str,
    ) -> Result<(), String> {
        self.connection
            .execute(
                "UPDATE outbox SET state = 'pending', blocked_reason = NULL WHERE server_origin = ?1 AND user_id = ?2 AND state = 'blocked' AND COALESCE(blocked_reason, '') <> 'project_membership_removed'",
                params![server_origin, user_id],
            )
            .map_err(storage_error)?;
        self.connection
            .execute(
                "UPDATE sync_state SET status = 'syncing', last_error = NULL WHERE server_origin = ?1 AND user_id = ?2",
                params![server_origin, user_id],
            )
            .map_err(storage_error)?;
        Ok(())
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
        if version == 0 {
            tx.execute_batch(
                "CREATE TABLE local_metadata (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
             CREATE TABLE sync_state (
                 server_origin TEXT NOT NULL,
                 user_id TEXT NOT NULL,
                 cursor INTEGER NOT NULL DEFAULT 0,
                 generation TEXT,
                 backfill_ack INTEGER NOT NULL DEFAULT 0,
                 clock_last INTEGER NOT NULL DEFAULT 0,
                 clock_offset INTEGER NOT NULL DEFAULT 0,
                 last_synced_at INTEGER,
                 last_error TEXT,
                 status TEXT NOT NULL DEFAULT 'idle',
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
                 state TEXT NOT NULL DEFAULT 'pending',
                 blocked_reason TEXT
             );
             CREATE INDEX outbox_account_pending ON outbox (server_origin, user_id, state, ts, op_id);
             CREATE TABLE account_metadata (
                 server_origin TEXT NOT NULL,
                 user_id TEXT NOT NULL,
                 key TEXT NOT NULL,
                 value_json TEXT NOT NULL,
                 PRIMARY KEY (server_origin, user_id, key)
             );
             PRAGMA user_version = 2;",
            )
            .map_err(storage_error)?;
        } else if version == 1 {
            tx.execute_batch(
                "ALTER TABLE sync_state ADD COLUMN backfill_ack INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE sync_state ADD COLUMN last_synced_at INTEGER;
                 ALTER TABLE sync_state ADD COLUMN last_error TEXT;
                 ALTER TABLE sync_state ADD COLUMN status TEXT NOT NULL DEFAULT 'idle';
                 ALTER TABLE outbox ADD COLUMN blocked_reason TEXT;
                 CREATE TABLE account_metadata (
                     server_origin TEXT NOT NULL,
                     user_id TEXT NOT NULL,
                     key TEXT NOT NULL,
                     value_json TEXT NOT NULL,
                     PRIMARY KEY (server_origin, user_id, key)
                 );
                 PRAGMA user_version = 2;",
            )
            .map_err(storage_error)?;
        }
        tx.commit().map_err(storage_error)
    }
}

fn count_outbox(
    connection: &Connection,
    server_origin: &str,
    user_id: &str,
    state: &str,
) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT COUNT(*) FROM outbox WHERE server_origin = ?1 AND user_id = ?2 AND state = ?3",
            params![server_origin, user_id, state],
            |row| row.get(0),
        )
        .map_err(storage_error)
}

fn load_task_fields(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    task_id: &str,
    include_deleted: bool,
) -> Result<Map<String, Value>, String> {
    let fields_json: String = tx
        .query_row(
            "SELECT fields_json FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND entity_id = ?3 AND json_extract(fields_json, '$.project_id') IS NULL AND json_extract(fields_json, '$.parent_id') IS NULL AND ((?4 = 1 AND json_extract(fields_json, '$.deleted_at') IS NOT NULL) OR (?4 = 0 AND json_extract(fields_json, '$.deleted_at') IS NULL))",
            params![server_origin, user_id, task_id, include_deleted],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?
        .ok_or_else(|| "The task is no longer available".to_owned())?;
    serde_json::from_str(&fields_json).map_err(|_| "Local task data is invalid".into())
}

fn persist_task_fields(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    task_id: &str,
    fields: &mut Map<String, Value>,
    updates: &[(&str, Value)],
) -> Result<(), String> {
    let updates = updates
        .iter()
        .filter(|(field, value)| fields.get(*field) != Some(value))
        .collect::<Vec<_>>();
    if updates.is_empty() {
        return Ok(());
    }
    let clocks_json: String = tx
        .query_row(
            "SELECT clocks_json FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND entity_id = ?3",
            params![server_origin, user_id, task_id],
            |row| row.get(0),
        )
        .map_err(storage_error)?;
    let mut clocks = serde_json::from_str::<Map<String, Value>>(&clocks_json)
        .map_err(|_| "Local task clocks are invalid")?;
    let device = installation_device_id(tx)?;
    let (last, offset): (i64, i64) = tx
        .query_row(
            "SELECT clock_last, clock_offset FROM sync_state WHERE server_origin = ?1 AND user_id = ?2",
            params![server_origin, user_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(storage_error)?;
    let mut clock = Clock::new(last, offset);
    let timestamp = clock
        .tick(unix_time_millis()?)
        .map_err(|_| "The local clock could not advance")?;
    for (field, value) in &updates {
        fields.insert((*field).to_owned(), (*value).clone());
        clocks.insert(
            (*field).to_owned(),
            json!({"ts": timestamp, "device": device}),
        );
    }
    tx.execute(
        "UPDATE entities SET fields_json = ?4, clocks_json = ?5 WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = 'task' AND entity_id = ?3",
        params![
            server_origin,
            user_id,
            task_id,
            serde_json::to_string(fields).map_err(|_| "Could not encode the task")?,
            serde_json::to_string(&clocks).map_err(|_| "Could not encode task ordering metadata")?,
        ],
    )
    .map_err(storage_error)?;
    for (field, value) in updates {
        tx.execute(
            "INSERT INTO outbox (op_id, server_origin, user_id, entity_type, entity_id, field, value_json, ts, device, state) VALUES (?1, ?2, ?3, 'task', ?4, ?5, ?6, ?7, ?8, 'pending')",
            params![
                Uuid::new_v4().to_string(),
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
    Ok(())
}

fn acknowledge_sent(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    sent: &[SyncOperation],
    rejected: &std::collections::HashMap<&str, &SyncRejection>,
) -> Result<(), String> {
    for operation in sent {
        match rejected.get(operation.id.as_str()) {
            Some(rejection) if rejection.reason == "clock_skew" => {}
            Some(rejection) => {
                tx.execute(
                    "UPDATE outbox SET state = 'blocked', blocked_reason = ?4 WHERE op_id = ?1 AND server_origin = ?2 AND user_id = ?3",
                    params![operation.id, server_origin, user_id, rejection.reason],
                )
                .map_err(storage_error)?;
            }
            None => {
                tx.execute(
                    "DELETE FROM outbox WHERE op_id = ?1 AND server_origin = ?2 AND user_id = ?3",
                    params![operation.id, server_origin, user_id],
                )
                .map_err(storage_error)?;
            }
        }
    }
    Ok(())
}

fn apply_incoming_ops(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    operations: &[SyncOperation],
) -> Result<(), String> {
    for operation in operations {
        if operation.entity.is_empty()
            || operation.entity_id.is_empty()
            || operation.field.is_empty()
            || operation.device.is_empty()
        {
            return Err("The server sent an incomplete synchronization operation".into());
        }
        let current: Option<(String, String)> = tx
            .query_row(
                "SELECT fields_json, clocks_json FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
                params![server_origin, user_id, operation.entity, operation.entity_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(storage_error)?;
        let (mut fields, mut clocks) = match current {
            Some((fields, clocks)) => (
                serde_json::from_str::<Map<String, Value>>(&fields)
                    .map_err(|_| "Local task data is invalid")?,
                serde_json::from_str::<Map<String, Value>>(&clocks)
                    .map_err(|_| "Local task clocks are invalid")?,
            ),
            None => (Map::new(), Map::new()),
        };
        let existing_clock = clocks.get(&operation.field).and_then(|clock| {
            clock
                .get("ts")
                .and_then(Value::as_i64)
                .zip(clock.get("device").and_then(Value::as_str))
        });
        let wins = existing_clock.map_or(true, |(ts, device)| {
            opentodo_core::sync::wins(operation.ts, &operation.device, ts, device)
        });
        if wins {
            write_field_value(&mut fields, &operation.field, operation.value.clone());
            clocks.insert(
                operation.field.clone(),
                json!({"ts": operation.ts, "device": operation.device}),
            );
        }
        tx.execute(
            "INSERT INTO entities (server_origin, user_id, entity_type, entity_id, fields_json, clocks_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(server_origin, user_id, entity_type, entity_id) DO UPDATE SET fields_json = excluded.fields_json, clocks_json = excluded.clocks_json",
            params![
                server_origin,
                user_id,
                operation.entity,
                operation.entity_id,
                serde_json::to_string(&fields).map_err(|_| "Could not encode synchronized data")?,
                serde_json::to_string(&clocks).map_err(|_| "Could not encode synchronized clocks")?,
            ],
        )
        .map_err(storage_error)?;
    }
    Ok(())
}

fn write_field_value(fields: &mut Map<String, Value>, field: &str, value: Value) {
    let Some((family, member)) = field.split_once('.') else {
        fields.insert(field.to_owned(), value);
        return;
    };
    if matches!(family, "fields" | "appends" | "reactions") && !member.is_empty() {
        let object = fields
            .entry(family.to_owned())
            .or_insert_with(|| Value::Object(Map::new()));
        if !object.is_object() {
            *object = Value::Object(Map::new());
        }
        if let Some(map) = object.as_object_mut() {
            map.insert(member.to_owned(), value);
        }
    } else {
        fields.insert(field.to_owned(), value);
    }
}

fn read_field_value(fields: &Map<String, Value>, field: &str) -> Option<Value> {
    match field.split_once('.') {
        Some((family, member)) if matches!(family, "fields" | "appends" | "reactions") => fields
            .get(family)
            .and_then(|value| value.get(member))
            .cloned(),
        _ => fields.get(field).cloned(),
    }
}

fn apply_purges(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    purged: &[PurgedEntity],
) -> Result<(), String> {
    for item in purged {
        tx.execute(
            "DELETE FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
            params![server_origin, user_id, item.entity, item.entity_id],
        )
        .map_err(storage_error)?;
        tx.execute(
            "DELETE FROM outbox WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
            params![server_origin, user_id, item.entity, item.entity_id],
        )
        .map_err(storage_error)?;
    }
    Ok(())
}

fn update_memberships(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    memberships: &[ProjectMembership],
) -> Result<(), String> {
    let previous: Option<String> = tx
        .query_row(
            "SELECT value_json FROM account_metadata WHERE server_origin = ?1 AND user_id = ?2 AND key = 'memberships'",
            params![server_origin, user_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?;
    let previous_ids = previous
        .as_deref()
        .map(serde_json::from_str::<Vec<ProjectMembership>>)
        .transpose()
        .map_err(|_| "Saved project membership data is invalid")?
        .unwrap_or_default()
        .into_iter()
        .map(|membership| membership.project_id)
        .collect::<std::collections::HashSet<_>>();
    let current_ids = memberships
        .iter()
        .map(|membership| membership.project_id.clone())
        .collect::<std::collections::HashSet<_>>();
    for removed in previous_ids.difference(&current_ids) {
        remove_project_scope(tx, server_origin, user_id, removed)?;
    }
    set_account_metadata(tx, server_origin, user_id, "memberships", &memberships)
}

fn remove_project_scope(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    project_id: &str,
) -> Result<(), String> {
    let mut statement = tx
        .prepare(
            "SELECT entity_type, entity_id, fields_json FROM entities WHERE server_origin = ?1 AND user_id = ?2",
        )
        .map_err(storage_error)?;
    let rows = statement
        .query_map(params![server_origin, user_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(storage_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage_error)?;
    drop(statement);
    let mut scoped = std::collections::HashSet::<(String, String)>::new();
    let parsed = rows
        .into_iter()
        .map(|(entity, entity_id, fields)| {
            let fields = serde_json::from_str::<Map<String, Value>>(&fields)
                .map_err(|_| "Local task data is invalid")?;
            Ok((entity, entity_id, fields))
        })
        .collect::<Result<Vec<_>, String>>()?;
    for (entity, entity_id, fields) in &parsed {
        if (entity == "project" && entity_id == project_id)
            || fields.get("project_id").and_then(Value::as_str) == Some(project_id)
        {
            scoped.insert((entity.clone(), entity_id.clone()));
        }
    }
    let references = [
        ("parent_id", "task"),
        ("task_id", "task"),
        ("comment_id", "comment"),
        ("note_id", "note"),
        ("section_id", "section"),
        ("series_id", "task"),
    ];
    loop {
        let mut added = Vec::new();
        for (entity, entity_id, fields) in &parsed {
            if scoped.contains(&(entity.clone(), entity_id.clone())) {
                continue;
            }
            let belongs_to_scope = references.iter().any(|(field, target_entity)| {
                fields
                    .get(*field)
                    .and_then(Value::as_str)
                    .is_some_and(|target_id| {
                        scoped.contains(&((*target_entity).to_owned(), target_id.to_owned()))
                    })
            });
            if belongs_to_scope {
                added.push((entity.clone(), entity_id.clone()));
            }
        }
        if added.is_empty() {
            break;
        }
        scoped.extend(added);
    }
    for (entity, entity_id) in scoped {
        tx.execute(
            "UPDATE outbox SET state = 'blocked', blocked_reason = 'project_membership_removed' WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
            params![server_origin, user_id, entity, entity_id],
        )
        .map_err(storage_error)?;
        tx.execute(
            "DELETE FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
            params![server_origin, user_id, entity, entity_id],
        )
        .map_err(storage_error)?;
    }
    Ok(())
}

fn set_account_metadata(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    key: &str,
    value: &impl Serialize,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO account_metadata (server_origin, user_id, key, value_json) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(server_origin, user_id, key) DO UPDATE SET value_json = excluded.value_json",
        params![
            server_origin,
            user_id,
            key,
            serde_json::to_string(value).map_err(|_| "Could not encode account synchronization metadata")?,
        ],
    )
    .map_err(storage_error)?;
    Ok(())
}

fn reseed_entities(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    device_id: &str,
) -> Result<(), String> {
    let mut statement = tx
        .prepare(
            "SELECT entity_type, entity_id, fields_json, clocks_json FROM entities WHERE server_origin = ?1 AND user_id = ?2 ORDER BY entity_type, entity_id",
        )
        .map_err(storage_error)?;
    let rows = statement
        .query_map(params![server_origin, user_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(storage_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(storage_error)?;
    drop(statement);
    for (entity, entity_id, fields_json, clocks_json) in rows {
        let fields = serde_json::from_str::<Map<String, Value>>(&fields_json)
            .map_err(|_| "Local task data is invalid")?;
        let owned = match entity.as_str() {
            "comment" | "attachment" => {
                fields.get("author_id").and_then(Value::as_str) == Some(user_id)
            }
            "time_entry" => fields.get("user_id").and_then(Value::as_str) == Some(user_id),
            _ => true,
        };
        if !owned {
            continue;
        }
        let mut clocks = serde_json::from_str::<Map<String, Value>>(&clocks_json)
            .map_err(|_| "Local task clocks are invalid")?;
        let mut clocks_changed = false;
        for (field, clock) in &mut clocks {
            if entity == "attachment" && field == "uploaded_at" {
                continue;
            }
            let Some(value) = read_field_value(&fields, field) else {
                continue;
            };
            let (Some(ts), Some(device)) = (
                clock.get("ts").and_then(Value::as_i64),
                clock
                    .get("device")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            ) else {
                continue;
            };
            let device = if reserved_device(&device) {
                clocks_changed = true;
                if let Some(clock) = clock.as_object_mut() {
                    clock.insert("device".into(), json!(device_id));
                }
                device_id
            } else {
                device.as_str()
            };
            tx.execute(
                "INSERT INTO outbox (op_id, server_origin, user_id, entity_type, entity_id, field, value_json, ts, device, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending')",
                params![
                    Uuid::new_v4().to_string(),
                    server_origin,
                    user_id,
                    entity,
                    entity_id,
                    field,
                    serde_json::to_string(&value).map_err(|_| "Could not encode restored local data")?,
                    ts,
                    device,
                ],
            )
            .map_err(storage_error)?;
        }
        if clocks_changed {
            tx.execute(
                "UPDATE entities SET clocks_json = ?5 WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
                params![
                    server_origin,
                    user_id,
                    entity,
                    entity_id,
                    serde_json::to_string(&clocks).map_err(|_| "Could not encode restored clocks")?,
                ],
            )
            .map_err(storage_error)?;
        }
    }
    Ok(())
}

fn restamp_clock_skew(
    tx: &Transaction<'_>,
    server_origin: &str,
    user_id: &str,
    sent: &[SyncOperation],
    rejected: &[SyncRejection],
    clock: &mut Clock,
    now: i64,
) -> Result<(), String> {
    let skewed = rejected
        .iter()
        .filter(|item| item.reason == "clock_skew")
        .map(|item| item.id.as_str())
        .collect::<std::collections::HashSet<_>>();
    if skewed.is_empty() {
        return Ok(());
    }
    let mut ordered = sent
        .iter()
        .filter(|operation| skewed.contains(operation.id.as_str()))
        .collect::<Vec<_>>();
    ordered.sort_by(|left, right| left.ts.cmp(&right.ts).then(left.id.cmp(&right.id)));
    let mut replacements = std::collections::HashMap::<i64, i64>::new();
    for operation in ordered {
        let new_timestamp = match replacements.get(&operation.ts) {
            Some(timestamp) => *timestamp,
            None => {
                let timestamp = clock
                    .tick(now)
                    .map_err(|_| "The local clock could not advance")?;
                replacements.insert(operation.ts, timestamp);
                timestamp
            }
        };
        tx.execute(
            "UPDATE outbox SET ts = ?4, state = 'pending', blocked_reason = NULL WHERE op_id = ?1 AND server_origin = ?2 AND user_id = ?3",
            params![operation.id, server_origin, user_id, new_timestamp],
        )
        .map_err(storage_error)?;
        let current: Option<String> = tx
            .query_row(
                "SELECT clocks_json FROM entities WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
                params![server_origin, user_id, operation.entity, operation.entity_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage_error)?;
        if let Some(current) = current {
            let mut clocks = serde_json::from_str::<Map<String, Value>>(&current)
                .map_err(|_| "Local task clocks are invalid")?;
            let matches = clocks.get(&operation.field).is_some_and(|value| {
                value.get("ts").and_then(Value::as_i64) == Some(operation.ts)
                    && value.get("device").and_then(Value::as_str) == Some(&operation.device)
            });
            if matches {
                clocks.insert(
                    operation.field.clone(),
                    json!({"ts": new_timestamp, "device": operation.device}),
                );
                tx.execute(
                    "UPDATE entities SET clocks_json = ?5 WHERE server_origin = ?1 AND user_id = ?2 AND entity_type = ?3 AND entity_id = ?4",
                    params![
                        server_origin,
                        user_id,
                        operation.entity,
                        operation.entity_id,
                        serde_json::to_string(&clocks).map_err(|_| "Could not encode synchronized clocks")?,
                    ],
                )
                .map_err(storage_error)?;
            }
        }
    }
    Ok(())
}

fn reserved_device(device: &str) -> bool {
    device == "server"
        || device.starts_with("server:")
        || [
            "agent:", "caldav:", "issues:", "rule:", "calsync:", "public:", "page:",
        ]
        .iter()
        .any(|prefix| device.starts_with(prefix))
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
