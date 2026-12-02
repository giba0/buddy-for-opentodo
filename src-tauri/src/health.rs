use std::time::Duration;

use opentodo_core::{ServerHealth, ServerOrigin};

const MAX_HEALTH_BYTES: usize = 16 * 1024;

pub async fn check_server(input: &str) -> Result<ServerHealth, String> {
    let origin = ServerOrigin::parse(input).map_err(str::to_owned)?;
    let url = format!("{}/api/v1/health", origin.as_str());
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "Could not initialize the connection".to_owned())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not reach the server securely".to_owned())?;
    if !response.status().is_success() {
        return Err("The server did not return a successful health response".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the server response".to_owned())?
    {
        if body.len() + chunk.len() > MAX_HEALTH_BYTES {
            return Err("The server response is too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    ServerHealth::from_json(&body).map_err(str::to_owned)
}
