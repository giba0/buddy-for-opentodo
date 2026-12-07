//! Tells the user when a newer Buddy release exists. It only asks GitHub for the
//! list of releases; downloading and installing stay with the user.

use std::{
    sync::Mutex,
    time::{Duration, SystemTime},
};

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    AppHandle, Manager, WebviewWindow,
};
use tauri_plugin_updater::UpdaterExt;

use crate::{desktop, tray_panel};

const RELEASES_URL: &str =
    "https://api.github.com/repos/giba0/buddy-for-opentodo/releases?per_page=5";
/// The page opened for a version. Addresses in the response are never used.
const RELEASE_PAGE: &str = "https://github.com/giba0/buddy-for-opentodo/releases/tag/v";
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const SETTING_FILE: &str = "update-check.txt";
const FIRST_CHECK_AFTER: Duration = Duration::from_secs(15);
const WAKE_EVERY: Duration = Duration::from_secs(60 * 60);
const INSTALL_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
pub const MENU_ID: &str = "download-update";

#[derive(Default)]
pub struct Updates {
    available: Mutex<Option<Version>>,
    last_check: Mutex<Option<SystemTime>>,
    tray_menu: Mutex<Option<Menu<tauri::Wry>>>,
    tray_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    current: &'static str,
    available: Option<String>,
    enabled: bool,
    /// Whether this install can be replaced from inside the app.
    can_install: bool,
}

/// macOS and Windows can; on Linux only an AppImage can, because a deb or rpm
/// needs the package manager.
fn can_install() -> bool {
    cfg!(any(target_os = "macos", target_os = "windows")) || std::env::var_os("APPIMAGE").is_some()
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
}

/// The highest published version above `current`. Previews count, because every
/// release so far is one.
fn newer_release(body: &[u8], current: &Version) -> Result<Option<Version>, String> {
    let releases: Vec<Release> =
        serde_json::from_slice(body).map_err(|_| "The list of releases was not understood")?;
    Ok(releases
        .iter()
        .filter(|release| !release.draft)
        .filter_map(|release| release.tag_name.strip_prefix('v'))
        .filter_map(|tag| Version::parse(tag).ok())
        .filter(|version| version > current)
        .max())
}

