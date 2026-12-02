use std::{fmt, time::Duration};

use opentodo_storage::{LocalStore, SyncOperation, SyncPage, SyncStatus};
use reqwest::{header, Client, StatusCode};
use serde::Serialize;

const BATCH_SIZE: usize = 500;
const MAX_REQUEST_BYTES: usize = 3_800_000;
const MAX_RESPONSE_BYTES: usize = 12 * 1024 * 1024;
const MAX_PAGES_PER_CYCLE: usize = 25;
const SYNC_FEATURES: [&str; 3] = ["clock_skew", "backfill_ack", "invalid_ops"];

#[derive(Debug, Clone)]
pub struct SyncFailure {
    pub state: &'static str,
    pub message: String,
}

impl fmt::Display for SyncFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for SyncFailure {}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncRequest<'a> {
    device: &'a str,
    cursor: i64,
    ops: &'a [SyncOperation],
    features: [&'static str; 3],
    backfill_ack: i64,
}

pub struct SyncEngine {
    client: Client,
}

impl SyncEngine {
    pub fn new() -> Result<Self, SyncFailure> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| failure("error", "Could not initialize synchronization"))?;
        Ok(Self { client })
    }

    pub async fn run_cycle(
        &self,
        store: &mut LocalStore,
        server_origin: &str,
        user_id: &str,
        token: &str,
    ) -> Result<SyncStatus, SyncFailure> {
        store
            .set_sync_status(server_origin, user_id, "syncing", None)
            .map_err(storage_failure)?;

        let result = self
            .exchange_until_caught_up(store, server_origin, user_id, token)
            .await;
        match result {
            Ok(()) => {
                let mut status = store
                    .sync_status(server_origin, user_id)
                    .map_err(storage_failure)?;
                if status.blocked_count > 0 {
                    status.state = "needsAttention".into();
                    store
                        .set_sync_status(
                            server_origin,
                            user_id,
                            "needsAttention",
                            Some("Some changes were refused by the server and remain saved on this device."),
                        )
                        .map_err(storage_failure)?;
                    status.message = Some(
                        "Some changes were refused by the server and remain saved on this device."
                            .into(),
                    );
                }
                Ok(status)
            }
            Err(error) => {
                let _ = store.set_sync_status(
                    server_origin,
                    user_id,
                    error.state,
                    Some(&error.message),
                );
                Err(error)
            }
        }
    }

    async fn exchange_until_caught_up(
        &self,
        store: &mut LocalStore,
        server_origin: &str,
        user_id: &str,
        token: &str,
    ) -> Result<(), SyncFailure> {
        let mut clock_skew_rounds = 0;
        for _ in 0..MAX_PAGES_PER_CYCLE {
            let snapshot = store
                .prepare_sync(server_origin, user_id)
                .map_err(storage_failure)?;
            let operations = request_batch(snapshot.operations, &snapshot.device_id)?;
            let request = SyncRequest {
                device: &snapshot.device_id,
                cursor: snapshot.cursor,
                ops: &operations,
                features: SYNC_FEATURES,
                backfill_ack: snapshot.backfill_ack,
            };
            let body = serde_json::to_vec(&request)
                .map_err(|_| failure("error", "Could not encode synchronization data"))?;
            let url = format!("{server_origin}/api/v1/sync");
            let response = self
                .client
                .post(url)
                .bearer_auth(token)
                .header(header::CONTENT_TYPE, "application/json")
                .body(body)
                .send()
                .await
                .map_err(transport_failure)?;
            let status = response.status();
            if !status.is_success() {
                return Err(http_failure(status));
            }
            let response_body = read_bounded_body(response).await?;
            let page: SyncPage = serde_json::from_slice(&response_body).map_err(|_| {
                failure(
                    "error",
                    "The server returned an invalid synchronization response",
                )
            })?;
            let generation_changed = page
                .generation
                .as_ref()
                .is_some_and(|generation| snapshot.generation.as_ref() != Some(generation));
            if page.cursor < snapshot.cursor && !generation_changed {
                return Err(failure(
                    "error",
                    "The server returned a synchronization cursor older than this device's checkpoint",
                ));
            }
            let clock_skew_rejections = page
                .rejected
                .iter()
                .filter(|rejection| rejection.reason == "clock_skew")
                .count();
            let too_many_clock_skew_rounds = clock_skew_rejections > 0 && clock_skew_rounds >= 3;
            if clock_skew_rejections > 0 {
                clock_skew_rounds += 1;
            } else {
                clock_skew_rounds = 0;
            }
            let has_more = page.has_more;
            let apply = store
                .apply_sync_page(server_origin, user_id, &operations, &page)
                .map_err(storage_failure)?;
            if too_many_clock_skew_rounds {
                return Err(failure(
                    "needsAttention",
                    "The device clock is too far from the server. Pending changes remain saved locally.",
                ));
            }
            if apply.generation_changed {
                continue;
            }
            if !has_more && apply.pending_count == 0 {
                return Ok(());
            }
            if has_more && page.cursor == snapshot.cursor {
                return Err(failure(
                    "error",
                    "The server did not advance the synchronization cursor",
                ));
            }
        }
        Err(failure(
            "syncing",
            "Synchronization is continuing in bounded batches. The next cycle will resume from the saved checkpoint.",
        ))
    }
}

