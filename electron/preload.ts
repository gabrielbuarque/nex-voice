import { contextBridge, ipcRenderer } from "electron";
import type { ChatGptAuthStatus } from "./auth";
import type { RealtimeEvent } from "./realtime";
import type { NexSettings, PasteMode, ResolvedEngine } from "./store";

export interface MicDevice {
  deviceId: string;
  label: string;
}

export interface EngineStatus {
  activeEngine: ResolvedEngine;
  chatgpt: ChatGptAuthStatus;
  hasGroqKey: boolean;
  hasOpenAiKey: boolean;
  platform: NodeJS.Platform;
  macAccessibilityGranted: boolean;
}

const api = {
  getSettings: (): Promise<NexSettings> => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch: Partial<NexSettings>): Promise<NexSettings> =>
    ipcRenderer.invoke("settings:update", patch),
  getEngineStatus: (): Promise<EngineStatus> => ipcRenderer.invoke("engine:status"),
  saveApiKey: (provider: "groq" | "openai", key: string): Promise<EngineStatus> =>
    ipcRenderer.invoke("secrets:setApiKey", provider, key),

  // ChatGPT OAuth PKCE
  loginChatGpt: (): Promise<ChatGptAuthStatus> => ipcRenderer.invoke("auth:loginChatGpt"),
  logoutChatGpt: (): Promise<ChatGptAuthStatus> => ipcRenderer.invoke("auth:logoutChatGpt"),

  // macOS Accessibility permission check/prompt
  requestMacAccessibility: (): Promise<boolean> => ipcRenderer.invoke("system:requestMacAccessibility"),

  // Realtime WebSocket bridge (token stays strictly in main process)
  realtimeStart: (): Promise<void> => ipcRenderer.invoke("realtime:start"),
  realtimeAppendAudio: (base64Pcm24k: string): void => ipcRenderer.send("realtime:audio", base64Pcm24k),
  realtimeCommit: (): void => ipcRenderer.send("realtime:commit"),
  realtimeClose: (): void => ipcRenderer.send("realtime:close"),
  onRealtimeEvent: (cb: (ev: RealtimeEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: RealtimeEvent) => cb(ev);
    ipcRenderer.on("realtime:event", handler);
    return () => ipcRenderer.off("realtime:event", handler);
  },

  // Fast REST transcription (Groq / OpenAI)
  transcribeRest: (params: {
    engine: "groq" | "openai";
    audioBase64: string;
    prompt?: string;
  }): Promise<{ text: string; engine: "groq" | "openai"; latencyMs: number }> =>
    ipcRenderer.invoke("transcribe:rest", params),

  // Global text injection into active app (or onboarding sandbox)
  pasteText: (text: string, modeOverride?: PasteMode): Promise<void> =>
    ipcRenderer.invoke("system:pasteText", text, modeOverride),

  // Overlay interactivity & cross-window sync
  setOverlayInteractive: (interactive: boolean): void =>
    ipcRenderer.send("overlay:interactive", interactive),
  openSettings: (): void => ipcRenderer.send("window:openSettings"),
  closeSettings: (): void => ipcRenderer.send("window:closeSettings"),
  reportMicrophones: (mics: MicDevice[]): void => ipcRenderer.send("system:mics", mics),
  triggerVoiceCommand: (cmd: "toggle-listen" | "start-training"): void =>
    ipcRenderer.send("voice:command", cmd),

  onSettingsChanged: (cb: (settings: NexSettings) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, s: NexSettings) => cb(s);
    ipcRenderer.on("settings:changed", handler);
    return () => ipcRenderer.off("settings:changed", handler);
  },
  onEngineStatusChanged: (cb: (status: EngineStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, s: EngineStatus) => cb(s);
    ipcRenderer.on("engine:statusChanged", handler);
    return () => ipcRenderer.off("engine:statusChanged", handler);
  },
  onVoiceCommand: (cb: (cmd: "toggle-listen" | "start-training") => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, cmd: "toggle-listen" | "start-training") => cb(cmd);
    ipcRenderer.on("voice:command", handler);
    return () => ipcRenderer.off("voice:command", handler);
  },
  onTranscriptDelivered: (cb: (payload: { text: string; latencyMs: number; engine: string }) => void): (() => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      payload: { text: string; latencyMs: number; engine: string },
    ) => cb(payload);
    ipcRenderer.on("voice:delivered", handler);
    return () => ipcRenderer.off("voice:delivered", handler);
  },
  notifyTranscriptDelivered: (payload: { text: string; latencyMs: number; engine: string }): void =>
    ipcRenderer.send("voice:delivered", payload),
};

contextBridge.exposeInMainWorld("nexApi", api);
export type NexApi = typeof api;
