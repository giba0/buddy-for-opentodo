mod account;
mod desktop;
mod file_drop;
mod opentodo_api;
mod pointer;

use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::Instant,
};

use opentodo_api::Owner;
use serde::Serialize;
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, State, WebviewWindow,
};

#[derive(Clone)]
struct ActiveAccount {
    server_origin: String,
    user_id: String,
    scope: String,
    encrypted: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountStatus {
    server_origin: String,
    scope: String,
    encrypted: bool,
}

#[derive(Default)]
struct AppState {
    active_account: Mutex<Option<ActiveAccount>>,
    quick_add_parses: Mutex<HashMap<String, CachedQuickAddParse>>,
    // Tasks and notes created in this session; Quick Add may only change these.
    created: Mutex<HashSet<String>>,
}

struct CachedQuickAddParse {
    account_key: String,
    line: String,
    parsed: serde_json::Value,
    created_at: Instant,
}

const MAX_QUICK_ADD_PARSES: usize = 128;

impl AppState {
    fn remember_parse(
        &self,
        idempotency_key: &str,
        account: &ActiveAccount,
        line: &str,
        parsed: serde_json::Value,
    ) -> Result<(), String> {
        let account_key = format!("{}\n{}", account.server_origin, account.user_id);
        let mut entries = self
            .quick_add_parses
            .lock()
            .map_err(|_| "Could not cache the Quick Add preview")?;
        if !entries.contains_key(idempotency_key) && entries.len() >= MAX_QUICK_ADD_PARSES {
            if let Some(oldest_key) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.created_at)
                .map(|(key, _)| key.clone())
            {
                entries.remove(&oldest_key);
            }
        }
        entries.insert(
            idempotency_key.to_owned(),
            CachedQuickAddParse {
                account_key,
                line: line.to_owned(),
                parsed,
                created_at: Instant::now(),
            },
        );
        Ok(())
    }

    fn cached_parse(
        &self,
        idempotency_key: &str,
        account: &ActiveAccount,
        line: &str,
    ) -> Result<Option<serde_json::Value>, String> {
        let account_key = format!("{}\n{}", account.server_origin, account.user_id);
        let mut entries = self
            .quick_add_parses
            .lock()
            .map_err(|_| "Could not read the Quick Add preview")?;
        match entries.get_mut(idempotency_key) {
            Some(entry) if entry.account_key == account_key && entry.line == line => {
                entry.created_at = Instant::now();
                Ok(Some(entry.parsed.clone()))
            }
            Some(_) => Err("This Quick Add request no longer matches its preview. Edit the task and try again.".into()),
            None => Ok(None),
        }
    }

    fn remember_created(
        &self,
        account: &ActiveAccount,
        owner: Owner,
        id: &str,
    ) -> Result<(), String> {
        self.created
            .lock()
            .map_err(|_| "Could not track the new item")?
            .insert(created_key(account, owner, id));
        Ok(())
    }

    fn require_created(
        &self,
        account: &ActiveAccount,
        owner: Owner,
        id: &str,
    ) -> Result<(), String> {
        let known = self
            .created
            .lock()
            .map_err(|_| "Could not read the new item")?
            .contains(&created_key(account, owner, id));
        if known {
            Ok(())
        } else {
            Err("Quick Add can only change an item it has just created.".into())
        }
    }

    fn forget_parse(&self, idempotency_key: &str) -> Result<(), String> {
        self.quick_add_parses
            .lock()
            .map_err(|_| "Could not clear the Quick Add preview")?
            .remove(idempotency_key);
        Ok(())
    }
}

fn created_key(account: &ActiveAccount, owner: Owner, id: &str) -> String {
    format!(
        "{}\n{}\n{}\n{id}",
        account.server_origin,
        account.user_id,
        owner.collection()
    )
}

impl AppState {
    fn set_active_account(&self, account: Option<ActiveAccount>) -> Result<(), String> {
        let mut active = self
            .active_account
            .lock()
            .map_err(|_| "Could not update the connected account")?;
        *active = account;
        self.quick_add_parses
            .lock()
            .map_err(|_| "Could not clear pending Quick Add previews")?
            .clear();
        Ok(())
    }