fn request_batch(
    mut operations: Vec<SyncOperation>,
    device_id: &str,
) -> Result<Vec<SyncOperation>, SyncFailure> {
    for operation in &mut operations {
        if reserved_device(&operation.device) {
            operation.device = device_id.to_owned();
        }
    }
    operations.truncate(BATCH_SIZE);
    while operations.len() > 1 {
        let size = serde_json::to_vec(&operations)
            .map_err(|_| failure("error", "Could not encode pending synchronization changes"))?
            .len();
        if size <= MAX_REQUEST_BYTES {
            break;
        }
        operations.pop();
    }
    let size = serde_json::to_vec(&operations)
        .map_err(|_| failure("error", "Could not encode pending synchronization changes"))?
        .len();
    if size > MAX_REQUEST_BYTES {
        return Err(failure(
            "needsAttention",
            "A pending change exceeds the synchronization request limit and remains saved locally.",
        ));
    }
    Ok(operations)
}

async fn read_bounded_body(mut response: reqwest::Response) -> Result<Vec<u8>, SyncFailure> {
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err(failure(
            "error",
            "The synchronization response is too large",
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_failure)? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(failure(
                "error",
                "The synchronization response is too large",
            ));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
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

fn http_failure(status: StatusCode) -> SyncFailure {
    match status {
        StatusCode::UNAUTHORIZED => failure(
            "unauthenticated",
            "The server rejected the saved token. Reconnect this account to resume synchronization.",
        ),
        StatusCode::FORBIDDEN => failure(
            "restricted",
            "The server refused synchronization. Check that this token has write access.",
        ),
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE | StatusCode::GATEWAY_TIMEOUT => {
            failure("offline", "The server is temporarily unavailable. Pending changes remain on this device.")
        }
        _ => failure(
            "error",
            &format!("The synchronization request failed with HTTP {status}. Pending changes remain on this device."),
        ),
    }
}

fn transport_failure(error: reqwest::Error) -> SyncFailure {
    let state = if error.is_timeout() || error.is_connect() {
        "offline"
    } else {
        "error"
    };
    failure(
        state,
        "Could not reach the OpenTodo server. Pending changes remain on this device.",
    )
}

fn storage_failure(_error: String) -> SyncFailure {
    failure("error", "Could not access local synchronization data")
}

fn failure(state: &'static str, message: &str) -> SyncFailure {
    SyncFailure {
        state,
        message: message.to_owned(),
    }
}
