//! Reporting a problem, suggesting a feature, the guide, and supporting the
//! author. The addresses are fixed: only the version and the system are added, and only to a report the
//! user reads and sends on GitHub.

use serde::Deserialize;
use tauri::WebviewWindow;

use crate::desktop;

const REPOSITORY: &str = "https://github.com/giba0/buddy-for-opentodo";

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Topic {
    Problem,
    Idea,
    Guide,
    Support,
}

fn system() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "macOS (Apple silicon)",
        ("macos", _) => "macOS (Intel)",
        ("windows", _) => "Windows",
        _ => "Linux",
    }
}

/// Wayland and X11 behave differently, so a report says which one.
fn session() -> Option<&'static str> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    match std::env::var("XDG_SESSION_TYPE").as_deref() {
        Ok("wayland") => Some("Wayland"),
        Ok("x11") => Some("X11"),
        _ => None,
    }
}

fn address(topic: Topic, version: &str) -> String {
    match topic {
        Topic::Guide => format!("{REPOSITORY}/blob/main/guide/README.md"),
        // The same address as `.github/FUNDING.yml`.
        Topic::Support => "https://buymeacoffee.com/giba".to_owned(),
        Topic::Idea => format!("{REPOSITORY}/issues/new?template=feature_request.yml"),
        Topic::Problem => {
            let mut details = system().to_owned();
            if let Some(session) = session() {
                details = format!("{details}, {session}");
            }
            // The keys are the field ids of the bug report form.
            reqwest::Url::parse_with_params(
                &format!("{REPOSITORY}/issues/new"),
                [
                    ("template", "bug_report.yml"),
                    ("version", version),
                    ("details", &format!("{details}; ")),
                ],
            )
            .map(String::from)
            .unwrap_or_else(|_| format!("{REPOSITORY}/issues/new?template=bug_report.yml"))
        }
    }
}

pub fn open(topic: Topic) -> Result<(), String> {
    tauri_plugin_opener::open_url(address(topic, env!("CARGO_PKG_VERSION")), None::<&str>)
        .map_err(|_| "Could not open the browser.".to_owned())
}

#[tauri::command]
pub fn open_help(window: WebviewWindow, topic: Topic) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    open(topic)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_carries_only_the_version_and_the_system() {
        let url = reqwest::Url::parse(&address(Topic::Problem, "1.2.3-alpha.1")).unwrap();
        assert_eq!(url.host_str(), Some("github.com"));
        let keys: Vec<_> = url.query_pairs().map(|(key, _)| key.into_owned()).collect();
        assert_eq!(keys, ["template", "version", "details"]);
        assert!(url.query_pairs().any(|(_, value)| value == "1.2.3-alpha.1"));
        assert!(include_str!("../../.github/ISSUE_TEMPLATE/bug_report.yml").contains("id: details"));
        assert!(address(Topic::Idea, "1.0.0").ends_with("template=feature_request.yml"));
        // Nothing about this computer goes with the support link.
        assert_eq!(
            address(Topic::Support, "1.0.0"),
            "https://buymeacoffee.com/giba"
        );
    }
}
