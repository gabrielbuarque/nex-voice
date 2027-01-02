mod audio;
mod auth;
mod offline;
mod paste;
mod realtime;
mod store;
mod transcribe;
mod plan_auth;
mod dictionary;
mod polish;
mod wakeword;
#[cfg(any(target_os = "macos", test))]
mod fn_shortcut;
#[cfg(target_os = "macos")]
mod microphone_permission;

use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, State,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::audio::{
    downsample_pcm24k_base64, encode_trimmed_wav_16k, list_microphones, spawn_audio_capture,
    AudioCaptureHandle, CapturedAudio, MicInfo,
};
use crate::auth::{
    disconnect_chatgpt_oauth, get_chatgpt_status, start_chatgpt_oauth_login, ChatGptAuthStatus,
};
use crate::paste::{current_foreground_window_id, paste_text_safely, PasteOutcome};
use crate::realtime::RealtimeSession;
use crate::store::{
    get_secret, load_settings, load_wake_profile, save_settings, save_wake_profile, set_secret,
    EngineOption, NexSettings, OverlayPlacement, PasteMode, ResolvedEngine, SettingsPatch,
};
use crate::transcribe::{transcribe_fast_whisper, transcribe_groq, transcribe_openai};
use crate::wakeword::{build_wake_profile, extract_template_from_16k, BANDS};

