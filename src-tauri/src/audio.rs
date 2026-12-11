use base64::{engine::general_purpose::STANDARD, Engine};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crate::wakeword::{
    check_wake_match, downsample_to_16k, extract_frame_features, WakeProfile, WakeSensitivity,
    BANDS, FRAME_LEN, HOP_LEN,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicInfo {
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLevelPayload {
    pub level: f32,
    pub bins: Vec<u8>,
}

pub struct CapturedAudio {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub first_speech_idx: usize,
    pub last_speech_idx: usize,
    pub heard: bool,
}

pub fn list_microphones() -> Vec<MicInfo> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();

    let mut out = Vec::new();
    if let Ok(devices) = host.input_devices() {
        for dev in devices {
            if let Ok(name) = dev.name() {
                if !out.iter().any(|m: &MicInfo| m.name == name) {
                    out.push(MicInfo {
                        is_default: name == default_name,
                        name,
                    });
                }
            }
        }
    }
    out
}

/// Downsamples mono f32 PCM to 16kHz 16-bit mono WAV, trimming leading/trailing silence.
pub fn encode_trimmed_wav_16k(
    samples: &[f32],
    input_rate: u32,
    first_speech_idx: usize,
    last_speech_idx: usize,
) -> Vec<u8> {
    if samples.is_empty() || input_rate == 0 {
        return Vec::new();
    }
    let pre_roll = (input_rate as f32 * 0.18) as usize;
    let post_roll = (input_rate as f32 * 0.22) as usize;
    let start = first_speech_idx.saturating_sub(pre_roll);
    let end = if last_speech_idx > start {
        (last_speech_idx + post_roll).min(samples.len())
    } else {
        samples.len()
    };
    let slice = &samples[start..end];
    if slice.is_empty() {
        return Vec::new();
    }

    const TARGET_RATE: u32 = 16_000;
    let ratio = input_rate as f64 / TARGET_RATE as f64;
    let out_len = ((slice.len() as f64) / ratio).round().max(1.0) as usize;
    let data_bytes = (out_len * 2) as u32;

    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&TARGET_RATE.to_le_bytes());
    buf.extend_from_slice(&(TARGET_RATE * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());

    for i in 0..out_len {
        let src = i as f64 * ratio;
        let lo = src.floor() as usize;
        let hi = (lo + 1).min(slice.len() - 1);
        let frac = (src - lo as f64) as f32;
        let val = (slice[lo] * (1.0 - frac) + slice[hi] * frac).clamp(-1.0, 1.0);
        let pcm = if val < 0.0 {
            (val * 32768.0) as i16
        } else {
            (val * 32767.0) as i16
        };
        buf.extend_from_slice(&pcm.to_le_bytes());
    }
    buf
}

/// Downsamples a mono f32 chunk to 24kHz 16-bit LE PCM base64 for OpenAI Realtime.
pub fn downsample_pcm24k_base64(samples: &[f32], input_rate: u32) -> String {
    if samples.is_empty() || input_rate == 0 {
        return String::new();
    }
    const TARGET_RATE: u32 = 24_000;
    let ratio = input_rate as f64 / TARGET_RATE as f64;
    let out_len = ((samples.len() as f64) / ratio).round().max(1.0) as usize;
    let mut bytes = Vec::with_capacity(out_len * 2);

    for i in 0..out_len {
        let src = i as f64 * ratio;
        let lo = src.floor() as usize;
        let hi = (lo + 1).min(samples.len() - 1);
        let frac = (src - lo as f64) as f32;
        let val = (samples[lo] * (1.0 - frac) + samples[hi] * frac).clamp(-1.0, 1.0);
        let pcm = if val < 0.0 {
            (val * 32768.0) as i16
        } else {
            (val * 32767.0) as i16
        };
        bytes.extend_from_slice(&pcm.to_le_bytes());
    }
    STANDARD.encode(&bytes)
}

fn compute_vocal_bins(frame: &[f32], sample_rate: u32) -> Vec<u8> {
    const FREQS: [f32; 16] = [
        110.0, 145.0, 190.0, 250.0, 330.0, 440.0, 580.0, 760.0, 1000.0, 1300.0, 1700.0, 2200.0,
        2800.0, 3400.0, 4100.0, 5000.0,
    ];
    let n = frame.len().min(512);
    if n < 64 || sample_rate == 0 {
        return vec![0u8; 16];
    }
    let slice = &frame[frame.len() - n..];
    let mut out = Vec::with_capacity(16);
    for &freq in &FREQS {
        let k = (n as f32 * freq) / sample_rate as f32;
        let omega = 2.0 * std::f32::consts::PI * k / n as f32;
        let coeff = 2.0 * omega.cos();
        let (mut s1, mut s2) = (0.0f32, 0.0f32);
        for &x in slice {
            let s0 = x + coeff * s1 - s2;
            s2 = s1;
            s1 = s0;
        }
        let power = (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0).sqrt() / (n as f32 * 0.14);
        out.push((power.clamp(0.0, 1.0) * 255.0) as u8);
    }
    out
}

/// Mixes interleaved multi-channel samples into mono without losing single-channel headsets.
#[inline]
fn mix_channels_to_mono<T: Copy, F: Fn(T) -> f32>(data: &[T], channels: usize, to_f32: F) -> Vec<f32> {
    let ch = channels.max(1);
    if ch == 1 {
        return data.iter().map(|&s| to_f32(s)).collect();
    }
    let mut out = Vec::with_capacity(data.len() / ch);
    for frame in data.chunks_exact(ch) {
        let mut best = 0.0f32;
        let mut sum = 0.0f32;
        for &s in frame {
            let v = to_f32(s);
            sum += v;
            if v.abs() > best.abs() {
                best = v;
            }
        }
        let avg = sum / ch as f32;
        // Preserve full amplitude when a headset mic only populates one stereo channel
        out.push(if best.abs() > avg.abs() * 1.4 { best } else { avg });
    }
    out
}

pub struct RecordingState {
    pub active: bool,
    pub training: bool,
    pub training_samples_16k: Vec<f32>,
    pub training_heard: bool,
    pub training_last_speech: Instant,
    pub samples: Vec<f32>,
    pub pcm24k_pending: Vec<f32>,
    pub sample_rate: u32,
    pub heard: bool,
    pub first_speech_idx: usize,
    pub last_speech_idx: usize,
    pub started_at: Instant,
    pub last_speech_at: Instant,
    pub pause_estimate_ms: u64,
    pub noise_floor: f32,
    pub noise_samples: VecDeque<f32>,
    pub noise_calibrated_at: Instant,
    pub on_pcm24k: Option<Box<dyn Fn(String) + Send>>,
    // Wake-word live detection state
    pub wake_enabled: bool,
    pub wake_sensitivity: WakeSensitivity,
    pub dictation_sensitivity: WakeSensitivity,
    pub voice_match_enabled: bool,
    pub wake_profile: Option<WakeProfile>,
    pub wake_cooldown_until: Instant,
}

impl Default for RecordingState {
    fn default() -> Self {
        let now = Instant::now();
        Self {
            active: false,
            training: false,
            training_samples_16k: Vec::new(),
            training_heard: false,
            training_last_speech: now,
            samples: Vec::new(),
            pcm24k_pending: Vec::new(),
            sample_rate: 48_000,
            heard: false,
            first_speech_idx: 0,
            last_speech_idx: 0,
            started_at: now,
            last_speech_at: now,
            pause_estimate_ms: 0,
            noise_floor: 0.008,
            noise_samples: VecDeque::with_capacity(300),
            noise_calibrated_at: now,
            on_pcm24k: None,
            wake_enabled: true,
            wake_sensitivity: WakeSensitivity::Medium,
            dictation_sensitivity: WakeSensitivity::Medium,
            voice_match_enabled: true,
            wake_profile: None,
            wake_cooldown_until: now,
        }
    }
}

pub struct AudioCaptureHandle {
    stop_flag: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
    pub recording: Arc<Mutex<RecordingState>>,
}

impl AudioCaptureHandle {
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.thread.lock() {
            if let Some(handle) = guard.take() {
                // Wait briefly for WASAPI / CoreAudio stream teardown before opening another mic
                let _ = handle.join();
            }
        }
    }
}

