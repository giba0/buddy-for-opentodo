use std::time::Duration;

use opentodo_core::{AccountInfo, ServerOrigin};

#[derive(serde::Serialize)]
pub struct ConnectionResult {
    scope: String,
    encrypted: bool,
}

pub async fn connect(input: &str, token: &str) -> Result<ConnectionResult, String> {
    let origin = ServerOrigin::parse(input).map_err(str::to_owned)?;
    if token.is_empty() || token.len() > 512 || token.trim() != token {
        return Err("Enter a valid API token".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "Could not initialize the connection".to_owned())?;
    let mut response = account_request(&client, &origin, token)
        .send()
        .await
        .map_err(|error| {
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
        })?;
    let status = response.status();
    if !status.is_success() && status != reqwest::StatusCode::UNAUTHORIZED {
        return Err("Could not verify the account with this token".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the account response".to_owned())?
    {
        if body.len() + chunk.len() > 256 * 1024 {
            return Err("The account response is too large".into());
        }
        body.extend_from_slice(&chunk);
    }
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
    save_token(origin.as_str(), &account.user.id, token)?;
    Ok(ConnectionResult {
        scope: account.auth.scope,
        encrypted: account.encryption.enabled,
    })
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
        "dev.local.opentodo.desktop",
        &format!("{origin}\n{user_id}"),
        token.as_bytes(),
    )
    .map_err(|_| "Could not save the token in the system keychain".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn save_token(_origin: &str, _user_id: &str, _token: &str) -> Result<(), String> {
    Err("Secure token storage is not yet available on this platform".into())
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
}