const TRAINING_TOTAL: usize = 5;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub active_engine: ResolvedEngine,
    pub chatgpt: ChatGptAuthStatus,
    pub has_groq_key: bool,
    pub has_openai_key: bool,
    pub offline_model_installed: bool,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceUiEvent {
    pub phase: String,
    pub status: String,
    pub preview: String,
    pub countdown: f32,
    pub latency_ms: Option<u64>,
    pub engine: Option<String>,
    pub can_retry: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingEvent {
    pub active: bool,
    pub step: usize,
    pub total: usize,
    pub hint: String,
    pub completed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveredPayload {
    pub text: String,
    pub original: Option<String>,
    pub latency_ms: u64,
    pub engine: String,
}

struct ActiveSession {
    engine: ResolvedEngine,
    language: String,
    paste_mode: PasteMode,
    expected_window: Option<String>,
    realtime: Option<Arc<RealtimeSession>>,
    hold_to_talk: bool,
}

struct FailedCapture {
    audio: CapturedAudio,
    expected_window: Option<String>,
}

fn apply_writing_profile(settings: &mut NexSettings, app: Option<&str>) {
    let profile = if settings.auto_writing_profile { app.and_then(|name| settings.writing_profiles.iter().find(|p| !p.app.is_empty() && p.app.eq_ignore_ascii_case(name))) } else { None }
        .or_else(|| settings.writing_profiles.iter().find(|p| p.name == settings.selected_writing_profile));
    if let Some(profile) = profile { settings.polish_instruction = profile.instruction.clone(); }
}

#[cfg(test)]
mod writing_profile_tests {
    use super::*;
    #[test]
    fn app_profile_takes_precedence_and_manual_is_fallback() {
        let mut settings = NexSettings::default();
        settings.writing_profiles = vec![
            store::WritingProfile { name: "Pessoal".into(), instruction: "informal".into(), app: String::new() },
            store::WritingProfile { name: "Trabalho".into(), instruction: "formal".into(), app: "chrome.exe".into() },
        ];
        settings.selected_writing_profile = "Pessoal".into();
        settings.auto_writing_profile = true;
        apply_writing_profile(&mut settings, Some("CHROME.EXE"));
        assert_eq!(settings.polish_instruction, "formal");
        apply_writing_profile(&mut settings, Some("other.exe"));
        assert_eq!(settings.polish_instruction, "informal");
    }
}

struct TrainingSession {
    templates: Vec<Vec<[f32; BANDS]>>,
}

pub struct AppState {
    settings: Mutex<NexSettings>,
    audio: Mutex<Option<AudioCaptureHandle>>,
    session: Mutex<Option<ActiveSession>>,
    training: Mutex<Option<TrainingSession>>,
    last_failed: Mutex<Option<FailedCapture>>,
    processing: Mutex<bool>,
    pending_wake: Mutex<Option<Vec<[f32; BANDS]>>>,
    wake_test_mode: Mutex<bool>,
    current_hotkey: Mutex<Option<Shortcut>>,
}

impl AppState {
    fn new() -> Self {
        Self {
            settings: Mutex::new(load_settings()),
            audio: Mutex::new(None),
            session: Mutex::new(None),
            training: Mutex::new(None),
            last_failed: Mutex::new(None),
            processing: Mutex::new(false),
            pending_wake: Mutex::new(None),
            wake_test_mode: Mutex::new(false),
            current_hotkey: Mutex::new(None),
        }
    }
}

fn emit_ui(app: &AppHandle, ev: VoiceUiEvent) {
    position_overlay(app, None);
    let _ = app.emit("voice:state", ev);
}

fn emit_training(app: &AppHandle, ev: TrainingEvent) {
    let _ = app.emit("voice:training", ev);
}

async fn compute_engine_status(settings: &NexSettings) -> EngineStatus {
    let chatgpt = get_chatgpt_status().await;
    let has_groq_key = get_secret("groq_api_key").is_some();
    let has_openai_key = get_secret("openai_api_key").is_some();
    let offline_model_installed = offline::is_model_installed();

    let active_engine = resolve_engine(
        &settings.engine,
        chatgpt.connected,
        has_groq_key,
        has_openai_key,
        offline_model_installed,
    );

    EngineStatus {
        active_engine,
        chatgpt,
        has_groq_key,
        has_openai_key,
        offline_model_installed,
        platform: std::env::consts::OS.to_string(),
    }
}

fn resolve_engine(
    preferred: &EngineOption,
    chatgpt_connected: bool,
    has_groq_key: bool,
    has_openai_key: bool,
    offline_model_installed: bool,
) -> ResolvedEngine {
    match preferred {
        EngineOption::OfflineFastWhisper if offline_model_installed => {
            ResolvedEngine::OfflineFastWhisper
        }
        EngineOption::ChatgptRealtime if chatgpt_connected => ResolvedEngine::ChatgptRealtime,
        EngineOption::Groq if has_groq_key => ResolvedEngine::Groq,
        EngineOption::Openai if has_openai_key => ResolvedEngine::Openai,
        _ => {
            if chatgpt_connected {
                ResolvedEngine::ChatgptRealtime
            } else if has_groq_key {
                ResolvedEngine::Groq
            } else if has_openai_key {
                ResolvedEngine::Openai
            } else if offline_model_installed {
                ResolvedEngine::OfflineFastWhisper
            } else {
                ResolvedEngine::None
            }
        }
    }
}

fn sync_wake_settings_to_audio(state: &AppState) {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let profile = load_wake_profile().filter(|p| p.phrase == settings.wake_phrase);
    if let Ok(ag) = state.audio.lock() {
        if let Some(ref handle) = *ag {
            if let Ok(mut rec) = handle.recording.lock() {
                rec.wake_enabled = settings.wake_word_enabled;
                rec.wake_sensitivity = settings.wake_sensitivity;
                rec.dictation_sensitivity = settings.dictation_sensitivity;
                rec.voice_match_enabled = settings.voice_match_enabled;
                rec.wake_profile = profile;
            }
        }
    }
}

fn start_or_restart_audio(app: &AppHandle, state: &AppState) -> Result<(), String> {
    if microphone_permission_status() != "authorized" {
        return Err("Permita o acesso ao microfone nos Ajustes do Nex Voice.".into());
    }
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let profile = load_wake_profile().filter(|p| p.phrase == settings.wake_phrase);

    if let Ok(mut guard) = state.audio.lock() {
        if let Some(old) = guard.take() {
            old.stop();
        }
    }

    let app_level = app.clone();
    let app_wake = app.clone();
    let app_diagnostic = app.clone();
    match spawn_audio_capture(
        settings.mic_name,
        settings.wake_word_enabled,
        settings.wake_sensitivity,
        settings.dictation_sensitivity,
        settings.voice_match_enabled,
        profile,
        move |level_payload| {
            let _ = app_level.emit("voice:level", level_payload);
        },
        move |sample| {
            let is_test = app_wake.state::<AppState>().wake_test_mode.lock().map(|mut v| { let enabled = *v; *v = false; enabled }).unwrap_or(false);
            if is_test {
                let _ = app_wake.emit("voice:wake-test-result", ());
                return;
            }
            if let Ok(mut pending) = app_wake.state::<AppState>().pending_wake.lock() { *pending = Some(sample); }
            let _ = app_wake.emit("voice:wake-feedback", ());
            begin_or_finish_listening(app_wake.clone());
        },
        move |message| {
            eprintln!("[oi-nex] {message}");
            let _ = app_diagnostic.emit("voice:wake-diagnostic", message);
        },
    ) {
        Ok(handle) => {
            if let Ok(mut guard) = state.audio.lock() {
                *guard = Some(handle);
            }
            emit_ui(
                app,
                VoiceUiEvent {
                    phase: "standby".into(),
                    status: "Pronto".into(),
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: false,
                },
            );
            Ok(())
        }
        Err(err) => {
            emit_ui(
                app,
                VoiceUiEvent {
                    phase: "error".into(),
                    status: err.clone(),
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: false,
                },
            );
            Err(err)
        }
    }
}

fn open_settings_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// `area` = (left, top, width, height). Topo usa o monitor inteiro (a ilha cola na borda); embaixo usa a área útil (acima do Dock/barra).
fn overlay_origin(placement: OverlayPlacement, area: (i32, i32, i32, i32), size: (i32, i32)) -> (i32, i32) {
    let (left, top, width, height) = area;
    let (w, h) = size;
    let x = left + match placement {
        OverlayPlacement::TopLeft | OverlayPlacement::BottomLeft => 0,
        OverlayPlacement::TopRight | OverlayPlacement::BottomRight => width - w,
        OverlayPlacement::TopCenter | OverlayPlacement::BottomCenter => (width - w) / 2,
    };
    let y = top + match placement {
        OverlayPlacement::TopLeft | OverlayPlacement::TopRight | OverlayPlacement::TopCenter => 0,
        _ => height - h,
    };
    (x, y)
}

#[cfg(test)]
mod overlay_position_tests {
    use super::*;

    #[test]
    fn positions_overlay_in_area_including_offset_displays() {
        let area = (-1920, 40, 1920, 1040);
        let size = (520, 260);
        assert_eq!(overlay_origin(OverlayPlacement::TopLeft, area, size), (-1920, 40));
        assert_eq!(overlay_origin(OverlayPlacement::TopRight, area, size), (-520, 40));
        assert_eq!(overlay_origin(OverlayPlacement::TopCenter, area, size), (-1220, 40));
        assert_eq!(overlay_origin(OverlayPlacement::BottomLeft, area, size), (-1920, 820));
        assert_eq!(overlay_origin(OverlayPlacement::BottomRight, area, size), (-520, 820));
        assert_eq!(overlay_origin(OverlayPlacement::BottomCenter, area, size), (-1220, 820));
    }
}

/// Coloca o overlay na posição escolhida. `size` em pixels físicos; sem ele lê o tamanho atual da janela
/// (logo após set_size esse valor pode estar defasado, por isso o fly_finish passa o seu).
fn position_overlay(app: &AppHandle, size: Option<(i32, i32)>) {
    let Some(win) = app.get_webview_window("overlay") else {
        return;
    };
    let placement = app.state::<AppState>().settings.lock().map(|s| s.overlay_placement).unwrap_or_default();
    // Follow the cursor's monitor: with several displays the window's own monitor is stale after the first placement.
    let cursor_monitor = app.cursor_position().ok().and_then(|c| app.monitor_from_point(c.x, c.y).ok().flatten());
    if let Some(monitor) = cursor_monitor.or_else(|| win.current_monitor().ok().flatten()).or_else(|| win.primary_monitor().ok().flatten()) {
        let at_top = matches!(placement, OverlayPlacement::TopLeft | OverlayPlacement::TopRight | OverlayPlacement::TopCenter);
        let (pos, dim) = if at_top {
            (*monitor.position(), *monitor.size())
        } else {
            let work = monitor.work_area();
            (work.position, work.size)
        };
        let size = size.unwrap_or_else(|| {
            let s = win.outer_size().unwrap_or(tauri::PhysicalSize::new(520, 260));
            (s.width as i32, s.height as i32)
        });
        let (x, y) = overlay_origin(placement, (pos.x, pos.y, dim.width as i32, dim.height as i32), size);
        if win.outer_position().map(|p| (p.x, p.y)).ok() != Some((x, y)) {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
}

fn rebuild_tray_menu(app: &AppHandle, state: &AppState) {
    let Some(tray) = app.tray_by_id("main-tray") else {
        return;
    };
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let mics = list_microphones();

    let Ok(talk_item) = MenuItem::with_id(
        app,
        "talk",
        format!("Falar agora ({})", settings.hotkey),
        true,
        None::<&str>,
    ) else {
        return;
    };

    let Ok(wake_item) = CheckMenuItem::with_id(
        app,
        "wake::toggle",
        if settings.wake_profile_samples > 0 {
            format!("Escutar \"{}\" (mãos livres)", settings.wake_phrase)
        } else {
            format!("Treinar \"{}\" (0/5)…", settings.wake_phrase)
        },
        true,
        settings.wake_word_enabled && settings.wake_profile_samples > 0,
        None::<&str>,
    ) else {
        return;
    };

    let Ok(mic_default) = CheckMenuItem::with_id(
        app,
        "mic::__default__",
        "Padrão do sistema",
        true,
        settings.mic_name.is_empty(),
        None::<&str>,
    ) else {
        return;
    };

    let mut mic_sub_items: Vec<Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>> =
        vec![Box::new(mic_default)];
    for m in &mics {
        if let Ok(item) = CheckMenuItem::with_id(
            app,
            format!("mic::{}", m.name),
            &m.name,
            true,
            settings.mic_name == m.name,
            None::<&str>,
        ) {
            mic_sub_items.push(Box::new(item));
        }
    }
    let mic_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        mic_sub_items.iter().map(|b| b.as_ref()).collect();
    let active_mic_label = if settings.mic_name.is_empty() {
        "Padrão do sistema".to_string()
    } else {
        settings.mic_name.clone()
    };
    let Ok(mic_submenu) =
        Submenu::with_items(app, format!("Microfone: {active_mic_label}"), true, &mic_refs)
    else {
        return;
    };

    let Ok(mode_paste) = CheckMenuItem::with_id(
        app,
        "mode::paste",
        "Só colar texto",
        true,
        settings.paste_mode == PasteMode::Paste,
        None::<&str>,
    ) else {
        return;
    };
    let Ok(mode_enter) = CheckMenuItem::with_id(
        app,
        "mode::paste-enter",
        "Colar e enviar (Enter)",
        true,
        settings.paste_mode == PasteMode::PasteEnter,
        None::<&str>,
    ) else {
        return;
    };
    let Ok(mode_submenu) = Submenu::with_items(app, "Ao terminar", true, &[&mode_paste, &mode_enter])
    else {
        return;
    };

    let Ok(sep1) = PredefinedMenuItem::separator(app) else { return };
    let Ok(sep2) = PredefinedMenuItem::separator(app) else { return };
    let Ok(open_item) = MenuItem::with_id(app, "open", "Abrir Nex Voice…", true, None::<&str>) else {
        return;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>) else {
        return;
    };

    if let Ok(menu) = Menu::with_items(
        app,
        &[
            &talk_item,
            &wake_item,
            &sep1,
            &mic_submenu,
            &mode_submenu,
            &sep2,
            &open_item,
            &quit_item,
        ],
    ) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn begin_or_finish_listening(app: AppHandle) {
    tauri::async_runtime::spawn(begin_or_finish_listening_inner(app, false));
}

async fn begin_or_finish_listening_inner(app: AppHandle, hold_to_talk: bool) {
        let state = app.state::<AppState>();

        // Ignore while training voice
        if state.training.lock().map(|g| g.is_some()).unwrap_or(false) {
            return;
        }

        let is_listening = state.session.lock().map(|g| g.is_some()).unwrap_or(false);
        if is_listening {
            if !hold_to_talk { finish_listening(app.clone()).await; }
            return;
        }

        if state.processing.lock().map(|g| *g).unwrap_or(false) {
            return;
        }

        let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
        let status = compute_engine_status(&settings).await;
        if status.active_engine == ResolvedEngine::None {
            emit_ui(
                &app,
                VoiceUiEvent {
                    phase: "error".into(),
                    status: "Conecte o ChatGPT ou Groq nos Ajustes".into(),
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: false,
                },
            );
            open_settings_window(&app);
            return;
        }

        let expected_window = current_foreground_window_id();

        let realtime = if status.active_engine == ResolvedEngine::ChatgptRealtime {
            let app_delta = app.clone();
            Some(RealtimeSession::spawn(settings.language.clone(), move |text| {
                emit_ui(
                    &app_delta,
                    VoiceUiEvent {
                        phase: "listening".into(),
                        status: "Ouvindo…".into(),
                        preview: text,
                        countdown: 0.0,
                        latency_ms: None,
                        engine: Some("chatgpt-realtime".into()),
                        can_retry: false,
                    },
                );
            }))
        } else {
            None
        };

        let rt_arc = realtime.map(Arc::new);
        if let Ok(audio_guard) = state.audio.lock() {
            if let Some(ref handle) = *audio_guard {
                if let Ok(mut rec) = handle.recording.lock() {
                    let now = Instant::now();
                    rec.active = true;
                    rec.samples.clear();
                    rec.pcm24k_pending.clear();
                    rec.heard = false;
                    rec.first_speech_idx = 0;
                    rec.last_speech_idx = 0;
                    rec.started_at = now;
                    rec.last_speech_at = now;
                    rec.pause_estimate_ms = 0;
                    rec.on_pcm24k = rt_arc.as_ref().map(|rt| {
                        let rt_c = rt.clone();
                        Box::new(move |b64: String| {
                            rt_c.append_pcm24k_base64(b64);
                        }) as Box<dyn Fn(String) + Send>
                    });
                }
            }
        }

        if let Ok(mut sess) = state.session.lock() {
            *sess = Some(ActiveSession {
                engine: status.active_engine.clone(),
                language: settings.language.clone(),
                paste_mode: settings.paste_mode.clone(),
                expected_window,
                realtime: rt_arc,
                hold_to_talk,
            });
        }

        emit_ui(
            &app,
            VoiceUiEvent {
                phase: "listening".into(),
                status: "Ouvindo…".into(),
                preview: String::new(),
                countdown: 0.0,
                latency_ms: None,
                engine: None,
                can_retry: false,
            },
        );

        let app_watch = app.clone();
        let delay_ms = settings.silence_delay_ms;
        let adaptive_pause = settings.adaptive_pause;
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(50)).await;
                let state = app_watch.state::<AppState>();
                let still_listening = state.session.lock().map(|g| g.is_some()).unwrap_or(false);
                if !still_listening {
                    break;
                }

                let snapshot = state.audio.lock().ok().and_then(|ag| {
                    ag.as_ref().and_then(|h| {
                        h.recording.lock().ok().map(|r| {
                            (
                                r.heard,
                                r.started_at.elapsed().as_millis() as u64,
                                r.last_speech_at.elapsed().as_millis() as u64,
                                r.pause_estimate_ms,
                            )
                        })
                    })
                });

                let Some((heard, total_ms, silence_ms, observed_pause)) = snapshot else {
                    break;
                };

                let delay_ms = if adaptive_pause { delay_ms.max(observed_pause.saturating_mul(2)).min(10_000) } else { delay_ms };

                if !hold_to_talk && heard && silence_ms >= 600 && silence_ms < delay_ms {
                    let progress = ((silence_ms - 600) as f32
                        / (delay_ms.saturating_sub(600).max(200)) as f32)
                        .clamp(0.0, 1.0);
                    let _ = app_watch.emit("voice:countdown", progress);
                } else {
                    let _ = app_watch.emit("voice:countdown", 0.0f32);
                }

                if (!hold_to_talk && heard && silence_ms >= delay_ms)
                    || (!hold_to_talk && !heard && total_ms >= 5_000)
                    || total_ms > 120_000
                {
                    finish_listening(app_watch.clone()).await;
                    break;
                }
            }
        });
}

#[cfg(target_os = "macos")]
async fn finish_fn_listening(app: AppHandle, cancel: bool) {
    let state = app.state::<AppState>();
    let is_fn = state.session.lock().map(|s| s.as_ref().is_some_and(|s| s.hold_to_talk)).unwrap_or(false);
    if is_fn {
        if cancel { cancel_listening(app.clone(), state); }
        else { finish_listening(app.clone()).await; }
    }
}

async fn finish_listening(app: AppHandle) {
    let state = app.state::<AppState>();
    let foreground_app = paste::foreground_app();
    let active = match state.session.lock().ok().and_then(|mut g| g.take()) {
        Some(s) => s,
        None => return,
    };

    if let Ok(mut p) = state.processing.lock() {
        *p = true;
    }

    let captured = state
        .audio
        .lock()
        .ok()
        .and_then(|ag| {
            ag.as_ref().and_then(|h| {
                h.recording.lock().ok().map(|mut r| {
                    // Flush trailing batched PCM24k audio before committing Realtime stream
                    if !r.pcm24k_pending.is_empty() {
                        let sr = r.sample_rate;
                        let tail = std::mem::take(&mut r.pcm24k_pending);
                        if let Some(ref cb) = r.on_pcm24k {
                            let b64 = downsample_pcm24k_base64(&tail, sr);
                            if !b64.is_empty() {
                                cb(b64);
                            }
                        }
                    }
                    r.active = false;
                    r.on_pcm24k = None;
                    r.wake_cooldown_until = Instant::now() + Duration::from_millis(1200);
                    CapturedAudio {
                        samples: std::mem::take(&mut r.samples),
                        sample_rate: r.sample_rate,
                        first_speech_idx: r.first_speech_idx,
                        last_speech_idx: r.last_speech_idx,
                        heard: r.heard,
                    }
                })
            })
        })
        .unwrap_or(CapturedAudio {
            samples: Vec::new(),
            sample_rate: 48_000,
            first_speech_idx: 0,
            last_speech_idx: 0,
            heard: false,
        });

    if !captured.heard || captured.samples.is_empty() {
        if let Some(rt) = active.realtime {
            rt.cancel();
        }
        if let Ok(mut p) = state.processing.lock() {
            *p = false;
        }
        emit_ui(
            &app,
            VoiceUiEvent {
                phase: "error".into(),
                status: "Nenhuma fala detectada".into(),
                preview: String::new(),
                countdown: 0.0,
                latency_ms: None,
                engine: None,
                can_retry: false,
            },
        );
        let notice_app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let state = notice_app.state::<AppState>();
            let idle = state.session.lock().map(|s| s.is_none()).unwrap_or(false)
                && state.processing.lock().map(|p| !*p).unwrap_or(false);
            if idle {
                emit_ui(&notice_app, VoiceUiEvent {
                    phase: "standby".into(), status: "Pronto".into(), preview: String::new(),
                    countdown: 0.0, latency_ms: None, engine: None, can_retry: false,
                });
            }
        });
        return;
    }

    emit_ui(
        &app,
        VoiceUiEvent {
            phase: "transcribing".into(),
            status: "Transcrevendo…".into(),
            preview: String::new(),
            countdown: 0.0,
            latency_ms: None,
            engine: None,
            can_retry: false,
        },
    );

    let result: Result<(String, u64, String), String> = match active.engine {
        ResolvedEngine::ChatgptRealtime => {
            if let Some(rt) = active.realtime {
                match rt.commit_and_wait().await {
                    Ok((text, ms)) if !text.trim().is_empty() => {
                        Ok((text, ms, "chatgpt-realtime".into()))
                    }
                    Err(rt_err) => {
                        if get_secret("groq_api_key").is_some() {
                            let wav = encode_trimmed_wav_16k(
                                &captured.samples,
                                captured.sample_rate,
                                captured.first_speech_idx,
                                captured.last_speech_idx,
                            );
                            transcribe_groq(wav, &active.language, None)
                                .await
                                .map(|(t, ms)| (t, ms, "groq".into()))
                        } else {
                            Err(rt_err)
                        }
                    }
                    Ok(_) => Err("Nenhuma fala reconhecida.".into()),
                }
            } else {
                Err("Sessão Realtime indisponível.".into())
            }
        }
        ResolvedEngine::Groq => {
            let wav = encode_trimmed_wav_16k(
                &captured.samples,
                captured.sample_rate,
                captured.first_speech_idx,
                captured.last_speech_idx,
            );
            transcribe_groq(wav, &active.language, None)
                .await
                .map(|(t, ms)| (t, ms, "groq".into()))
        }
        ResolvedEngine::Openai => {
            let wav = encode_trimmed_wav_16k(
                &captured.samples,
                captured.sample_rate,
                captured.first_speech_idx,
                captured.last_speech_idx,
            );
            transcribe_openai(wav, &active.language)
                .await
                .map(|(t, ms)| (t, ms, "openai".into()))
        }
        ResolvedEngine::OfflineFastWhisper => {
            let wav = encode_trimmed_wav_16k(
                &captured.samples,
                captured.sample_rate,
                captured.first_speech_idx,
                captured.last_speech_idx,
            );
            transcribe_fast_whisper(wav, &active.language)
                .await
                .map(|(t, ms)| (t, ms, "offline-fast-whisper".into()))
        }
        ResolvedEngine::None => Err("Nenhum motor configurado.".into()),
    };

    match result {
        Ok((text, latency_ms, engine_name)) if !text.trim().is_empty() => {
            let mut settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
            apply_writing_profile(&mut settings, foreground_app.as_deref());
            let polish_started = Instant::now();
            let (polished, polish_error) = polish::format_if_enabled(text.trim(), &settings).await;
            let _ = app.emit("voice:latency-breakdown", serde_json::json!({"transcriptionMs": latency_ms, "reviewMs": if settings.smart_format_enabled { Some(polish_started.elapsed().as_millis() as u64) } else { None }}));
            if settings.smart_format_enabled && !settings.polish_model.is_empty() {
                let _ = app.emit("voice:polish-timing", serde_json::json!({"model": settings.polish_model, "effort": settings.polish_effort, "ms": polish_started.elapsed().as_millis() as u64, "ok": polish_error.is_none()}));
            }
            let latency_ms = latency_ms.saturating_add(polish_started.elapsed().as_millis() as u64);
            let review_failed = polish_error.is_some();
            let clean = dictionary::apply(&polished, &settings.dictionary);
            let onboarding_open = state
                .settings
                .lock()
                .map(|s| !s.onboarding_done)
                .unwrap_or(false);
            let mode = if onboarding_open {
                PasteMode::Paste
            } else {
                active.paste_mode
            };

            let expected = active.expected_window.clone();
            let clean_paste = clean.clone();
            let paste_app = app.clone();
            wait_for_fly(&app).await;
            let paste_res = tokio::task::spawn_blocking(move || {
                paste_text_safely(&paste_app, &clean_paste, mode, expected.as_deref())
            })
            .await
            .unwrap_or_else(|e| Err(e.to_string()));

            if let Ok(mut p) = state.processing.lock() { *p = false; }
            match paste_res {
                Ok(outcome) => {
                    if let Ok(mut f) = state.last_failed.lock() {
                        *f = None;
                    }
                    let _ = app.emit(
                        "voice:delivered",
                        DeliveredPayload {
                            text: clean.clone(),
                            original: if settings.smart_format_enabled && clean != text.trim() { Some(text.trim().to_string()) } else { None },
                            latency_ms,
                            engine: engine_name.clone(),
                        },
                    );
                    emit_ui(
                        &app,
                        VoiceUiEvent {
                            phase: "sent".into(),
                            status: if outcome == PasteOutcome::Copied {
                                "Copiado, é só colar".into()
                            } else {
                                polish_error.map(|e| format!("Enviado sem revisão: {e}")).unwrap_or_else(|| "Enviado".into())
                            },
                            preview: clean,
                            countdown: 0.0,
                            latency_ms: Some(latency_ms),
                            engine: Some(engine_name),
                            can_retry: false,
                        },
                    );
                    let app_reset = app.clone();
                    tokio::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(if review_failed { 6000 } else { 1500 })).await;
                        let st = app_reset.state::<AppState>();
                        let busy = st.session.lock().map(|g| g.is_some()).unwrap_or(false)
                            || st.processing.lock().map(|g| *g).unwrap_or(false);
                        if !busy {
                            emit_ui(
                                &app_reset,
                                VoiceUiEvent {
                                    phase: "standby".into(),
                                    status: "Pronto".into(),
                                    preview: String::new(),
                                    countdown: 0.0,
                                    latency_ms: None,
                                    engine: None,
                                    can_retry: false,
                                },
                            );
                        }
                    });
                }
                Err(paste_err) => {
                    emit_ui(
                        &app,
                        VoiceUiEvent {
                            phase: "error".into(),
                            status: paste_err,
                            preview: String::new(),
                            countdown: 0.0,
                            latency_ms: None,
                            engine: None,
                            can_retry: false,
                        },
                    );
                }
            }
        }
        Ok(_) => {
            if let Ok(mut p) = state.processing.lock() { *p = false; }
            emit_ui(
                &app,
                VoiceUiEvent {
                    phase: "standby".into(),
                    status: "Pronto".into(),
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: false,
                },
            );
        }
        Err(err) => {
            if let Ok(mut p) = state.processing.lock() { *p = false; }
            if let Ok(mut f) = state.last_failed.lock() {
                *f = Some(FailedCapture { audio: captured, expected_window: active.expected_window.clone() });
            }
            emit_ui(
                &app,
                VoiceUiEvent {
                    phase: "error".into(),
                    status: err,
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: true,
                },
            );
        }
    }
}

