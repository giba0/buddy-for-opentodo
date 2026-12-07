use std::time::Duration;

use opentodo_core::{AccountInfo, ServerOrigin};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionResult {
    pub server_url: String,
    pub account_id: String,
    pub scope: String,
    pub encrypted: bool,
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum AccountRestoreResult {
    NoSavedAccount,
    Restored {
        account: ConnectionResult,
    },
    NeedsReconnect {
        server_url: String,
        message: String,
    },
    Unavailable {
        server_url: Option<String>,
        message: String,
    },
}

#[derive(Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct AccountLocator {
    server_url: String,
    user_id: String,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    encrypted: Option<bool>,
}

#[cfg(target_os = "macos")]
const TOKEN_KEYCHAIN_SERVICE: &str = "io.github.giba0.buddy";
#[cfg(target_os = "macos")]
const LOCATOR_KEYCHAIN_SERVICE: &str = "io.github.giba0.buddy.metadata";
#[cfg(target_os = "macos")]
const LOCATOR_KEYCHAIN_ACCOUNT: &str = "last-account";
#[cfg(target_os = "macos")]
const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
const MAX_ACCOUNT_RESPONSE_BYTES: usize = 256 * 1024;

pub async fn connect(
    input: &str,
    token: &str,
    allow_plain_http: bool,
) -> Result<ConnectionResult, String> {
    let origin = ServerOrigin::parse(input).map_err(str::to_owned)?;
    if origin.is_plain_http() && !allow_plain_http {
        return Err("Confirm that the token may be sent over plain HTTP.".into());
    }
    if token.is_empty() || token.len() > 512 || token.trim() != token {
        return Err("Enter a valid API token".into());
    }
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10));
    // A proxy would carry the unencrypted token off the local network.
    if origin.is_plain_http() {
        builder = builder.no_proxy();
    }
    let client = builder
        .build()
        .map_err(|_| "Could not initialize the connection".to_owned())?;
    let response = account_request(&client, &origin, token)
        .send()
        .await
        .map_err(|error| describe_transport_error(error, token))?;
    let status = response.status();
    if !status.is_success() && status != reqwest::StatusCode::UNAUTHORIZED {
        return Err("Could not verify the account with this token".into());
    }
    let body = read_account_response(response).await?;
    if status == reqwest::StatusCode::UNAUTHORIZED {
        let probe = client
            .get(format!("{}/api/v1/tasks", origin.as_str()))
            .bearer_auth(token)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .send()
            .await
            .ok()
            .map(|response| response.status());
        return Err(format!(
            "{} {}",
            classify_unauthorized(&body),
            classify_task_probe(probe)
        ));
    }
    let account = AccountInfo::from_json(&body).map_err(str::to_owned)?;
    if account.encryption.enabled {
        return Err(
            "End-to-end encrypted accounts are not supported by Buddy yet. Use the OpenTodo PWA."
                .into(),
        );
    }
    if account.auth.scope != "full" {
        return Err(
            "Buddy needs an API token with full access. Create one in OpenTodo settings and try again.".into(),
        );
    }
    let previous = load_locator().ok().flatten();
    save_token(origin.as_str(), &account.user.id, token)?;
    let locator = AccountLocator {
        server_url: origin.as_str().to_owned(),
        user_id: account.user.id.clone(),
        scope: Some(account.auth.scope.clone()),
        encrypted: Some(account.encryption.enabled),
    };
    save_locator(&locator)?;
    // Another account's token has no further use on this computer.
    if let Some(old) = previous
        .filter(|old| old.server_url != locator.server_url || old.user_id != locator.user_id)
    {
        let _ = delete_token(&old.server_url, &old.user_id);
    }
    Ok(ConnectionResult {
        server_url: origin.as_str().to_owned(),
        account_id: account.user.id,
        scope: account.auth.scope,
        encrypted: account.encryption.enabled,
    })
}

