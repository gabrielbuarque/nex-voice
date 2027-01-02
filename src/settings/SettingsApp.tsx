import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { appendHistory, formatEntryTime, loadHistory, type DictationEntry } from "../lib/history";
import { JarvisCore, type VoicePhase } from "../lib/jarvis-core";
import {
  nexApi,
  type EngineOption,
  type EngineStatus,
  type MicInfo,
  type NexSettings,
  type OfflineModelStatus,
  type TrainingEvent,
  type PlanModel,
  type WakeSensitivity,
} from "../lib/tauri-api";

const SENSITIVITY_OPTIONS: Array<{ value: WakeSensitivity; label: string }> = [
  { value: "low", label: "Baixa" },
  { value: "medium", label: "Média" },
  { value: "high", label: "Alta" },
];

const DELAY_PRESETS = [
  { value: 600, label: "0,6s" },
  { value: 1000, label: "1,0s" },
  { value: 1500, label: "1,5s" },
  { value: 2000, label: "2,0s" },
  { value: 2500, label: "2,5s" },
  { value: 5000, label: "5s" },
  { value: 10000, label: "10s" },
] as const;

const ENGINE_NAMES: Record<string, string> = {
  "chatgpt-realtime": "ChatGPT",
  groq: "Groq",
  openai: "OpenAI",
  "offline-fast-whisper": "Fast Whisper (Offline)",
  none: "Desconectado",
};

const METER_BARS = 20;

type TabId = "home" | "mic" | "voice" | "dictation" | "look" | "dictionary" | "engines";

function NavIcon({ kind }: { kind: TabId }) {
  const paths = {
    home: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    mic: (
      <>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
      </>
    ),
    voice: (
      <>
        <path d="M3 10v4M7 7v10M12 4v16M17 7v10M21 10v4" />
      </>
    ),
    dictation: (
      <>
        <path d="M4 6h16M4 12h10M4 18h13" />
      </>
    ),
    look: (
      <>
        <rect x="3" y="4" width="18" height="6" rx="3" />
        <path d="M3 15h18M3 19h12" />
      </>
    ),
    dictionary: (
      <>
        <path d="M4 5a2 2 0 0 1 2-2h13v17H6a2 2 0 0 1-2-2V5ZM4 17a2 2 0 0 1 2-2h13M8 7h7M8 10h7" />
      </>
    ),
    engines: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </>
    ),
  };
  return (
    <svg
      className="nx-nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[kind]}
    </svg>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={"nx-switch" + (checked ? " is-on" : "")}
      onClick={() => onChange(!checked)}
    />
  );
}

function BrandMark({
  phase,
  binsRef,
  levelRef,
}: {
  phase: VoicePhase;
  binsRef: MutableRefObject<Uint8Array<ArrayBuffer>>;
  levelRef: MutableRefObject<number>;
}) {
  return (
    <span className="nx-brand">
      <JarvisCore phase={phase} binsRef={binsRef} levelRef={levelRef} size={20} />
      Nex Voice
    </span>
  );
}

