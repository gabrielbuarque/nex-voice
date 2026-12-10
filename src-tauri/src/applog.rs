//! Log de diagnóstico: stderr + ~/Library/Logs/NexVoice/app.log (macOS). Nunca registra texto ditado nem áudio.
macro_rules! applog {
    ($($arg:tt)*) => { $crate::applog::write(&format!($($arg)*)) };
}
pub(crate) use applog;

pub fn write(msg: &str) {
    eprintln!("[nex] {msg}");
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        let Some(home) = std::env::var_os("HOME") else { return };
        let dir = std::path::Path::new(&home).join("Library/Logs/NexVoice");
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("app.log")) {
            let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            let _ = writeln!(f, "{ts} {msg}");
        }
    }
}
