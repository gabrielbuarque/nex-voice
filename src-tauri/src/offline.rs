use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const FAST_WHISPER_MODEL_ID: &str = "fast-whisper-large-v3-turbo";
pub const FAST_WHISPER_FILE_NAME: &str = "ggml-large-v3-turbo-q5_0.bin";
pub const FAST_WHISPER_DOWNLOAD_URL: &str =
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin";
pub const FAST_WHISPER_APPROX_SIZE_MB: u64 = 574;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineModelStatus {
    pub model_id: String,
    pub model_name: String,
    pub installed: bool,
    pub downloading: bool,
    pub progress: u8,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub approx_size_mb: u64,
    pub download_url: String,
    pub model_path: String,
    pub error: Option<String>,
}

struct DownloadRuntime {
    downloading: bool,
    progress: u8,
    downloaded_bytes: u64,
    total_bytes: u64,
    error: Option<String>,
    cancel_flag: Option<Arc<AtomicBool>>,
}

impl Default for DownloadRuntime {
    fn default() -> Self {
        Self {
            downloading: false,
            progress: 0,
            downloaded_bytes: 0,
            total_bytes: 0,
            error: None,
            cancel_flag: None,
        }
    }
}

fn runtime() -> &'static Mutex<DownloadRuntime> {
    static STATE: OnceLock<Mutex<DownloadRuntime>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(DownloadRuntime::default()))
}

pub fn models_dir() -> PathBuf {
    let mut base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.push("nex-voice");
    base.push("models");
    base.push("fast-whisper");
    base
}

pub fn model_file_path() -> PathBuf {
    models_dir().join(FAST_WHISPER_FILE_NAME)
}

fn partial_file_path(final_path: &Path) -> PathBuf {
    final_path.with_extension("bin.part")
}

pub fn is_model_installed_at(path: &Path) -> bool {
    fs::metadata(path)
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false)
}

pub fn is_model_installed() -> bool {
    is_model_installed_at(&model_file_path())
}

pub fn get_status() -> OfflineModelStatus {
    let path = model_file_path();
    let installed = is_model_installed_at(&path);
    let rt = runtime().lock().ok();
    let (downloading, progress, downloaded_bytes, total_bytes, error) = match rt {
        Some(guard) => (
            guard.downloading,
            if installed && !guard.downloading { 100 } else { guard.progress },
            guard.downloaded_bytes,
            guard.total_bytes,
            guard.error.clone(),
        ),
        None => (false, if installed { 100 } else { 0 }, 0, 0, None),
    };

    OfflineModelStatus {
        model_id: FAST_WHISPER_MODEL_ID.to_string(),
        model_name: "Fast Whisper (Large v3 Turbo)".to_string(),
        installed,
        downloading,
        progress,
        downloaded_bytes,
        total_bytes,
        approx_size_mb: FAST_WHISPER_APPROX_SIZE_MB,
        download_url: FAST_WHISPER_DOWNLOAD_URL.to_string(),
        model_path: path.to_string_lossy().to_string(),
        error,
    }
}

fn emit_status(app: &AppHandle) {
    let _ = app.emit("offline:model-status", get_status());
}

pub fn classify_io_error(err: &std::io::Error) -> String {
    let raw = err.raw_os_error();
    let kind = err.kind();
    let msg_lower = err.to_string().to_lowercase();
    // Windows ERROR_DISK_FULL (112) / ERROR_HANDLE_DISK_FULL (39), POSIX ENOSPC (28)
    if matches!(raw, Some(112) | Some(39) | Some(28))
        || kind == std::io::ErrorKind::StorageFull
        || msg_lower.contains("no space left")
        || msg_lower.contains("disk full")
        || msg_lower.contains("espaço")
    {
        return format!(
            "Espaço insuficiente em disco para baixar o Fast Whisper (~{} MB necessários). Libere espaço e tente novamente.",
            FAST_WHISPER_APPROX_SIZE_MB
        );
    }
    format!("Falha ao salvar o modelo offline em disco: {err}")
}

pub fn classify_network_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "Tempo esgotado durante o download do modelo Fast Whisper. Verifique sua conexão e tente novamente.".to_string()
    } else if err.is_connect() {
        "Sem conexão com a internet para baixar o modelo Fast Whisper. Os modos online continuam disponíveis.".to_string()
    } else {
        format!("Conexão interrompida durante o download do modelo Fast Whisper: {err}")
    }
}

