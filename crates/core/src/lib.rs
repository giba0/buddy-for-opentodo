//! Application core, independent of the desktop runtime.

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