fn begin_wake_training_internal(app: AppHandle) {
    let state = app.state::<AppState>();

    // Cancel any active dictation first
    if let Ok(mut sess) = state.session.lock() {
        if let Some(active) = sess.take() {
            if let Some(rt) = active.realtime {
                rt.cancel();
            }
        }
    }

    if let Ok(mut tr) = state.training.lock() {
        *tr = Some(TrainingSession {
            templates: Vec::with_capacity(TRAINING_TOTAL),
        });
    }

    if let Ok(ag) = state.audio.lock() {
        if let Some(ref handle) = *ag {
            if let Ok(mut rec) = handle.recording.lock() {
                rec.active = false;
                rec.on_pcm24k = None;
                rec.training = true;
                rec.training_samples_16k.clear();
                rec.training_heard = false;
                rec.training_last_speech = Instant::now();
            }
        }
    }

    emit_training(
        &app,
        TrainingEvent {
            active: true,
            step: 0,
            total: TRAINING_TOTAL,
            hint: "Fale a frase escolhida naturalmente no microfone".into(),
            completed: false,
        },
    );

    // Watch training speech bursts and advance through the 5 enrollments automatically
    let app_watch = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let state = app_watch.state::<AppState>();
            let is_active = state.training.lock().map(|g| g.is_some()).unwrap_or(false);
            if !is_active {
                break;
            }

            let ready_pcm = state.audio.lock().ok().and_then(|ag| {
                ag.as_ref().and_then(|h| {
                    h.recording.lock().ok().and_then(|mut r| {
                        if r.training
                            && r.training_heard
                            && r.training_last_speech.elapsed() >= Duration::from_millis(380)
                        {
                            r.training_heard = false;
                            Some(std::mem::take(&mut r.training_samples_16k))
                        } else {
                            None
                        }
                    })
                })
            });

            let Some(pcm16) = ready_pcm else {
                continue;
            };

            let Some(template) = extract_template_from_16k(&pcm16) else {
                let step = state
                    .training
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|t| t.templates.len()))
                    .unwrap_or(0);
                emit_training(
                    &app_watch,
                    TrainingEvent {
                        active: true,
                        step,
                        total: TRAINING_TOTAL,
                        hint: "Ficou baixo demais. Repita a frase.".into(),
                        completed: false,
                    },
                );
                continue;
            };

            let mut finished_templates: Option<Vec<Vec<[f32; BANDS]>>> = None;
            let mut next_step = 0usize;

            if let Ok(mut tr) = state.training.lock() {
                if let Some(ref mut sess) = *tr {
                    sess.templates.push(template);
                    next_step = sess.templates.len();
                    if next_step >= TRAINING_TOTAL {
                        finished_templates = Some(std::mem::take(&mut sess.templates));
                        *tr = None;
                    }
                }
            }

            if let Some(templates) = finished_templates {
                if let Ok(ag) = state.audio.lock() {
                    if let Some(ref handle) = *ag {
                        if let Ok(mut rec) = handle.recording.lock() {
                            rec.training = false;
                            rec.training_samples_16k.clear();
                            rec.training_heard = false;
                            rec.wake_cooldown_until = Instant::now() + Duration::from_millis(1200);
                        }
                    }
                }

                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);

                let mut training_error = None;
                if let Some(mut profile) = build_wake_profile(templates, now_ms) {
                    profile.phrase = state.settings.lock().map(|s| s.wake_phrase.clone()).unwrap_or_else(|_| "Oi Nex".into());
                    let count = profile.sample_count;
                    if let Err(err) = save_wake_profile(Some(&profile)) {
                        training_error = Some(err);
                    } else {
                        if let Ok(mut s) = state.settings.lock() {
                            let mut next = s.clone();
                            next.wake_profile_samples = count;
                            next.wake_word_enabled = true;
                            if let Err(err) = save_settings(&next) {
                                training_error = Some(err);
                            } else {
                                *s = next;
                                let _ = app_watch.emit("settings:changed", s.clone());
                            }
                        } else {
                            training_error = Some("Não foi possível atualizar as configurações.".into());
                        }
                        sync_wake_settings_to_audio(&state);
                        rebuild_tray_menu(&app_watch, &state);
                    }
                } else {
                    training_error = Some("Não foi possível criar o perfil. Tente treinar novamente.".into());
                }

                emit_training(
                    &app_watch,
                    TrainingEvent {
                        active: false,
                        step: TRAINING_TOTAL,
                        total: TRAINING_TOTAL,
                        hint: training_error.clone().unwrap_or_else(|| "Treino salvo. Teste a frase escolhida.".into()),
                        completed: training_error.is_none(),
                    },
                );
                break;
            } else {
                emit_training(
                    &app_watch,
                    TrainingEvent {
                        active: true,
                        step: next_step,
                        total: TRAINING_TOTAL,
                        hint: "Boa! Fale a próxima variação.".into(),
                        completed: false,
                    },
                );
            }
        }
    });
}