async fn fetch_newer_release() -> Result<Option<Version>, String> {
    let unreachable = |_| "Could not check for a new version".to_owned();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .user_agent("buddy-for-opentodo")
        .build()
        .map_err(unreachable)?;
    let mut response = client
        .get(RELEASES_URL)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(unreachable)?;
    if !response.status().is_success() {
        return Err("Could not check for a new version".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("The list of releases is too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    let current = Version::parse(env!("CARGO_PKG_VERSION"))
        .map_err(|_| "Could not read the installed version")?;
    newer_release(&body, &current)
}

fn enabled(app: &AppHandle) -> bool {
    desktop::read_setting(app, SETTING_FILE).is_none_or(|value| value != "off")
}

fn status(app: &AppHandle) -> UpdateStatus {
    let available = app
        .state::<Updates>()
        .available
        .lock()
        .ok()
        .and_then(|version| version.as_ref().map(Version::to_string));
    UpdateStatus {
        current: env!("CARGO_PKG_VERSION"),
        available,
        enabled: enabled(app),
        can_install: can_install(),
    }
}

const TRAY_ID: &str = "main-tray";
const TOOLTIP: &str = "Buddy for OpenTodo (Unofficial)";

/// The version only: the pages that show a notice get no task data from here.
fn require_notice_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == tray_panel::LABEL {
        Ok(())
    } else {
        desktop::require_capture_window(window)
    }
}

/// `rgba` with a dot in the top right corner, set in a clear ring so that it
/// reads on a glyph. On macOS the icon is a template, so only its alpha counts.
fn with_dot(rgba: &[u8], width: u32, height: u32, color: [u8; 4]) -> Vec<u8> {
    let mut out = rgba.to_vec();
    let (w, h) = (f64::from(width), f64::from(height));
    let (cx, cy, radius) = (w * 0.76, h * 0.24, w.min(h) * 0.19);
    for y in 0..height {
        for x in 0..width {
            let distance = (f64::from(x) + 0.5 - cx).hypot(f64::from(y) + 0.5 - cy);
            let at = ((y * width + x) * 4) as usize;
            if distance <= radius {
                out[at..at + 4].copy_from_slice(&color);
            } else if distance <= radius * 1.5 {
                out[at + 3] = 0;
            }
        }
    }
    out
}

/// The tray icon, marked while a newer version is known.
fn set_tray_marker(app: &AppHandle, version: Option<&Version>) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    #[cfg(target_os = "macos")]
    let (base, color) = (
        Image::from_bytes(include_bytes!("../icons/tray-icon.png")).ok(),
        [0, 0, 0, 255],
    );
    #[cfg(not(target_os = "macos"))]
    let (base, color) = (app.default_window_icon().cloned(), [0, 122, 87, 255]);
    let Some(base) = base else {
        return;
    };
    let icon = if version.is_some() {
        Image::new_owned(
            with_dot(base.rgba(), base.width(), base.height(), color),
            base.width(),
            base.height(),
        )
    } else {
        base
    };
    #[cfg(target_os = "macos")]
    let _ = tray.set_icon_templated(Some(icon));
    #[cfg(not(target_os = "macos"))]
    let _ = tray.set_icon(Some(icon));
    let tooltip = version.map_or_else(
        || TOOLTIP.to_owned(),
        |version| format!("{TOOLTIP}: version {version} is available"),
    );
    let _ = tray.set_tooltip(Some(tooltip));
}

/// Remembers the answer and shows or removes the tray menu entry for it.
fn publish(app: &AppHandle, version: Option<Version>) {
    let updates = app.state::<Updates>();
    if let Ok(mut available) = updates.available.lock() {
        available.clone_from(&version);
    }
    set_tray_marker(app, version.as_ref());
    let (Ok(menu), Ok(mut item)) = (updates.tray_menu.lock(), updates.tray_item.lock()) else {
        return;
    };
    let Some(menu) = menu.as_ref() else {
        return;
    };
    if let Some(old) = item.take() {
        let _ = menu.remove(&old);
    }
    if let Some(version) = version {
        let label = format!("Download Buddy {version}\u{2026}");
        if let Ok(new) = MenuItem::with_id(app, MENU_ID, label, true, None::<&str>) {
            if menu.insert(&new, 0).is_ok() {
                *item = Some(new);
            }
        }
    }
}

async fn check(app: &AppHandle) -> Result<(), String> {
    if let Ok(mut last) = app.state::<Updates>().last_check.lock() {
        *last = Some(SystemTime::now());
    }
    let version = fetch_newer_release().await?;
    // The setting may have been turned off while waiting.
    if enabled(app) {
        publish(app, version);
    }
    Ok(())
}

/// A day of wall-clock time, so that a computer that slept still checks.
fn due(last: Option<SystemTime>, now: SystemTime) -> bool {
    last.is_none_or(|last| {
        now.duration_since(last)
            .map_or(true, |passed| passed >= CHECK_EVERY)
    })
}

pub fn start(app: &AppHandle, tray_menu: Menu<tauri::Wry>) {
    if let Ok(mut menu) = app.state::<Updates>().tray_menu.lock() {
        *menu = Some(tray_menu);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_AFTER).await;
        loop {
            let last = app
                .state::<Updates>()
                .last_check
                .lock()
                .ok()
                .and_then(|last| *last);
            if enabled(&app) && due(last, SystemTime::now()) {
                // Offline or rate limited: the next day will do.
                let _ = check(&app).await;
            }
            tokio::time::sleep(WAKE_EVERY).await;
        }
    });
}

pub fn open_release_page(app: &AppHandle) -> Result<(), String> {
    let version = status(app).available.ok_or("No newer version is known")?;
    tauri_plugin_opener::open_url(format!("{RELEASE_PAGE}{version}"), None::<&str>)
        .map_err(|_| "Could not open the download page".to_owned())
}

