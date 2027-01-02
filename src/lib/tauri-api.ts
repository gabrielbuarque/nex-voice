import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type EngineOption = "auto" | "chatgpt-realtime" | "groq" | "openai" | "offline-fast-whisper";
export type ResolvedEngine = "chatgpt-realtime" | "groq" | "openai" | "offline-fast-whisper" | "none";
export type PasteMode = "paste" | "paste-enter";
export type WakeSensitivity = "low" | "medium" | "high";

export interface NexSettings {
  engine: EngineOption;
  language: "pt" | "en" | "auto";
  micName: string;
  pasteMode: PasteMode;
  silenceDelayMs: number;
  adaptivePause: boolean;
  sounds: boolean;
  soundWake: boolean;
  soundSend: boolean;
  soundError: boolean;
  quietMode: boolean;
  motionLevel: "off" | "subtle" | "normal";
  islandSize: "small" | "normal" | "large";
  showStandbyPill: boolean;
  overlayStyle: "pill" | "dynamic-island";
  overlayPlacement: "top-center" | "bottom-center" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
  hotkey: string;
  onboardingDone: boolean;
  wakeWordEnabled: boolean;
  wakePhrase: string;
  wakeSensitivity: WakeSensitivity;
  dictationSensitivity: WakeSensitivity;
  voiceMatchEnabled: boolean;
  wakeProfileSamples: number;
  dictionary: Array<{ from: string; to: string }>;
  smartFormatEnabled: boolean;
  polishModel: string;
  polishInstruction: string;
  polishEffort: string;
  writingStyle: string;
  writingProfiles: Array<{ name: string; instruction: string; app: string }>;
  selectedWritingProfile: string;
  autoWritingProfile: boolean;
}

export interface TrainingEvent {
  active: boolean;
  step: number;
  total: number;
  hint: string;
  completed: boolean;
}

export interface PlanModel { slug: string; name: string }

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
  offlineModelInstalled: boolean;
  platform: string;
}

export interface OfflineModelStatus {
  modelId: string;
  modelName: string;
  installed: boolean;
  downloading: boolean;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  approxSizeMb: number;
  downloadUrl: string;
  modelPath: string;
  error: string | null;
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
  original: string | null;
  latencyMs: number;
  engine: string;
}