export function SettingsApp() {
  const [settings, setSettings] = useState<NexSettings | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [offlineModel, setOfflineModel] = useState<OfflineModelStatus | null>(null);
  const [offlineError, setOfflineError] = useState("");
  const [mics, setMics] = useState<MicInfo[]>([]);
  const [level, setLevel] = useState(0);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("standby");
  const levelRef = useRef(0);
  const binsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(32));

  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [tab, setTab] = useState<TabId>("home");
  const [settingsSearch, setSettingsSearch] = useState("");
  const [history, setHistory] = useState<DictationEntry[]>(() => loadHistory());
  const [historyQuery, setHistoryQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastOriginal, setLastOriginal] = useState<string | null>(null);
  const [correctionId, setCorrectionId] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState("");
  const [correctionError, setCorrectionError] = useState("");

  const [dictOpen, setDictOpen] = useState(false);
  const [dictQuery, setDictQuery] = useState("");
  const [dictFrom, setDictFrom] = useState("");
  const [dictTo, setDictTo] = useState("");
  const [dictError, setDictError] = useState("");
  const [dictBusy, setDictBusy] = useState(false);

  const [training, setTraining] = useState<TrainingEvent | null>(null);
  const [wakeFeedbackPending, setWakeFeedbackPending] = useState(false);
  const [wakeTestActive, setWakeTestActive] = useState(false);
  const [wakeTestMessage, setWakeTestMessage] = useState("");
  const [wakeFeedbackError, setWakeFeedbackError] = useState("");
  const [latencyBreakdown, setLatencyBreakdown] = useState<{ transcriptionMs: number; reviewMs: number | null } | null>(null);
  const [polishModels, setPolishModels] = useState<PlanModel[]>([]);
  const [polishError, setPolishError] = useState("");
  const [polishBusy, setPolishBusy] = useState(false);
  const [benchmarkText, setBenchmarkText] = useState("");
  const [benchmarkResults, setBenchmarkResults] = useState<Array<{ text: string; ms: number; model: string; effort: string }>>([]);
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileApp, setProfileApp] = useState("");
  const [profileInstruction, setProfileInstruction] = useState("");
  const [editingProfile, setEditingProfile] = useState<string | null>(null);
  const [polishTimes, setPolishTimes] = useState<Array<{ model: string; effort: string; ms: number }>>(() => {
    try { return JSON.parse(localStorage.getItem("nex-polish-times") || "[]"); } catch { return []; }
  });
  const [wakeDiagnostics, setWakeDiagnostics] = useState<string[]>([]);
  const [groqInput, setGroqInput] = useState("");
  const [openaiInput, setOpenaiInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [micError, setMicError] = useState("");
  const [fnEnabled, setFnEnabled] = useState(false);
  const [fnError, setFnError] = useState("");
  const [micPermission, setMicPermission] = useState<"notDetermined" | "restricted" | "denied" | "authorized" | null>(null);
  const micPermissionRef = useRef<typeof micPermission>(null);
  const [sandboxText, setSandboxText] = useState("");
  const [lastTrial, setLastTrial] = useState<{ latencyMs: number; engine: string } | null>(null);
  const sandboxRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void nexApi.getSettings().then(setSettings);
    void nexApi.polishPlanModels().then(setPolishModels).catch(() => {});
    void nexApi.getEngineStatus().then(setStatus);
    void nexApi.getOfflineModelStatus().then(setOfflineModel).catch(() => {});
    void nexApi.getMicrophones().then(setMics);
    void nexApi.fnShortcutStatus().then(setFnEnabled).catch((err) => setFnError(String(err)));
    void nexApi.microphonePermissionStatus().then((permission) => {
      micPermissionRef.current = permission;
      setMicPermission(permission);
    });

    const onFocus = () => {
      void nexApi.getMicrophones().then(setMics);
      void nexApi.fnShortcutStatus().then(setFnEnabled).catch((err) => setFnError(String(err)));
      void nexApi.microphonePermissionStatus().then(async (permission) => {
        if (permission === "authorized" && micPermissionRef.current && micPermissionRef.current !== "authorized") {
          try { await nexApi.requestMicrophonePermission(); } catch (err) { setMicError(String(err)); }
        }
        micPermissionRef.current = permission;
        setMicPermission(permission);
      });
    };
    window.addEventListener("focus", onFocus);

    const unsubs = [
      nexApi.onSettingsChanged(setSettings),
      nexApi.onEngineStatusChanged(setStatus),
      nexApi.onOfflineModelStatus((next) => {
        setOfflineModel(next);
        if (next.error) setOfflineError(next.error);
        else if (next.downloading || next.installed) setOfflineError("");
      }),
      nexApi.onLevel((p) => {
        setLevel(p.level);
        levelRef.current = p.level;
        const arr = binsRef.current;
        for (let i = 0; i < arr.length; i++) {
          arr[i] = p.bins[i % Math.max(1, p.bins.length)] ?? 0;
        }
      }),
      nexApi.onVoiceState((ev) => setVoicePhase(ev.phase)),
      nexApi.onTraining(setTraining),
      nexApi.onWakeFeedback(() => { setWakeFeedbackPending(true); setWakeFeedbackError(""); }),
      nexApi.onWakeFeedbackCleared(() => setWakeFeedbackPending(false)),
      nexApi.onWakeTestResult(() => { setWakeTestActive(false); setWakeTestMessage("Frase reconhecida. O teste terminou sem iniciar um ditado."); }),
      nexApi.onLatencyBreakdown(setLatencyBreakdown),
      nexApi.onPolishTiming((result) => {
        if (!result.ok) return;
        setPolishTimes((previous) => {
          const next = [result, ...previous].slice(0, 100);
          localStorage.setItem("nex-polish-times", JSON.stringify(next));
          return next;
        });
      }),
      nexApi.onWakeDiagnostic((message) => setWakeDiagnostics((previous) => [message, ...previous].slice(0, 8))),
      nexApi.onDelivered((payload) => {
        setLastOriginal(payload.original);
        setLastTrial({ latencyMs: payload.latencyMs, engine: payload.engine });
        setHistory((prev) => appendHistory(prev, payload));
      }),
    ];
    return () => {
      window.removeEventListener("focus", onFocus);
      for (const p of unsubs) void p.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (!wakeTestActive) return;
    const timer = window.setTimeout(() => { void nexApi.setWakeTest(false); setWakeTestActive(false); setWakeTestMessage("Teste encerrado. Ajuste a sensibilidade ou refaça o treino e tente novamente."); }, 20000);
    return () => { window.clearTimeout(timer); void nexApi.setWakeTest(false); };
  }, [wakeTestActive]);

  useEffect(() => {
    if (tab !== "voice" && wakeTestActive) {
      void nexApi.setWakeTest(false);
      setWakeTestActive(false);
      setWakeTestMessage("Teste encerrado.");
    }
  }, [tab, wakeTestActive]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) => item.text.toLowerCase().includes(q));
  }, [history, historyQuery]);

  const avgLatency = useMemo(() => {
    if (history.length === 0) return null;
    const sum = history.reduce((acc, item) => acc + item.latencyMs, 0);
    return Math.round(sum / history.length);
  }, [history]);

  const todayCount = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const cutoff = startOfDay.getTime();
    return history.filter((item) => item.createdAt >= cutoff).length;
  }, [history]);

  if (!settings || !status) {
    return (
      <div className="nx-onboard-wrap">
        <div className="nx-onboard-frame" style={{ alignItems: "center", justifyContent: "center" }}>
          <span className="nx-meta">Carregando...</span>
        </div>
      </div>
    );
  }

  const isMac = status.platform === "macos";
  const hotkeyLabel = isMac ? settings.hotkey.replace("Alt", "⌥") : settings.hotkey.replace("Space", "Espaço");
  const litBars = Math.round(level * METER_BARS);
  const activeMicLabel = settings.micName || "Padrão do sistema";
  const isListening = voicePhase === "listening";

  const patch = (next: Partial<NexSettings>) => {
    if (next.micName !== undefined) setMicError("");
    void nexApi
      .updateSettings(next)
      .then(setSettings)
      .catch((err) => {
        if (next.micName !== undefined) {
          setMicError(err instanceof Error ? err.message : String(err));
          void nexApi.getMicrophones().then(setMics);
        }
      });
  };

  const refreshMics = () => {
    void nexApi.getMicrophones().then(setMics);
  };

  const handleChatGptLogin = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await nexApi.loginChatGpt();
      setStatus(await nexApi.getEngineStatus());
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveGroq = async () => {
    if (!groqInput.trim()) return;
    setStatus(await nexApi.saveApiKey("groq", groqInput.trim()));
    setGroqInput("");
  };

  const handleSaveOpenAi = async () => {
    if (!openaiInput.trim()) return;
    setStatus(await nexApi.saveApiKey("openai", openaiInput.trim()));
    setOpenaiInput("");
  };

  const handleCopy = (entry: DictationEntry) => {
    void navigator.clipboard?.writeText(entry.text);
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId((curr) => (curr === entry.id ? null : curr)), 1200);
  };

  const renderMicControls = () => (
    <>
      {isMac && micPermission && micPermission !== "authorized" && (
        <div className="nx-list">
          <p className="nx-meta">O Nex precisa acessar o microfone para ouvir sua voz e fazer o treino.</p>
          <button type="button" className="nx-btn is-primary" onClick={() => {
            if (micPermission === "notDetermined") {
              void nexApi.requestMicrophonePermission().then((permission) => {
                micPermissionRef.current = permission;
                setMicPermission(permission);
                setMicError("");
              }).catch((err) => setMicError(String(err)));
            } else {
              void nexApi.openMicrophoneSettings().catch((err) => setMicError(String(err)));
            }
          }}>
            {micPermission === "notDetermined" ? "Permitir microfone" : "Abrir ajustes do microfone"}
          </button>
          {micPermission === "restricted" && <p className="nx-meta">O acesso está restrito pelo sistema.</p>}
        </div>
      )}
      <div className="nx-meter">
        <span className="nx-meta" style={{ minWidth: 96, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {activeMicLabel}
        </span>
        <div className="nx-meter-bars" aria-hidden="true">
          {Array.from({ length: METER_BARS }, (_, i) => (
            <span key={i} className={"nx-meter-bar" + (i < litBars ? " is-lit" : "")} />
          ))}
        </div>
      </div>

      <div className="nx-list">
        <button
          type="button"
          className={"nx-mic-row" + (settings.micName === "" ? " is-selected" : "")}
          onClick={() => patch({ micName: "" })}
        >
          <span className="nx-mic-name">Padrão do sistema</span>
          {settings.micName === "" && (
            <span className="nx-active-tag">
              <span className="nx-dot is-accent" /> Ativo
            </span>
          )}
        </button>

        {mics.map((mic) => (
          <button
            key={mic.name}
            type="button"
            className={"nx-mic-row" + (settings.micName === mic.name ? " is-selected" : "")}
            onClick={() => patch({ micName: mic.name })}
          >
            <span className="nx-mic-name">{mic.name}</span>
            {settings.micName === mic.name && (
              <span className="nx-active-tag">
                <span className="nx-dot is-accent" /> Ativo
              </span>
            )}
          </button>
        ))}
      </div>

      {micError && <p className="nx-error">{micError}</p>}
    </>
  );

  const renderOverlayPlacement = () => (
    <div>
      <span className="nx-row-title">Posição na tela</span>
      <div role="group" aria-label="Prévia da posição na tela" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginTop: 8, padding: 8, border: "1px solid var(--border)", borderRadius: 12 }}>
        {([
          ["top-left", "Superior esquerdo"],
          ["top-center", "Topo central"],
          ["top-right", "Superior direito"],
          ["bottom-left", "Inferior esquerdo"],
          ["bottom-center", "Inferior central"],
          ["bottom-right", "Inferior direito"],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" className={"nx-btn is-sm" + (settings.overlayPlacement === value ? " is-primary" : "")} aria-pressed={settings.overlayPlacement === value} onClick={() => patch({ overlayPlacement: value })}>{label}</button>
        ))}
      </div>
    </div>
  );

  // =========================================================================
  // 4-Step Matte Obsidian Onboarding (Opens straight into live test)
  // =========================================================================
  if (!settings.onboardingDone) {
    const hasEngine = status.activeEngine !== "none";
    const voiceTrained = settings.wakeProfileSamples > 0;
    const isTraining = Boolean(training?.active);

    return (
      <div className="nx-onboard-wrap">
        <section className="nx-onboard-frame">
          {step === 0 && <div className="nx-subtle-edge" aria-hidden="true" />}

          <div className="nx-onboard-top nx-z">
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <BrandMark phase={isTraining ? "listening" : voicePhase} binsRef={binsRef} levelRef={levelRef} />
              {step === 0 && (
                <div className="nx-engine-chip">
                  <span className={"nx-dot" + (hasEngine ? " is-ok" : "")} />
                  <span>{ENGINE_NAMES[status.activeEngine]}</span>
                  <button type="button" onClick={() => setStep(3)}>
                    {hasEngine ? "Trocar" : "Conectar"}
                  </button>
                </div>
              )}
            </div>

            <div className="nx-step-track" aria-label={`Passo ${step + 1} de 4`}>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={"nx-step-seg" + (i === step ? " is-active" : i < step ? " is-done" : "")}
                />
              ))}
            </div>
          </div>

          {step === 0 && (
            <>
              <div className="nx-hero-center nx-z">
                <button
                  type="button"
                  className={"nx-core-btn" + (isListening ? " is-listening" : "")}
                  disabled={isMac && micPermission !== "authorized"}
                  onClick={() => {
                    sandboxRef.current?.focus();
                    void nexApi.toggleListening();
                  }}
                  aria-label="Testar voz"
                >
                  <JarvisCore
                    phase={isListening ? "listening" : "listening"}
                    binsRef={binsRef}
                    levelRef={levelRef}
                    size={90}
                  />
                </button>

                <div>
                  <h1 className="nx-display">Fale agora.</h1>
                  <p className="nx-meta" style={{ margin: "6px 0 0" }}>
                    {isMac && micPermission !== "authorized" ? "Continue para permitir o acesso ao microfone." : <><span className="nx-kbd">{hotkeyLabel}</span> ou clique abaixo</>}
                  </p>
                </div>

                <div className={"nx-dict-box" + (isListening ? " is-listening" : "")}>
                  <textarea
                    ref={sandboxRef}
                    className="nx-sandbox"
                    placeholder={hasEngine ? "Comece a falar..." : "Conecte ChatGPT ou Groq para testar..."}
                    value={sandboxText}
                    onChange={(e) => setSandboxText(e.target.value)}
                  />
                  <div className="nx-dict-foot">
                    <span className="nx-mono" style={{ color: lastTrial ? "var(--ok)" : "var(--ink-faint)" }}>
                      {isListening
                        ? "Ouvindo..."
                        : lastTrial
                          ? `${lastTrial.latencyMs}ms · ${ENGINE_NAMES[lastTrial.engine] ?? lastTrial.engine}`
                          : ""}
                    </span>
                    <button
                      type="button"
                      className="nx-btn is-primary is-sm"
                      disabled={!hasEngine || (isMac && micPermission !== "authorized")}
                      onClick={() => {
                        sandboxRef.current?.focus();
                        void nexApi.toggleListening();
                      }}
                    >
                      {isListening ? "Parar" : "Testar voz"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="nx-onboard-foot nx-z">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }} className="nx-meta">
                  <span className="nx-dot is-accent" />
                  <span>{activeMicLabel}</span>
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {hasEngine && (
                    <button
                      type="button"
                      className="nx-btn is-ghost"
                      onClick={() => {
                        patch({ onboardingDone: true });
                        void nexApi.hideSettings();
                      }}
                    >
                      Pular
                    </button>
                  )}
                  <button type="button" className="nx-btn is-primary" onClick={() => setStep(1)}>
                    Continuar →
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="nx-step-center nx-z">
                <div className="nx-page-head">
                  <h1 className="nx-heading">Microfone</h1>
                  <button type="button" className="nx-btn is-sm" onClick={refreshMics}>
                    Atualizar
                  </button>
                </div>
                {renderMicControls()}
                {renderOverlayPlacement()}
              </div>

              <div className="nx-onboard-foot nx-z">
                <button type="button" className="nx-btn" onClick={() => setStep(0)}>
                  ← Voltar
                </button>
                <button type="button" className="nx-btn is-primary" disabled={isMac && micPermission !== "authorized"} onClick={() => setStep(2)}>
                  Continuar →
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="nx-step-center nx-z" style={{ alignItems: "center" }}>
                <h1 className="nx-heading">Ensine “{settings.wakePhrase}”</h1>

                <div className="nx-train-card">
                  <span className="nx-mono" style={{ color: voiceTrained && !isTraining ? "var(--ok)" : "var(--ink-muted)" }}>
                    {isTraining
                      ? `${Math.min((training?.step ?? 0) + 1, training?.total ?? 5)} / ${training?.total ?? 5}`
                      : voiceTrained
                        ? `${settings.wakeProfileSamples} amostras`
                        : "5 amostras"}
                  </span>

                  <JarvisCore phase={isTraining ? "listening" : "standby"} binsRef={binsRef} levelRef={levelRef} size={78} />

                  <div>
                    <div style={{ fontSize: 16, fontWeight: 500, letterSpacing: "-0.02em" }}>
                      {isTraining ? `Diga “${settings.wakePhrase}”` : voiceTrained ? "Voz calibrada." : `Diga “${settings.wakePhrase}” 5 vezes`}
                    </div>
                    <div className="nx-meta" style={{ marginTop: 3 }}>
                      {isTraining
                        ? training?.hint || "fale no seu tom normal"
                        : training && !training.completed
                          ? training.hint
                        : voiceTrained
                          ? `Pronto para “${settings.wakePhrase}”`
                          : "Processado localmente no seu PC."}
                    </div>
                  </div>

                  <div className="nx-sample-pills" aria-hidden="true">
                    {[0, 1, 2, 3, 4].map((i) => {
                      const doneCount = isTraining ? (training?.step ?? 0) : settings.wakeProfileSamples;
                      return (
                        <span
                          key={i}
                          className={
                            "nx-sample-pill" +
                            (i < doneCount ? " is-done" : isTraining && i === doneCount ? " is-current" : "")
                          }
                        />
                      );
                    })}
                  </div>

                  {isTraining ? (
                    <button type="button" className="nx-btn is-sm" onClick={() => void nexApi.cancelWakeTraining()}>
                      Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={voiceTrained ? "nx-btn is-sm" : "nx-btn is-primary is-sm"}
                      onClick={() => void nexApi.startWakeTraining()}
                    >
                      {voiceTrained ? "Refazer (5x)" : "Treinar voz"}
                    </button>
                  )}
                </div>
              </div>

              <div className="nx-onboard-foot nx-z">
                <button
                  type="button"
                  className="nx-btn"
                  onClick={() => {
                    if (isTraining) void nexApi.cancelWakeTraining();
                    setStep(1);
                  }}
                >
                  ← Voltar
                </button>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {!voiceTrained && (
                    <button
                      type="button"
                      className="nx-btn is-ghost"
                      onClick={() => {
                        if (isTraining) void nexApi.cancelWakeTraining();
                        setStep(3);
                      }}
                    >
                      Pular
                    </button>
                  )}
                  <button type="button" className="nx-btn is-primary" disabled={isTraining} onClick={() => setStep(3)}>
                    Continuar →
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="nx-step-center nx-z">
                <h1 className="nx-heading">Pronto para usar</h1>

                <div className="nx-list">
                  <div className="nx-row">
                    <span className="nx-row-title">ChatGPT</span>
                    {status.chatgpt.connected ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ok)" }}>
                        <span className="nx-dot is-ok" /> Conectado
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="nx-btn is-primary is-sm"
                        disabled={authBusy}
                        onClick={() => void handleChatGptLogin()}
                      >
                        {authBusy ? "Conectando..." : "Entrar"}
                      </button>
                    )}
                  </div>

                  <div className="nx-row">
                    <span className="nx-row-title">Groq {status.hasGroqKey ? "(salva)" : ""}</span>
                    <div className="nx-key-row">
                      <input
                        type="password"
                        className="nx-input"
                        placeholder={status.hasGroqKey ? "••••••••" : "gsk_..."}
                        value={groqInput}
                        onChange={(e) => setGroqInput(e.target.value)}
                      />
                      <button type="button" className="nx-btn is-sm" onClick={() => void handleSaveGroq()}>
                        Salvar
                      </button>
                    </div>
                  </div>

                  <div className="nx-row">
                    <span className="nx-row-title">Idioma</span>
                    <select
                      className="nx-select"
                      value={settings.language}
                      onChange={(e) => patch({ language: e.target.value as "pt" | "en" | "auto" })}
                    >
                      <option value="pt">Português</option>
                      <option value="en">English</option>
                      <option value="auto">Automático</option>
                    </select>
                  </div>
                </div>

                {authError && <p className="nx-error">{authError}</p>}

                <div className="nx-summary-strip">
                  <div className="nx-summary-cell">
                    <span className="nx-meta">Atalho</span>
                    <span className="nx-row-title"><span className="nx-kbd">{hotkeyLabel}</span></span>
                  </div>
                  <div className="nx-summary-cell">
                    <span className="nx-meta">Mãos livres</span>
                    <span className="nx-row-title">{voiceTrained ? `“${settings.wakePhrase}” · ${settings.wakeProfileSamples} amostras` : "Desativado"}</span>
                  </div>
                  <div className="nx-summary-cell">
                    <span className="nx-meta">Microfone</span>
                    <span className="nx-row-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {activeMicLabel}
                    </span>
                  </div>
                </div>
              </div>

              <div className="nx-onboard-foot nx-z">
                <button type="button" className="nx-btn" onClick={() => setStep(2)}>
                  ← Voltar
                </button>
                <button
                  type="button"
                  className="nx-btn is-primary"
                  disabled={!hasEngine}
                  onClick={() => {
                    patch({ onboardingDone: true });
                    void nexApi.hideSettings();
                  }}
                >
                  Abrir Nex Voice
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    );
  }

  // =========================================================================
  // Two-Column Matte Obsidian Studio Hub
  // =========================================================================
  const filteredDict = settings.dictionary.filter((entry) => {
    const q = dictQuery.trim().toLowerCase();
    if (!q) return true;
    return entry.from.toLowerCase().includes(q) || entry.to.toLowerCase().includes(q);
  });

  return (
    <div className="nx-hub">
      <aside className="nx-sidebar">
        <div>
          <div className="nx-sidebar-brand">
            <BrandMark phase={training?.active ? "listening" : voicePhase} binsRef={binsRef} levelRef={levelRef} />
          </div>

          <nav className="nx-nav" aria-label="Navegação">
            <input type="search" className="nx-input" aria-label="Buscar seção de ajustes" placeholder="Buscar ajustes" value={settingsSearch} onChange={(e) => setSettingsSearch(e.target.value)} />
            {(
              [
                ["home", "Início"],
                ["mic", "Microfone"],
                ["voice", "Ativação por voz"],
                ["dictation", "Ditado"],
                ["look", "Aparência e sons"],
                ["dictionary", "Dicionário"],
                ["engines", "Motores e contas"],
              ] as const
            ).filter(([id, label]) => {
              const keywords: Record<TabId, string> = { home: "histórico ditados início", mic: "microfone entrada áudio", voice: "mãos livres ativação frase treino voice match diagnóstico", dictation: "ditado sensibilidade pausa colar enter fn atalho", look: "aparência pílula ilha tamanho posição movimento discreto standby sons", dictionary: "dicionário palavras nomes correção", engines: "motores contas chaves chatgpt groq openai idioma modelo revisão estilo instrução" };
              const query = settingsSearch.trim().toLocaleLowerCase();
              return !query || `${label} ${keywords[id]}`.toLocaleLowerCase().includes(query);
            }).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={"nx-nav-btn" + (tab === id ? " is-active" : "")}
                onClick={() => setTab(id)}
              >
                <NavIcon kind={id} />
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="nx-sidebar-foot">
          <button
            type="button"
            className="nx-nav-btn"
            style={{ color: "var(--ink-muted)" }}
            onClick={() => {
              setStep(0);
              patch({ onboardingDone: false });
            }}
          >
            Refazer onboarding
          </button>
        </div>
      </aside>

      <main className="nx-pane">
        {tab === "home" && (
          <div className="nx-pane-inner is-wide">
            <div className="nx-page-head">
              <h1 className="nx-heading">Início</h1>
            </div>

            <div className="nx-home-grid">
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className={"nx-hotkey-banner" + (isListening ? " is-live" : "")}>
                  <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                    <JarvisCore phase={voicePhase} binsRef={binsRef} levelRef={levelRef} size={28} />
                    <span style={{ fontSize: 13.5, fontWeight: 500, letterSpacing: "-0.015em" }}>
                      {isListening ? (
                        "Ouvindo..."
                      ) : (
                        <>
                          Segure <span className="nx-kbd">{hotkeyLabel}</span> ou diga “{settings.wakePhrase}”
                        </>
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="nx-btn is-sm"
                    onClick={() => void nexApi.toggleListening()}
                  >
                    {isListening ? "Parar" : "Testar"}
                  </button>
                </div>

                <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <span className="nx-section-label">Recentes</span>
                    {lastOriginal && <button type="button" className="nx-btn is-sm" onClick={() => void navigator.clipboard?.writeText(lastOriginal)}>Copiar último original</button>}
                    <input
                      type="search"
                      className="nx-input"
                      style={{ height: 26, width: 164, fontSize: 12 }}
                      placeholder="Buscar"
                      value={historyQuery}
                      onChange={(e) => setHistoryQuery(e.target.value)}
                    />
                  </div>

                  <div className="nx-list">
                    {filteredHistory.length === 0 ? (
                      <div className="nx-row">
                        <span className="nx-meta">
                          {history.length === 0 ? "Seus ditados aparecem aqui." : "Nenhum resultado."}
                        </span>
                      </div>
                    ) : (
                      filteredHistory.map((item) => (
                        <article className="nx-dict-row" key={item.id}>
                          <span className="nx-dict-time">{formatEntryTime(item.createdAt)}</span>
                          <p className="nx-dict-text">{item.text}</p>
                          <button type="button" className="nx-copy-btn" onClick={() => { setCorrectionId(item.id); setCorrectionText(item.text); setCorrectionError(""); }}>Ensinar correção</button>
                          <button
                            type="button"
                            className="nx-copy-btn"
                            style={copiedId === item.id ? { color: "var(--ok)" } : undefined}
                            onClick={() => handleCopy(item)}
                          >
                            {copiedId === item.id ? "Copiado" : "Copiar"}
                          </button>
                          {correctionId === item.id && <div style={{ width: "100%" }}>
                            <textarea className="nx-input" style={{ width: "100%", minHeight: 70 }} aria-label="Texto corrigido" value={correctionText} onChange={(e) => setCorrectionText(e.target.value)} />
                            <div className="nx-meta">Corrija uma palavra ou nome por vez para ensinar ao dicionário.</div>
                            {correctionError && <div className="nx-error">{correctionError}</div>}
                            <button type="button" className="nx-btn is-sm" onClick={() => {
                              const before = item.text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
                              const after = correctionText.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
                              let start = 0; while (start < before.length && start < after.length && before[start] === after[start]) start++;
                              let endBefore = before.length; let endAfter = after.length;
                              while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) { endBefore--; endAfter--; }
                              if (endBefore - start !== 1 || endAfter - start !== 1) { setCorrectionError("Corrija exatamente uma palavra por vez."); return; }
                              const from = before[start]; const to = after[start];
                              const dictionary = [...settings.dictionary.filter((entry) => entry.from.toLocaleLowerCase() !== from.toLocaleLowerCase()), { from, to }];
                              void nexApi.updateSettings({ dictionary }).then((next) => { setSettings(next); setCorrectionId(null); }).catch((e) => setCorrectionError(String(e)));
                            }}>Salvar correção</button>
                            <button type="button" className="nx-btn is-sm" onClick={() => setCorrectionId(null)}>Cancelar</button>
                          </div>}
                        </article>
                      ))
                    )}
                  </div>
                </section>
              </div>

              <aside className="nx-rail">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="nx-stat-line">
                    <span className="nx-stat-num">{todayCount}</span>
                    <span className="nx-meta">hoje</span>
                  </div>
                  <div className="nx-stat-line">
                    <span className="nx-stat-num">{avgLatency !== null ? `${avgLatency}ms` : "—"}</span>
                    <span className="nx-meta">latência</span>
                  </div>
                </div>
                <div className="nx-rail-div" />
                <div className="nx-rail-stack">
                  <div className="nx-rail-item">
                    <span className={"nx-dot" + (status.activeEngine !== "none" ? " is-ok" : "")} />
                    <span>{ENGINE_NAMES[status.activeEngine]}</span>
                  </div>
                  <div className="nx-rail-item">
                    <span className="nx-dot is-accent" />
                    <span>{activeMicLabel}</span>
                  </div>
                  <div className="nx-rail-item">
                    <span
                      className={
                        "nx-dot" +
                        (settings.wakeWordEnabled && settings.wakeProfileSamples > 0 ? " is-accent" : "")
                      }
                    />
                    <span>
                      {settings.wakeWordEnabled && settings.wakeProfileSamples > 0 ? `“${settings.wakePhrase}”` : "Sem treino"}
                    </span>
                  </div>
                </div>
              </aside>
            </div>
          </div>
        )}

        {tab === "mic" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Microfone</h1>
              <button type="button" className="nx-btn is-sm" onClick={refreshMics}>
                Atualizar
              </button>
            </div>
            {renderMicControls()}
          </div>
        )}

        {tab === "voice" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Ativação por voz</h1>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {settings.wakeProfileSamples > 0 && !training?.active && (
                  <button
                    type="button"
                    className="nx-btn is-ghost is-sm"
                    onClick={() => void nexApi.clearWakeProfile().then(setSettings)}
                  >
                    Limpar
                  </button>
                )}
                {training?.active ? (
                  <button type="button" className="nx-btn is-sm" onClick={() => void nexApi.cancelWakeTraining()}>
                    Cancelar ({Math.min(training.step + 1, training.total)}/{training.total})
                  </button>
                ) : (
                  <button
                    type="button"
                    className={settings.wakeProfileSamples > 0 ? "nx-btn is-sm" : "nx-btn is-primary is-sm"}
                    onClick={() => void nexApi.startWakeTraining()}
                  >
                    {settings.wakeProfileSamples > 0
                      ? `Refazer treino (${settings.wakeProfileSamples} amostras)`
                      : "Treinar voz (5x)"}
                  </button>
                )}
              </div>
            </div>

            <section className="nx-list" aria-live="polite">
              <div className="nx-row">
                <div>
                  <span className="nx-row-title">Treino de “{settings.wakePhrase}”</span>
                  <div className="nx-meta">
                    {training?.active
                      ? `${Math.min(training.step + 1, training.total)} de ${training.total} · ${training.hint}`
                      : training && !training.completed
                        ? training.hint
                        : settings.wakeProfileSamples > 0
                          ? `Treinado. Teste dizendo “${settings.wakePhrase}” no seu ambiente de uso.`
                          : `Treine dizendo “${settings.wakePhrase}” 5 vezes, com uma pausa entre cada uma.`}
                  </div>
                </div>
              </div>
            </section>

            <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="nx-section-label">Frase de ativação</span>
              <div className="nx-list">
                <div className="nx-row">
                  <div><label className="nx-row-title" htmlFor="wake-phrase">Frase de ativação</label><div className="nx-meta">Ao alterar, treine a nova frase para ativá-la.</div></div>
                  <input id="wake-phrase" className="nx-input" maxLength={60} disabled={training?.active} defaultValue={settings.wakePhrase} onBlur={(e) => { const phrase = e.target.value.trim(); if (phrase && phrase !== settings.wakePhrase) patch({ wakePhrase: phrase }); else e.target.value = settings.wakePhrase; }} />
                </div>
                <div className="nx-row">
                  <span className="nx-row-title">Escutar “{settings.wakePhrase}”</span>
                  <Switch
                    checked={settings.wakeWordEnabled && settings.wakeProfileSamples > 0}
                    onChange={(v) => {
                      if (v && settings.wakeProfileSamples === 0) {
                        void nexApi.startWakeTraining();
                      } else {
                        patch({ wakeWordEnabled: v });
                      }
                    }}
                    label={`Escutar ${settings.wakePhrase}`}
                  />
                </div>
                <div className="nx-row">
                  <div><span className="nx-row-title">Voice Match (só minha voz)</span><div className="nx-meta">Ignora a frase de ativação dita por outras pessoas.</div></div>
                  <Switch
                    checked={settings.voiceMatchEnabled}
                    onChange={(v) => patch({ voiceMatchEnabled: v })}
                    label="Voice Match"
                  />
                </div>
                <div className="nx-row">
                  <div>
                    <span className="nx-row-title">Sensibilidade da frase</span>
                    <div className="nx-meta">Alta facilita a ativação, mas pode ativar por engano.</div>
                  </div>
                  <div className="nx-seg" role="group" aria-label="Sensibilidade da frase de ativação">
                    {SENSITIVITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={"nx-seg-btn" + (settings.wakeSensitivity === opt.value ? " is-selected" : "")}
                        aria-pressed={settings.wakeSensitivity === opt.value}
                        onClick={() => patch({ wakeSensitivity: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="nx-list" aria-live="polite">
                <div className="nx-row">
                  <div><span className="nx-row-title">Testar frase de ativação</span><div className="nx-meta">{wakeTestActive ? `Diga “${settings.wakePhrase}” naturalmente. O teste dura até 20 segundos.` : wakeTestMessage || "Teste o reconhecimento sem iniciar um ditado."}</div></div>
                  <button type="button" className="nx-btn is-sm" disabled={!settings.wakeWordEnabled || settings.wakeProfileSamples === 0} onClick={() => {
                    const next = !wakeTestActive;
                    void nexApi.setWakeTest(next).then(() => { setWakeTestActive(next); setWakeTestMessage(""); }).catch((e) => setWakeTestMessage(String(e)));
                  }}>{wakeTestActive ? "Cancelar teste" : "Testar frase"}</button>
                </div>
                {wakeFeedbackPending && <div className="nx-row">
                  <div><span className="nx-row-title">A última ativação estava correta?</span><div className="nx-meta">Sua resposta salva características acústicas para melhorar o reconhecimento. O áudio bruto não é guardado.</div>{wakeFeedbackError && <div className="nx-error">{wakeFeedbackError}</div>}</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="nx-btn is-sm" onClick={() => void nexApi.wakeFeedback(true).catch((e) => setWakeFeedbackError(String(e)))}>Sim</button>
                    <button type="button" className="nx-btn is-sm" onClick={() => void nexApi.wakeFeedback(false).catch((e) => setWakeFeedbackError(String(e)))}>Foi erro</button>
                  </div>
                </div>}
                <div className="nx-row">
                  <div>
                    <span className="nx-row-title">Diagnóstico da ativação</span>
                    <div className="nx-meta">Fale “{settings.wakePhrase}” para ver o resultado. Áudio não é salvo.</div>
                    {!settings.wakeWordEnabled || settings.wakeProfileSamples === 0
                      ? <div className="nx-meta">Ative a frase e conclua o treino para testar.</div>
                      : wakeDiagnostics.length === 0
                        ? <div className="nx-meta">Aguardando som do microfone.</div>
                        : wakeDiagnostics.map((line, index) => <div className="nx-meta" key={index}>{line}{index === 0 && <div>{line.startsWith("Voice Match") ? "Experimente refazer o treino ou desligar Voice Match para comparar." : line.startsWith("Voz baixa") ? "Aproxime o microfone ou aumente a sensibilidade." : line.startsWith("Frase diferente") ? "Tente sensibilidade alta ou refaça o treino no ambiente de uso." : ""}</div>}</div>)}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="nx-btn is-sm" onClick={() => void nexApi.clearWakeRejections().catch((e) => setWakeFeedbackError(String(e)))}>Limpar erros aprendidos</button>
                    <button type="button" className="nx-btn is-sm" onClick={() => {
                      const report = { versao: 1, data: new Date().toISOString(), sensibilidade: settings.wakeSensitivity, voiceMatch: settings.voiceMatchEnabled, amostras: settings.wakeProfileSamples, diagnosticos: wakeDiagnostics };
                      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
                      const link = document.createElement("a"); link.href = url; link.download = "nex-voice-diagnostico.json"; link.click(); URL.revokeObjectURL(url);
                    }}>Exportar</button>
                    <button type="button" className="nx-btn is-sm" onClick={() => setWakeDiagnostics([])}>Limpar</button>
                  </div>
                  {wakeFeedbackError && <div className="nx-error">{wakeFeedbackError}</div>}
                </div>
              </div>
            </section>
          </div>
        )}

        {tab === "dictation" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Ditado</h1>
            </div>

            <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="nx-section-label">Captação e entrega</span>
              <div className="nx-list">
                <div className="nx-row">
                  <div>
                    <span className="nx-row-title">Sensibilidade do ditado</span>
                    <div className="nx-meta">Alta detecta fala mais baixa; baixa reduz a influência do ruído.</div>
                  </div>
                  <div className="nx-seg" role="group" aria-label="Sensibilidade do ditado">
                    {SENSITIVITY_OPTIONS.map((opt) => (
                      <button key={opt.value} type="button" className={"nx-seg-btn" + (settings.dictationSensitivity === opt.value ? " is-selected" : "")} aria-pressed={settings.dictationSensitivity === opt.value} onClick={() => patch({ dictationSensitivity: opt.value })}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {isMac && (
                  <div className="nx-row">
                    <div>
                      <span className="nx-row-title">Segurar Fn para ditar</span>
                      <div className="nx-meta">{fnEnabled ? "Solte Fn para finalizar." : "Requer Monitoração de Entrada no macOS."}</div>
                      {fnError && <div className="nx-error">{fnError}</div>}
                    </div>
                    {!fnEnabled && <button type="button" className="nx-btn is-sm" onClick={() => {
                      setFnError("");
                      void nexApi.enableFnShortcut().then(setFnEnabled).catch((err) => setFnError(String(err)));
                    }}>Ativar Fn</button>}
                  </div>
                )}
                <div className="nx-row">
                  <div><span className="nx-row-title">Ao terminar</span><div className="nx-meta">Cola o texto no campo em foco; “Colar + Enter” também envia.</div></div>
                  <div className="nx-seg">
                    <button
                      type="button"
                      className={"nx-seg-btn" + (settings.pasteMode === "paste" ? " is-selected" : "")}
                      onClick={() => patch({ pasteMode: "paste" })}
                    >
                      Só colar
                    </button>
                    <button
                      type="button"
                      className={"nx-seg-btn" + (settings.pasteMode === "paste-enter" ? " is-selected" : "")}
                      onClick={() => patch({ pasteMode: "paste-enter" })}
                    >
                      Colar + Enter
                    </button>
                  </div>
                </div>
                <div className="nx-row">
                  <div><span className="nx-row-title">Pausa para enviar</span><div className="nx-meta">Silêncio que encerra o ditado automaticamente.</div></div>
                  <div className="nx-seg">
                    {DELAY_PRESETS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={"nx-seg-btn" + (settings.silenceDelayMs === opt.value ? " is-selected" : "")}
                        onClick={() => patch({ silenceDelayMs: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="nx-row">
                  <div><span className="nx-row-title">Pausa adaptativa</span><div className="nx-meta">Aumenta a espera quando você faz pausas maiores durante o ditado.</div></div>
                  <Switch checked={settings.adaptivePause} onChange={(v) => patch({ adaptivePause: v })} label="Pausa adaptativa" />
                </div>
              </div>
            </section>
          </div>
        )}

        {tab === "look" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Aparência e sons</h1>
            </div>

            <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="nx-section-label">Pílula e sons</span>
              <div className="nx-list">
                <div className="nx-row">
                  <span className="nx-row-title">Aparência da pílula</span>
                  <div className="nx-seg">
                    <button type="button" className={"nx-seg-btn" + (settings.overlayStyle === "pill" ? " is-selected" : "")} onClick={() => patch({ overlayStyle: "pill" })}>Pílula</button>
                    <button type="button" className={"nx-seg-btn" + (settings.overlayStyle === "dynamic-island" ? " is-selected" : "")} onClick={() => patch({ overlayStyle: "dynamic-island" })}>Dynamic Island</button>
                  </div>
                </div>
                <div className="nx-row">{renderOverlayPlacement()}</div>
                <div className="nx-row"><span className="nx-row-title">Tamanho da ilha</span><select className="nx-select" value={settings.islandSize} onChange={(e) => patch({ islandSize: e.target.value as NexSettings["islandSize"] })}><option value="small">Pequeno</option><option value="normal">Normal</option><option value="large">Grande</option></select></div>
                <div className="nx-row"><span className="nx-row-title">Movimento</span><select className="nx-select" value={settings.motionLevel} onChange={(e) => patch({ motionLevel: e.target.value as NexSettings["motionLevel"] })}><option value="off">Desativado</option><option value="subtle">Discreto</option><option value="normal">Completo</option></select></div>
                <div className="nx-row"><div><span className="nx-row-title">Modo discreto</span><div className="nx-meta">Silencia sons e reduz movimento durante reuniões.</div></div><Switch checked={settings.quietMode} onChange={(v) => patch({ quietMode: v })} label="Modo discreto" /></div>
                <div className="nx-row">
                  <div><span className="nx-row-title">Pílula em standby</span><div className="nx-meta">Mostra a pílula discreta mesmo sem ditar.</div></div>
                  <Switch
                    checked={settings.showStandbyPill}
                    onChange={(v) => patch({ showStandbyPill: v })}
                    label="Pílula em standby"
                  />
                </div>
                <div className="nx-row">
                  <div><span className="nx-row-title">Sons de confirmação</span><div className="nx-meta">Toca um aviso ao começar, entregar e errar.</div></div>
                  <Switch
                    checked={settings.sounds}
                    onChange={(v) => patch({ sounds: v })}
                    label="Sons de confirmação"
                  />
                </div>
                {settings.sounds && <>
                  <div className="nx-row"><span className="nx-row-title">Som ao começar</span><Switch checked={settings.soundWake} onChange={(v) => patch({ soundWake: v })} label="Som ao começar" /></div>
                  <div className="nx-row"><span className="nx-row-title">Som ao entregar</span><Switch checked={settings.soundSend} onChange={(v) => patch({ soundSend: v })} label="Som ao entregar" /></div>
                  <div className="nx-row"><span className="nx-row-title">Som de erro</span><Switch checked={settings.soundError} onChange={(v) => patch({ soundError: v })} label="Som de erro" /></div>
                </>}
              </div>
            </section>
          </div>
        )}

        {tab === "dictionary" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Dicionário</h1>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="search"
                  className="nx-input"
                  style={{ height: 28, width: 164, fontSize: 12 }}
                  placeholder="Buscar"
                  value={dictQuery}
                  onChange={(e) => setDictQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="nx-btn is-primary is-sm"
                  onClick={() => setDictOpen((v) => !v)}
                >
                  Adicionar
                </button>
              </div>
            </div>

            {(dictOpen || settings.dictionary.length === 0) && (
              <form
                className="nx-add-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  const from = dictFrom.trim();
                  const to = dictTo.trim();
                  if (!from || !to) {
                    setDictError("Preencha os dois campos.");
                    return;
                  }
                  if (settings.dictionary.some((entry) => entry.from.toLocaleLowerCase() === from.toLocaleLowerCase())) {
                    setDictError("Essa regra já existe.");
                    return;
                  }
                  setDictBusy(true);
                  setDictError("");
                  void nexApi
                    .updateSettings({ dictionary: [...settings.dictionary, { from, to }] })
                    .then((next) => {
                      setSettings(next);
                      setDictFrom("");
                      setDictTo("");
                    })
                    .catch((err) => setDictError(String(err)))
                    .finally(() => setDictBusy(false));
                }}
              >
                <input
                  className="nx-input"
                  style={{ flex: 1 }}
                  value={dictFrom}
                  onChange={(e) => setDictFrom(e.target.value)}
                  placeholder="Quando ouvir (ex: Next)"
                />
                <span style={{ color: "var(--ink-faint)" }}>→</span>
                <input
                  className="nx-input"
                  style={{ flex: 1 }}
                  value={dictTo}
                  onChange={(e) => setDictTo(e.target.value)}
                  placeholder="Escrever (ex: Nex)"
                />
                <button className="nx-btn is-primary is-sm" type="submit" disabled={dictBusy}>
                  Salvar
                </button>
              </form>
            )}

            {dictError && (
              <p className="nx-error" role="alert">
                {dictError}
              </p>
            )}

            <div className="nx-list">
              {filteredDict.length === 0 ? (
                <div className="nx-row">
                  <span className="nx-meta">Nenhuma regra adicionada.</span>
                </div>
              ) : (
                filteredDict.map((entry, index) => (
                  <div className="nx-rule-row" key={`${entry.from}-${index}`}>
                    <div className="nx-rule-text">
                      <span>{entry.from}</span>
                      <span style={{ color: "var(--ink-faint)" }}>→</span>
                      <span>{entry.to}</span>
                    </div>
                    <button
                      type="button"
                      className="nx-remove-btn"
                      disabled={dictBusy}
                      aria-label={`Remover ${entry.from}`}
                      onClick={() => {
                        setDictBusy(true);
                        setDictError("");
                        void nexApi
                          .updateSettings({
                            dictionary: settings.dictionary.filter((item) => item.from !== entry.from),
                          })
                          .then(setSettings)
                          .catch((err) => setDictError(String(err)))
                          .finally(() => setDictBusy(false));
                      }}
                    >
                      Remover
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "engines" && (
          <div className="nx-pane-inner">
            <div className="nx-page-head">
              <h1 className="nx-heading">Motores e contas</h1>
              <span className="nx-status-pill" aria-live="polite">
                <span className={"nx-dot" + (status.activeEngine !== "none" ? " is-ok" : "")} />
                {status.activeEngine !== "none" ? `Ativo: ${ENGINE_NAMES[status.activeEngine]}` : "Nenhum motor ativo"}
              </span>
            </div>

            <section className="nx-section">
              <div className="nx-section-head">
                <span className="nx-section-label">Contas e chaves</span>
                <span className="nx-meta">Armazenadas no cofre criptografado do sistema</span>
              </div>
              <div className="nx-list">
                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title-line">
                      <span className={"nx-dot" + (status.chatgpt.connected ? " is-ok" : "")} />
                      <span className="nx-row-title">ChatGPT</span>
                    </span>
                    <span className="nx-meta">
                      {status.chatgpt.connected
                        ? status.chatgpt.source === "oauth"
                          ? "Conectado via conta ChatGPT"
                          : "Conectado via sessão local"
                        : "Transcrição em tempo real via conta ChatGPT"}
                    </span>
                  </div>
                  {status.chatgpt.connected && status.chatgpt.source === "oauth" ? (
                    <button
                      type="button"
                      className="nx-btn is-sm"
                      onClick={() =>
                        void nexApi.logoutChatGpt().then(() => nexApi.getEngineStatus().then(setStatus))
                      }
                    >
                      Desconectar
                    </button>
                  ) : !status.chatgpt.connected ? (
                    <button
                      type="button"
                      className="nx-btn is-primary is-sm"
                      disabled={authBusy}
                      onClick={() => void handleChatGptLogin()}
                    >
                      {authBusy ? "Conectando..." : "Entrar"}
                    </button>
                  ) : (
                    <span className="nx-meta" style={{ color: "var(--ok)", fontWeight: 500 }}>
                      Conectado
                    </span>
                  )}
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title-line">
                      <span className={"nx-dot" + (status.hasGroqKey ? " is-ok" : "")} />
                      <span className="nx-row-title">Groq</span>
                    </span>
                    <span className="nx-meta">
                      {status.hasGroqKey ? "Chave salva · Fast Whisper online (~250ms)" : "Opcional · Fast Whisper online (whisper-large-v3-turbo)"}
                    </span>
                  </div>
                  <div className="nx-key-row">
                    <input
                      type="password"
                      className="nx-input"
                      aria-label="Chave de API Groq"
                      placeholder={status.hasGroqKey ? "••••••••" : "gsk_..."}
                      value={groqInput}
                      onChange={(e) => setGroqInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="nx-btn is-sm"
                      disabled={!groqInput.trim()}
                      onClick={() => void handleSaveGroq()}
                    >
                      Salvar
                    </button>
                  </div>
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title-line">
                      <span className={"nx-dot" + (status.hasOpenaiKey ? " is-ok" : "")} />
                      <span className="nx-row-title">OpenAI API</span>
                    </span>
                    <span className="nx-meta">
                      {status.hasOpenaiKey ? "Chave salva · OpenAI Platform" : "Opcional · chave direta da OpenAI Platform"}
                    </span>
                  </div>
                  <div className="nx-key-row">
                    <input
                      type="password"
                      className="nx-input"
                      aria-label="Chave de API OpenAI"
                      placeholder={status.hasOpenaiKey ? "••••••••" : "sk-..."}
                      value={openaiInput}
                      onChange={(e) => setOpenaiInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="nx-btn is-sm"
                      disabled={!openaiInput.trim()}
                      onClick={() => void handleSaveOpenAi()}
                    >
                      Salvar
                    </button>
                  </div>
                </div>
              </div>

              {authError && <p className="nx-error" role="alert">{authError}</p>}
            </section>

            <section className="nx-section">
              <div className="nx-section-head">
                <span className="nx-section-label">Transcrição</span>
              </div>
              <div className="nx-list">
                <div className="nx-row">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="engine-select">Motor de transcrição</label>
                    <span className="nx-meta">Automático prioriza ChatGPT e faz fallback para Groq se falhar.</span>
                  </div>
                  <select
                    id="engine-select"
                    className="nx-select nx-select-control"
                    value={settings.engine}
                    onChange={(e) => {
                      const nextEngine = e.target.value as EngineOption;
                      if (nextEngine === "offline-fast-whisper" && !offlineModel?.installed) {
                        setOfflineError("");
                        void nexApi
                          .downloadOfflineModel()
                          .then((next) => setOfflineModel(next))
                          .catch((err) => setOfflineError(String(err)));
                        return;
                      }
                      patch({ engine: nextEngine });
                    }}
                  >
                    <option value="auto">Automático (ChatGPT → Groq)</option>
                    <option value="chatgpt-realtime">ChatGPT</option>
                    <option value="groq">Groq (Fast Whisper)</option>
                    <option value="openai">OpenAI</option>
                    <option value="offline-fast-whisper">
                      {offlineModel?.installed ? "Fast Whisper (100% Offline)" : "Fast Whisper (Offline · baixar)"}
                    </option>
                  </select>
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="language-select">Idioma do ditado</label>
                    <span className="nx-meta">Fixar o idioma melhora pontuação e reduz trocas acidentais.</span>
                  </div>
                  <select
                    id="language-select"
                    className="nx-select nx-select-control"
                    value={settings.language}
                    onChange={(e) => patch({ language: e.target.value as "pt" | "en" | "auto" })}
                  >
                    <option value="pt">Português</option>
                    <option value="en">English</option>
                    <option value="auto">Automático</option>
                  </select>
                </div>

                <div className="nx-row-stack" aria-live="polite">
                  <div className="nx-row" style={{ padding: 0 }}>
                    <div className="nx-row-copy">
                      <span className="nx-row-title-line">
                        <span className={"nx-dot" + (offlineModel?.installed ? " is-ok" : "")} />
                        <span className="nx-row-title">Modo 100% offline · Fast Whisper (opcional)</span>
                      </span>
                      <span className="nx-meta">
                        {offlineModel?.downloading
                          ? `Baixando Fast Whisper… ${offlineModel.progress}%${offlineModel.totalBytes > 0 ? ` (${(offlineModel.downloadedBytes / 1048576).toFixed(0)} / ${(offlineModel.totalBytes / 1048576).toFixed(0)} MB)` : ""}`
                          : offlineModel?.installed
                            ? "Modelo baixado e pronto para uso imediato sem reiniciar o app."
                            : `Fora do instalador (~${offlineModel?.approxSizeMb ?? 574} MB). Enquanto não baixar, o app opera normalmente nos modos online.`}
                      </span>
                    </div>
                    <div className="nx-btn-row">
                      {offlineModel?.downloading ? (
                        <button
                          type="button"
                          className="nx-btn is-danger is-sm"
                          onClick={() => void nexApi.cancelOfflineDownload().then(setOfflineModel)}
                        >
                          Cancelar
                        </button>
                      ) : offlineModel?.installed ? (
                        <>
                          {settings.engine !== "offline-fast-whisper" && (
                            <button
                              type="button"
                              className="nx-btn is-primary is-sm"
                              onClick={() => patch({ engine: "offline-fast-whisper" })}
                            >
                              Usar modo offline
                            </button>
                          )}
                          <button
                            type="button"
                            className="nx-btn is-danger is-sm"
                            onClick={() =>
                              void nexApi
                                .removeOfflineModel()
                                .then((next) => {
                                  setOfflineModel(next);
                                  setOfflineError("");
                                })
                                .catch((err) => setOfflineError(String(err)))
                            }
                          >
                            Remover modelo
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="nx-btn is-primary is-sm"
                            onClick={() => {
                              setOfflineError("");
                              void nexApi
                                .downloadOfflineModel()
                                .then(setOfflineModel)
                                .catch((err) => setOfflineError(String(err)));
                            }}
                          >
                            {offlineError ? "Tentar novamente" : "Usar modo offline"}
                          </button>
                          <button
                            type="button"
                            className="nx-btn is-ghost is-sm"
                            onClick={() => void nexApi.openOfflineModelDownloadUrl().catch((err) => setOfflineError(String(err)))}
                          >
                            Baixar manualmente
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {offlineModel?.downloading && (
                    <div className="nx-progress-wrap">
                      <div className="nx-progress-track" role="progressbar" aria-valuenow={offlineModel.progress} aria-valuemin={0} aria-valuemax={100}>
                        <div className="nx-progress-fill" style={{ width: `${offlineModel.progress}%` }} />
                      </div>
                    </div>
                  )}

                  {offlineError && !offlineModel?.downloading && (
                    <div className="nx-row" style={{ padding: 0 }}>
                      <span className="nx-error" role="alert">{offlineError}</span>
                      <button
                        type="button"
                        className="nx-btn is-ghost is-sm"
                        onClick={() => setOfflineError("")}
                      >
                        Dispensar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>

            <section className="nx-section">
              <div className="nx-section-head">
                <span className="nx-section-label">Revisão de texto (opcional)</span>
              </div>
              <div className="nx-list">
                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title">Revisar automaticamente</span>
                    <span className="nx-meta">Corrige pontuação e clareza antes de colar no campo em foco.</span>
                  </div>
                  <Switch
                    checked={settings.smartFormatEnabled}
                    onChange={(v) => {
                      if (v && !settings.polishModel) {
                        setPolishError("Conecte o plano e selecione um modelo primeiro.");
                        return;
                      }
                      setPolishError("");
                      patch({ smartFormatEnabled: v });
                    }}
                    label="Revisar automaticamente"
                  />
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title-line">
                      <span className={"nx-dot" + (polishModels.length > 0 ? " is-ok" : "")} />
                      <span className="nx-row-title">Plano ChatGPT</span>
                    </span>
                    <span className="nx-meta">
                      {polishModels.length > 0
                        ? `${polishModels.length} modelos disponíveis no seu plano`
                        : "Revisa o texto antes de colar usando a franquia do seu plano."}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={"nx-btn is-sm" + (polishModels.length === 0 ? " is-primary" : "")}
                    disabled={polishBusy}
                    onClick={() => {
                      setPolishBusy(true);
                      setPolishError("");
                      void nexApi
                        .connectPolishPlan()
                        .then(async (models) => {
                          setPolishModels(models);
                          const selected =
                            models.find((m) => m.slug === settings.polishModel) ??
                            models.find((m) => m.slug === "gpt-5.6-luna") ??
                            models[0];
                          if (selected) setSettings(await nexApi.updateSettings({ polishModel: selected.slug }));
                          else setPolishError("Nenhum modelo disponível nesta conta.");
                        })
                        .catch((err) => setPolishError(String(err)))
                        .finally(() => setPolishBusy(false));
                    }}
                  >
                    {polishBusy ? "Conectando…" : polishModels.length ? "Reconectar" : "Conectar ChatGPT"}
                  </button>
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="polish-model-select">Modelo de revisão</label>
                    <span className="nx-meta">Escolha o modelo do seu plano ChatGPT para revisar o ditado.</span>
                  </div>
                  <select
                    id="polish-model-select"
                    className="nx-select nx-select-control"
                    value={settings.polishModel}
                    onChange={(e) => patch({ polishModel: e.target.value })}
                    disabled={!polishModels.length}
                  >
                    {!polishModels.length && <option value={settings.polishModel}>Conecte o ChatGPT</option>}
                    {polishModels.map((m) => (
                      <option key={m.slug} value={m.slug}>
                        {m.name}{m.slug === "gpt-5.6-luna" ? " · sugerido para testar" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="polish-effort-select">Esforço de raciocínio</label>
                    <span className="nx-meta">Mais esforço pode aumentar a espera; depende do modelo escolhido.</span>
                  </div>
                  <select
                    id="polish-effort-select"
                    className="nx-select nx-select-control"
                    value={settings.polishEffort}
                    onChange={(e) => patch({ polishEffort: e.target.value })}
                  >
                    <option value="none">Nenhum</option>
                    <option value="low">Baixo</option>
                    <option value="medium">Médio</option>
                    <option value="high">Alto</option>
                  </select>
                </div>

                <div className="nx-row-stack">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="polish-instruction">Instrução geral</label>
                    <span className="nx-meta">Como o texto deve ser escrito. O ditado é enviado separadamente.</span>
                  </div>
                  <textarea
                    id="polish-instruction"
                    className="nx-input"
                    style={{ width: "100%", minHeight: 84 }}
                    defaultValue={settings.polishInstruction}
                    onBlur={(e) => patch({ polishInstruction: e.target.value })}
                    placeholder="Ex.: preserve meu tom informal e corrija a pontuação."
                  />
                </div>
              </div>

              {polishError && <p className="nx-error" role="alert">{polishError}</p>}
            </section>

            <section className="nx-section">
              <div className="nx-section-head">
                <span className="nx-section-label">Estilos de escrita</span>
              </div>
              <div className="nx-list">
                <div className="nx-row">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="writing-profile-select">Estilo ativo</label>
                    <span className="nx-meta">Quando selecionado, substitui a instrução geral de revisão.</span>
                  </div>
                  <select
                    id="writing-profile-select"
                    className="nx-select nx-select-control"
                    value={settings.selectedWritingProfile}
                    onChange={(e) => patch({ selectedWritingProfile: e.target.value })}
                  >
                    <option value="">Instrução geral</option>
                    {settings.writingProfiles.map((p) => (
                      <option key={p.name} value={p.name}>{p.name}</option>
                    ))}
                  </select>
                </div>

                <div className="nx-row">
                  <div className="nx-row-copy">
                    <span className="nx-row-title">Escolher estilo pelo aplicativo</span>
                    <span className="nx-meta">No Windows, usa o nome do aplicativo em foco ao terminar o ditado.</span>
                  </div>
                  <Switch
                    checked={settings.autoWritingProfile}
                    onChange={(v) => patch({ autoWritingProfile: v })}
                    label="Escolher estilo pelo aplicativo"
                  />
                </div>

                <div className="nx-row-stack">
                  <div className="nx-row-copy">
                    <span className="nx-row-title">{editingProfile ? `Editando “${editingProfile}”` : "Novo estilo de escrita"}</span>
                    <span className="nx-meta">Associe um nome e, se quiser, o executável do app (ex.: chrome.exe).</span>
                  </div>
                  <div className="nx-form-grid-2">
                    <input
                      className="nx-input"
                      aria-label="Nome do estilo"
                      placeholder="Nome do estilo (ex.: E-mail)"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                    />
                    <input
                      className="nx-input"
                      aria-label="Aplicativo do estilo"
                      placeholder="Aplicativo (ex.: chrome.exe)"
                      value={profileApp}
                      onChange={(e) => setProfileApp(e.target.value)}
                    />
                  </div>
                  <textarea
                    className="nx-input"
                    style={{ width: "100%", minHeight: 74 }}
                    aria-label="Instrução do estilo"
                    placeholder="Como escrever neste contexto"
                    value={profileInstruction}
                    onChange={(e) => setProfileInstruction(e.target.value)}
                  />
                  <div className="nx-btn-row">
                    <button
                      type="button"
                      className="nx-btn is-primary is-sm"
                      disabled={!profileName.trim() || !profileInstruction.trim()}
                      onClick={() => {
                        const name = profileName.trim();
                        if (
                          settings.writingProfiles.some(
                            (p) => p.name !== editingProfile && p.name.toLowerCase() === name.toLowerCase()
                          )
                        ) {
                          setPolishError("Já existe um estilo com esse nome.");
                          return;
                        }
                        setPolishError("");
                        patch({
                          writingProfiles: [
                            ...settings.writingProfiles.filter((p) => p.name !== editingProfile),
                            { name, app: profileApp.trim(), instruction: profileInstruction.trim() },
                          ],
                          selectedWritingProfile: name,
                        });
                        setProfileName("");
                        setProfileApp("");
                        setProfileInstruction("");
                        setEditingProfile(null);
                      }}
                    >
                      {editingProfile ? "Salvar estilo" : "Criar estilo"}
                    </button>
                    {settings.selectedWritingProfile && (
                      <button
                        type="button"
                        className="nx-btn is-sm"
                        onClick={() => {
                          const profile = settings.writingProfiles.find(
                            (p) => p.name === settings.selectedWritingProfile
                          );
                          if (profile) {
                            setEditingProfile(profile.name);
                            setProfileName(profile.name);
                            setProfileApp(profile.app);
                            setProfileInstruction(profile.instruction);
                          }
                        }}
                      >
                        Editar selecionado
                      </button>
                    )}
                    {editingProfile && (
                      <button
                        type="button"
                        className="nx-btn is-ghost is-sm"
                        onClick={() => {
                          setEditingProfile(null);
                          setProfileName("");
                          setProfileApp("");
                          setProfileInstruction("");
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                    {settings.selectedWritingProfile && (
                      <button
                        type="button"
                        className="nx-btn is-danger is-sm"
                        onClick={() =>
                          patch({
                            writingProfiles: settings.writingProfiles.filter(
                              (p) => p.name !== settings.selectedWritingProfile
                            ),
                            selectedWritingProfile: "",
                          })
                        }
                      >
                        Remover selecionado
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="nx-section">
              <div className="nx-section-head">
                <span className="nx-section-label">Métricas e benchmark</span>
              </div>
              <div className="nx-list">
                <div className="nx-row-stack">
                  <div className="nx-row-copy">
                    <span className="nx-row-title">Tempo de revisão</span>
                    <span className="nx-meta">Tempo total por revisão concluída, medido neste dispositivo.</span>
                  </div>
                  {(latencyBreakdown || polishModels.some((m) =>
                    polishTimes.some((t) => t.model === m.slug && t.effort === settings.polishEffort)
                  )) ? (
                    <div className="nx-metric-list">
                      {latencyBreakdown && (
                        <div className="nx-metric-line">
                          <span>Último ditado</span>
                          <span className="nx-mono">
                            transcrição {(latencyBreakdown.transcriptionMs / 1000).toFixed(1)}s
                            {latencyBreakdown.reviewMs !== null
                              ? ` · revisão ${(latencyBreakdown.reviewMs / 1000).toFixed(1)}s`
                              : " · revisão desativada"}
                          </span>
                        </div>
                      )}
                      {polishModels.map((m) => {
                        const samples = polishTimes.filter(
                          (t) => t.model === m.slug && t.effort === settings.polishEffort
                        );
                        if (!samples.length) return null;
                        const average = samples.reduce((total, t) => total + t.ms, 0) / samples.length;
                        return (
                          <div className="nx-metric-line" key={m.slug}>
                            <span>{m.name}</span>
                            <span className="nx-mono">
                              {(average / 1000).toFixed(1)}s média · {samples.length}{" "}
                              {samples.length === 1 ? "ditado" : "ditados"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <span className="nx-meta">Nenhum ditado revisado ainda com a configuração atual.</span>
                  )}
                </div>

                <div className="nx-row-stack">
                  <div className="nx-row-copy">
                    <label className="nx-row-title" htmlFor="benchmark-text">Testar modelo com o mesmo texto</label>
                    <span className="nx-meta">Usa o modelo e o esforço selecionados e consome a franquia do plano.</span>
                  </div>
                  <textarea
                    id="benchmark-text"
                    className="nx-input"
                    style={{ width: "100%", minHeight: 84 }}
                    value={benchmarkText}
                    onChange={(e) => {
                      setBenchmarkText(e.target.value);
                      setBenchmarkResults([]);
                    }}
                    placeholder="Cole ou digite uma frase para testar."
                  />
                  <div className="nx-btn-row">
                    <button
                      type="button"
                      className="nx-btn is-primary is-sm"
                      disabled={benchmarkBusy || !benchmarkText.trim() || !settings.polishModel}
                      onClick={() => {
                        setBenchmarkBusy(true);
                        setPolishError("");
                        void nexApi
                          .testPolish(benchmarkText)
                          .then((result) => setBenchmarkResults((previous) => [result, ...previous].slice(0, 10)))
                          .catch((err) => setPolishError(String(err)))
                          .finally(() => setBenchmarkBusy(false));
                      }}
                    >
                      {benchmarkBusy ? "Testando…" : "Testar revisão"}
                    </button>
                    {benchmarkResults.length > 0 && (
                      <button
                        type="button"
                        className="nx-btn is-ghost is-sm"
                        onClick={() => setBenchmarkResults([])}
                      >
                        Limpar resultados
                      </button>
                    )}
                  </div>
                  {benchmarkResults.length > 0 && (
                    <div className="nx-bench-list">
                      {benchmarkResults.map((result, index) => (
                        <div className="nx-bench-item" key={index}>
                          <div className="nx-bench-head">
                            <span>{result.model} · {result.effort}</span>
                            <span className="nx-mono">{(result.ms / 1000).toFixed(1)}s</span>
                          </div>
                          <p className="nx-bench-body">{result.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
