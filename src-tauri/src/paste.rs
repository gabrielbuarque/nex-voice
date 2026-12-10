use arboard::Clipboard;
use enigo::{
    Direction::{Click, Press, Release},
    Enigo, Key, Keyboard, Settings,
};
use std::thread;
use std::time::Duration;

use crate::store::PasteMode;

use crate::applog::applog as plog;

/// Sem a permissão de Acessibilidade o macOS descarta o Cmd+V sintético sem dar erro: é a causa nº 1 de "não colou".
#[cfg(target_os = "macos")]
pub fn accessibility_trusted() -> bool {
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
    }
    unsafe { AXIsProcessTrusted() }
}

/// Mostra o diálogo do sistema (e registra o app na lista de Acessibilidade). Devolve se já está liberado.
#[cfg(target_os = "macos")]
pub fn request_accessibility() -> bool {
    use std::ffi::c_void;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        static kAXTrustedCheckOptionPrompt: *const c_void;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: u8;
        static kCFTypeDictionaryValueCallBacks: u8;
        fn CFDictionaryCreate(alloc: *const c_void, keys: *const *const c_void, values: *const *const c_void, n: isize, kcb: *const u8, vcb: *const u8) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }
    unsafe {
        let (k, v) = (kAXTrustedCheckOptionPrompt, kCFBooleanTrue);
        let dict = CFDictionaryCreate(std::ptr::null(), &k, &v, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
        let ok = AXIsProcessTrustedWithOptions(dict);
        CFRelease(dict);
        ok
    }
}

/// Ponto da tela (pixels físicos) onde o texto vai cair: o cursor de texto quando o app expõe,
/// senão a janela em foco (centro, 70% da altura). `true` = ponto exato do cursor.
/// shortcut: macOS ainda não tem alvo (sem Acessibilidade), o front usa o centro da tela.
#[cfg(target_os = "windows")]
pub fn foreground_anchor() -> Option<(i32, i32, bool)> {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetWindowRect, GetWindowThreadProcessId, GUITHREADINFO,
    };
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let tid = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());
        let mut info: GUITHREADINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        if GetGUIThreadInfo(tid, &mut info) != 0 && !info.hwndCaret.is_null() && info.rcCaret.bottom > info.rcCaret.top {
            let mut pt = POINT { x: info.rcCaret.left, y: (info.rcCaret.top + info.rcCaret.bottom) / 2 };
            if ClientToScreen(info.hwndCaret, &mut pt) != 0 {
                return Some((pt.x, pt.y, true));
            }
        }
        // Apps sem cursor exposto (Chrome, Electron): o mouse costuma estar no campo que o usuário clicou.
        let mut cur: POINT = std::mem::zeroed();
        if GetCursorPos(&mut cur) != 0 {
            return Some((cur.x, cur.y, false));
        }
        let mut rc: RECT = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rc) != 0 {
            return Some(((rc.left + rc.right) / 2, rc.top + ((rc.bottom - rc.top) as f64 * 0.7) as i32, false));
        }
        None
    }
}

#[cfg(not(target_os = "windows"))]
pub fn foreground_anchor() -> Option<(i32, i32, bool)> {
    None
}

/// Existe uma janela de verdade em foco para receber o Ctrl+V? Área de trabalho e barra de tarefas não contam.
/// shortcut: não vê se há um campo de texto editável dentro da janela (precisaria de UI Automation).
pub fn has_paste_target() -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow};
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return false;
        }
        let mut buf = [0u16; 64];
        let n = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        let class = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
        !matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "NotifyIconOverflowWindow" | "TopLevelWindowForOverflowXamlIsland"
        )
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

/// Resultado da entrega: colou no campo em foco, ou só deixou o texto na área de transferência.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteOutcome {
    Pasted,
    Copied,
}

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

/// Injects dictated text into whatever window is focused NOW (the end of the dictation, like Wispr Flow),
/// even if the user moved to another field while speaking. With no window to paste into
/// (desktop, taskbar) it only copies, so the user can paste manually.
/// Always restores previous clipboard text cleanly afterward.
pub fn paste_text_safely(
    app: &tauri::AppHandle,
    text: &str,
    mode: PasteMode,
    _expected_window: Option<&str>, // mantido por compatibilidade: o destino agora é o foco do final
) -> Result<PasteOutcome, String> {
    #[cfg(target_os = "macos")]
    plog!("colar: {} chars, modo={mode:?}, acessibilidade={}, foco={:?}", text.chars().count(), accessibility_trusted(), current_foreground_window_id());
    #[cfg(target_os = "macos")]
    if !accessibility_trusted() {
        // Sem Acessibilidade o Cmd+V some em silêncio: copia, pede a permissão e orienta o usuário.
        let _ = request_accessibility();
        if let Ok(mut cb) = Clipboard::new() {
            let _ = cb.set_text(text.to_string());
        }
        plog!("Acessibilidade negada: texto só copiado, diálogo de permissão exibido");
        return Err("Libere o Nex Voice em Ajustes › Privacidade › Acessibilidade e reabra o app. Texto copiado: cole com ⌘V".to_string());
    }
    if !has_paste_target() {
        let mut cb = Clipboard::new().map_err(|e| format!("Clipboard indisponível: {e}"))?;
        cb.set_text(text.to_string()).map_err(|e| format!("Falha ao copiar texto: {e}"))?;
        return Ok(PasteOutcome::Copied);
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

    paste_res.map(|()| PasteOutcome::Pasted)
}
