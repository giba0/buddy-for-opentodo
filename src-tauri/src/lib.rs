mod health;

#[tauri::command]
fn application_status() -> &'static str {
    opentodo_core::application_status()
}

#[tauri::command]
async fn check_server(url: String) -> Result<opentodo_core::ServerHealth, String> {
    health::check_server(&url).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![application_status, check_server])
        .run(tauri::generate_context!())
        .expect("Failed to run the desktop application");
}
