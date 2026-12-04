//! Whether the primary mouse button is held anywhere on the desktop. Used to keep
//! Quick Add visible while a file is being dragged towards it.

#[cfg(target_os = "macos")]
pub fn primary_button_down() -> bool {
    tauri_nspanel::objc2_app_kit::NSEvent::pressedMouseButtons() & 1 == 1
}

#[cfg(target_os = "windows")]
pub fn primary_button_down() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
        fn GetSystemMetrics(index: i32) -> i32;
    }
    const SM_SWAPBUTTON: i32 = 23;
    const VK_LBUTTON: i32 = 0x01;
    const VK_RBUTTON: i32 = 0x02;
    // SAFETY: both functions take a plain integer and have no preconditions.
    unsafe {
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
            VK_RBUTTON
        } else {
            VK_LBUTTON
        };
        GetAsyncKeyState(key) < 0
    }
}

/// Linux has no portable way to read this, so the pin keeps Quick Add open there.
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn primary_button_down() -> bool {
    false
}