fn pick_input_config(device: &cpal::Device) -> Result<cpal::SupportedStreamConfig, String> {
    if let Ok(cfg) = device.default_input_config() {
        return Ok(cfg);
    }
    // Fallback for Bluetooth Hands-Free (HFP) endpoints where default_input_config can fail
    let ranges = device
        .supported_input_configs()
        .map_err(|e| format!("Falha ao consultar formatos do microfone: {e}"))?;
    let mut best: Option<cpal::SupportedStreamConfig> = None;
    for r in ranges {
        let target_rate = if r.min_sample_rate().0 <= 16_000 && r.max_sample_rate().0 >= 16_000 {
            cpal::SampleRate(16_000)
        } else if r.min_sample_rate().0 <= 48_000 && r.max_sample_rate().0 >= 48_000 {
            cpal::SampleRate(48_000)
        } else {
            r.max_sample_rate()
        };
        let cand = r.with_sample_rate(target_rate);
        if best.is_none() || cand.sample_format() == cpal::SampleFormat::F32 {
            best = Some(cand);
        }
    }
    best.ok_or_else(|| "Nenhum formato de áudio compatível encontrado para este microfone.".to_string())
}

fn build_stream_for_config<P>(
    device: &cpal::Device,
    supported: &cpal::SupportedStreamConfig,
    channels: usize,
    process_mono: P,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    P: Fn(Vec<f32>) + Send + 'static,
{
    let config: cpal::StreamConfig = supported.clone().into();
    match supported.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &config,
            move |data: &[f32], _| process_mono(mix_channels_to_mono(data, channels, |s| s)),
            |_| {},
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config,
            move |data: &[i16], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| s as f32 / 32768.0))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &config,
            move |data: &[u16], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| {
                    (s as f32 - 32768.0) / 32768.0
                }))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::I32 => device.build_input_stream(
            &config,
            move |data: &[i32], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| {
                    s as f32 / 2_147_483_648.0
                }))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::U32 => device.build_input_stream(
            &config,
            move |data: &[u32], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| {
                    (s as f64 / 2_147_483_648.0 - 1.0) as f32
                }))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::I8 => device.build_input_stream(
            &config,
            move |data: &[i8], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| s as f32 / 128.0))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::U8 => device.build_input_stream(
            &config,
            move |data: &[u8], _| {
                process_mono(mix_channels_to_mono(data, channels, |s| {
                    (s as f32 - 128.0) / 128.0
                }))
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::F64 => device.build_input_stream(
            &config,
            move |data: &[f64], _| process_mono(mix_channels_to_mono(data, channels, |s| s as f32)),
            |_| {},
            None,
        ),
        _ => Err(cpal::BuildStreamError::StreamConfigNotSupported),
    }
}