fn cancel_wake_training_internal(app: &AppHandle, state: &AppState) {
    if let Ok(mut tr) = state.training.lock() {
        *tr = None;
    }
    if let Ok(ag) = state.audio.lock() {
        if let Some(ref handle) = *ag {
            if let Ok(mut rec) = handle.recording.lock() {
                rec.training = false;
                rec.training_samples_16k.clear();
                rec.training_heard = false;
            }
        }
    }
    emit_training(
        app,
        TrainingEvent {
            active: false,
            step: 0,
            total: TRAINING_TOTAL,
            hint: String::new(),
            completed: false,
        },
    );
}

fn register_hotkey(app: &AppHandle, state: &AppState, hotkey_str: &str) {
    if let Ok(mut guard) = state.current_hotkey.lock() {
        if let Some(old) = guard.take() {
            let _ = app.global_shortcut().unregister(old);
        }
        if let Ok(parsed) = hotkey_str.parse::<Shortcut>() {
            let app_cb = app.clone();
            if app
                .global_shortcut()
                .on_shortcut(parsed, move |_app, _sc, ev| {
                    if ev.state == ShortcutState::Pressed {
                        begin_or_finish_listening(app_cb.clone());
                    }
                })
                .is_ok()
            {
                *guard = Some(parsed);
            }
        }
    }
}

