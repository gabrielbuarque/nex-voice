use base64::{engine::general_purpose::STANDARD, Engine};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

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
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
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

/// Compute 16 simple vocal-band magnitudes via Goertzel so JarvisCore reacts to real voice timbre.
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

pub struct RecordingState {
    pub active: bool,
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub heard: bool,
    pub first_speech_idx: usize,
    pub last_speech_idx: usize,
    pub started_at: Instant,
    pub last_speech_at: Instant,
    pub noise_floor: f32,
    pub on_pcm24k: Option<Box<dyn Fn(String) + Send>>,
}

impl Default for RecordingState {
    fn default() -> Self {
        let now = Instant::now();
        Self {
            active: false,
            samples: Vec::new(),
            sample_rate: 48_000,
            heard: false,
            first_speech_idx: 0,
            last_speech_idx: 0,
            started_at: now,
            last_speech_at: now,
            noise_floor: 0.008,
            on_pcm24k: None,
        }
    }
}

pub struct AudioCaptureHandle {
    stop_flag: Arc<AtomicBool>,
    pub recording: Arc<Mutex<RecordingState>>,
}

impl AudioCaptureHandle {
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
    }
}

/// Starts a single native `cpal` capture thread for the chosen microphone (or system default).
/// Emits live audio levels at ~30fps and feeds active recording buffers when listening.
pub fn spawn_audio_capture<F>(
    preferred_mic: String,
    on_level: F,
) -> Result<AudioCaptureHandle, String>
where
    F: Fn(AudioLevelPayload) + Send + Sync + 'static,
{
    let stop_flag = Arc::new(AtomicBool::new(false));
    let recording = Arc::new(Mutex::new(RecordingState::default()));

    let stop_clone = stop_flag.clone();
    let rec_clone = recording.clone();
    let (init_tx, init_rx) = std::sync::mpsc::channel::<Result<u32, String>>();

    std::thread::spawn(move || {
        let host = cpal::default_host();
        let device = if !preferred_mic.is_empty() {
            host.input_devices()
                .ok()
                .and_then(|mut ds| ds.find(|d| d.name().ok().as_deref() == Some(preferred_mic.as_str())))
                .or_else(|| host.default_input_device())
        } else {
            host.default_input_device()
        };

        let Some(device) = device else {
            let _ = init_tx.send(Err("Nenhum microfone encontrado.".to_string()));
            return;
        };

        let supported = match device.default_input_config() {
            Ok(cfg) => cfg,
            Err(e) => {
                let _ = init_tx.send(Err(format!("Falha ao configurar microfone: {e}")));
                return;
            }
        };

        let sample_rate = supported.sample_rate().0;
        let channels = supported.channels() as usize;
        if let Ok(mut st) = rec_clone.lock() {
            st.sample_rate = sample_rate;
        }

        let last_emit = Arc::new(Mutex::new(Instant::now()));
        let rec_cb = rec_clone.clone();
        let emit_cb = Arc::new(on_level);

        let process_mono = move |mono: Vec<f32>| {
            if mono.is_empty() {
                return;
            }
            let sum_sq: f32 = mono.iter().map(|s| s * s).sum();
            let rms = (sum_sq / mono.len() as f32).sqrt();

            if let Ok(mut st) = rec_cb.lock() {
                if !st.active {
                    // Gently adapt baseline noise floor in standby (handles fans & room hum)
                    st.noise_floor = (st.noise_floor * 0.96 + rms * 0.04).clamp(0.004, 0.055);
                } else {
                    let speech_thresh = (st.noise_floor * 2.4).max(0.014);
                    let start_idx = st.samples.len();
                    st.samples.extend_from_slice(&mono);
                    if rms >= speech_thresh {
                        if !st.heard {
                            st.heard = true;
                            st.first_speech_idx = start_idx;
                        }
                        st.last_speech_idx = st.samples.len();
                        st.last_speech_at = Instant::now();
                    }
                    if let Some(ref cb) = st.on_pcm24k {
                        let b64 = downsample_pcm24k_base64(&mono, st.sample_rate);
                        if !b64.is_empty() {
                            cb(b64);
                        }
                    }
                }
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

        let config: cpal::StreamConfig = supported.clone().into();
        let stream_res = match supported.sample_format() {
            cpal::SampleFormat::F32 => {
                let proc = process_mono;
                device.build_input_stream(
                    &config,
                    move |data: &[f32], _| {
                        let mono: Vec<f32> = data.chunks(channels).map(|c| c[0]).collect();
                        proc(mono);
                    },
                    |_| {},
                    None,
                )
            }
            cpal::SampleFormat::I16 => {
                let proc = process_mono;
                device.build_input_stream(
                    &config,
                    move |data: &[i16], _| {
                        let mono: Vec<f32> = data
                            .chunks(channels)
                            .map(|c| c[0] as f32 / 32768.0)
                            .collect();
                        proc(mono);
                    },
                    |_| {},
                    None,
                )
            }
            cpal::SampleFormat::U16 => {
                let proc = process_mono;
                device.build_input_stream(
                    &config,
                    move |data: &[u16], _| {
                        let mono: Vec<f32> = data
                            .chunks(channels)
                            .map(|c| (c[0] as f32 - 32768.0) / 32768.0)
                            .collect();
                        proc(mono);
                    },
                    |_| {},
                    None,
                )
            }
            _ => {
                let _ = init_tx.send(Err("Formato de áudio não suportado.".to_string()));
                return;
            }
        };

        let stream = match stream_res {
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
            std::thread::sleep(Duration::from_millis(60));
        }
        drop(stream);
    });

    init_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Timeout abrindo microfone.".to_string())??;

    Ok(AudioCaptureHandle {
        stop_flag,
        recording,
    })
}
