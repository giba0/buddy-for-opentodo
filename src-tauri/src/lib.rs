mod account;
mod desktop;
mod health;
mod local_web;

use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use tauri::{AppHandle, Manager, State};

#[derive(Clone)]
struct ActiveAccount {
    server_origin: String,
    user_id: String,
    scope: String,
    encrypted: bool,
}

#[derive(Default)]
struct AppState {
    active_account: Mutex<Option<ActiveAccount>>,
    sync_lock: tokio::sync::Mutex<()>,
    sync_notify: Arc<tokio::sync::Notify>,
}

impl AppState {
    fn set_active_account(&self, account: Option<ActiveAccount>) -> Result<(), String> {
        let mut active = self
            .active_account
            .lock()
            .map_err(|_| "Could not update the active account")?;
        *active = account;
        Ok(())
    }

    fn require_active_account(&self) -> Result<ActiveAccount, String> {
        self.active_account
            .lock()
            .map_err(|_| "Could not read the active account")?
            .clone()
            .ok_or_else(|| "Connect an OpenTodo account before using local tasks".into())
    }
}

#[tauri::command]
fn application_status() -> &'static str {
    opentodo_core::application_status()
}

#[tauri::command]
async fn check_server(url: String) -> Result<opentodo_core::ServerHealth, String> {
    health::check_server(&url).await
}

#[tauri::command]
async fn connect_account(
    url: String,
    token: String,
    state: State<'_, AppState>,
) -> Result<account::ConnectionResult, String> {
    let account = account::connect(&url, &token).await?;
    state.set_active_account(Some(ActiveAccount {
        server_origin: account.server_url.clone(),
        user_id: account.account_id.clone(),
        scope: account.scope.clone(),
        encrypted: account.encrypted,
    }))?;
    state.sync_notify.notify_one();
    Ok(account)
}

#[tauri::command]
async fn restore_account(
    state: State<'_, AppState>,
) -> Result<account::AccountRestoreResult, String> {
    let restored = account::restore_account().await;
    let active = match &restored {
        account::AccountRestoreResult::Restored { account } => Some(ActiveAccount {
            server_origin: account.server_url.clone(),
            user_id: account.account_id.clone(),
            scope: account.scope.clone(),
            encrypted: account.encrypted,
        }),
        _ => None,
    };
    state.set_active_account(active)?;
    if state.require_active_account().is_ok() {
        state.sync_notify.notify_one();
    }
    Ok(restored)
}

#[tauri::command]
async fn get_sync_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<opentodo_storage::SyncStatus, String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.sync_status(&account.server_origin, &account.user_id)
    })
    .await
    .map_err(|_| "Could not read synchronization status")?
}

#[tauri::command]
async fn sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<opentodo_storage::SyncStatus, String> {
    sync_active_account(app, state.inner()).await
}

async fn sync_active_account(
    app: AppHandle,
    state: &AppState,
) -> Result<opentodo_storage::SyncStatus, String> {
    let _guard = state.sync_lock.lock().await;
    let account = match state.require_active_account() {
        Ok(account) => account,
        Err(_) => return Err("No OpenTodo account is connected".into()),
    };
    if account.encrypted {
        return sync_status_with_state(
            app,
            account,
            "locked",
            "Synchronization is paused for this end-to-end encrypted account until encryption support is verified.",
        )
        .await;
    }
    if account.scope == "read" || account.scope == "agent" {
        return sync_status_with_state(
            app,
            account,
            "restricted",
            "This API token does not have permission to synchronize changes.",
        )
        .await;
    }
    let token = account::token_for_sync(&account.server_origin, &account.user_id)?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        let engine = opentodo_sync::SyncEngine::new().map_err(|error| error.message)?;
        match tauri::async_runtime::block_on(engine.run_cycle(
            &mut store,
            &account.server_origin,
            &account.user_id,
            &token,
        )) {
            Ok(status) => Ok(status),
            Err(error) => {
                let mut status = store.sync_status(&account.server_origin, &account.user_id)?;
                status.state = error.state.into();
                status.message = Some(error.message);
                Ok(status)
            }
        }
    })
    .await
    .map_err(|_| "The synchronization worker could not finish")?
}