// =========================================================================
// Tauri Commands
// =========================================================================

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> NexSettings {
    state.settings.lock().map(|s| s.clone()).unwrap_or_default()
}

#[tauri::command]
async fn connect_polish_plan() -> Result<Vec<plan_auth::PlanModel>, String> {
    plan_auth::connect().await?;
    plan_auth::models().await
}

#[tauri::command]
async fn polish_plan_models() -> Result<Vec<plan_auth::PlanModel>, String> {
    plan_auth::models().await
}

#[tauri::command]
fn wake_feedback(app: AppHandle, state: State<'_, AppState>, correct: bool) -> Result<(), String> {
    let mut pending = state.pending_wake.lock().map_err(|_| "Amostra indisponível")?;
    let sample = pending.as_ref().ok_or("Nenhuma ativação recente para avaliar")?.clone();
    let mut profile = load_wake_profile().ok_or("Treine a frase primeiro")?;
    if state.settings.lock().map_err(|_| "Configurações indisponíveis")?.wake_phrase != profile.phrase { return Err("A ativação pertence à frase anterior".into()); }
    if correct {
        profile.templates.push(sample);
        if profile.templates.len() > 10 { profile.templates.remove(0); }
        let rejected = profile.rejected_templates.clone();
        let phrase = profile.phrase.clone();
        profile = build_wake_profile(profile.templates, 0).ok_or("Não foi possível atualizar o treino")?;
        profile.phrase = phrase;
        profile.rejected_templates = rejected;
    } else {
        profile.rejected_templates.push(sample);
        if profile.rejected_templates.len() > 5 { profile.rejected_templates.remove(0); }
    }
    save_wake_profile(Some(&profile))?;
    if let Ok(mut settings) = state.settings.lock() {
        settings.wake_profile_samples = profile.sample_count;
        let _ = app.emit("settings:changed", settings.clone());
    }
    *pending = None;
    drop(pending);
    sync_wake_settings_to_audio(&state);
    let _ = app.emit("voice:wake-feedback-cleared", ());
    Ok(())
}

