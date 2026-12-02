#[tauri::command]
fn application_status() -> &'static str {
    opentodo_core::application_status()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![application_status])
        .run(tauri::generate_context!())
        .expect("Failed to run the desktop application");
}