/// Starts a single native `cpal` capture thread for the chosen microphone (or system default).
/// Offloads Subsequence DTW wake-word matching to a dedicated worker thread so the audio callback
/// never stalls, and batches Realtime PCM24k frames into ~90ms chunks for low-latency streaming.
pub fn spawn_audio_capture<F, W, D>(
    preferred_mic: String,
    initial_wake_enabled: bool,
    initial_sensitivity: WakeSensitivity,
    initial_dictation_sensitivity: WakeSensitivity,
    initial_voice_match: bool,
    initial_profile: Option<WakeProfile>,
    on_level: F,
    on_wake: W,
    on_wake_diagnostic: D,
) -> Result<AudioCaptureHandle, String>
where
    F: Fn(AudioLevelPayload) + Send + Sync + 'static,
    W: Fn(Vec<[f32; BANDS]>) + Send + Sync + 'static,
    D: Fn(String) + Send + Sync + 'static,
{
    let stop_flag = Arc::new(AtomicBool::new(false));
    let mut init_rec = RecordingState::default();
    init_rec.wake_enabled = initial_wake_enabled;
    init_rec.wake_sensitivity = initial_sensitivity;
    init_rec.dictation_sensitivity = initial_dictation_sensitivity;
    init_rec.voice_match_enabled = initial_voice_match;
    init_rec.wake_profile = initial_profile;
    let recording = Arc::new(Mutex::new(init_rec));

    let stop_clone = stop_flag.clone();
    let rec_clone = recording.clone();
    let (init_tx, init_rx) = mpsc::channel::<Result<u32, String>>();

    let join_handle = std::thread::spawn(move || {
        let host = cpal::default_host();
        let device = if !preferred_mic.is_empty() {
            let exact = host
                .input_devices()
                .ok()
                .and_then(|mut ds| ds.find(|d| d.name().ok().as_deref() == Some(preferred_mic.as_str())));
            match exact {
                Some(d) => Some(d),
                None => {
                    let _ = init_tx.send(Err(format!(
                        "Microfone \"{preferred_mic}\" desconectado ou indisponível no Windows."
                    )));
                    return;
                }
            }
        } else {
            host.default_input_device()
        };

        let Some(device) = device else {
            let _ = init_tx.send(Err("Nenhum microfone encontrado.".to_string()));
            return;
        };

        let supported = match pick_input_config(&device) {
            Ok(cfg) => cfg,
            Err(e) => {
                let _ = init_tx.send(Err(e));
                return;
            }
        };

        let sample_rate = supported.sample_rate().0;
        let channels = supported.channels() as usize;
        if let Ok(mut st) = rec_clone.lock() {
            st.sample_rate = sample_rate;
        }

        // Dedicated worker thread for DTW wake-word analysis (keeps cpal callback lock-light and zero-stutter)
        let (wake_tx, wake_rx) = mpsc::sync_channel::<Vec<f32>>(24);
        let rec_worker = rec_clone.clone();
        let stop_worker = stop_clone.clone();
        let wake_cb = Arc::new(on_wake);
        let wake_worker = std::thread::spawn(move || {
            let mut pending_16k = Vec::<f32>::with_capacity(4096);
            let mut frames = VecDeque::<[f32; BANDS]>::with_capacity(90);
            let mut rms_q = VecDeque::<f32>::with_capacity(90);
            let mut last_check = Instant::now();
            let mut last_diagnostic = Instant::now() - Duration::from_secs(1);

            while !stop_worker.load(Ordering::Relaxed) {
                let chunk = match wake_rx.recv_timeout(Duration::from_millis(80)) {
                    Ok(c) => c,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                };

                pending_16k.extend_from_slice(&chunk);
                while pending_16k.len() >= FRAME_LEN {
                    let frame = &pending_16k[..FRAME_LEN];
                    let (feat, f_rms) = extract_frame_features(frame).unwrap_or_else(|| {
                        let rms = (frame.iter().map(|s| s * s).sum::<f32>() / FRAME_LEN as f32).sqrt();
                        ([0.0; BANDS], rms)
                    });
                    if frames.len() >= 80 {
                        frames.pop_front();
                        rms_q.pop_front();
                    }
                    frames.push_back(feat);
                    rms_q.push_back(f_rms);
                    pending_16k.drain(..HOP_LEN);
                }

                if last_check.elapsed() < Duration::from_millis(65) || frames.len() < 12 {
                    continue;
                }
                last_check = Instant::now();

                let snapshot = rec_worker.lock().ok().and_then(|st| {
                    if !st.active
                        && !st.training
                        && st.wake_enabled
                        && Instant::now() >= st.wake_cooldown_until
                    {
                        st.wake_profile.clone().map(|p| {
                            (p, st.noise_floor, st.wake_sensitivity, st.voice_match_enabled)
                        })
                    } else {
                        None
                    }
                });

                let Some((profile, noise_floor, sensitivity, voice_match)) = snapshot else {
                    frames.clear();
                    rms_q.clear();
                    pending_16k.clear();
                    continue;
                };

                let f_vec: Vec<[f32; BANDS]> = frames.iter().copied().collect();
                let r_vec: Vec<f32> = rms_q.iter().copied().collect();
                let result = check_wake_match(&profile, &f_vec, &r_vec, noise_floor, sensitivity, voice_match);
                let peak = r_vec.iter().rev().take(5).copied().fold(0.0_f32, f32::max);
                if result.is_ok() || (peak >= (noise_floor * 1.5).max(0.008) && last_diagnostic.elapsed() >= Duration::from_millis(500)) {
                    let detail = match &result {
                        Ok((distance, _, _)) => format!("Reconhecido: distância {distance:.3}"),
                        Err(reason) => reason.clone(),
                    };
                    on_wake_diagnostic(format!("{detail} | nível {peak:.4}, ruído {noise_floor:.4}"));
                    last_diagnostic = Instant::now();
                }
                if let Ok((_, start, end)) = result {
                    frames.clear();
                    rms_q.clear();
                    pending_16k.clear();
                    if let Ok(mut st) = rec_worker.lock() {
                        st.wake_cooldown_until = Instant::now() + Duration::from_millis(1600);
                    }
                    wake_cb(f_vec[start..end].to_vec());
                }
            }
        });

        let last_emit = Arc::new(Mutex::new(Instant::now()));
        let rec_cb = rec_clone.clone();
        let emit_cb = Arc::new(on_level);
        // Batch ~90ms of mono audio per WebSocket append frame (~11 frames/s instead of ~100/s)
        let batch_threshold = ((sample_rate as usize) * 90 / 1000).max(512);

        let process_mono = move |mono: Vec<f32>| {
            if mono.is_empty() {
                return;
            }
            let sum_sq: f32 = mono.iter().map(|s| s * s).sum();
            let rms = (sum_sq / mono.len() as f32).sqrt();

            let mut wake_pcm16: Option<Vec<f32>> = None;

            if let Ok(mut st) = rec_cb.lock() {
                if st.training {
                    let speech_thresh = (st.noise_floor * 2.1).max(0.012);
                    let pcm16 = downsample_to_16k(&mono, st.sample_rate);
                    st.training_samples_16k.extend_from_slice(&pcm16);
                    if st.training_samples_16k.len() > 16_000 * 4 {
                        let excess = st.training_samples_16k.len() - 16_000 * 4;
                        st.training_samples_16k.drain(..excess);
                    }
                    if rms >= speech_thresh {
                        st.training_heard = true;
                        st.training_last_speech = Instant::now();
                    }
                } else if st.active {
                    let (multiplier, minimum) = match st.dictation_sensitivity {
                        WakeSensitivity::Low => (3.2, 0.020),
                        WakeSensitivity::Medium => (2.3, 0.013),
                        WakeSensitivity::High => (1.5, 0.006),
                    };
                    let speech_thresh = (st.noise_floor * multiplier).max(minimum);
                    let start_idx = st.samples.len();
                    st.samples.extend_from_slice(&mono);
                    if rms >= speech_thresh {
                        let pause = st.last_speech_at.elapsed().as_millis() as u64;
                        if st.heard && pause >= 250 {
                            st.pause_estimate_ms = if st.pause_estimate_ms == 0 { pause } else { (st.pause_estimate_ms * 3 + pause) / 4 };
                        }
                        if !st.heard {
                            st.heard = true;
                            st.first_speech_idx = start_idx;
                        }
                        st.last_speech_idx = st.samples.len();
                        st.last_speech_at = Instant::now();
                    }
                    if st.on_pcm24k.is_some() {
                        st.pcm24k_pending.extend_from_slice(&mono);
                        if st.pcm24k_pending.len() >= batch_threshold {
                            let sr = st.sample_rate;
                            let batch = std::mem::take(&mut st.pcm24k_pending);
                            if let Some(ref cb) = st.on_pcm24k {
                                let b64 = downsample_pcm24k_base64(&batch, sr);
                                if !b64.is_empty() {
                                    cb(b64);
                                }
                            }
                        }
                    }
                } else {
                    if st.noise_samples.len() >= 300 { st.noise_samples.pop_front(); }
                    st.noise_samples.push_back(rms);
                    if st.noise_calibrated_at.elapsed() >= Duration::from_secs(1) && st.noise_samples.len() >= 20 {
                        let mut levels: Vec<f32> = st.noise_samples.iter().copied().collect();
                        levels.sort_by(|a, b| a.total_cmp(b));
                        let background = levels[levels.len() / 5].clamp(0.004, 0.05);
                        st.noise_floor = (st.noise_floor * 0.8 + background * 0.2).clamp(0.004, 0.05);
                        st.noise_calibrated_at = Instant::now();
                    }
                    if st.wake_enabled
                        && st.wake_profile.is_some()
                        && Instant::now() >= st.wake_cooldown_until
                    {
                        wake_pcm16 = Some(downsample_to_16k(&mono, st.sample_rate));
                    }
                }
            }

            if let Some(pcm16) = wake_pcm16 {
                let _ = wake_tx.try_send(pcm16);
            }

            let should_emit = last_emit
                .lock()
                .map(|mut t| {
                    if t.elapsed() >= Duration::from_millis(33) {
                        *t = Instant::now();
                        true
                    } else {
                        false
                    }
                })
                .unwrap_or(false);

            if should_emit {
                let level = ((rms * 11.5).powf(0.78)).clamp(0.0, 1.0);
                let bins = compute_vocal_bins(&mono, sample_rate);
                emit_cb(AudioLevelPayload { level, bins });
            }
        };

        let stream = match build_stream_for_config(&device, &supported, channels, process_mono) {
            Ok(s) => s,
            Err(e) => {
                let _ = init_tx.send(Err(format!("Falha ao abrir microfone: {e}")));
                return;
            }
        };

        if let Err(e) = stream.play() {
            let _ = init_tx.send(Err(format!("Falha ao iniciar captura: {e}")));
            return;
        }

        let _ = init_tx.send(Ok(sample_rate));

        while !stop_clone.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(25));
        }
        drop(stream);
        let _ = wake_worker.join();
    });

    init_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Timeout abrindo microfone.".to_string())??;

    Ok(AudioCaptureHandle {
        stop_flag,
        thread: Mutex::new(Some(join_handle)),
        recording,
    })
}
