import type { VoiceProfileData } from "../../electron/store";

const BANDS = 24;
const FRAME_SIZE = 512;

const BAND_FREQS: number[] = Array.from({ length: BANDS }, (_, i) => {
  const minLog = Math.log(90);
  const maxLog = Math.log(3800);
  return Math.exp(minLog + (i / (BANDS - 1)) * (maxLog - minLog));
});

function goertzelPower(frame: Float32Array, freq: number, sampleRate: number): number {
  const n = frame.length;
  const k = (n * freq) / sampleRate;
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    s0 = frame[i] * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
}

export function extractVoiceEmbedding(pcm: Float32Array, sampleRate: number): number[] | null {
  if (pcm.length < FRAME_SIZE) return null;
  const accum = new Float64Array(BANDS);
  let activeFrames = 0;

  let maxRms = 0;
  for (let offset = 0; offset + FRAME_SIZE <= pcm.length; offset += FRAME_SIZE) {
    let sumSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) sumSq += pcm[offset + i] * pcm[offset + i];
    const rms = Math.sqrt(sumSq / FRAME_SIZE);
    if (rms > maxRms) maxRms = rms;
  }
  if (maxRms < 0.006) return null;

  const rmsFloor = maxRms * 0.25;
  for (let offset = 0; offset + FRAME_SIZE <= pcm.length; offset += FRAME_SIZE) {
    let sumSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) sumSq += pcm[offset + i] * pcm[offset + i];
    if (Math.sqrt(sumSq / FRAME_SIZE) < rmsFloor) continue;

    const slice = pcm.subarray(offset, offset + FRAME_SIZE);
    for (let b = 0; b < BANDS; b++) {
      accum[b] += Math.log1p(goertzelPower(slice, BAND_FREQS[b], sampleRate) * 120);
    }
    activeFrames++;
  }
  if (activeFrames === 0) return null;

  const vec = new Array<number>(BANDS);
  let mean = 0;
  for (let b = 0; b < BANDS; b++) {
    vec[b] = accum[b] / activeFrames;
    mean += vec[b];
  }
  mean /= BANDS;

  let normSq = 0;
  for (let b = 0; b < BANDS; b++) {
    vec[b] -= mean;
    normSq += vec[b] * vec[b];
  }
  const norm = Math.sqrt(normSq);
  if (norm < 1e-6) return null;
  for (let b = 0; b < BANDS; b++) vec[b] /= norm;
  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function normalizeWakeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildVoiceProfile(embeddings: number[][], rawPhrases: string[]): VoiceProfileData {
  const centroid = new Array<number>(BANDS).fill(0);
  for (const emb of embeddings) {
    for (let i = 0; i < BANDS; i++) centroid[i] += emb[i];
  }
  let normSq = 0;
  for (let i = 0; i < BANDS; i++) {
    centroid[i] /= Math.max(1, embeddings.length);
    normSq += centroid[i] * centroid[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < BANDS; i++) centroid[i] /= norm;

  const sims = embeddings.map((e) => cosineSimilarity(e, centroid));
  const minSim = sims.length > 0 ? Math.min(...sims) : 0.68;
  const threshold = Math.max(0.38, Math.min(0.68, minSim - 0.24));

  const learnedSet = new Set<string>();
  for (const raw of rawPhrases) {
    const clean = normalizeWakeText(raw);
    if (!clean || clean.length < 3) continue;
    const words = clean.split(" ").filter(Boolean);
    learnedSet.add(words.slice(0, 2).join(" "));
  }

  return {
    centroid,
    threshold,
    learnedPhrases: Array.from(learnedSet),
    sampleCount: embeddings.length,
    updatedAt: Date.now(),
  };
}

export function matchesWakeWord(
  rawText: string,
  allowSoloNex: boolean,
  learnedPhrases: string[],
): boolean {
  const clean = normalizeWakeText(rawText);
  if (!clean) return false;
  if (
    /\b(oi|oy|ei|hey|hei|ai|a|i|we|boy|hi)\s+(nex|next|necs|necks|nexo|nexe|neks|net|nets|lex|max|text|nix|knicks)\b/.test(
      clean,
    )
  ) {
    return true;
  }
  if (/\b(oinex|oinext|inex|onex|heynex|heynext|einex)\b/.test(clean)) return true;
  if (allowSoloNex && /\b(nex|next|necks|necs|nexo|neks|nix)\b/.test(clean)) return true;
  for (const phrase of learnedPhrases) {
    if (phrase.length >= 3 && clean.includes(phrase)) return true;
  }
  return false;
}
