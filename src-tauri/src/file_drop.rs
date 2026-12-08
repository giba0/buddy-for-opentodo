//! Files dragged onto Quick Add. Paths come only from native drop events and stay
//! on the Rust side; the WebView receives an opaque ID and may read each file once.

use std::{
    collections::HashMap,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{ipc::Response, AppHandle, DragDropEvent, Manager, State, WebviewWindow, Window};

use crate::{desktop, opentodo_api::MAX_ATTACHMENT_BYTES, pointer};

const CAPTURE_WINDOW: &str = "capture";
const MAX_DROPPED_FILES: usize = 10;
const FOCUS_GRACE: Duration = Duration::from_millis(250);
const DRAG_POLL: Duration = Duration::from_millis(50);
const DRAG_LIMIT: Duration = Duration::from_secs(60);
const DROP_SETTLE: Duration = Duration::from_millis(400);

#[derive(Default)]
pub struct DropState {
    pending: Mutex<HashMap<String, PathBuf>>,
    sequence: AtomicU64,
    drops: AtomicU64,
    hovering: AtomicBool,
}

#[derive(Serialize)]
struct DroppedFile {
    id: String,
    name: String,
    size: u64,
    #[serde(rename = "type")]
    content_type: &'static str,
}

#[derive(Serialize)]
struct DropPayload {
    files: Vec<DroppedFile>,
    rejected: usize,
}

pub fn handle_drag_event(window: &Window, event: &DragDropEvent) {
    if !desktop::is_task_window(window.label()) {
        return;
    }
    let label = window.label();
    let app = window.app_handle();
    let state = app.state::<DropState>();
    match event {
        DragDropEvent::Enter { paths, .. } if !paths.is_empty() => {
            state.hovering.store(true, Ordering::Release);
            dispatch(app, label, "buddy-for-opentodo-drag", "true");
        }
        DragDropEvent::Leave => {
            state.hovering.store(false, Ordering::Release);
            dispatch(app, label, "buddy-for-opentodo-drag", "false");
        }
        DragDropEvent::Drop { paths, .. } => {
            state.hovering.store(false, Ordering::Release);
            state.drops.fetch_add(1, Ordering::AcqRel);
            dispatch(app, label, "buddy-for-opentodo-drag", "false");
            if paths.is_empty() {
                return;
            }
            let payload = register(&state, paths);
            if let Ok(detail) = serde_json::to_string(&payload) {
                dispatch(app, label, "buddy-for-opentodo-files", &detail);
            }
            if label == CAPTURE_WINDOW {
                desktop::focus_capture_window(app);
            }
        }
        _ => {}
    }
}

fn dispatch(app: &AppHandle, label: &str, event: &str, detail_json: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('{event}', {{ detail: {detail_json} }}));"
        ));
    }
}

fn register(state: &DropState, paths: &[PathBuf]) -> DropPayload {
    let mut files = Vec::new();
    let Ok(mut pending) = state.pending.lock() else {
        return DropPayload {
            files,
            rejected: paths.len(),
        };
    };
    pending.clear();
    for path in paths {
        if files.len() == MAX_DROPPED_FILES {
            break;
        }
        let Some((name, size)) = describe(path) else {
            continue;
        };
        let id = format!("drop-{}", state.sequence.fetch_add(1, Ordering::AcqRel));
        pending.insert(id.clone(), path.clone());
        files.push(DroppedFile {
            id,
            content_type: content_type(&name),
            name,
            size,
        });
    }
    DropPayload {
        rejected: paths.len() - files.len(),
        files,
    }
}

/// Accepts regular, non-empty files within the attachment limit.
fn describe(path: &Path) -> Option<(String, u64)> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_ATTACHMENT_BYTES as u64 {
        return None;
    }
    Some((
        path.file_name()?.to_string_lossy().into_owned(),
        metadata.len(),
    ))
}

fn read_bounded(path: &Path) -> Option<Vec<u8>> {
    describe(path)?;
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_ATTACHMENT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() <= MAX_ATTACHMENT_BYTES).then_some(bytes)
}

fn content_type(name: &str) -> &'static str {
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "txt" | "md" | "log" => "text/plain",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
pub async fn read_dropped_file(
    window: WebviewWindow,
    state: State<'_, DropState>,
    id: String,
) -> Result<Response, String> {
    desktop::require_task_window(&window)?;
    let path = state
        .pending
        .lock()
        .map_err(|_| "Could not read the dropped file")?
        .remove(&id)
        .ok_or("The dropped file is no longer available.")?;
    tauri::async_runtime::spawn_blocking(move || read_bounded(&path))
        .await
        .ok()
        .flatten()
        .map(Response::new)
        .ok_or_else(|| "The dropped file could not be read.".into())
}

/// Dismisses Quick Add after it loses focus, unless it is pinned or the pointer
/// is still held down for a drag that may end on it.
pub async fn dismiss_after_focus_loss(app: AppHandle) {
    let drops_before = app.state::<DropState>().drops.load(Ordering::Acquire);
    tokio::time::sleep(FOCUS_GRACE).await;
    if desktop::capture_is_pinned(&app) {
        return;
    }
    if pointer::primary_button_down() {
        let started = Instant::now();
        while pointer::primary_button_down() && started.elapsed() < DRAG_LIMIT {
            tokio::time::sleep(DRAG_POLL).await;
        }
        tokio::time::sleep(DROP_SETTLE).await;
    }
    let state = app.state::<DropState>();
    if desktop::capture_is_pinned(&app)
        || state.hovering.load(Ordering::Acquire)
        || state.drops.load(Ordering::Acquire) != drops_before
    {
        return;
    }
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
        if window.is_visible().unwrap_or(false) && !window.is_focused().unwrap_or(false) {
            let _ = desktop::dismiss_capture_window_from_native(&app, &window);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{content_type, register, DropState};

    #[test]
    fn only_readable_files_are_registered() {
        let manifest = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let payload = register(
            &DropState::default(),
            &[
                manifest.join("Cargo.toml"),
                manifest.join("src"),
                manifest.join("missing"),
            ],
        );
        assert_eq!(payload.files.len(), 1);
        assert_eq!(payload.files[0].name, "Cargo.toml");
        assert_eq!(payload.rejected, 2);
    }

    #[test]
    fn content_types_follow_the_extension() {
        assert_eq!(content_type("Shot.PNG"), "image/png");
        assert_eq!(content_type("noextension"), "application/octet-stream");
    }
}