pub fn cancel_download(app: &AppHandle) -> OfflineModelStatus {
    if let Ok(mut rt) = runtime().lock() {
        if let Some(flag) = rt.cancel_flag.take() {
            flag.store(true, Ordering::SeqCst);
        }
        rt.downloading = false;
        rt.progress = 0;
        rt.downloaded_bytes = 0;
        rt.total_bytes = 0;
        rt.error = None;
    }
    let _ = fs::remove_file(partial_file_path(&model_file_path()));
    emit_status(app);
    get_status()
}

pub fn remove_model(app: &AppHandle) -> Result<OfflineModelStatus, String> {
    let _ = cancel_download(app);
    let path = model_file_path();
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Falha ao remover modelo offline: {e}"))?;
    }
    let _ = fs::remove_file(partial_file_path(&path));
    if let Ok(mut rt) = runtime().lock() {
        rt.progress = 0;
        rt.downloaded_bytes = 0;
        rt.total_bytes = 0;
        rt.error = None;
    }
    emit_status(app);
    Ok(get_status())
}

pub fn open_manual_download() -> Result<(), String> {
    open::that(FAST_WHISPER_DOWNLOAD_URL)
        .map_err(|e| format!("Não foi possível abrir o link de download: {e}"))
}

pub async fn start_download(app: AppHandle) -> Result<OfflineModelStatus, String> {
    let final_path = model_file_path();
    if is_model_installed_at(&final_path) {
        emit_status(&app);
        return Ok(get_status());
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut rt = runtime()
            .lock()
            .map_err(|_| "Falha ao acessar estado de download.".to_string())?;
        if rt.downloading {
            return Ok(get_status());
        }
        rt.downloading = true;
        rt.progress = 0;
        rt.downloaded_bytes = 0;
        rt.total_bytes = 0;
        rt.error = None;
        rt.cancel_flag = Some(cancel_flag.clone());
    }
    emit_status(&app);

    let result = download_to_path(&app, FAST_WHISPER_DOWNLOAD_URL, &final_path, cancel_flag).await;

    match result {
        Ok(()) => {
            if let Ok(mut rt) = runtime().lock() {
                rt.downloading = false;
                rt.progress = 100;
                rt.error = None;
                rt.cancel_flag = None;
            }
            emit_status(&app);
            Ok(get_status())
        }
        Err(err_msg) => {
            let _ = fs::remove_file(partial_file_path(&final_path));
            if let Ok(mut rt) = runtime().lock() {
                rt.downloading = false;
                rt.cancel_flag = None;
                if err_msg != "__cancelled__" {
                    rt.error = Some(err_msg.clone());
                } else {
                    rt.error = None;
                    rt.progress = 0;
                    rt.downloaded_bytes = 0;
                    rt.total_bytes = 0;
                }
            }
            emit_status(&app);
            if err_msg == "__cancelled__" {
                Ok(get_status())
            } else {
                Err(err_msg)
            }
        }
    }
}

async fn download_to_path(
    app: &AppHandle,
    url: &str,
    final_path: &Path,
    cancel_flag: Arc<AtomicBool>,
) -> Result<(), String> {
    if let Some(parent) = final_path.parent() {
        fs::create_dir_all(parent).map_err(|e| classify_io_error(&e))?;
    }

    let part_path = partial_file_path(final_path);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Falha ao iniciar cliente de download: {e}"))?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| classify_network_error(&e))?;

    if !response.status().is_success() {
        return Err(format!(
            "Servidor retornou HTTP {} ao baixar o modelo Fast Whisper.",
            response.status()
        ));
    }

    let total_bytes = response.content_length().unwrap_or(0);
    if let Ok(mut rt) = runtime().lock() {
        rt.total_bytes = total_bytes;
    }
    emit_status(app);

    let mut file = fs::File::create(&part_path).map_err(|e| classify_io_error(&e))?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err("__cancelled__".to_string());
        }

        let chunk = chunk_res.map_err(|e| classify_network_error(&e))?;
        file.write_all(&chunk).map_err(|e| classify_io_error(&e))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        let pct = if total_bytes > 0 {
            ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
        } else {
            0
        };

        if last_emit.elapsed() >= Duration::from_millis(120) {
            if let Ok(mut rt) = runtime().lock() {
                rt.downloaded_bytes = downloaded;
                rt.progress = pct;
            }
            emit_status(app);
            last_emit = Instant::now();
        }
    }

    file.flush().map_err(|e| classify_io_error(&e))?;
    drop(file);

    if cancel_flag.load(Ordering::SeqCst) {
        let _ = fs::remove_file(&part_path);
        return Err("__cancelled__".to_string());
    }

    if final_path.exists() {
        let _ = fs::remove_file(final_path);
    }
    fs::rename(&part_path, final_path).map_err(|e| classify_io_error(&e))?;

    if let Ok(mut rt) = runtime().lock() {
        rt.downloaded_bytes = downloaded;
        rt.total_bytes = total_bytes.max(downloaded);
        rt.progress = 100;
    }
    Ok(())
}

