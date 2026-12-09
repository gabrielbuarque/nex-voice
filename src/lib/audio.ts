/**
 * Audio DSP helpers for Nex Voice:
 * - Downsamples Float32 PCM to 16kHz mono 16-bit WAV (with VAD speech trim)
 * - Downsamples live frames to 24kHz mono 16-bit PCM base64 for ChatGPT Realtime
 * - Synthesizes subtle harmonic chimes via Web Audio
 */

const TARGET_WAV_RATE = 16000;

export function encodeTrimmedWav16k(
  chunks: Float32Array[],
  inputSampleRate: number,
  firstSpeechSample: number,
  lastSpeechSample: number,
): Blob {
  let totalSamples = 0;
  for (const chunk of chunks) totalSamples += chunk.length;
  if (totalSamples === 0) return new Blob([], { type: "audio/wav" });

  const preRoll = Math.round(inputSampleRate * 0.18);
  const postRoll = Math.round(inputSampleRate * 0.22);
  const start = Math.max(0, firstSpeechSample > 0 ? firstSpeechSample - preRoll : 0);
  const end = Math.min(
    totalSamples,
    lastSpeechSample > start ? lastSpeechSample + postRoll : totalSamples,
  );
  const sliceLen = Math.max(1, end - start);

  const merged = new Float32Array(sliceLen);
  let cursor = 0;
  let written = 0;
  for (const chunk of chunks) {
    const chunkEnd = cursor + chunk.length;
    if (chunkEnd > start && cursor < end) {
      const copyStart = Math.max(0, start - cursor);
      const copyEnd = Math.min(chunk.length, end - cursor);
      merged.set(chunk.subarray(copyStart, copyEnd), written);
      written += copyEnd - copyStart;
    }
    cursor = chunkEnd;
    if (cursor >= end) break;
  }

  const ratio = inputSampleRate / TARGET_WAV_RATE;
  const outLength = Math.max(1, Math.round(merged.length / ratio));
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + outLength * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_WAV_RATE, true);
  view.setUint32(28, TARGET_WAV_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, outLength * 2, true);

  let offset = 44;
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const lo = Math.floor(srcIdx);
    const hi = Math.min(merged.length - 1, lo + 1);
    const frac = srcIdx - lo;
    const sample = merged[lo] * (1 - frac) + merged[hi] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function downsampleToPcm16Base64(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 24000,
): string {
  const ratio = inputSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const bytes = new Uint8Array(outLength * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const lo = Math.floor(srcIdx);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = srcIdx - lo;
    const sample = input[lo] * (1 - frac) + input[hi] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

let chimeCtx: AudioContext | undefined;

export function playChime(kind: "wake" | "send" | "cancel") {
  try {
    if (!chimeCtx || chimeCtx.state === "closed") chimeCtx = new AudioContext();
    if (chimeCtx.state === "suspended") void chimeCtx.resume();
    const now = chimeCtx.currentTime;
    if (kind === "wake") {
      playTone(chimeCtx, 523.25, now, 0.09, 0.055);
      playTone(chimeCtx, 783.99, now + 0.065, 0.14, 0.06);
    } else if (kind === "send") {
      playTone(chimeCtx, 659.25, now, 0.07, 0.045);
      playTone(chimeCtx, 987.77, now + 0.05, 0.12, 0.05);
    } else {
      playTone(chimeCtx, 260, now, 0.09, 0.045);
    }
  } catch {
    // best-effort
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  peakGain: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.01);
}