    fn require_active_account(&self) -> Result<ActiveAccount, String> {
        let account = self
            .active_account
            .lock()
            .map_err(|_| "Could not read the connected account")?
            .clone()
            .ok_or_else(|| "Connect an OpenTodo account before using Quick Add.".to_owned())?;
        if account.encrypted {
            return Err(
                "End-to-end encrypted accounts are not supported by this companion yet. Use the OpenTodo PWA.".into(),
            );
        }
        if account.scope != "full" {
            return Err(
                "Quick Add needs an API token with full access. Reconnect with a full-access token.".into(),
            );
        }
        Ok(account)
    }
}

#[tauri::command]
fn get_account_status(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<AccountStatus>, String> {
    if window.label() != "desktop-settings" {
        return Err("Account information is available only in desktop settings.".into());
    }
    let account = state
        .active_account
        .lock()
        .map_err(|_| "Could not read the connected account")?
        .clone();
    Ok(account.map(|account| AccountStatus {
        server_origin: account.server_origin,
        scope: account.scope,
        encrypted: account.encrypted,
    }))
}

#[tauri::command]
async fn connect_account(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    token: String,
    state: State<'_, AppState>,
    desktop_state: State<'_, desktop::DesktopState>,
) -> Result<account::ConnectionResult, String> {
    if !matches!(window.label(), "main" | "desktop-settings") {
        return Err("Account connection is available only in setup and settings.".into());
    }
    let source_window = window.label().to_owned();
    let account = account::connect(&url, &token).await?;
    desktop::set_server_origin(&app, &desktop_state, &account.server_url)?;
    state.set_active_account(Some(ActiveAccount {
        server_origin: account.server_url.clone(),
        user_id: account.account_id.clone(),
        scope: account.scope.clone(),
        encrypted: account.encrypted,
    }))?;
    desktop::complete_account_setup(&app, &source_window);
    Ok(account)
}

#[tauri::command]
async fn preview_quick_add(
    window: WebviewWindow,
    state: State<'_, AppState>,
    line: String,
    idempotency_key: String,
) -> Result<serde_json::Value, String> {
    if window.label() != "capture" {
        return Err("Quick Add previews are available only in the capture window.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let line = line.trim();
    let parsed =
        opentodo_api::parse_quick_add(&account.server_origin, &token, line, &idempotency_key)
            .await?;
    state.remember_parse(&idempotency_key, &account, line, parsed.clone())?;
    Ok(parsed)
}

#[tauri::command]
fn capture_account_connected(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    if window.label() != "capture" {
        return Err("Account status is available from the Quick Add window only.".into());
    }
    Ok(state.require_active_account().is_ok())
}

#[tauri::command]
async fn capture_suggestions(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<opentodo_api::CaptureSuggestions, String> {
    if window.label() != "capture" {
        return Err("Quick Add suggestions are available from the capture window only.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::list_capture_suggestions(&account.server_origin, &token).await
}

#[tauri::command]
async fn create_quick_add(
    window: WebviewWindow,
    state: State<'_, AppState>,
    line: String,
    idempotency_key: String,
    selected_labels: Vec<opentodo_api::SelectedCaptureLabel>,
    description: Option<String>,
) -> Result<opentodo_api::CreatedTask, String> {
    if window.label() != "capture" {
        return Err("Tasks can be created through Quick Add only.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let line = line.trim();
    let parsed = match state.cached_parse(&idempotency_key, &account, line)? {
        Some(parsed) => parsed,
        None => {
            let parsed = opentodo_api::parse_quick_add(
                &account.server_origin,
                &token,
                line,
                &idempotency_key,
            )
            .await?;
            state.remember_parse(&idempotency_key, &account, line, parsed.clone())?;
            parsed
        }
    };
    let created = opentodo_api::create_quick_add(
        &account.server_origin,
        &token,
        line,
        &idempotency_key,
        Some(parsed),
        &selected_labels,
        description.as_deref(),
    )
    .await?;
    state.forget_parse(&idempotency_key)?;
    state.remember_created(&account, Owner::Task, &created.id)?;
    Ok(created)
}

#[tauri::command]
async fn create_note(
    window: WebviewWindow,
    state: State<'_, AppState>,
    note: opentodo_api::NewNote,
    idempotency_key: String,
) -> Result<opentodo_api::CreatedNote, String> {
    if window.label() != "capture" {
        return Err("Notes can be created through Quick Add only.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    let created =
        opentodo_api::create_note(&account.server_origin, &token, &note, &idempotency_key).await?;
    state.remember_created(&account, Owner::Note, &created.id)?;
    Ok(created)
}

#[tauri::command]
async fn upload_attachment(
    window: WebviewWindow,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<String, String> {
    if window.label() != "capture" {
        return Err("Files can be attached through Quick Add only.".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file could not be read.".into());
    };
    if bytes.len() > opentodo_api::MAX_ATTACHMENT_BYTES {
        return Err("Attach a non-empty file of at most 25 MB.".into());
    }
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| "The file details are missing.".to_owned())
    };
    let owner = Owner::parse(header("x-owner-kind")?)?;
    let owner_id = header("x-owner-id")?.to_owned();
    let idempotency_key = header("x-idempotency-key")?.to_owned();
    let attachment = opentodo_api::NewAttachment {
        file_name: percent_decode(header("x-file-name")?)?,
        content_type: header("x-content-type")?.to_owned(),
        bytes: bytes.clone(),
    };
    let account = state.require_active_account()?;
    state.require_created(&account, owner, &owner_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::upload_attachment(
        &account.server_origin,
        &token,
        owner,
        &owner_id,
        attachment,
        &idempotency_key,
    )
    .await
}

#[tauri::command]
async fn update_description(
    window: WebviewWindow,
    state: State<'_, AppState>,
    owner_kind: String,
    owner_id: String,
    body: String,
    body_version: String,
) -> Result<String, String> {
    if window.label() != "capture" {
        return Err("Text can be updated through Quick Add only.".into());
    }
    let account = state.require_active_account()?;
    let owner = Owner::parse(&owner_kind)?;
    state.require_created(&account, owner, &owner_id)?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::update_description(
        &account.server_origin,
        &token,
        owner,
        &owner_id,
        &body,
        &body_version,
    )
    .await
}

/// Decodes the output of `encodeURIComponent`, which carries file names in headers.
fn percent_decode(value: &str) -> Result<String, String> {
    let invalid = || "The file name is invalid.".to_owned();
    let mut bytes = value.bytes();
    let mut decoded = Vec::with_capacity(value.len());
    while let Some(byte) = bytes.next() {
        if byte != b'%' {
            decoded.push(byte);
            continue;
        }
        let high = bytes.next().and_then(|digit| (digit as char).to_digit(16));
        let low = bytes.next().and_then(|digit| (digit as char).to_digit(16));
        match (high, low) {
            (Some(high), Some(low)) => decoded.push((high * 16 + low) as u8),
            _ => return Err(invalid()),
        }
    }
    String::from_utf8(decoded).map_err(|_| invalid())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .manage(desktop::DesktopState::default())
        .manage(file_drop::DropState::default());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());

    builder
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(false)) && window.label() == "capture" {
                tauri::async_runtime::spawn(file_drop::dismiss_after_focus_loss(
                    window.app_handle().clone(),
                ));
            }
            if let tauri::WindowEvent::DragDrop(drag) = event {
                file_drop::handle_drag_event(window, drag);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if matches!(window.label(), "main" | "desktop-settings" | "capture") {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let restored = account::restore_account();
            let account = match restored {
                account::AccountRestoreResult::Restored { account } => Some(account),
                _ => None,
            };
            let has_saved_account = account.is_some();
            if let Some(account) = account {
                let state = app.state::<AppState>();
                state.set_active_account(Some(ActiveAccount {
                    server_origin: account.server_url.clone(),
                    user_id: account.account_id.clone(),
                    scope: account.scope.clone(),
                    encrypted: account.encrypted,
                }))?;
                let desktop_state = app.state::<desktop::DesktopState>();
                desktop::set_server_origin(app.handle(), &desktop_state, &account.server_url)
                    .map_err(std::io::Error::other)?;
            }
            desktop::initialize(app, has_saved_account)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop::get_saved_server_url,
            get_account_status,
            connect_account,
            preview_quick_add,
            capture_account_connected,
            capture_suggestions,
            create_quick_add,
            create_note,
            upload_attachment,
            update_description,
            desktop::set_capture_pinned,
            desktop::set_capture_dialog,
            file_drop::read_dropped_file,
            desktop::open_note_in_pwa,
            desktop::open_configured_pwa,
            desktop::open_account_setup,
            desktop::open_task_in_pwa,
            desktop::dismiss_capture_window,
            desktop::capture_window_ready,
            desktop::get_capture_shortcut,
            desktop::set_capture_shortcut,
            desktop::get_show_main_shortcut,
            desktop::set_show_main_shortcut
        ])
        .run(tauri::generate_context!())
        .expect("Failed to run the desktop companion");
}

#[cfg(test)]
mod quick_add_cache_tests {
    use serde_json::json;

    use super::{percent_decode, ActiveAccount, AppState, Owner, MAX_QUICK_ADD_PARSES};

    #[test]
    fn only_items_created_by_this_account_can_be_changed() {
        let state = AppState::default();
        let account = make_account("user-a");
        state
            .remember_created(&account, Owner::Note, "id-1")
            .unwrap();
        assert!(state.require_created(&account, Owner::Note, "id-1").is_ok());
        assert!(state
            .require_created(&account, Owner::Task, "id-1")
            .is_err());
        assert!(state
            .require_created(&account, Owner::Note, "id-2")
            .is_err());
        assert!(state
            .require_created(&make_account("user-b"), Owner::Note, "id-1")
            .is_err());
    }

    #[test]
    fn file_names_are_decoded_from_headers() {
        assert_eq!(
            percent_decode("rela%C3%A7%C3%A3o%201.pdf").unwrap(),
            "relação 1.pdf"
        );
        assert!(percent_decode("bad%2").is_err());
    }

    fn make_account(user_id: &str) -> ActiveAccount {
        ActiveAccount {
            server_origin: "https://todo.example.com".into(),
            user_id: user_id.into(),
            scope: "full".into(),
            encrypted: false,
        }
    }

    #[test]
    fn cached_parse_is_bound_to_the_same_account_and_line() {
        let state = AppState::default();
        let account = make_account("user-a");
        let parsed = json!({ "title": "Call Alex", "fields": { "due": { "date": "2026-12-05" } } });

        state
            .remember_parse("request-1", &account, "Call Alex tomorrow", parsed.clone())
            .unwrap();

        assert_eq!(
            state
                .cached_parse("request-1", &account, "Call Alex tomorrow")
                .unwrap(),
            Some(parsed)
        );
        assert!(state
            .cached_parse("request-1", &account, "Call Alex today")
            .is_err());
        assert!(state
            .cached_parse("request-1", &make_account("user-b"), "Call Alex tomorrow")
            .is_err());
    }

    #[test]
    fn cached_parse_survives_retries_until_evicted_or_successfully_cleared() {
        let state = AppState::default();
        let account = make_account("user-a");
        let parsed = json!({ "title": "Call Alex", "fields": {} });
        state
            .remember_parse("request-1", &account, "Call Alex", parsed.clone())
            .unwrap();

        for _ in 0..3 {
            assert_eq!(
                state
                    .cached_parse("request-1", &account, "Call Alex")
                    .unwrap(),
                Some(parsed.clone())
            );
        }

        state.forget_parse("request-1").unwrap();
        assert_eq!(
            state
                .cached_parse("request-1", &account, "Call Alex")
                .unwrap(),
            None
        );
    }

    #[test]
    fn parse_cache_is_bounded_and_evicts_the_oldest_request() {
        let state = AppState::default();
        let account = make_account("user-a");
        for index in 0..MAX_QUICK_ADD_PARSES {
            let key = format!("request-{index}");
            let line = format!("Task {index}");
            state
                .remember_parse(
                    &key,
                    &account,
                    &line,
                    json!({ "title": line, "fields": {} }),
                )
                .unwrap();
        }
        assert!(state
            .cached_parse("request-0", &account, "Task 0")
            .unwrap()
            .is_some());
        state
            .remember_parse(
                &format!("request-{MAX_QUICK_ADD_PARSES}"),
                &account,
                &format!("Task {MAX_QUICK_ADD_PARSES}"),
                json!({ "title": format!("Task {MAX_QUICK_ADD_PARSES}"), "fields": {} }),
            )
            .unwrap();

        assert!(state
            .cached_parse("request-0", &account, "Task 0")
            .unwrap()
            .is_some());
        assert!(state
            .cached_parse(
                &format!("request-{MAX_QUICK_ADD_PARSES}"),
                &account,
                &format!("Task {MAX_QUICK_ADD_PARSES}")
            )
            .unwrap()
            .is_some());
        assert_eq!(
            state.quick_add_parses.lock().unwrap().len(),
            MAX_QUICK_ADD_PARSES
        );
    }
}
