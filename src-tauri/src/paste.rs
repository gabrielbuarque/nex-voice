use arboard::Clipboard;
use enigo::{
    Direction::{Click, Press, Release},
    Enigo, Key, Keyboard, Settings,
};
use std::thread;
use std::time::Duration;

use crate::store::PasteMode;

/// Captures a lightweight identifier for the currently focused OS window
/// so we never paste/send text into a different app if the user switches focus.
pub fn current_foreground_window_id() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() {
            None
        } else {
            Some(format!("win:{:p}", hwnd))
        }
    }

    #[cfg(target_os = "macos")]
    {
        // lsappinfo needs no Automation permission, unlike osascript/System Events.
        let run = |args: &[&str]| std::process::Command::new("lsappinfo").args(args).output().ok();
        let asn = String::from_utf8_lossy(&run(&["front"])?.stdout).trim().to_string();
        let info = String::from_utf8_lossy(&run(&["info", "-only", "pid", &asn])?.stdout).to_string();
        let pid = info.split('=').nth(1)?.trim().to_string();
        if !pid.is_empty() {
            return Some(format!("mac:{pid}"));
        }
        None
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        None
    }
}

/// Safely injects dictated text into the target window.
/// Verifies foreground window still matches `expected_window` before pasting.
/// Always restores previous clipboard text cleanly afterward.
pub fn paste_text_safely(
    app: &tauri::AppHandle,
    text: &str,
    mode: PasteMode,
    expected_window: Option<&str>,
) -> Result<(), String> {
    let current = current_foreground_window_id();
    if expected_window.is_none() || current.as_deref() != expected_window {
        if let Ok(mut cb) = Clipboard::new() {
            let _ = cb.set_text(text.to_string());
        }
        return Err("Não foi possível confirmar a janela original — texto copiado para colar".to_string());
    }

    let mut clipboard = Clipboard::new().map_err(|e| format!("Clipboard indisponível: {e}"))?;
    let previous = clipboard.get_text().ok();
    clipboard
        .set_text(text.to_string())
        .map_err(|e| format!("Falha ao copiar texto: {e}"))?;

    thread::sleep(Duration::from_millis(25));

    let paste_keys = move || -> Result<(), String> {
        let mut enigo =
            Enigo::new(&Settings::default()).map_err(|e| format!("Falha no controlador de teclado: {e}"))?;

        #[cfg(target_os = "macos")]
        let modifier = Key::Meta;
        #[cfg(not(target_os = "macos"))]
        let modifier = Key::Control;

        enigo
            .key(modifier, Press)
            .map_err(|e| format!("Erro ao pressionar modificador: {e}"))?;
        let click_res = enigo.key(Key::Unicode('v'), Click);
        let _ = enigo.key(modifier, Release);
        click_res.map_err(|e| format!("Erro ao colar (V): {e}"))?;

        if mode == PasteMode::PasteEnter {
            thread::sleep(Duration::from_millis(35));
            enigo
                .key(Key::Return, Click)
                .map_err(|e| format!("Erro ao enviar Enter: {e}"))?;
        }
        Ok(())
    };

    #[cfg(target_os = "macos")]
    let paste_res = {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        match app.run_on_main_thread(move || { let _ = tx.send(paste_keys()); }) {
            Ok(()) => rx.recv().unwrap_or_else(|e| Err(format!("Falha ao acessar o teclado: {e}"))),
            Err(e) => Err(format!("Falha ao acessar o teclado: {e}")),
        }
    };
    #[cfg(not(target_os = "macos"))]
    let paste_res = { let _ = app; paste_keys() };

    // Restore previous clipboard text asynchronously so target app finishes reading Ctrl+V / Cmd+V
    if let Some(prev) = previous {
        let sent_copy = text.to_string();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(260));
            if let Ok(mut cb) = Clipboard::new() {
                if cb.get_text().ok().as_deref() == Some(sent_copy.as_str()) {
                    let _ = cb.set_text(prev);
                }
            }
        });
    }

    paste_res
}
