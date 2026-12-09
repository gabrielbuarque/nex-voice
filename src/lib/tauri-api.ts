import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type EngineOption = "auto" | "chatgpt-realtime" | "groq" | "openai";
export type ResolvedEngine = "chatgpt-realtime" | "groq" | "openai" | "none";
export type PasteMode = "paste" | "paste-enter";

export interface NexSettings {
  engine: EngineOption;
  language: "pt" | "en" | "auto";
  micName: string;
  pasteMode: PasteMode;
  silenceDelayMs: number;
  sounds: boolean;
  showStandbyPill: boolean;
  hotkey: string;
  onboardingDone: boolean;
}

export interface ChatGptAuthStatus {
  connected: boolean;
  source: "oauth" | "codex-cli" | "none";
  expiresAt: number | null;
}

export interface EngineStatus {
  activeEngine: ResolvedEngine;
  chatgpt: ChatGptAuthStatus;
  hasGroqKey: boolean;
  hasOpenaiKey: boolean;
  platform: string;
}

export interface MicInfo {
  name: string;
  isDefault: boolean;
}

export interface AudioLevelPayload {
  level: number;
  bins: number[];
}

export interface VoiceUiEvent {
  phase: "standby" | "listening" | "transcribing" | "sent" | "error";
  status: string;
  preview: string;
  countdown: number;
  latencyMs: number | null;
  engine: string | null;
  canRetry: boolean;
}

export interface DeliveredPayload {
  text: string;
  latencyMs: number;
  engine: string;
}

export const nexApi = {
  getSettings: () => invoke<NexSettings>("get_settings"),
  updateSettings: (patch: Partial<NexSettings>) => invoke<NexSettings>("update_settings", { patch }),
  getEngineStatus: () => invoke<EngineStatus>("get_engine_status"),
  getMicrophones: () => invoke<MicInfo[]>("get_microphones"),
  saveApiKey: (provider: "groq" | "openai", key: string) =>
    invoke<EngineStatus>("save_api_key", { provider, key }),
  loginChatGpt: () => invoke<ChatGptAuthStatus>("login_chatgpt"),
  logoutChatGpt: () => invoke<ChatGptAuthStatus>("logout_chatgpt"),
  toggleListening: () => invoke<void>("toggle_listening"),
  cancelListening: () => invoke<void>("cancel_listening"),
  retryLast: () => invoke<void>("retry_last"),
  openSettings: () => invoke<void>("open_settings"),
  hideSettings: () => invoke<void>("hide_settings"),

  setOverlayInteractive: (interactive: boolean) =>
    getCurrentWindow().setIgnoreCursorEvents(!interactive).catch(() => {}),

  onLevel: (cb: (p: AudioLevelPayload) => void): Promise<UnlistenFn> =>
    listen<AudioLevelPayload>("voice:level", (e) => cb(e.payload)),
  onVoiceState: (cb: (ev: VoiceUiEvent) => void): Promise<UnlistenFn> =>
    listen<VoiceUiEvent>("voice:state", (e) => cb(e.payload)),
  onCountdown: (cb: (v: number) => void): Promise<UnlistenFn> =>
    listen<number>("voice:countdown", (e) => cb(e.payload)),
  onDelivered: (cb: (p: DeliveredPayload) => void): Promise<UnlistenFn> =>
    listen<DeliveredPayload>("voice:delivered", (e) => cb(e.payload)),
  onSettingsChanged: (cb: (s: NexSettings) => void): Promise<UnlistenFn> =>
    listen<NexSettings>("settings:changed", (e) => cb(e.payload)),
  onEngineStatusChanged: (cb: (s: EngineStatus) => void): Promise<UnlistenFn> =>
    listen<EngineStatus>("engine:statusChanged", (e) => cb(e.payload)),
};