#[tauri::command]
fn clear_wake_rejections(state: State<'_, AppState>) -> Result<(), String> {
    let mut profile = load_wake_profile().ok_or("Treine a frase primeiro")?;
    profile.rejected_templates.clear();
    save_wake_profile(Some(&profile))?;
    sync_wake_settings_to_audio(&state);
    Ok(())
}

#[tauri::command]
fn set_wake_test(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    *state.wake_test_mode.lock().map_err(|_| "Teste indisponível")? = enabled;
    Ok(())
}

#[tauri::command]
async fn test_polish(state: State<'_, AppState>, text: String) -> Result<serde_json::Value, String> {
    if text.trim().is_empty() || text.len() > 20_000 { return Err("Digite um texto de até 20.000 bytes para testar.".into()); }
    let mut settings = state.settings.lock().map_err(|_| "Configurações indisponíveis")?.clone();
    apply_writing_profile(&mut settings, None);
    if settings.polish_model.is_empty() { return Err("Selecione um modelo do ChatGPT.".into()); }
    settings.smart_format_enabled = true;
    let start = Instant::now();
    let (result, error) = polish::format_if_enabled(text.trim(), &settings).await;
    if let Some(error) = error { return Err(error); }
    Ok(serde_json::json!({"text": result, "ms": start.elapsed().as_millis() as u64, "model": settings.polish_model, "effort": settings.polish_effort}))
}

#[tauri::command]
async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<NexSettings, String> {
    let mic_changed = patch.mic_name.is_some();
    let placement_changed = patch.overlay_placement.is_some();
    let hotkey_changed = patch.hotkey.clone();
    let wake_changed = patch.wake_word_enabled.is_some()
        || patch.wake_phrase.is_some()
        || patch.wake_sensitivity.is_some()
        || patch.dictation_sensitivity.is_some()
        || patch.voice_match_enabled.is_some();
    let tray_changed = mic_changed || wake_changed || hotkey_changed.is_some() || patch.paste_mode.is_some();

    let prev_mic = state
        .settings
        .lock()
        .map(|s| s.mic_name.clone())
        .unwrap_or_default();

    let next = {
        let mut guard = state.settings.lock().map_err(|_| "Lock error".to_string())?;
        let phrase_changed = patch.wake_phrase.as_ref().is_some_and(|phrase| !phrase.trim().is_empty() && phrase.trim() != guard.wake_phrase);
        guard.apply_patch(patch);
        if phrase_changed { guard.wake_word_enabled = false; guard.wake_profile_samples = load_wake_profile().filter(|p| p.phrase == guard.wake_phrase).map(|p| p.sample_count).unwrap_or(0); }
        save_settings(&guard)?;
        guard.clone()
    };

    if placement_changed { position_overlay(&app, None); }

    if mic_changed {
        if let Err(err) = start_or_restart_audio(&app, &state) {
            if let Ok(mut guard) = state.settings.lock() {
                guard.mic_name = prev_mic;
                let _ = save_settings(&guard);
                let _ = app.emit("settings:changed", guard.clone());
            }
            let _ = start_or_restart_audio(&app, &state);
            rebuild_tray_menu(&app, &state);
            return Err(err);
        }
    } else if wake_changed {
        sync_wake_settings_to_audio(&state);
    }
    if let Some(hk) = hotkey_changed {
        register_hotkey(&app, &state, &hk);
    }
    if tray_changed { rebuild_tray_menu(&app, &state); }
    let _ = app.emit("settings:changed", next.clone());
    let eng = compute_engine_status(&next).await;
    let _ = app.emit("engine:statusChanged", eng);
    Ok(next)
}

#[tauri::command]
fn get_offline_model_status() -> offline::OfflineModelStatus {
    offline::get_status()
}

#[tauri::command]
async fn download_offline_model(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<offline::OfflineModelStatus, String> {
    let status = offline::start_download(app.clone()).await?;
    if status.installed {
        let updated = {
            let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
            guard.engine = EngineOption::OfflineFastWhisper;
            let clone = guard.clone();
            save_settings(&clone)?;
            clone
        };
        let _ = app.emit("settings:changed", &updated);
        let engine_status = compute_engine_status(&updated).await;
        let _ = app.emit("engine:statusChanged", &engine_status);
    }
    Ok(status)
}

#[tauri::command]
fn cancel_offline_download(app: AppHandle) -> offline::OfflineModelStatus {
    offline::cancel_download(&app)
}

#[tauri::command]
async fn remove_offline_model(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<offline::OfflineModelStatus, String> {
    let status = offline::remove_model(&app)?;
    let updated = {
        let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
        if matches!(guard.engine, EngineOption::OfflineFastWhisper) {
            guard.engine = EngineOption::Auto;
            save_settings(&guard)?;
        }
        guard.clone()
    };
    let _ = app.emit("settings:changed", &updated);
    let engine_status = compute_engine_status(&updated).await;
    let _ = app.emit("engine:statusChanged", &engine_status);
    Ok(status)
}

#[tauri::command]
fn open_offline_model_download_url() -> Result<(), String> {
    offline::open_manual_download()
}

#[cfg(test)]
mod offline_engine_tests {
    use super::*;

    #[test]
    fn offline_fallback_keeps_online_modes_when_model_not_downloaded() {
        let resolved = resolve_engine(&EngineOption::OfflineFastWhisper, true, true, false, false);
        assert_eq!(resolved, ResolvedEngine::ChatgptRealtime);

        let resolved_groq = resolve_engine(&EngineOption::OfflineFastWhisper, false, true, false, false);
        assert_eq!(resolved_groq, ResolvedEngine::Groq);

        let resolved_ready = resolve_engine(&EngineOption::OfflineFastWhisper, true, true, false, true);
        assert_eq!(resolved_ready, ResolvedEngine::OfflineFastWhisper);
    }
}

#[tauri::command]
async fn get_engine_status(state: State<'_, AppState>) -> Result<EngineStatus, String> {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    Ok(compute_engine_status(&settings).await)
}

#[tauri::command]
async fn get_microphones(app: AppHandle) -> Result<Vec<MicInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mics = list_microphones();
        let state = app.state::<AppState>();
        rebuild_tray_menu(&app, &state);
        mics
    }).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn microphone_permission_status() -> &'static str {
    #[cfg(target_os = "macos")]
    { return microphone_permission::status(); }
    #[cfg(not(target_os = "macos"))]
    { "authorized" }
}

#[tauri::command]
async fn request_microphone_permission(app: AppHandle) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    let status = microphone_permission::request().await;
    #[cfg(not(target_os = "macos"))]
    let status = "authorized";
    if status == "authorized" {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<AppState>();
            start_or_restart_audio(&app, &state)
        }).await.map_err(|e| e.to_string())??;
    }
    Ok(status.to_string())
}

#[tauri::command]
fn open_microphone_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    open::that("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn fn_shortcut_status(app: AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            if fn_shortcut::authorized() { fn_shortcut::start(app)?; Ok(true) } else { Ok(false) }
        }).await.map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = app; Ok(false) }
}