export const nexApi = {
  connectPolishPlan: () => invoke<PlanModel[]>("connect_polish_plan"),
  polishPlanModels: () => invoke<PlanModel[]>("polish_plan_models"),
  testPolish: (text: string) => invoke<{ text: string; ms: number; model: string; effort: string }>("test_polish", { text }),
  wakeFeedback: (correct: boolean) => invoke<void>("wake_feedback", { correct }),
  clearWakeRejections: () => invoke<void>("clear_wake_rejections"),
  setWakeTest: (enabled: boolean) => invoke<void>("set_wake_test", { enabled }),
  getSettings: () => invoke<NexSettings>("get_settings"),
  updateSettings: (patch: Partial<NexSettings>) => invoke<NexSettings>("update_settings", { patch }),
  getEngineStatus: () => invoke<EngineStatus>("get_engine_status"),
  getOfflineModelStatus: () => invoke<OfflineModelStatus>("get_offline_model_status"),
  downloadOfflineModel: () => invoke<OfflineModelStatus>("download_offline_model"),
  cancelOfflineDownload: () => invoke<OfflineModelStatus>("cancel_offline_download"),
  removeOfflineModel: () => invoke<OfflineModelStatus>("remove_offline_model"),
  openOfflineModelDownloadUrl: () => invoke<void>("open_offline_model_download_url"),
  getMicrophones: () => invoke<MicInfo[]>("get_microphones"),
  microphonePermissionStatus: () => invoke<"notDetermined" | "restricted" | "denied" | "authorized">("microphone_permission_status"),
  requestMicrophonePermission: () => invoke<"notDetermined" | "restricted" | "denied" | "authorized">("request_microphone_permission"),
  openMicrophoneSettings: () => invoke<void>("open_microphone_settings"),
  fnShortcutStatus: () => invoke<boolean>("fn_shortcut_status"),
  enableFnShortcut: () => invoke<boolean>("enable_fn_shortcut"),
  saveApiKey: (provider: "groq" | "openai", key: string) =>
    invoke<EngineStatus>("save_api_key", { provider, key }),
  loginChatGpt: () => invoke<ChatGptAuthStatus>("login_chatgpt"),
  logoutChatGpt: () => invoke<ChatGptAuthStatus>("logout_chatgpt"),
  toggleListening: () => invoke<void>("toggle_listening"),
  startWakeTraining: () => invoke<void>("start_wake_training"),
  cancelWakeTraining: () => invoke<void>("cancel_wake_training"),
  clearWakeProfile: () => invoke<NexSettings>("clear_wake_profile"),
  cancelListening: () => invoke<void>("cancel_listening"),
  retryLast: () => invoke<void>("retry_last"),
  openSettings: () => invoke<void>("open_settings"),
  hideSettings: () => invoke<void>("hide_settings"),

  overlayContainsCursor: (rect: { left: number; top: number; right: number; bottom: number }) =>
    invoke<boolean>("overlay_contains_cursor", rect),

  flyPrepare: () => invoke<{ x: number; y: number; precise: boolean; onScreen: boolean } | null>("fly_prepare"),
  flyFinish: () => invoke<void>("fly_finish"),
  flyLanded: () => invoke<void>("fly_landed"),
  onFly: (cb: () => void): Promise<UnlistenFn> => listen("voice:fly", () => cb()),

  setOverlayInteractive: (interactive: boolean) =>
    getCurrentWindow().setIgnoreCursorEvents(!interactive).catch(() => {}),

  onLevel: (cb: (p: AudioLevelPayload) => void): Promise<UnlistenFn> =>
    listen<AudioLevelPayload>("voice:level", (e) => cb(e.payload)),
  onVoiceState: (cb: (ev: VoiceUiEvent) => void): Promise<UnlistenFn> =>
    listen<VoiceUiEvent>("voice:state", (e) => cb(e.payload)),
  onTraining: (cb: (ev: TrainingEvent) => void): Promise<UnlistenFn> =>
    listen<TrainingEvent>("voice:training", (e) => cb(e.payload)),
  onWakeDiagnostic: (cb: (message: string) => void): Promise<UnlistenFn> =>
    listen<string>("voice:wake-diagnostic", (e) => cb(e.payload)),
  onWakeFeedback: (cb: () => void): Promise<UnlistenFn> => listen("voice:wake-feedback", cb),
  onWakeFeedbackCleared: (cb: () => void): Promise<UnlistenFn> => listen("voice:wake-feedback-cleared", cb),
  onWakeTestResult: (cb: () => void): Promise<UnlistenFn> => listen("voice:wake-test-result", cb),
  onPolishTiming: (cb: (payload: { model: string; effort: string; ms: number; ok: boolean }) => void): Promise<UnlistenFn> =>
    listen("voice:polish-timing", (e) => cb(e.payload as { model: string; effort: string; ms: number; ok: boolean })),
  onLatencyBreakdown: (cb: (payload: { transcriptionMs: number; reviewMs: number | null }) => void): Promise<UnlistenFn> =>
    listen<{ transcriptionMs: number; reviewMs: number | null }>("voice:latency-breakdown", (e) => cb(e.payload)),
  onCountdown: (cb: (v: number) => void): Promise<UnlistenFn> =>
    listen<number>("voice:countdown", (e) => cb(e.payload)),
  onDelivered: (cb: (p: DeliveredPayload) => void): Promise<UnlistenFn> =>
    listen<DeliveredPayload>("voice:delivered", (e) => cb(e.payload)),
  onSettingsChanged: (cb: (s: NexSettings) => void): Promise<UnlistenFn> =>
    listen<NexSettings>("settings:changed", (e) => cb(e.payload)),
  onEngineStatusChanged: (cb: (s: EngineStatus) => void): Promise<UnlistenFn> =>
    listen<EngineStatus>("engine:statusChanged", (e) => cb(e.payload)),
  onOfflineModelStatus: (cb: (s: OfflineModelStatus) => void): Promise<UnlistenFn> =>
    listen<OfflineModelStatus>("offline:model-status", (e) => cb(e.payload)),
};
