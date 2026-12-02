//! Application core, independent of the desktop runtime.

pub mod sync;

/// Describes the readiness of the local application core.
pub fn application_status() -> &'static str {
    "ready"
}

#[cfg(test)]
mod tests {
    #[test]
    fn core_reports_ready() {
        assert_eq!(super::application_status(), "ready");
    }
}

/// A validated HTTPS origin for an OpenTodo server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerOrigin(String);

impl ServerOrigin {
    pub fn parse(input: &str) -> Result<Self, &'static str> {
        let parsed = url::Url::parse(input).map_err(|_| "Invalid server URL")?;
        if parsed.scheme() != "https"
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.path() != "/"
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            return Err("The server URL must be an HTTPS origin without credentials, path, query, or fragment");
        }
        Ok(Self(parsed.origin().ascii_serialization()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The public health status returned by an OpenTodo server.
#[derive(Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
pub struct ServerHealth {
    pub status: String,
    pub version: String,
}

impl ServerHealth {
    pub fn from_json(bytes: &[u8]) -> Result<Self, &'static str> {
        let health: Self = serde_json::from_slice(bytes).map_err(|_| "Invalid health response")?;
        if health.status != "ok" || health.version.trim().is_empty() {
            return Err("Server is unhealthy or did not report a version");
        }
        Ok(health)
    }
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountUser {
    pub id: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountAuth {
    pub method: String,
    pub scope: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountEncryption {
    pub enabled: bool,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountInfo {
    pub user: AccountUser,
    pub auth: AccountAuth,
    pub encryption: AccountEncryption,
}

impl AccountInfo {
    pub fn from_json(bytes: &[u8]) -> Result<Self, &'static str> {
        let account: Self =
            serde_json::from_slice(bytes).map_err(|_| "Invalid account response")?;
        if account.user.id.trim().is_empty()
            || account.auth.method != "token"
            || account.auth.scope.trim().is_empty()
        {
            return Err("Invalid account identity or token scope");
        }
        Ok(account)
    }
}
