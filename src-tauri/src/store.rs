use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

use crate::wakeword::{WakeProfile, WakeSensitivity};

const KEYRING_SERVICE: &str = "us.nnex.voice";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum EngineOption {
    Auto,
    ChatgptRealtime,
    Groq,
    Openai,
    OfflineFastWhisper,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ResolvedEngine {
    ChatgptRealtime,
    Groq,
    Openai,
    OfflineFastWhisper,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum PasteMode {
    Paste,
    PasteEnter,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictionaryEntry {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingProfile { pub name: String, pub instruction: String, pub app: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NexSettings {
    pub engine: EngineOption,
    pub language: String,
    pub mic_name: String,
    pub paste_mode: PasteMode,
    pub silence_delay_ms: u64,
    #[serde(default)]
    pub adaptive_pause: bool,
    pub sounds: bool,
    #[serde(default = "default_true")]
    pub sound_wake: bool,
    #[serde(default = "default_true")]
    pub sound_send: bool,
    #[serde(default = "default_true")]
    pub sound_error: bool,
    #[serde(default)]
    pub quiet_mode: bool,
    #[serde(default = "default_motion")]
    pub motion_level: String,
    #[serde(default = "default_island_size")]
    pub island_size: String,
    pub show_standby_pill: bool,
    #[serde(default)]
    pub overlay_style: OverlayStyle,
    #[serde(default)]
    pub overlay_placement: OverlayPlacement,
    pub hotkey: String,
    pub onboarding_done: bool,
    #[serde(default = "default_true")]
    pub wake_word_enabled: bool,
    #[serde(default = "default_wake_phrase")]
    pub wake_phrase: String,
    #[serde(default)]
    pub wake_sensitivity: WakeSensitivity,
    #[serde(default)]
    pub dictation_sensitivity: WakeSensitivity,
    #[serde(default = "default_true")]
    pub voice_match_enabled: bool,
    #[serde(default)]
    pub wake_profile_samples: usize,
    #[serde(default)]
    pub dictionary: Vec<DictionaryEntry>,
    #[serde(default)]
    pub smart_format_enabled: bool,
    #[serde(default)]
    pub polish_model: String,
    #[serde(default)]
    pub polish_instruction: String,
    #[serde(default = "default_polish_effort")]
    pub polish_effort: String,
    #[serde(default)]
    pub writing_style: String,
    #[serde(default)]
    pub writing_profiles: Vec<WritingProfile>,
    #[serde(default)]
    pub selected_writing_profile: String,
    #[serde(default)]
    pub auto_writing_profile: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum OverlayStyle {
    Pill,
    #[default]
    DynamicIsland,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum OverlayPlacement {
    #[default]
    TopCenter,
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
    BottomCenter,
}

#[cfg(test)]
mod overlay_tests {
    use super::*;

    #[test]
    fn old_settings_keep_the_existing_overlay_style() {
        let mut saved = serde_json::to_value(NexSettings::default()).unwrap();
        saved.as_object_mut().unwrap().remove("overlayStyle");
        saved.as_object_mut().unwrap().remove("overlayPlacement");
        saved["overlayPosition"] = serde_json::json!([-1362, 574]);
        let loaded: NexSettings = serde_json::from_value(saved).unwrap();
        assert!(matches!(loaded.overlay_style, OverlayStyle::DynamicIsland));
        assert!(matches!(loaded.overlay_placement, OverlayPlacement::TopCenter));
    }
}

fn default_true() -> bool {
    true
}
fn default_polish_effort() -> String { "low".into() }
fn default_motion() -> String { "normal".into() }
fn default_island_size() -> String { "normal".into() }
fn default_wake_phrase() -> String { "Oi Nex".into() }

impl Default for NexSettings {
    fn default() -> Self {
        Self {
            engine: EngineOption::Auto,
            language: "pt".to_string(),
            mic_name: String::new(),
            paste_mode: PasteMode::Paste,
            silence_delay_ms: 5000,
            adaptive_pause: false,
            sounds: true,
            sound_wake: true,
            sound_send: true,
            sound_error: true,
            quiet_mode: false,
            motion_level: default_motion(),
            island_size: default_island_size(),
            show_standby_pill: true,
            overlay_style: OverlayStyle::default(),
            overlay_placement: OverlayPlacement::default(),
            hotkey: "Alt+Space".to_string(),
            onboarding_done: false,
            wake_word_enabled: true,
            wake_phrase: default_wake_phrase(),
            wake_sensitivity: WakeSensitivity::Medium,
            dictation_sensitivity: WakeSensitivity::Medium,
            voice_match_enabled: true,
            wake_profile_samples: 0,
            dictionary: Vec::new(),
            smart_format_enabled: false,
            polish_model: String::new(),
            polish_instruction: String::new(),
            polish_effort: default_polish_effort(),
            writing_style: String::new(),
            writing_profiles: Vec::new(),
            selected_writing_profile: String::new(),
            auto_writing_profile: false,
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
    pub adaptive_pause: Option<bool>,
    pub sounds: Option<bool>,
    pub sound_wake: Option<bool>,
    pub sound_send: Option<bool>,
    pub sound_error: Option<bool>,
    pub quiet_mode: Option<bool>,
    pub motion_level: Option<String>,
    pub island_size: Option<String>,
    pub show_standby_pill: Option<bool>,
    pub overlay_style: Option<OverlayStyle>,
    pub overlay_placement: Option<OverlayPlacement>,
    pub hotkey: Option<String>,
    pub onboarding_done: Option<bool>,
    pub wake_word_enabled: Option<bool>,
    pub wake_phrase: Option<String>,
    pub wake_sensitivity: Option<WakeSensitivity>,
    pub dictation_sensitivity: Option<WakeSensitivity>,
    pub voice_match_enabled: Option<bool>,
    pub dictionary: Option<Vec<DictionaryEntry>>,
    pub smart_format_enabled: Option<bool>,
    pub polish_model: Option<String>,
    pub polish_instruction: Option<String>,
    pub polish_effort: Option<String>,
    pub writing_style: Option<String>,
    pub writing_profiles: Option<Vec<WritingProfile>>,
    pub selected_writing_profile: Option<String>,
    pub auto_writing_profile: Option<bool>,
}

impl NexSettings {
    pub fn apply_patch(&mut self, patch: SettingsPatch) {
        if let Some(v) = patch.overlay_style { self.overlay_style = v; }
        if let Some(v) = patch.overlay_placement { self.overlay_placement = v; }
        if let Some(v) = patch.smart_format_enabled { self.smart_format_enabled = v; }
        if let Some(v) = patch.polish_model { self.polish_model = v.chars().take(128).collect(); }
        if let Some(v) = patch.polish_instruction { self.polish_instruction = v.chars().take(6000).collect(); }
        if let Some(v) = patch.polish_effort { if matches!(v.as_str(), "none" | "low" | "medium" | "high") { self.polish_effort = v; } }
        if let Some(v) = patch.writing_style { self.writing_style = v.chars().take(6000).collect(); }
        if let Some(v) = patch.writing_profiles { self.writing_profiles = v.into_iter().take(20).filter(|p| !p.name.trim().is_empty()).map(|p| WritingProfile { name: p.name.trim().chars().take(80).collect(), instruction: p.instruction.chars().take(6000).collect(), app: p.app.trim().to_lowercase().chars().take(260).collect() }).collect(); }
        if let Some(v) = patch.selected_writing_profile { self.selected_writing_profile = v.chars().take(80).collect(); }
        if let Some(v) = patch.auto_writing_profile { self.auto_writing_profile = v; }
        if let Some(entries) = patch.dictionary {
            self.dictionary = entries.into_iter().filter_map(|entry| {
                let from = entry.from.trim().to_string();
                let to = entry.to.trim().to_string();
                if from.is_empty() || to.is_empty() { None } else { Some(DictionaryEntry { from, to }) }
            }).collect();
        }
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
        if let Some(v) = patch.adaptive_pause { self.adaptive_pause = v; }
        if let Some(v) = patch.sounds {
            self.sounds = v;
        }
        if let Some(v) = patch.sound_wake { self.sound_wake = v; }
        if let Some(v) = patch.sound_send { self.sound_send = v; }
        if let Some(v) = patch.sound_error { self.sound_error = v; }
        if let Some(v) = patch.quiet_mode { self.quiet_mode = v; }
        if let Some(v) = patch.motion_level { if matches!(v.as_str(), "off" | "subtle" | "normal") { self.motion_level = v; } }
        if let Some(v) = patch.island_size { if matches!(v.as_str(), "small" | "normal" | "large") { self.island_size = v; } }
        if let Some(v) = patch.show_standby_pill {
            self.show_standby_pill = v;
        }
        if let Some(v) = patch.hotkey {
            self.hotkey = v;
        }
        if let Some(v) = patch.onboarding_done {
            self.onboarding_done = v;
        }
        if let Some(v) = patch.wake_word_enabled {
            self.wake_word_enabled = v;
        }
        if let Some(v) = patch.wake_phrase { let v: String = v.trim().chars().take(60).collect(); if !v.is_empty() { self.wake_phrase = v; } }
        if let Some(v) = patch.wake_sensitivity {
            self.wake_sensitivity = v;
        }
        if let Some(v) = patch.dictation_sensitivity {
            self.dictation_sensitivity = v;
        }
        if let Some(v) = patch.voice_match_enabled {
            self.voice_match_enabled = v;
        }
    }
}

fn config_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("nex-voice");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn load_settings() -> NexSettings {
    let mut settings = match fs::read_to_string(config_dir().join("settings.json")) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => NexSettings::default(),
    };
    settings.wake_profile_samples = load_wake_profile().filter(|p| p.phrase == settings.wake_phrase).map(|p| p.sample_count).unwrap_or(0);
    settings
}

pub fn save_settings(settings: &NexSettings) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(config_dir().join("settings.json"), raw).map_err(|e| format!("Falha ao salvar ajustes: {e}"))
}

pub fn load_wake_profile() -> Option<WakeProfile> {
    let raw = fs::read_to_string(config_dir().join("wake-profile.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_wake_profile(profile: Option<&WakeProfile>) -> Result<(), String> {
    let path = config_dir().join("wake-profile.json");
    match profile {
        Some(p) => {
            let raw = serde_json::to_string(p).map_err(|e| e.to_string())?;
            fs::write(path, raw).map_err(|e| format!("Falha ao salvar perfil vocal: {e}"))
        }
        None => {
            let _ = fs::remove_file(path);
            Ok(())
        }
    }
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