pub fn restore_account() -> AccountRestoreResult {
    let locator = match load_locator() {
        Ok(Some(locator)) => locator,
        Ok(None) => return AccountRestoreResult::NoSavedAccount,
        Err(message) => {
            return AccountRestoreResult::Unavailable {
                server_url: None,
                message,
            };
        }
    };
    let origin = match ServerOrigin::parse(&locator.server_url) {
        Ok(origin) => origin,
        Err(_) => {
            return AccountRestoreResult::NeedsReconnect {
                server_url: locator.server_url,
                message: "The saved server address is invalid. Enter the server URL again.".into(),
            };
        }
    };
    if let Err(message) = load_token(origin.as_str(), &locator.user_id) {
        return AccountRestoreResult::NeedsReconnect {
            server_url: origin.as_str().to_owned(),
            message,
        };
    }
    let (scope, encrypted) = match (locator.scope, locator.encrypted) {
        (Some(scope), Some(encrypted)) => (scope, encrypted),
        _ => {
            return AccountRestoreResult::NeedsReconnect {
                server_url: origin.as_str().to_owned(),
                message: "Reconnect this account once to upgrade its secure account settings."
                    .into(),
            };
        }
    };
    if scope != "full" || encrypted {
        return AccountRestoreResult::NeedsReconnect {
            server_url: origin.as_str().to_owned(),
            message: if encrypted {
                "Buddy does not support end-to-end encrypted accounts yet. Use the OpenTodo PWA."
                    .into()
            } else {
                "Buddy needs a full-access API token. Reconnect with a full-access token.".into()
            },
        };
    }
    AccountRestoreResult::Restored {
        account: ConnectionResult {
            server_url: origin.as_str().to_owned(),
            account_id: locator.user_id,
            scope,
            encrypted,
        },
    }
}

/// Removes the saved token and the account reference from this computer. The
/// token stays valid on the server until it is revoked there.
pub fn forget() -> Result<(), String> {
    if let Ok(Some(locator)) = load_locator() {
        delete_token(&locator.server_url, &locator.user_id)?;
    }
    delete_locator()
}

pub fn token_for_api(origin: &str, user_id: &str) -> Result<String, String> {
    load_token(origin, user_id)
}

fn describe_transport_error(error: reqwest::Error, token: &str) -> String {
    let category = if error.is_builder() {
        "request construction"
    } else if error.is_timeout() {
        "timeout"
    } else if error.is_connect() {
        "connection or TLS"
    } else {
        "HTTP transport"
    };
    let detail = error.without_url().to_string().replace(token, "[redacted]");
    format!("Could not reach the server securely ({category}: {detail})")
}

async fn read_account_response(mut response: reqwest::Response) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the account response".to_owned())?
    {
        if body.len() + chunk.len() > MAX_ACCOUNT_RESPONSE_BYTES {
            return Err("The account response is too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn classify_task_probe(status: Option<reqwest::StatusCode>) -> &'static str {
    match status {
        Some(status) if status.is_success() => {
            "The token can access tasks, but account verification returned HTTP 401."
        }
        Some(reqwest::StatusCode::UNAUTHORIZED) => {
            "Both account verification and task access returned HTTP 401."
        }
        Some(_) => "The task access check returned a different error.",
        None => "Account verification returned HTTP 401; the additional check could not complete.",
    }
}

fn classify_unauthorized(body: &[u8]) -> &'static str {
    let code = serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_str().map(str::to_owned));
    if code.as_deref() == Some("unauthorized") {
        "The server returned HTTP 401 (code: unauthorized)."
    } else {
        "The server or a network intermediary returned HTTP 401."
    }
}

fn account_request(
    client: &reqwest::Client,
    origin: &ServerOrigin,
    token: &str,
) -> reqwest::RequestBuilder {
    client
        .get(format!("{}/api/v1/me", origin.as_str()))
        .bearer_auth(token)
}

