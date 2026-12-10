mod account;
mod api_tokens;
#[cfg(target_os = "macos")]
mod app_menu;
mod calendar;
mod daily;
mod desktop;
mod file_drop;
mod habit_board;
mod habits;
mod help;
mod installed_app;
mod lists;
mod lookup;
mod manage;
mod name_cache;
mod notes;
mod notifications;
mod opentodo_api;
mod planner;
mod planner_window;
mod pointer;
mod reminders;
mod reposition;
mod search;
mod server_status;
mod subtasks;
mod task_comments;
mod task_history;
mod task_reminders;
mod task_view;
mod time_format;
mod time_log;
mod timer;
mod trash;
mod tray_panel;
mod tray_tasks;
mod updates;
mod whats_new;
mod workspaces;

use std::{collections::HashSet, sync::Mutex};

use opentodo_api::Owner;
use serde::Serialize;
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, State, WebviewWindow,
};

#[derive(Clone)]
pub(crate) struct ActiveAccount {
    pub(crate) server_origin: String,
    pub(crate) user_id: String,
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
pub(crate) struct AppState {
    active_account: Mutex<Option<ActiveAccount>>,
    // Tasks and notes created in this session; Quick Add may only change these.
    created: Mutex<HashSet<String>>,
}

impl AppState {
    pub(crate) fn remember_created(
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

    fn forget_created(&self) {
        if let Ok(mut created) = self.created.lock() {
            created.clear();
        }
    }

    pub(crate) fn require_created(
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
}

impl ActiveAccount {
    pub(crate) fn key(&self) -> String {
        format!("{}\n{}", self.server_origin, self.user_id)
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
        Ok(())
    }

    pub(crate) fn require_active_account(&self) -> Result<ActiveAccount, String> {
        let account = self
            .active_account
            .lock()
            .map_err(|_| "Could not read the connected account")?
            .clone()
            .ok_or_else(|| "Connect an OpenTodo account before using Quick Add.".to_owned())?;
        if account.encrypted {
            return Err(
                "End-to-end encrypted accounts are not supported by Buddy yet. Use the OpenTodo PWA.".into(),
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
    desktop::require_capture_window(&window)?;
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
fn sign_out(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    desktop_state: State<'_, desktop::DesktopState>,
) -> Result<(), String> {
    desktop::require_capture_window(&window)?;
    // Unsaved text or a drawing in the Planner window is asked about, not lost.
    if planner_window::hold_for_unsaved(&app) {
        return Err("Save or discard your work in the Planner window, then sign out.".into());
    }
    account::forget()?;
    state.set_active_account(None)?;
    // Nothing read for the account stays in memory.
    state.forget_created();
    planner_window::close_if_saved(&app);
    search::clear(&app);
    planner::release(&app);
    notes::forget();
    time_log::forget();
    notifications::forget();
    task_comments::forget();
    subtasks::forget();
    task_view::forget_deleted();
    task_reminders::forget();
    name_cache::forget();
    habit_board::forget();
    trash::forget();
    tray_tasks::wake(&app);
    timer::wake(&app);
    reminders::wake(&app);
    desktop::clear_server_origin(&app, &desktop_state)
}

#[tauri::command]
async fn connect_account(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    token: String,
    allow_plain_http: bool,
    state: State<'_, AppState>,
    desktop_state: State<'_, desktop::DesktopState>,
) -> Result<account::ConnectionResult, String> {
    desktop::require_capture_window(&window)?;
    let account = account::connect(&url, &token, allow_plain_http).await?;
    desktop::set_server_origin(&app, &desktop_state, &account.server_url)?;
    state.set_active_account(Some(ActiveAccount {
        server_origin: account.server_url.clone(),
        user_id: account.account_id.clone(),
        scope: account.scope.clone(),
        encrypted: account.encrypted,
    }))?;
    tray_tasks::wake(&app);
    timer::wake(&app);
    reminders::wake(&app);
    // A Planner window of the previous account is not kept.
    planner_window::close_if_saved(&app);
    Ok(account)
}

#[tauri::command]
async fn preview_quick_add(
    window: WebviewWindow,
    state: State<'_, AppState>,
    line: String,
) -> Result<serde_json::Value, String> {
    if window.label() != "capture" {
        return Err("Quick Add previews are available only in the capture window.".into());
    }
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::parse_quick_add(&account.server_origin, &token, line.trim()).await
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
    let created = opentodo_api::create_quick_add(
        &account.server_origin,
        &token,
        line.trim(),
        &idempotency_key,
        &selected_labels,
        description.as_deref(),
    )
    .await?;
    state.remember_created(&account, Owner::Task, &created.id)?;
    tray_tasks::wake(window.app_handle());
    planner::notify(window.app_handle());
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
    if !desktop::is_task_window(window.label()) {
        return Err("Files can be attached from the OpenTodo window only.".into());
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
async fn transcribe_voice(
    window: WebviewWindow,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<String, String> {
    if window.label() != "capture" {
        return Err("Dictation is available in Quick Add only.".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The recording could not be read.".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| "The recording details are missing.".to_owned())
    };
    let content_type = header("x-content-type")?.to_owned();
    let seconds = header("x-seconds")?
        .parse::<u64>()
        .map_err(|_| "The recording length is invalid.".to_owned())?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::transcribe_voice(
        &account.server_origin,
        &token,
        bytes.clone(),
        &content_type,
        seconds,
    )
    .await
}

#[tauri::command]
async fn append_text(
    window: WebviewWindow,
    state: State<'_, AppState>,
    owner_kind: String,
    owner_id: String,
    text: String,
    append_id: String,
) -> Result<(), String> {
    desktop::require_task_window(&window)?;
    let owner = Owner::parse(&owner_kind)?;
    let account = state.require_active_account()?;
    let token = account::token_for_api(&account.server_origin, &account.user_id)?;
    opentodo_api::append_text(
        &account.server_origin,
        &token,
        owner,
        &owner_id,
        &text,
        &append_id,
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
pub(crate) fn percent_decode(value: &str) -> Result<String, String> {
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
/// The app was started while it was already running.
#[cfg(any(windows, target_os = "linux"))]
fn opened_again(app: &tauri::AppHandle) {
    let app = app.clone();
    // Off the plugin's handler: creating a window there can deadlock on Windows.
    tauri::async_runtime::spawn(async move {
        let connected = app
            .state::<AppState>()
            .active_account
            .lock()
            .is_ok_and(|account| account.is_some());
        if !connected {
            desktop::show_page(&app, desktop::Page::Account);
        } else if planner_window::preferred(&app) {
            desktop::show_page(&app, desktop::Page::Planner);
        }
    });
}

pub fn run() {
    let builder = tauri::Builder::default();

    // First, so that a second copy leaves before it sets anything up. macOS
    // already keeps one copy and reports the click as a reopen.
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        opened_again(app);
    }));

    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .manage(desktop::DesktopState::default())
        .manage(file_drop::DropState::default())
        .manage(search::SearchState::default())
        .manage(tray_tasks::TrayTasks::default())
        .manage(tray_panel::TrayPanel::default())
        .manage(time_format::TimeFormat::default())
        .manage(timer::Timer::default())
        .manage(reminders::Reminders::default())
        .manage(planner::Planner::default())
        .manage(updates::Updates::default())
        .manage(planner_window::PlannerWindowState::default());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());

    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu::build).on_menu_event(|app, event| {
        if event.id().as_ref() == app_menu::QUIT {
            planner_window::quit(app);
        }
    });

    builder
        .on_window_event(|window, event| {
            planner_window::handle_window_event(window, event);
            if matches!(event, tauri::WindowEvent::Focused(false)) && window.label() == "capture" {
                tauri::async_runtime::spawn(file_drop::dismiss_after_focus_loss(
                    window.app_handle().clone(),
                ));
            }
            if matches!(event, tauri::WindowEvent::Focused(false))
                && window.label() == tray_panel::LABEL
            {
                tray_panel::hide(window.app_handle());
            }
            if let tauri::WindowEvent::DragDrop(drag) = event {
                file_drop::handle_drag_event(window, drag);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if matches!(window.label(), "capture" | "tray-panel" | "reminder") {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let restored = account::restore_account();
            let new_installation =
                matches!(restored, account::AccountRestoreResult::NoSavedAccount);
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
            desktop::initialize(app)?;
            if new_installation {
                // Everything is new to them; there is nothing to announce.
                whats_new::mark_seen(app.handle());
            }
            if !has_saved_account {
                desktop::show_page(app.handle(), desktop::Page::Account);
            } else if planner_window::preferred(app.handle()) {
                // Whoever chose a window expects it when the app is opened.
                desktop::show_page(app.handle(), desktop::Page::Planner);
            } else if whats_new::due(app.handle()) {
                // The news is shown over Settings, once after an update.
                desktop::show_page(app.handle(), desktop::Page::Settings);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop::get_saved_server_url,
            get_account_status,
            connect_account,
            sign_out,
            preview_quick_add,
            capture_account_connected,
            capture_suggestions,
            create_quick_add,
            create_note,
            upload_attachment,
            append_text,
            transcribe_voice,
            update_description,
            desktop::set_capture_pinned,
            desktop::set_capture_dialog,
            file_drop::read_dropped_file,
            search::load_search_index,
            search::search_tasks,
            search::clear_search_index,
            tray_tasks::take_requested_task,
            planner::planner_load,
            manage::manage_list,
            task_view::move_task,
            task_view::unplan_task,
            time_log::time_entries,
            time_log::edit_time_entry,
            time_log::delete_time_entry,
            time_log::restore_time_entry,
            task_comments::task_comments,
            task_comments::add_comment,
            task_comments::edit_comment,
            task_comments::delete_comment,
            api_tokens::list_api_tokens,
            api_tokens::revoke_api_token,
            task_history::task_history,
            task_history::task_activity,
            task_history::project_activity,
            task_history::note_history,
            notifications::list_notifications,
            notifications::mark_notification_read,
            server_status::server_status,
            task_comments::set_reactions,
            subtasks::subtasks,
            subtasks::add_subtask,
            task_view::delete_task,
            task_view::restore_task,
            task_reminders::task_reminders,
            task_reminders::add_reminder,
            task_reminders::change_reminder,
            task_reminders::remove_reminder,
            task_view::file_task,
            task_view::place_task,
            reposition::place_item,
            reposition::restore_item,
            task_view::restore_position,
            task_view::task_people,
            habit_board::habit_board,
            habit_board::log_habit_day,
            trash::trash_list,
            trash::trash_restore,
            trash::trash_purge,
            trash::trash_empty,
            notes::list_notes,
            notes::read_note,
            notes::save_note,
            notes::note_attachments,
            notes::save_note_drawing,
            notes::attach_note_file,
            daily::daily_note,
            daily::add_daily_entry,
            daily::daily_note_for_files,
            daily::remove_daily_file,
            daily::check_daily_files,
            notes::add_note,
            lookup::linked_notes,
            lookup::look_up,
            lookup::reach_task,
            notes::file_note,
            notes::note_to_task,
            notes::peek_note,
            notes::undo_note_to_task,
            notes::rename_note,
            notes::trash_note,
            notes::restore_note,
            notes::remove_note_drawing,
            notes::remove_note_file,
            planner_window::open_planner_window,
            planner_window::take_planner_view,
            planner_window::set_planner_unsaved,
            planner_window::close_planner_window,
            planner_window::planner_handoff,
            planner_window::take_handoff,
            planner_window::get_planner_window,
            planner_window::set_planner_window,
            notes::open_note_link,
            notes::attachment_picture,
            desktop::open_daily_note,
            task_view::change_date,
            task_view::reopen_date,
            desktop::set_capture_page,
            desktop::take_requested_page,
            reminders::reminder_data,
            time_format::time_format,
            reminders::reminder_action,
            reminders::reminder_resize,
            reminders::get_reminders_enabled,
            reminders::set_reminders_enabled,
            timer::task_timer,
            timer::capture_timer,
            timer::stop_capture_timer,
            timer::set_task_timer,
            timer::get_timer_in_tray,
            timer::set_timer_in_tray,
            tray_tasks::tray_panel_data,
            tray_tasks::tray_panel_action,
            tray_panel::tray_panel_resize,
            tray_tasks::get_tray_refresh,
            tray_tasks::set_tray_refresh,
            task_view::get_task,
            task_view::update_task,
            task_view::add_task_link,
            task_view::set_task_completed,
            desktop::open_note_in_pwa,
            desktop::open_configured_pwa,
            desktop::open_task_in_pwa,
            desktop::dismiss_capture_window,
            desktop::capture_window_ready,
            desktop::get_capture_shortcut,
            desktop::set_capture_shortcut,
            desktop::get_search_completed,
            desktop::set_search_completed,
            desktop::get_show_main_shortcut,
            desktop::set_show_main_shortcut,
            desktop::get_note_shortcut,
            desktop::get_daily_shortcut,
            desktop::return_to_planner_window,
            desktop::set_daily_shortcut,
            desktop::set_note_shortcut,
            updates::get_update_status,
            updates::set_update_check,
            updates::check_for_update,
            updates::open_update_page,
            help::open_help,
            whats_new::whats_new_due,
            whats_new::whats_new_seen,
            updates::install_update,
            desktop::get_link_target,
            desktop::set_link_target
        ])
        .build(tauri::generate_context!())
        .expect("Failed to run Buddy")
        .run(planner_window::handle_run_event);
}

#[cfg(test)]
mod tests {
    use super::{percent_decode, ActiveAccount, AppState, Owner};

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
            percent_decode("r%C3%A9sum%C3%A9%201.pdf").unwrap(),
            "résumé 1.pdf"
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
}
