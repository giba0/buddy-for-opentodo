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
