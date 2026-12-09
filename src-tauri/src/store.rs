use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

const KEYRING_SERVICE: &str = "us.nnex.voice";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum EngineOption {
    Auto,
    ChatgptRealtime,
    Groq,
    Openai,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ResolvedEngine {
    ChatgptRealtime,
    Groq,
    Openai,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum PasteMode {
    Paste,
    PasteEnter,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NexSettings {
    pub engine: EngineOption,
    pub language: String,
    pub mic_name: String, // "" = system default
    pub paste_mode: PasteMode,
    pub silence_delay_ms: u64,
    pub sounds: bool,
    pub show_standby_pill: bool,
    pub hotkey: String,
    pub onboarding_done: bool,
}

impl Default for NexSettings {
    fn default() -> Self {
        Self {
            engine: EngineOption::Auto,
            language: "pt".to_string(),
            mic_name: String::new(),
            paste_mode: PasteMode::Paste,
            silence_delay_ms: 1500,
            sounds: true,
            show_standby_pill: true,
            hotkey: "Alt+Space".to_string(),
            onboarding_done: false,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub engine: Option<EngineOption>,
    pub language: Option<String>,
    pub mic_name: Option<String>,
    pub paste_mode: Option<PasteMode>,
    pub silence_delay_ms: Option<u64>,
    pub sounds: Option<bool>,
    pub show_standby_pill: Option<bool>,
    pub hotkey: Option<String>,
    pub onboarding_done: Option<bool>,
}

impl NexSettings {
    pub fn apply_patch(&mut self, patch: SettingsPatch) {
        if let Some(v) = patch.engine {
            self.engine = v;
        }
        if let Some(v) = patch.language {
            self.language = v;
        }
        if let Some(v) = patch.mic_name {
            self.mic_name = v;
        }
        if let Some(v) = patch.paste_mode {
            self.paste_mode = v;
        }
        if let Some(v) = patch.silence_delay_ms {
            self.silence_delay_ms = v.clamp(400, 10_000);
        }
        if let Some(v) = patch.sounds {
            self.sounds = v;
        }
        if let Some(v) = patch.show_standby_pill {
            self.show_standby_pill = v;
        }
        if let Some(v) = patch.hotkey {
            self.hotkey = v;
        }
        if let Some(v) = patch.onboarding_done {
            self.onboarding_done = v;
        }
    }
}

fn config_path() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("nex-voice");
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

pub fn load_settings() -> NexSettings {
    match fs::read_to_string(config_path()) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => NexSettings::default(),
    }
}

pub fn save_settings(settings: &NexSettings) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(config_path(), raw).map_err(|e| format!("Falha ao salvar ajustes: {e}"))
}

pub fn get_secret(key: &str) -> Option<String> {
    let entry = Entry::new(KEYRING_SERVICE, key).ok()?;
    match entry.get_password() {
        Ok(val) if !val.trim().is_empty() => Some(val),
        _ => None,
    }
}

pub fn set_secret(key: &str, value: &str) -> Result<(), String> {
    let entry = Entry::new(KEYRING_SERVICE, key)
        .map_err(|e| format!("Cofre do sistema indisponível: {e}"))?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        let _ = entry.delete_credential();
        Ok(())
    } else {
        entry
            .set_password(trimmed)
            .map_err(|e| format!("Falha ao salvar credencial no cofre do sistema: {e}"))
    }
}

pub fn delete_secret(key: &str) {
    if let Ok(entry) = Entry::new(KEYRING_SERVICE, key) {
        let _ = entry.delete_credential();
    }
}