async fn sync_status_with_state(
    app: AppHandle,
    account: ActiveAccount,
    status: &'static str,
    message: &'static str,
) -> Result<opentodo_storage::SyncStatus, String> {
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.set_sync_status(
            &account.server_origin,
            &account.user_id,
            status,
            Some(message),
        )?;
        let mut result = store.sync_status(&account.server_origin, &account.user_id)?;
        result.state = status.into();
        result.message = Some(message.into());
        Ok(result)
    })
    .await
    .map_err(|_| "Could not read synchronization status")?
}

#[tauri::command]
async fn retry_blocked_sync(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = opentodo_storage::LocalStore::open(path)?;
        store.retry_blocked_operations(&account.server_origin, &account.user_id)
    })
    .await
    .map_err(|_| "Could not retry the pending changes")?
}

#[tauri::command]
async fn list_inbox_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
    include_completed: bool,
    include_deleted: bool,
) -> Result<Vec<opentodo_storage::InboxTask>, String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = opentodo_storage::LocalStore::open(path)?;
        store.list_inbox_tasks(
            &account.server_origin,
            &account.user_id,
            include_completed,
            include_deleted,
        )
    })
    .await
    .map_err(|_| "Could not read local tasks")?
}

#[tauri::command]
async fn create_inbox_task(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
) -> Result<opentodo_storage::InboxTask, String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.create_inbox_task(&account.server_origin, &account.user_id, &title)
    })
    .await
    .map_err(|_| "Could not save the local task")??;
    state.sync_notify.notify_one();
    Ok(task)
}

#[tauri::command]
async fn update_inbox_task(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    title: String,
    description: String,
) -> Result<opentodo_storage::InboxTask, String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.update_inbox_task(
            &account.server_origin,
            &account.user_id,
            &task_id,
            &title,
            &description,
        )
    })
    .await
    .map_err(|_| "Could not save the task changes")??;
    state.sync_notify.notify_one();
    Ok(task)
}

#[tauri::command]
async fn set_inbox_task_completed(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    completed: bool,
) -> Result<(), String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.set_inbox_task_completed(
            &account.server_origin,
            &account.user_id,
            &task_id,
            completed,
        )
    })
    .await
    .map_err(|_| "Could not update the task status")??;
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
async fn move_inbox_task_to_trash(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.move_inbox_task_to_trash(&account.server_origin, &account.user_id, &task_id)
    })
    .await
    .map_err(|_| "Could not move the task to the Trash")??;
    state.sync_notify.notify_one();
    Ok(())
}

#[tauri::command]
async fn restore_inbox_task(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.restore_inbox_task(&account.server_origin, &account.user_id, &task_id)
    })
    .await
    .map_err(|_| "Could not restore the task")??;
    state.sync_notify.notify_one();
    Ok(())
}

fn local_database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "Could not locate local application storage")?;
    fs::create_dir_all(&directory).map_err(|_| "Could not prepare local application storage")?;
    Ok(directory.join("opentodo.sqlite3"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(AppState::default());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());

    builder
        .manage(desktop::DesktopState::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(false)) && window.label() == "capture" {
                let window = window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    if window.is_visible().unwrap_or(false) && !window.is_focused().unwrap_or(false)
                    {
                        let _ = window.hide();
                    }
                });
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if matches!(window.label(), "main" | "server-main" | "capture") {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Err(error) = notify_rust::set_application(&app.config().identifier) {
                eprintln!("Could not set the OpenTodo macOS notification identity: {error}");
            }

            desktop::initialize(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            application_status,
            desktop::capture_window_ready,
            desktop::show_main_window_from_capture,
            desktop::open_task_in_main,
            desktop::show_native_notification,
            desktop::get_capture_shortcut,
            desktop::set_capture_shortcut,
            desktop::get_show_main_shortcut,
            desktop::set_show_main_shortcut,
            desktop::connect_server,
            check_server,
            connect_account,
            restore_account,
            get_sync_status,
            sync_now,
            retry_blocked_sync,
            list_inbox_tasks,
            create_inbox_task,
            update_inbox_task,
            set_inbox_task_completed,
            move_inbox_task_to_trash,
            restore_inbox_task
        ])
        .run(tauri::generate_context!())
        .expect("Failed to run the desktop application");
}
