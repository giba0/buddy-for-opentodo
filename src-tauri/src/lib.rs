mod account;
mod health;

use std::{fs, path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Manager, State};

#[derive(Clone)]
struct ActiveAccount {
    server_origin: String,
    user_id: String,
}

#[derive(Default)]
struct AppState {
    active_account: Mutex<Option<ActiveAccount>>,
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
    }))?;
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
        }),
        _ => None,
    };
    state.set_active_account(active)?;
    Ok(restored)
}

#[tauri::command]
async fn list_inbox_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<opentodo_storage::InboxTask>, String> {
    let account = state.require_active_account()?;
    let path = local_database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = opentodo_storage::LocalStore::open(path)?;
        store.list_inbox_tasks(&account.server_origin, &account.user_id)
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
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = opentodo_storage::LocalStore::open(path)?;
        store.create_inbox_task(&account.server_origin, &account.user_id, &title)
    })
    .await
    .map_err(|_| "Could not save the local task")?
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
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            application_status,
            check_server,
            connect_account,
            restore_account,
            list_inbox_tasks,
            create_inbox_task
        ])
        .run(tauri::generate_context!())
        .expect("Failed to run the desktop application");
}