#[cfg(target_os = "macos")]
fn save_token(origin: &str, user_id: &str, token: &str) -> Result<(), String> {
    security_framework::passwords::set_generic_password(
        TOKEN_KEYCHAIN_SERVICE,
        &token_keychain_account(origin, user_id),
        token.as_bytes(),
    )
    .map_err(|_| "Could not save the token in the system keychain".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn save_token(origin: &str, user_id: &str, token: &str) -> Result<(), String> {
    credential_entry(
        "io.github.giba0.buddy",
        &token_keychain_account(origin, user_id),
    )?
    .set_password(token)
    .map_err(|_| "Could not save the token in the system credential store".into())
}

#[cfg(target_os = "macos")]
fn delete_item(service: &str, account: &str) -> Result<(), String> {
    match security_framework::passwords::delete_generic_password(service, account) {
        Ok(()) => Ok(()),
        Err(error) if error.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(()),
        Err(_) => Err("Could not remove the saved account from the system keychain".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn delete_item(service: &str, account: &str) -> Result<(), String> {
    match credential_entry(service, account)?.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the saved account from the system credential store".into()),
    }
}

fn delete_token(origin: &str, user_id: &str) -> Result<(), String> {
    delete_item(
        "io.github.giba0.buddy",
        &token_keychain_account(origin, user_id),
    )
}

fn delete_locator() -> Result<(), String> {
    delete_item("io.github.giba0.buddy.metadata", "last-account")
}

fn token_keychain_account(origin: &str, user_id: &str) -> String {
    format!("{origin}\n{user_id}")
}

#[cfg(target_os = "macos")]
fn save_locator(locator: &AccountLocator) -> Result<(), String> {
    let bytes = serde_json::to_vec(locator)
        .map_err(|_| "Could not prepare the saved account reference".to_owned())?;
    security_framework::passwords::set_generic_password(
        LOCATOR_KEYCHAIN_SERVICE,
        LOCATOR_KEYCHAIN_ACCOUNT,
        &bytes,
    )
    .map_err(|_| "Could not save the account reference in the system keychain".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn save_locator(locator: &AccountLocator) -> Result<(), String> {
    let bytes =
        serde_json::to_vec(locator).map_err(|_| "Could not prepare the saved account reference")?;
    credential_entry("io.github.giba0.buddy.metadata", "last-account")?
        .set_secret(&bytes)
        .map_err(|_| "Could not save the account reference in the system credential store".into())
}

#[cfg(target_os = "macos")]
fn load_locator() -> Result<Option<AccountLocator>, String> {
    let bytes = match security_framework::passwords::get_generic_password(
        LOCATOR_KEYCHAIN_SERVICE,
        LOCATOR_KEYCHAIN_ACCOUNT,
    ) {
        Ok(bytes) => bytes,
        Err(error) if error.code() == ERR_SEC_ITEM_NOT_FOUND => return Ok(None),
        Err(_) => return Err("Could not access saved account data in the system keychain".into()),
    };
    let locator: AccountLocator = serde_json::from_slice(&bytes)
        .map_err(|_| "Saved account data is invalid; reconnect to this server".to_owned())?;
    Ok(Some(locator))
}

#[cfg(not(target_os = "macos"))]
fn load_locator() -> Result<Option<AccountLocator>, String> {
    let bytes = match credential_entry("io.github.giba0.buddy.metadata", "last-account")?
        .get_secret()
    {
        Ok(bytes) => bytes,
        Err(keyring::v1::Error::NoEntry) => return Ok(None),
        Err(_) => {
            return Err("Could not access saved account data in the system credential store".into())
        }
    };
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| "Saved account data is invalid; reconnect to this server".into())
}

#[cfg(target_os = "macos")]
fn load_token(origin: &str, user_id: &str) -> Result<String, String> {
    let bytes = security_framework::passwords::get_generic_password(
        TOKEN_KEYCHAIN_SERVICE,
        &token_keychain_account(origin, user_id),
    )
    .map_err(|error| {
        if error.code() == ERR_SEC_ITEM_NOT_FOUND {
            "No saved token exists for this server account; enter it again to reconnect".into()
        } else {
            "Could not access the saved token in the system keychain".to_owned()
        }
    })?;
    String::from_utf8(bytes)
        .map_err(|_| "The saved credential is invalid. Reconnect this account.".into())
}

#[cfg(not(target_os = "macos"))]
fn load_token(origin: &str, user_id: &str) -> Result<String, String> {
    // Read it the way it was saved: Windows stores a password as UTF-16.
    credential_entry(
        "io.github.giba0.buddy",
        &token_keychain_account(origin, user_id),
    )?
    .get_password()
    .map_err(|_| "Could not access the saved token in the system credential store".into())
}

#[cfg(not(target_os = "macos"))]
fn credential_entry(service: &str, account: &str) -> Result<keyring::v1::Entry, String> {
    keyring::v1::Entry::new(service, account)
        .map_err(|_| "Could not access the system credential store".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_distinguishes_task_access_when_account_endpoint_rejects() {
        assert_eq!(
            classify_task_probe(Some(reqwest::StatusCode::OK)),
            "The token can access tasks, but account verification returned HTTP 401."
        );
        assert_eq!(
            classify_task_probe(Some(reqwest::StatusCode::UNAUTHORIZED)),
            "Both account verification and task access returned HTTP 401."
        );
        assert_eq!(
            classify_task_probe(None),
            "Account verification returned HTTP 401; the additional check could not complete."
        );
    }

    #[test]
    fn unauthorized_responses_are_classified_without_echoing_server_text() {
        assert_eq!(
            classify_unauthorized(br#"{"error":{"code":"unauthorized","message":"secret"}}"#),
            "The server returned HTTP 401 (code: unauthorized)."
        );
        assert_eq!(
            classify_unauthorized(b"proxy denied"),
            "The server or a network intermediary returned HTTP 401."
        );
    }

    #[test]
    fn builds_authenticated_request_to_the_expected_origin() {
        let origin = ServerOrigin::parse("https://example.test").unwrap();
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let request = account_request(&client, &origin, "ot_test_token")
            .build()
            .unwrap();
        assert_eq!(request.url().as_str(), "https://example.test/api/v1/me");
        assert_eq!(
            request.headers()[reqwest::header::AUTHORIZATION],
            "Bearer ot_test_token"
        );
    }

    #[test]
    fn account_locator_round_trips_without_token_material() {
        let locator = AccountLocator {
            server_url: "https://example.test".into(),
            user_id: "user-123".into(),
            scope: Some("full".into()),
            encrypted: Some(false),
        };
        let encoded = serde_json::to_vec(&locator).unwrap();
        let decoded: AccountLocator = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(decoded, locator);
        assert!(!String::from_utf8(encoded).unwrap().contains("ot_secret"));
    }

    /// Runs against the real Windows Credential Manager, with an invented token.
    #[cfg(windows)]
    #[test]
    fn saved_token_reads_back_as_the_same_text() {
        let origin = format!("https://roundtrip-{}.example.test", std::process::id());
        save_token(&origin, "user-test", "ot_test_token").unwrap();
        let loaded = load_token(&origin, "user-test");
        credential_entry(
            "io.github.giba0.buddy",
            &token_keychain_account(&origin, "user-test"),
        )
        .unwrap()
        .delete_credential()
        .unwrap();
        assert_eq!(loaded.unwrap(), "ot_test_token");
    }

    #[test]
    fn token_keychain_items_are_partitioned_by_server_and_user() {
        assert_eq!(
            token_keychain_account("https://one.test", "user-a"),
            "https://one.test\nuser-a"
        );
        assert_ne!(
            token_keychain_account("https://one.test", "user-a"),
            token_keychain_account("https://two.test", "user-a")
        );
        assert_ne!(
            token_keychain_account("https://one.test", "user-a"),
            token_keychain_account("https://one.test", "user-b")
        );
    }
}
