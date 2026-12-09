use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

pub const WAKE_SAMPLE_RATE: u32 = 16_000;
pub const FRAME_LEN: usize = 512;
pub const HOP_LEN: usize = 320; // 20ms @ 16kHz -> 50 frames/sec
pub const BANDS: usize = 16;

/// Log-spaced vocal filterbank center frequencies (140Hz .. 3800Hz)
const BAND_FREQS: [f32; BANDS] = [
    140.0, 175.0, 220.0, 275.0, 345.0, 430.0, 540.0, 675.0, 845.0, 1060.0, 1325.0, 1660.0, 2080.0,
    2600.0, 3150.0, 3800.0,
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeProfile {
    /// 5 enrolled normalized 16-band frame sequences for "Oi Nex"
    pub templates: Vec<Vec<[f32; BANDS]>>,
    /// Normalized average vocal timbre centroid across the 5 enrollments
    pub voice_centroid: [f32; BANDS],
    /// Calibrated DTW cosine-distance ceiling (lower distance = closer match)
    pub base_dtw_threshold: f32,
    /// Calibrated speaker cosine-similarity floor
    pub speaker_threshold: f32,
    pub sample_count: usize,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum WakeSensitivity {
    Low,
    Medium,
    High,
}

impl Default for WakeSensitivity {
    fn default() -> Self {
        Self::Medium
    }
}

/// Downsamples arbitrary mono f32 input to 16kHz mono.
pub fn downsample_to_16k(samples: &[f32], input_rate: u32) -> Vec<f32> {
    if samples.is_empty() || input_rate == 0 {
        return Vec::new();
    }
    if input_rate == WAKE_SAMPLE_RATE {
        return samples.to_vec();
    }
    let ratio = input_rate as f64 / WAKE_SAMPLE_RATE as f64;
    let out_len = ((samples.len() as f64) / ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src = i as f64 * ratio;
        let lo = (src.floor() as usize).min(samples.len() - 1);
        let hi = (lo + 1).min(samples.len() - 1);
        let frac = (src - lo as f64) as f32;
        out.push(samples[lo] * (1.0 - frac) + samples[hi] * frac);
    }
    out
}

fn goertzel_power(frame: &[f32], freq: f32) -> f32 {
    let n = frame.len();
    let k = (n as f32 * freq) / WAKE_SAMPLE_RATE as f32;
    let omega = 2.0 * PI * k / n as f32;
    let coeff = 2.0 * omega.cos();
    let (mut s1, mut s2) = (0.0f32, 0.0f32);
    let denom = (n - 1).max(1) as f32;
    for (i, &x) in frame.iter().enumerate() {
        let w = 0.5 * (1.0 - (2.0 * PI * i as f32 / denom).cos());
        let s0 = x * w + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
    }
    (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0)
}

/// Computes a volume-invariant, unit-L2-normalized 16-band log-spectrum feature vector.
pub fn extract_frame_features(frame: &[f32]) -> Option<([f32; BANDS], f32)> {
    if frame.len() < FRAME_LEN {
        return None;
    }
    let slice = &frame[..FRAME_LEN];
    let rms = (slice.iter().map(|s| s * s).sum::<f32>() / FRAME_LEN as f32).sqrt();

    let mut feat = [0.0f32; BANDS];
    let mut mean = 0.0f32;
    for (b, &freq) in BAND_FREQS.iter().enumerate() {
        let v = (goertzel_power(slice, freq) * 180.0).ln_1p();
        feat[b] = v;
        mean += v;
    }
    mean /= BANDS as f32;

    let mut norm_sq = 0.0f32;
    for v in &mut feat {
        *v -= mean;
        norm_sq += *v * *v;
    }
    let norm = norm_sq.sqrt();
    if norm < 1e-5 {
        return None;
    }
    for v in &mut feat {
        *v /= norm;
    }
    Some((feat, rms))
}

/// Extracts trimmed voiced feature frames from a recorded wake-word sample.
pub fn extract_template_from_16k(pcm_16k: &[f32]) -> Option<Vec<[f32; BANDS]>> {
    if pcm_16k.len() < FRAME_LEN {
        return None;
    }
    let mut raw: Vec<([f32; BANDS], f32)> = Vec::new();
    let mut max_rms = 0.0f32;
    let mut offset = 0;
    while offset + FRAME_LEN <= pcm_16k.len() {
        if let Some((f, rms)) = extract_frame_features(&pcm_16k[offset..offset + FRAME_LEN]) {
            if rms > max_rms {
                max_rms = rms;
            }
            raw.push((f, rms));
        }
        offset += HOP_LEN;
    }
    if max_rms < 0.008 || raw.len() < 8 {
        return None;
    }

    let floor = max_rms * 0.22;
    let first = raw.iter().position(|(_, r)| *r >= floor)?;
    let last = raw.iter().rposition(|(_, r)| *r >= floor)?;
    if last <= first + 5 {
        return None;
    }

    // Keep 2 frames of gentle margin around speech boundaries
    let start = first.saturating_sub(2);
    let end = (last + 2).min(raw.len() - 1);
    let mut frames: Vec<[f32; BANDS]> = raw[start..=end].iter().map(|(f, _)| *f).collect();

    // Cap template length to 75 frames (1.5s) to keep real-time DTW ultra-fast
    if frames.len() > 75 {
        frames.truncate(75);
    }
    if frames.len() < 8 {
        return None;
    }
    Some(frames)
}

#[inline]
fn cosine_sim(a: &[f32; BANDS], b: &[f32; BANDS]) -> f32 {
    let mut dot = 0.0f32;
    for i in 0..BANDS {
        dot += a[i] * b[i];
    }
    dot.clamp(-1.0, 1.0)
}

#[inline]
fn cosine_dist(a: &[f32; BANDS], b: &[f32; BANDS]) -> f32 {
    (1.0 - cosine_sim(a, b)).max(0.0)
}

fn mean_timbre(frames: &[[f32; BANDS]]) -> [f32; BANDS] {
    let mut out = [0.0f32; BANDS];
    if frames.is_empty() {
        return out;
    }
    for f in frames {
        for i in 0..BANDS {
            out[i] += f[i];
        }
    }
    let norm = out.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6);
    for v in &mut out {
        *v /= norm;
    }
    out
}

/// Classic normalized full-sequence DTW distance between two templates.
pub fn full_dtw_distance(a: &[[f32; BANDS]], b: &[[f32; BANDS]]) -> f32 {
    let n = a.len();
    let m = b.len();
    if n == 0 || m == 0 {
        return 2.0;
    }
    let mut prev = vec![f32::INFINITY; m + 1];
    let mut curr = vec![f32::INFINITY; m + 1];
    prev[0] = 0.0;

    for i in 1..=n {
        curr[0] = f32::INFINITY;
        for j in 1..=m {
            let cost = cosine_dist(&a[i - 1], &b[j - 1]);
            let best_prev = prev[j].min(curr[j - 1]).min(prev[j - 1]);
            curr[j] = cost + best_prev;
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[m] / ((n + m) as f32 * 0.5)
}

/// Subsequence DTW: finds the best-matching suffix of `stream` matching `template`
/// ending near the end of `stream` (zero cost to start at any frame in `stream`).
/// Returns `(normalized_distance, matched_start_idx)`.
pub fn subsequence_dtw(template: &[[f32; BANDS]], stream: &[[f32; BANDS]]) -> (f32, usize) {
    let n = template.len();
    let m = stream.len();
    if n < 6 || m < (n * 6) / 10 {
        return (2.0, 0);
    }

    let mut prev = vec![0.0f32; m + 1]; // zero cost to begin match at any stream offset
    let mut curr = vec![f32::INFINITY; m + 1];
    let mut prev_start: Vec<usize> = (0..=m).collect();
    let mut curr_start = vec![0usize; m + 1];

    for i in 1..=n {
        curr[0] = f32::INFINITY;
        curr_start[0] = 0;
        for j in 1..=m {
            let cost = cosine_dist(&template[i - 1], &stream[j - 1]);
            let d_diag = prev[j - 1];
            let d_up = prev[j];
            let d_left = curr[j - 1];

            if d_diag <= d_up && d_diag <= d_left {
                curr[j] = cost + d_diag;
                curr_start[j] = prev_start[j - 1];
            } else if d_up <= d_left {
                curr[j] = cost + d_up;
                curr_start[j] = prev_start[j];
            } else {
                curr[j] = cost + d_left;
                curr_start[j] = curr_start[j - 1];
            }
        }
        std::mem::swap(&mut prev, &mut curr);
        std::mem::swap(&mut prev_start, &mut curr_start);
    }

    // Look for best ending within the last 6 frames (120ms) so wake triggers right as user finishes "Oi Nex"
    let end_min = m.saturating_sub(6).max(1);
    let mut best_dist = f32::INFINITY;
    let mut best_start = 0usize;

    for end_j in end_min..=m {
        let start_j = prev_start[end_j];
        let matched_len = end_j.saturating_sub(start_j);
        let min_len = ((n as f32) * 0.55) as usize;
        let max_len = ((n as f32) * 1.75) as usize;
        if matched_len < min_len || matched_len > max_len {
            continue;
        }
        let norm_dist = prev[end_j] / ((n + matched_len) as f32 * 0.5);
        if norm_dist < best_dist {
            best_dist = norm_dist;
            best_start = start_j;
        }
    }

    (best_dist, best_start)
}

/// Builds a calibrated personal WakeProfile from 3-5 recorded "Oi Nex" templates.
pub fn build_wake_profile(templates: Vec<Vec<[f32; BANDS]>>, updated_at: u64) -> Option<WakeProfile> {
    if templates.len() < 3 {
        return None;
    }

    // Average speaker centroid across all enrolled frames
    let mut all_frames: Vec<[f32; BANDS]> = Vec::new();
    for tpl in &templates {
        all_frames.extend_from_slice(tpl);
    }
    let voice_centroid = mean_timbre(&all_frames);

    // Pairwise self-distances to calibrate natural speaking variation
    let mut pair_dists = Vec::new();
    for i in 0..templates.len() {
        for j in (i + 1)..templates.len() {
            pair_dists.push(full_dtw_distance(&templates[i], &templates[j]));
        }
    }
    let avg_self = if pair_dists.is_empty() {
        0.24
    } else {
        pair_dists.iter().sum::<f32>() / pair_dists.len() as f32
    };
    let max_self = pair_dists.iter().copied().fold(avg_self, f32::max);

    // Calibrated ceiling: allows slight pace/tone shift while rejecting unrelated phrases
    let base_dtw_threshold = (max_self * 1.18 + 0.04).clamp(0.18, 0.42);

    // Speaker similarity across individual enrollments
    let min_speaker = templates
        .iter()
        .map(|tpl| cosine_sim(&mean_timbre(tpl), &voice_centroid))
        .fold(1.0f32, f32::min);
    let speaker_threshold = (min_speaker - 0.16).clamp(0.45, 0.78);

    Some(WakeProfile {
        sample_count: templates.len(),
        templates,
        voice_centroid,
        base_dtw_threshold,
        speaker_threshold,
        updated_at,
    })
}

/// Evaluates whether the recent standby audio frame window matches the user's enrolled "Oi Nex".
pub fn check_wake_match(
    profile: &WakeProfile,
    stream_frames: &[[f32; BANDS]],
    stream_rms: &[f32],
    noise_floor: f32,
    sensitivity: WakeSensitivity,
    enforce_voice_match: bool,
) -> Option<f32> {
    if profile.templates.is_empty() || stream_frames.len() < 12 || stream_frames.len() != stream_rms.len() {
        return None;
    }

    let mult = match sensitivity {
        WakeSensitivity::Low => 0.86,
        WakeSensitivity::Medium => 1.0,
        WakeSensitivity::High => 1.16,
    };
    let dtw_limit = (profile.base_dtw_threshold * mult).clamp(0.14, 0.48);

    let mut best_dist = f32::INFINITY;
    let mut best_start = 0usize;
    let mut hits = 0usize;

    for tpl in &profile.templates {
        let (dist, start) = subsequence_dtw(tpl, stream_frames);
        if dist <= dtw_limit {
            hits += 1;
        }
        if dist < best_dist {
            best_dist = dist;
            best_start = start;
        }
    }

    // Require strong match against at least 1 template (or 2 if low sensitivity)
    let min_hits = if sensitivity == WakeSensitivity::Low { 2 } else { 1 };
    if hits < min_hits || best_dist > dtw_limit {
        return None;
    }

    // Verify matched window has real voiced energy above background room/fan noise
    let matched_rms = &stream_rms[best_start..];
    let energy_thresh = (noise_floor * 2.1).max(0.012);
    let voiced_frames = matched_rms.iter().filter(|&&r| r >= energy_thresh).count();
    if voiced_frames < 6 {
        return None;
    }

    // Optional Voice Match speaker timbre gate
    if enforce_voice_match {
        let matched_frames = &stream_frames[best_start..];
        let sim = cosine_sim(&mean_timbre(matched_frames), &profile.voice_centroid);
        if sim < profile.speaker_threshold {
            return None;
        }
    }

    Some(best_dist)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synth_phrase(freqs: &[f32], dur_per_tone_ms: usize) -> Vec<f32> {
        let samples_per = (WAKE_SAMPLE_RATE as usize * dur_per_tone_ms) / 1000;
        let mut out = Vec::with_capacity(freqs.len() * samples_per);
        for &f in freqs {
            for i in 0..samples_per {
                let t = i as f32 / WAKE_SAMPLE_RATE as f32;
                let s = 0.25 * (2.0 * PI * f * t).sin() + 0.12 * (2.0 * PI * f * 2.0 * t).sin();
                out.push(s);
            }
        }
        out
    }

    #[test]
    fn enrolled_phrase_matches_and_unrelated_rejects() {
        let t1 = extract_template_from_16k(&synth_phrase(&[260.0, 520.0, 900.0], 160)).unwrap();
        let t2 = extract_template_from_16k(&synth_phrase(&[265.0, 510.0, 880.0], 170)).unwrap();
        let t3 = extract_template_from_16k(&synth_phrase(&[255.0, 530.0, 920.0], 150)).unwrap();
        let profile = build_wake_profile(vec![t1, t2, t3], 1).unwrap();

        // Matching live clip
        let live = synth_phrase(&[262.0, 522.0, 895.0], 160);
        let mut frames = Vec::new();
        let mut rms_list = Vec::new();
        let mut off = 0;
        while off + FRAME_LEN <= live.len() {
            let (f, r) = extract_frame_features(&live[off..off + FRAME_LEN]).unwrap();
            frames.push(f);
            rms_list.push(r);
            off += HOP_LEN;
        }
        assert!(check_wake_match(&profile, &frames, &rms_list, 0.005, WakeSensitivity::Medium, true).is_some());

        // Unrelated frequency contour should reject
        let other = synth_phrase(&[1800.0, 1400.0, 320.0], 160);
        let mut oframes = Vec::new();
        let mut orms = Vec::new();
        let mut ooff = 0;
        while ooff + FRAME_LEN <= other.len() {
            let (f, r) = extract_frame_features(&other[ooff..ooff + FRAME_LEN]).unwrap();
            oframes.push(f);
            orms.push(r);
            ooff += HOP_LEN;
        }
        assert!(check_wake_match(&profile, &oframes, &orms, 0.005, WakeSensitivity::Medium, true).is_none());
    }
}