#[tauri::command]
async fn enable_fn_shortcut(app: AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        return tauri::async_runtime::spawn_blocking(move || {
            if fn_shortcut::authorized() || fn_shortcut::request() {
                fn_shortcut::start(app)?;
                Ok(true)
            } else {
                open::that("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent").map_err(|e| e.to_string())?;
                Ok(false)
            }
        }).await.map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = app; Ok(false) }
}

#[tauri::command]
async fn save_api_key(
    app: AppHandle,
    state: State<'_, AppState>,
    provider: String,
    key: String,
) -> Result<EngineStatus, String> {
    match provider.as_str() {
        "groq" => set_secret("groq_api_key", &key)?,
        "openai" => set_secret("openai_api_key", &key)?,
        _ => return Err("Provedor desconhecido.".into()),
    }
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let status = compute_engine_status(&settings).await;
    let _ = app.emit("engine:statusChanged", status.clone());
    Ok(status)
}

#[tauri::command]
async fn login_chatgpt(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ChatGptAuthStatus, String> {
    let auth_status = start_chatgpt_oauth_login().await?;
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let status = compute_engine_status(&settings).await;
    let _ = app.emit("engine:statusChanged", status);
    Ok(auth_status)
}

#[tauri::command]
async fn logout_chatgpt(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ChatGptAuthStatus, String> {
    disconnect_chatgpt_oauth();
    let auth_status = get_chatgpt_status().await;
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let status = compute_engine_status(&settings).await;
    let _ = app.emit("engine:statusChanged", status);
    Ok(auth_status)
}

#[tauri::command]
fn toggle_listening(app: AppHandle) {
    begin_or_finish_listening(app);
}

#[tauri::command]
fn start_wake_training(app: AppHandle) {
    begin_wake_training_internal(app);
}

#[tauri::command]
fn cancel_wake_training(app: AppHandle, state: State<'_, AppState>) {
    cancel_wake_training_internal(&app, &state);
}

#[tauri::command]
fn clear_wake_profile(app: AppHandle, state: State<'_, AppState>) -> Result<NexSettings, String> {
    save_wake_profile(None)?;
    let next = {
        let mut s = state.settings.lock().map_err(|_| "Lock error".to_string())?;
        s.wake_profile_samples = 0;
        save_settings(&s)?;
        s.clone()
    };
    sync_wake_settings_to_audio(&state);
    rebuild_tray_menu(&app, &state);
    let _ = app.emit("settings:changed", next.clone());
    Ok(next)
}

// The overlay starts click-through, so DOM mouseenter cannot enable hit testing.
// Compare the native cursor position with the rendered control bounds instead.
#[tauri::command]
fn overlay_contains_cursor(app: AppHandle, left: f64, top: f64, right: f64, bottom: f64) -> bool {
    let Some(window) = app.get_webview_window("overlay") else { return false; };
    let (Ok(cursor), Ok(origin), Ok(scale)) = (window.cursor_position(), window.inner_position(), window.scale_factor()) else { return false; };
    let x = (cursor.x - origin.x as f64) / scale;
    let y = (cursor.y - origin.y as f64) / scale;
    x >= left && x <= right && y >= top && y <= bottom
}

// A colagem espera a bolinha pousar (o front avisa via fly_landed); 700ms de teto para nunca travar o ditado.
static FLY_LAND: Mutex<Option<tokio::sync::oneshot::Sender<()>>> = Mutex::new(None);

async fn wait_for_fly(app: &AppHandle) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    if let Ok(mut slot) = FLY_LAND.lock() {
        *slot = Some(tx);
    }
    let _ = app.emit("voice:fly", ());
    let _ = tokio::time::timeout(Duration::from_millis(700), rx).await;
}

#[tauri::command]
fn fly_landed() {
    if let Ok(mut slot) = FLY_LAND.lock() {
        if let Some(tx) = slot.take() {
            let _ = tx.send(());
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FlyTarget {
    x: f64,
    y: f64,
    precise: bool,
    on_screen: bool,
}

/// Cobre o monitor com o overlay (transparente) para as palavras poderem voar até o cursor.
#[tauri::command]
fn fly_prepare(app: AppHandle) -> Option<FlyTarget> {
    let win = app.get_webview_window("overlay")?;
    let monitor = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten())?;
    let (mp, ms, scale) = (*monitor.position(), *monitor.size(), monitor.scale_factor());
    let (ax, ay, precise) = paste::foreground_anchor()
        .unwrap_or((mp.x + ms.width as i32 / 2, mp.y + (ms.height as f64 * 0.7) as i32, false));
    let on_screen = paste::has_paste_target()
        && ax >= mp.x && ax < mp.x + ms.width as i32 && ay >= mp.y && ay < mp.y + ms.height as i32;
    if on_screen {
        let _ = win.set_position(mp);
        let _ = win.set_size(ms);
        let _ = win.set_ignore_cursor_events(true);
    }
    Some(FlyTarget { x: (ax - mp.x) as f64 / scale, y: (ay - mp.y) as f64 / scale, precise, on_screen })
}

#[tauri::command]
fn fly_finish(app: AppHandle) {
    let Some(win) = app.get_webview_window("overlay") else { return };
    let _ = win.set_size(tauri::LogicalSize::new(520.0, 260.0));
    let scale = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten()).map_or(1.0, |m| m.scale_factor());
    position_overlay(&app, Some(((520.0 * scale) as i32, (260.0 * scale) as i32)));
    let _ = win.set_ignore_cursor_events(true);
}

#[tauri::command]
fn cancel_listening(app: AppHandle, state: State<'_, AppState>) {
    if let Ok(mut sess) = state.session.lock() {
        if let Some(active) = sess.take() {
            if let Some(rt) = active.realtime {
                rt.cancel();
            }
        }
    }
    if let Ok(ag) = state.audio.lock() {
        if let Some(ref h) = *ag {
            if let Ok(mut r) = h.recording.lock() {
                r.active = false;
                r.on_pcm24k = None;
                r.samples.clear();
                r.pcm24k_pending.clear();
            }
        }
    }
    emit_ui(
        &app,
        VoiceUiEvent {
            phase: "standby".into(),
            status: "Pronto".into(),
            preview: String::new(),
            countdown: 0.0,
            latency_ms: None,
            engine: None,
            can_retry: false,
        },
    );
}

#[tauri::command]
async fn retry_last(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let saved = state.last_failed.lock().ok().and_then(|mut g| g.take());
    let Some(failed) = saved else {
        begin_or_finish_listening(app);
        return Ok(());
    };

    let FailedCapture { audio: captured, expected_window } = failed;
    let mut settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    apply_writing_profile(&mut settings, paste::foreground_app().as_deref());
    emit_ui(
        &app,
        VoiceUiEvent {
            phase: "transcribing".into(),
            status: "Tentando novamente…".into(),
            preview: String::new(),
            countdown: 0.0,
            latency_ms: None,
            engine: None,
            can_retry: false,
        },
    );

    let wav = encode_trimmed_wav_16k(
        &captured.samples,
        captured.sample_rate,
        captured.first_speech_idx,
        captured.last_speech_idx,
    );

    let res = if matches!(settings.engine, EngineOption::OfflineFastWhisper)
        && offline::is_model_installed()
    {
        transcribe_fast_whisper(wav, &settings.language)
            .await
            .map(|(t, ms)| (t, ms, "offline-fast-whisper".to_string()))
    } else if get_secret("groq_api_key").is_some() {
        transcribe_groq(wav, &settings.language, None)
            .await
            .map(|(t, ms)| (t, ms, "groq".to_string()))
    } else if get_secret("openai_api_key").is_some() {
        transcribe_openai(wav, &settings.language)
            .await
            .map(|(t, ms)| (t, ms, "openai".to_string()))
    } else if offline::is_model_installed() {
        transcribe_fast_whisper(wav, &settings.language)
            .await
            .map(|(t, ms)| (t, ms, "offline-fast-whisper".to_string()))
    } else {
        Err("Sem motor configurado para reenvio.".into())
    };

    match res {
        Ok((text, latency_ms, eng)) if !text.trim().is_empty() => {
            let polish_started = Instant::now();
            let (polished, polish_error) = polish::format_if_enabled(text.trim(), &settings).await;
            let _ = app.emit("voice:latency-breakdown", serde_json::json!({"transcriptionMs": latency_ms, "reviewMs": if settings.smart_format_enabled { Some(polish_started.elapsed().as_millis() as u64) } else { None }}));
            if settings.smart_format_enabled && !settings.polish_model.is_empty() {
                let _ = app.emit("voice:polish-timing", serde_json::json!({"model": settings.polish_model, "effort": settings.polish_effort, "ms": polish_started.elapsed().as_millis() as u64, "ok": polish_error.is_none()}));
            }
            let latency_ms = latency_ms.saturating_add(polish_started.elapsed().as_millis() as u64);
            let txt = dictionary::apply(&polished, &settings.dictionary);
            let mode = settings.paste_mode;
            let txt_c = txt.clone();
            let paste_app = app.clone();
            wait_for_fly(&app).await;
            let paste_result = tokio::task::spawn_blocking(move || paste_text_safely(&paste_app, &txt_c, mode, expected_window.as_deref()))
                .await.unwrap_or_else(|e| Err(e.to_string()));
            let outcome = match paste_result {
                Ok(o) => o,
                Err(err) => {
                    emit_ui(&app, VoiceUiEvent { phase: "error".into(), status: err, preview: String::new(), countdown: 0.0, latency_ms: None, engine: None, can_retry: false });
                    return Ok(());
                }
            };
            let _ = app.emit("voice:delivered", DeliveredPayload {
                text: txt.clone(),
                original: if settings.smart_format_enabled && txt != text.trim() { Some(text.trim().to_string()) } else { None },
                latency_ms,
                engine: eng.clone(),
            });
            emit_ui(
                &app,
                VoiceUiEvent {
                    phase: "sent".into(),
                    status: if outcome == PasteOutcome::Copied {
                        "Copiado, é só colar".into()
                    } else {
                        polish_error.map(|e| format!("Enviado sem revisão: {e}")).unwrap_or_else(|| "Enviado".into())
                    },
                    preview: txt,
                    countdown: 0.0,
                    latency_ms: Some(latency_ms),
                    engine: Some(eng),
                    can_retry: false,
                },
            );
            Ok(())
        }
        Err(err) => {
            if let Ok(mut f) = state.last_failed.lock() {
                *f = Some(FailedCapture { audio: captured, expected_window });
            }
            emit_ui(
                &app,
                VoiceUiEvent {
                    phase: "error".into(),
                    status: err,
                    preview: String::new(),
                    countdown: 0.0,
                    latency_ms: None,
                    engine: None,
                    can_retry: true,
                },
            );
            Ok(())
        }
        _ => Ok(()),
    }
}

#[tauri::command]
fn open_settings(app: AppHandle) {
    open_settings_window(&app);
}

#[tauri::command]
fn hide_settings(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.hide();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::new())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();

            if let Some(win) = app.get_webview_window("overlay") { let _ = win.set_ignore_cursor_events(true); }
            position_overlay(&handle, None);

            if let Some(settings_win) = app.get_webview_window("settings") {
                let win_clone = settings_win.clone();
                settings_win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win_clone.hide();
                    }
                });
            }

            let icon = app.default_window_icon().cloned();
            let mut tray_builder = TrayIconBuilder::with_id("main-tray").tooltip("Nex Voice");
            if let Some(ic) = icon {
                tray_builder = tray_builder.icon(ic);
            }
            let _tray = tray_builder
                .on_menu_event(|app, event| {
                    let id = event.id().as_ref();
                    let state = app.state::<AppState>();
                    if id == "talk" {
                        begin_or_finish_listening(app.clone());
                    } else if id == "wake::toggle" {
                        let has_profile = state
                            .settings
                            .lock()
                            .map(|s| s.wake_profile_samples > 0)
                            .unwrap_or(false);
                        if !has_profile {
                            begin_wake_training_internal(app.clone());
                        } else {
                            if let Ok(mut s) = state.settings.lock() {
                                s.wake_word_enabled = !s.wake_word_enabled;
                                let _ = save_settings(&s);
                                let _ = app.emit("settings:changed", s.clone());
                            }
                            sync_wake_settings_to_audio(&state);
                            rebuild_tray_menu(app, &state);
                        }
                    } else if id == "open" {
                        open_settings_window(app);
                    } else if id == "quit" {
                        if let Ok(mut ag) = state.audio.lock() {
                            if let Some(h) = ag.take() {
                                h.stop();
                            }
                        }
                        app.exit(0);
                    } else if let Some(mic) = id.strip_prefix("mic::") {
                        let next_mic = if mic == "__default__" {
                            String::new()
                        } else {
                            mic.to_string()
                        };
                        if let Ok(mut s) = state.settings.lock() {
                            s.mic_name = next_mic;
                            let _ = save_settings(&s);
                            let _ = app.emit("settings:changed", s.clone());
                        }
                        let _ = start_or_restart_audio(app, &state);
                        rebuild_tray_menu(app, &state);
                    } else if id == "mode::paste" || id == "mode::paste-enter" {
                        let mode = if id == "mode::paste-enter" {
                            PasteMode::PasteEnter
                        } else {
                            PasteMode::Paste
                        };
                        if let Ok(mut s) = state.settings.lock() {
                            s.paste_mode = mode;
                            let _ = save_settings(&s);
                            let _ = app.emit("settings:changed", s.clone());
                        }
                        rebuild_tray_menu(app, &state);
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        open_settings_window(tray.app_handle());
                    }
                })
                .build(app)?;

            let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
            register_hotkey(&handle, &state, &settings.hotkey);
            #[cfg(target_os = "macos")]
            if fn_shortcut::authorized() {
                let _ = fn_shortcut::start(handle.clone());
            }
            let tray_app = handle.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = tray_app.state::<AppState>();
                rebuild_tray_menu(&tray_app, &state);
            });
            let audio_app = handle.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if microphone_permission_status() == "authorized" {
                    let state = audio_app.state::<AppState>();
                    let _ = start_or_restart_audio(&audio_app, &state);
                }
            });

            if !settings.onboarding_done {
                open_settings_window(&handle);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connect_polish_plan,
            polish_plan_models,
            wake_feedback,
            clear_wake_rejections,
            set_wake_test,
            test_polish,
            get_settings,
            update_settings,
            get_engine_status,
            get_offline_model_status,
            download_offline_model,
            cancel_offline_download,
            remove_offline_model,
            open_offline_model_download_url,
            get_microphones,
            microphone_permission_status,
            request_microphone_permission,
            open_microphone_settings,
            fn_shortcut_status,
            enable_fn_shortcut,
            save_api_key,
            login_chatgpt,
            logout_chatgpt,
            toggle_listening,
            start_wake_training,
            cancel_wake_training,
            clear_wake_profile,
            overlay_contains_cursor,
            cancel_listening,
            retry_last,
            open_settings,
            hide_settings,
            fly_prepare,
            fly_finish,
            fly_landed,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Nex Voice");
}