#[tauri::command]
pub fn get_update_status(app: AppHandle, window: WebviewWindow) -> Result<UpdateStatus, String> {
    require_notice_window(&window)?;
    Ok(status(&app))
}

#[tauri::command]
pub async fn set_update_check(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<UpdateStatus, String> {
    desktop::require_capture_window(&window)?;
    desktop::write_setting(&app, SETTING_FILE, if enabled { "on" } else { "off" })?;
    if enabled {
        let _ = check(&app).await;
    } else {
        publish(&app, None);
    }
    Ok(status(&app))
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<UpdateStatus, String> {
    desktop::require_capture_window(&window)?;
    if !enabled(&app) {
        return Err("Turn on version checks first".into());
    }
    check(&app).await?;
    Ok(status(&app))
}

#[tauri::command]
pub fn open_update_page(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    require_notice_window(&window)?;
    open_release_page(&app)
}

/// Downloads the update the updater finds, checks its signature, installs it,
/// and restarts. Only the user's press of the button starts it.
#[tauri::command]
pub async fn install_update(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    if !enabled(&app) {
        return Err("Turn on version checks first".into());
    }
    if !can_install() {
        return Err(
            "This installation cannot be updated from the app. Use the download page.".into(),
        );
    }
    let updater = app
        .updater_builder()
        .timeout(INSTALL_TIMEOUT)
        .build()
        .map_err(|_| "Could not start the update".to_owned())?;
    let update = updater
        .check()
        .await
        .map_err(|_| "Could not reach the update. Use the download page.".to_owned())?
        .ok_or("This version cannot be installed from the app. Use the download page.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| "The update could not be installed. Use the download page.".to_owned())?;
    // Windows exits by itself once the installer is running.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> Version {
        Version::parse(text).unwrap()
    }

    #[test]
    fn the_marker_draws_a_dot_in_a_clear_ring_and_leaves_the_rest() {
        let size = 32u32;
        let glyph = vec![9u8; (size * size * 4) as usize];
        let marked = with_dot(&glyph, size, size, [1, 2, 3, 255]);
        let pixel = |x: u32, y: u32| {
            let at = ((y * size + x) * 4) as usize;
            marked[at..at + 4].to_vec()
        };
        assert_eq!(pixel(24, 8), vec![1, 2, 3, 255], "the dot");
        assert_eq!(pixel(24, 0)[3], 0, "the ring is cleared");
        assert_eq!(pixel(2, 30), vec![9, 9, 9, 9], "the rest is untouched");
        assert_eq!(marked.len(), glyph.len());
    }

    #[test]
    fn offers_the_highest_newer_published_version() {
        let body = br#"[
            {"tag_name":"v0.4.2-alpha.1","draft":false},
            {"tag_name":"v0.9.0","draft":true},
            {"tag_name":"v0.5.0-alpha.1"},
            {"tag_name":"nightly"},
            {"tag_name":"v0.4.0-alpha.1"}
        ]"#;
        assert_eq!(
            newer_release(body, &version("0.4.1-alpha.1")).unwrap(),
            Some(version("0.5.0-alpha.1"))
        );
        assert_eq!(
            newer_release(body, &version("0.5.0-alpha.1")).unwrap(),
            None
        );
    }

    #[test]
    fn a_final_release_is_newer_than_its_previews() {
        let body = br#"[{"tag_name":"v0.4.1"}]"#;
        assert_eq!(
            newer_release(body, &version("0.4.1-alpha.1")).unwrap(),
            Some(version("0.4.1"))
        );
    }

    #[test]
    fn an_unexpected_answer_is_an_error() {
        assert!(newer_release(br#"{"message":"rate limited"}"#, &version("0.4.1")).is_err());
    }

    #[test]
    fn checks_once_a_day() {
        let now = SystemTime::now();
        assert!(due(None, now));
        assert!(!due(Some(now - Duration::from_secs(3600)), now));
        assert!(due(Some(now - CHECK_EVERY), now));
    }
}