fn find_fast_whisper_binary() -> Option<PathBuf> {
    let dir = models_dir();
    let local_candidates: &[&str] = if cfg!(windows) {
        &["whisper-cli.exe", "faster-whisper.exe", "main.exe"]
    } else {
        &["whisper-cli", "faster-whisper", "main"]
    };
    for name in local_candidates {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    let path_candidates: &[&str] = if cfg!(windows) {
        &["whisper-cli.exe", "faster-whisper.exe"]
    } else {
        &["whisper-cli", "faster-whisper"]
    };
    if let Some(paths) = std::env::var_os("PATH") {
        for base in std::env::split_paths(&paths) {
            for name in path_candidates {
                let candidate = base.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

/// Transcribes 16kHz WAV audio locally using the downloaded Fast Whisper model,
/// keeping the exact same API signature `(Vec<u8>, &str) -> Result<(String, u64), String>`
/// as the online transcription engines.
pub async fn transcribe_fast_whisper(
    wav_bytes: Vec<u8>,
    language: &str,
) -> Result<(String, u64), String> {
    let model_path = model_file_path();
    if !is_model_installed_at(&model_path) {
        return Err(
            "Modelo Fast Whisper offline não baixado. Baixe em Motores e contas para usar o modo offline."
                .to_string(),
        );
    }

    let lang = language.to_string();
    tokio::task::spawn_blocking(move || {
        let started = Instant::now();
        let bin = find_fast_whisper_binary().ok_or_else(|| {
            format!(
                "Modelo Fast Whisper pronto em {}, mas o executável `whisper-cli` não foi encontrado no sistema.",
                model_path.display()
            )
        })?;

        let tmp_wav = std::env::temp_dir().join(format!(
            "nex-voice-offline-{}.wav",
            std::process::id()
        ));
        fs::write(&tmp_wav, &wav_bytes).map_err(|e| classify_io_error(&e))?;

        let mut cmd = Command::new(&bin);
        cmd.arg("-m")
            .arg(&model_path)
            .arg("-f")
            .arg(&tmp_wav)
            .arg("-nt")
            .arg("--no-prints");
        if lang != "auto" {
            cmd.arg("-l").arg(&lang);
        }

        let output = cmd.output();
        let _ = fs::remove_file(&tmp_wav);

        let output = output.map_err(|e| format!("Falha ao executar Fast Whisper local: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!(
                "Fast Whisper local falhou: {}",
                stderr.trim().chars().take(160).collect::<String>()
            ));
        }

        let transcript = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok((transcript, started.elapsed().as_millis() as u64))
    })
    .await
    .map_err(|e| format!("Falha na tarefa do Fast Whisper local: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_not_installed_when_missing_or_empty() {
        let tmp = std::env::temp_dir().join("nex-voice-test-offline-missing.bin");
        let _ = fs::remove_file(&tmp);
        assert!(!is_model_installed_at(&tmp));

        fs::write(&tmp, b"").unwrap();
        assert!(!is_model_installed_at(&tmp));

        fs::write(&tmp, b"fast-whisper-weights").unwrap();
        assert!(is_model_installed_at(&tmp));
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn detects_insufficient_disk_space_errors() {
        let err = std::io::Error::from_raw_os_error(112);
        let msg = classify_io_error(&err);
        assert!(msg.contains("Espaço insuficiente"), "unexpected message: {msg}");

        let err_posix = std::io::Error::from_raw_os_error(28);
        let msg_posix = classify_io_error(&err_posix);
        assert!(msg_posix.contains("Espaço insuficiente"), "unexpected message: {msg_posix}");
    }

    #[test]
    fn status_exposes_manual_download_url_and_fast_whisper_id() {
        let status = get_status();
        assert_eq!(status.model_id, FAST_WHISPER_MODEL_ID);
        assert!(status.download_url.starts_with("https://"));
        assert!(status.download_url.contains("large-v3-turbo"));
    }
}
