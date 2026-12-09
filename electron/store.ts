import { app, safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type EngineOption = "auto" | "chatgpt-realtime" | "groq" | "openai";
export type ResolvedEngine = "chatgpt-realtime" | "groq" | "openai" | "none";
export type PasteMode = "paste" | "paste-enter";

export interface VoiceProfileData {
  centroid: number[];
  threshold: number;
  learnedPhrases: string[];
  sampleCount: number;
  updatedAt: number;
}

export interface NexSettings {
  engine: EngineOption;
  language: "pt" | "en" | "auto";
  micDeviceId: string; // "" = system default
  micLabel: string;
  pasteMode: PasteMode;
  wakeWordEnabled: boolean;
  allowSoloNex: boolean;
  silenceDelayMs: number;
  sounds: boolean;
  showStandbyPill: boolean;
  hotkey: string;
  onboardingDone: boolean;
  voiceMatchEnabled: boolean;
  voiceProfile: VoiceProfileData | null;
}

export interface NexSecrets {
  chatgptAccessToken?: string;
  chatgptRefreshToken?: string;
  chatgptExpiresAt?: number;
  groqApiKey?: string;
  openaiApiKey?: string;
}

export const DEFAULT_SETTINGS: NexSettings = {
  engine: "auto",
  language: "pt",
  micDeviceId: "",
  micLabel: "Padrão do sistema",
  pasteMode: "paste",
  wakeWordEnabled: true,
  allowSoloNex: true,
  silenceDelayMs: 1500,
  sounds: true,
  showStandbyPill: true,
  hotkey: "Alt+Space",
  onboardingDone: false,
  voiceMatchEnabled: false,
  voiceProfile: null,
};

function dataDir(): string {
  const dir = join(app.getPath("userData"), "nex-voice");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function settingsPath(): string {
  return join(dataDir(), "settings.json");
}

function secretsPath(): string {
  return join(dataDir(), "secrets.bin");
}

let cachedSettings: NexSettings | null = null;
let cachedSecrets: NexSecrets | null = null;

export function getSettings(): NexSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const raw = readFileSync(settingsPath(), "utf8");
    cachedSettings = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<NexSettings>) };
  } catch {
    cachedSettings = { ...DEFAULT_SETTINGS };
  }
  return cachedSettings;
}

export function updateSettings(patch: Partial<NexSettings>): NexSettings {
  const next: NexSettings = { ...getSettings(), ...patch };
  cachedSettings = next;
  writeFileSync(settingsPath(), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function getSecrets(): NexSecrets {
  if (cachedSecrets) return cachedSecrets;
  try {
    const buf = readFileSync(secretsPath());
    const json = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString("utf8");
    cachedSecrets = JSON.parse(json) as NexSecrets;
  } catch {
    cachedSecrets = {};
  }
  return cachedSecrets;
}

export function updateSecrets(patch: Partial<NexSecrets>): NexSecrets {
  const next: NexSecrets = { ...getSecrets(), ...patch };
  for (const key of Object.keys(next) as (keyof NexSecrets)[]) {
    if (next[key] === undefined || next[key] === "") {
      delete next[key];
    }
  }
  cachedSecrets = next;
  const json = JSON.stringify(next);
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(json)
    : Buffer.from(json, "utf8");
  writeFileSync(secretsPath(), data, { mode: 0o600 });
  return next;
}
