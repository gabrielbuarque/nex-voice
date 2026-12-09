import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { JarvisCore, type VoicePhase } from "../lib/jarvis-core";
import {
  nexApi,
  type EngineOption,
  type EngineStatus,
  type MicInfo,
  type NexSettings,
  type TrainingEvent,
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
] as const;

const ENGINE_NAMES: Record<string, string> = {
  "chatgpt-realtime": "ChatGPT Realtime",
  groq: "Groq Whisper Turbo",
  openai: "OpenAI API",
  none: "Não conectado",
};

const METER_BARS = 20;

type TabId = "mic" | "voice" | "engines" | "dictionary" | "writing";

function NavIcon({ kind }: { kind: TabId }) {
  const paths = {
    writing: <><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4M12 20h8" /></>,
    dictionary: <><path d="M4 5a2 2 0 0 1 2-2h13v17H6a2 2 0 0 1-2-2V5ZM4 17a2 2 0 0 1 2-2h13M8 7h7M8 10h7" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" /></>,
    voice: <><path d="M3 10v4M7 7v10M12 4v16M17 7v10M21 10v4" /></>,
    engines: <><rect x="4" y="5" width="16" height="14" rx="3" /><path d="M8 9h8M8 13h5M8 16h3" /></>,
  };
  return <svg className="el-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>;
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
      className={"el-switch" + (checked ? " is-on" : "")}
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
    <span className="el-mark">
      <JarvisCore phase={phase} binsRef={binsRef} levelRef={levelRef} size={26} />
      Nex Voice
    </span>
  );
}

export function SettingsApp() {
  const [settings, setSettings] = useState<NexSettings | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [mics, setMics] = useState<MicInfo[]>([]);
  const [level, setLevel] = useState(0);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("standby");
  const levelRef = useRef(0);
  const binsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(32));
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [tab, setTab] = useState<TabId>("mic");
  const [writingStyle, setWritingStyle] = useState("");
  const [writingError, setWritingError] = useState("");
  const [writingSaved, setWritingSaved] = useState(false);
  const [writingBusy, setWritingBusy] = useState(false);
  const [dictFrom, setDictFrom] = useState("");
  const [dictTo, setDictTo] = useState("");
  const [dictError, setDictError] = useState("");
  const [dictBusy, setDictBusy] = useState(false);
  const [training, setTraining] = useState<TrainingEvent | null>(null);
  const [groqInput, setGroqInput] = useState("");
  const [openaiInput, setOpenaiInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [micError, setMicError] = useState("");
  const [sandboxText, setSandboxText] = useState("");
  const [lastTrial, setLastTrial] = useState<{ latencyMs: number; engine: string } | null>(null);
  const sandboxRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void nexApi.getSettings().then(setSettings);
    void nexApi.getEngineStatus().then(setStatus);
    void nexApi.getMicrophones().then(setMics);

    const onFocus = () => {
      void nexApi.getMicrophones().then(setMics);
    };
    window.addEventListener("focus", onFocus);

    const unsubs = [
      nexApi.onSettingsChanged(setSettings),
      nexApi.onEngineStatusChanged(setStatus),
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
      nexApi.onDelivered((payload) => {
        setLastTrial({ latencyMs: payload.latencyMs, engine: payload.engine });
      }),
    ];
    return () => {
      window.removeEventListener("focus", onFocus);
      for (const p of unsubs) void p.then((fn) => fn());
    };
  }, []);

  if (!settings || !status) {
    return (
      <div className="el-onboard-wrap">
        <p className="el-note">Carregando Nex Voice…</p>
      </div>
    );
  }

  const isMac = status.platform === "macos";
  const hotkeyLabel = isMac ? settings.hotkey.replace("Alt", "⌥") : settings.hotkey;
  const litBars = Math.round(level * METER_BARS);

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

  const renderMicSection = () => (
    <>
      <div className="el-meter">
        <span className="el-meter-label">Entrada ao vivo</span>
        <div className="el-meter-bars" aria-hidden="true">
          {Array.from({ length: METER_BARS }, (_, i) => (
            <span key={i} className={"el-meter-bar" + (i < litBars ? " is-lit" : "")} />
          ))}
        </div>
        <button type="button" className="el-link-btn" onClick={refreshMics}>
          Atualizar
        </button>
      </div>

      <div className="el-mic-list">
        <button
          type="button"
          className={"el-mic-row" + (settings.micName === "" ? " is-selected" : "")}
          onClick={() => patch({ micName: "" })}
        >
          <span className="el-mic-name">Padrão do sistema</span>
          {settings.micName === "" && <span className="el-mic-badge">Em uso</span>}
        </button>

        {mics.map((mic) => (
          <button
            key={mic.name}
            type="button"
            className={"el-mic-row" + (settings.micName === mic.name ? " is-selected" : "")}
            onClick={() => patch({ micName: mic.name })}
          >
            <span className="el-mic-name">{mic.name}</span>
            {settings.micName === mic.name && <span className="el-mic-badge">Em uso</span>}
          </button>
        ))}
      </div>

      {micError && <p className="el-error">{micError}</p>}

      <p className="el-note">
        A lista atualiza sozinha ao conectar um fone. Se o microfone Bluetooth não aparecer, verifique no Som do Windows se o perfil Hands-Free do fone está conectado/habilitado.
      </p>
    </>
  );

  // =========================================================================
  // 4-Step ElevenLabs Editorial Onboarding
  // =========================================================================
  if (!settings.onboardingDone) {
    const hasEngine = status.activeEngine !== "none";
    const voiceTrained = settings.wakeProfileSamples > 0;
    const isTraining = Boolean(training?.active);

    return (
      <div className="el-onboard-wrap">
        <div className="el-onboard-card">
          <div className="el-onboard-aurora" aria-hidden="true"><div className="el-aurora-core"><JarvisCore phase={isTraining ? "listening" : voicePhase} binsRef={binsRef} levelRef={levelRef} size={64} /></div></div>
          <div className="el-onboard-top">
            <BrandMark
              phase={isTraining ? "listening" : voicePhase}
              binsRef={binsRef}
              levelRef={levelRef}
            />
            <div className="el-step-dots" aria-label={`Passo ${step + 1} de 4`}>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={
                    "el-step-dot" + (i === step ? " is-active" : i < step ? " is-done" : "")
                  }
                />
              ))}
            </div>
          </div>

          {step === 0 && (
            <>
              <div>
                <h1 className="el-display">Sua voz, em qualquer app.</h1>
                <p className="el-lead">
                  Escolha como deseja transcrever sua voz para começar. Você pode alterar isso depois.
                </p>
              </div>

              <div className="el-card">
                <div className="el-row">
                  <div>
                    <div className="el-row-title">ChatGPT Realtime</div>
                    <div className="el-row-hint">
                      {status.chatgpt.connected
                        ? status.chatgpt.source === "codex-cli"
                          ? "Detectado automaticamente via login do Codex."
                          : "Conectado à sua conta ChatGPT."
                        : "Conecte sua conta pelo navegador."}
                    </div>
                  </div>
                  {status.chatgpt.connected ? (
                    <span className="el-pill-ok">
                      <span className="el-dot is-ok" />
                      Conectado
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="el-btn is-primary is-sm"
                      disabled={authBusy}
                      onClick={() => void handleChatGptLogin()}
                    >
                      {authBusy ? "Aguardando…" : "Entrar com ChatGPT"}
                    </button>
                  )}
                </div>

                {authError && <p className="el-error">{authError}</p>}

                <div className="el-row">
                  <div style={{ flex: 1 }}>
                    <div className="el-row-title">Groq Whisper Turbo</div>
                    <div className="el-row-hint">
                      {status.hasGroqKey
                        ? "Chave Groq salva no cofre do sistema."
                        : "Use uma chave da Groq para conectar."}
                    </div>
                    {!status.hasGroqKey && (
                      <div className="el-input-row" style={{ marginTop: 10 }}>
                        <input
                          type="password"
                          className="el-input"
                          placeholder="gsk_…"
                          value={groqInput}
                          onChange={(e) => setGroqInput(e.target.value)}
                        />
                        <button type="button" className="el-btn is-sm" onClick={() => void handleSaveGroq()}>
                          Salvar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="el-footer">
                <span className="el-note">
                  Motor ativo: <strong>{ENGINE_NAMES[status.activeEngine]}</strong>
                </span>
                <button
                  type="button"
                  className="el-btn is-primary"
                  disabled={!hasEngine}
                  onClick={() => setStep(1)}
                >
                  Continuar →
                </button>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div>
                <h1 className="el-display">Escolha seu microfone.</h1>
                <p className="el-lead">
                  Fale normalmente e confirme a barra reagindo em tempo real.
                </p>
              </div>

              {renderMicSection()}

              <div className="el-footer">
                <button type="button" className="el-btn" onClick={() => setStep(0)}>
                  ← Voltar
                </button>
                <button
                  type="button"
                  className="el-btn is-primary"
                  onClick={() => setStep(2)}
                >
                  Ensinar “Oi Nex” →
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <h1 className="el-display">Ensine sua voz ao Nex.</h1>
                <p className="el-lead">
                  Fale “Oi Nex” 5 vezes para ativar o modo mãos livres com Voice Match local. O app usa amostras da sua voz para reconhecer o comando.
                </p>
              </div>

              <div className="el-card">
                <div className="el-row">
                  <div>
                    <div className="el-row-title">
                      {isTraining
                        ? `Gravando amostra ${Math.min((training?.step ?? 0) + 1, training?.total ?? 5)} de ${training?.total ?? 5}`
                        : voiceTrained
                          ? `Voz calibrada (${settings.wakeProfileSamples}/5 amostras)`
                          : "Treino rápido de 10 segundos"}
                    </div>
                    <div className="el-row-hint">
                      {isTraining
                        ? training?.hint || 'Fale "Oi Nex" olhando para o card na base da tela.'
                        : voiceTrained
                          ? 'Tudo pronto! Diga "Oi Nex" em qualquer aplicativo para ditar sem tocar no teclado.'
                          : "100% offline em Rust. Nenhuma gravação sai do seu computador."}
                    </div>
                  </div>
                  {isTraining ? (
                    <button
                      type="button"
                      className="el-btn is-sm"
                      onClick={() => void nexApi.cancelWakeTraining()}
                    >
                      Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={voiceTrained ? "el-btn is-sm" : "el-btn is-primary is-sm"}
                      onClick={() => void nexApi.startWakeTraining()}
                    >
                      {voiceTrained ? "Refazer (5x)" : "Treinar minha voz (5x)"}
                    </button>
                  )}
                </div>

                {(isTraining || voiceTrained) && (
                  <div className="el-meter">
                    <span className="el-meter-label">
                      {isTraining ? "Ouvindo…" : "Microfone ativo"}
                    </span>
                    <div className="el-meter-bars" aria-hidden="true">
                      {Array.from({ length: METER_BARS }, (_, i) => (
                        <span key={i} className={"el-meter-bar" + (i < litBars ? " is-lit" : "")} />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="el-footer">
                <button
                  type="button"
                  className="el-btn"
                  onClick={() => {
                    if (isTraining) void nexApi.cancelWakeTraining();
                    setStep(1);
                  }}
                >
                  ← Microfone
                </button>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {!voiceTrained && (
                    <button
                      type="button"
                      className="el-link-btn"
                      onClick={() => {
                        if (isTraining) void nexApi.cancelWakeTraining();
                        setStep(3);
                        setTimeout(() => sandboxRef.current?.focus(), 60);
                      }}
                    >
                      Pular por enquanto
                    </button>
                  )}
                  <button
                    type="button"
                    className="el-btn is-primary"
                    disabled={isTraining}
                    onClick={() => {
                      setStep(3);
                      setTimeout(() => sandboxRef.current?.focus(), 60);
                    }}
                  >
                    Testar ao vivo →
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div>
                <h1 className="el-display">Experimente agora.</h1>
                <p className="el-lead">
                  {voiceTrained ? (
                    <>
                      Clique no campo abaixo, diga <strong>“Oi Nex”</strong> (ou aperte{" "}
                      <span className="el-kbd">{hotkeyLabel}</span>) e fale qualquer frase.
                    </>
                  ) : (
                    <>
                      Clique no campo abaixo, aperte <span className="el-kbd">{hotkeyLabel}</span> (ou clique na pílula na base da tela) e fale qualquer frase.
                    </>
                  )}
                </p>
              </div>

              <textarea
                ref={sandboxRef}
                className="el-sandbox"
                placeholder={
                  voiceTrained
                    ? `Clique aqui, diga "Oi Nex" ou aperte ${hotkeyLabel} e fale algo agora…`
                    : `Clique aqui, aperte ${hotkeyLabel} e fale algo agora…`
                }
                value={sandboxText}
                onChange={(e) => setSandboxText(e.target.value)}
              />

              <div className="el-footer">
                <button type="button" className="el-btn" onClick={() => setStep(2)}>
                  ← Voz
                </button>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {lastTrial && (
                    <span className="el-pill-ok">
                      <span className="el-dot is-ok" />
                      {lastTrial.latencyMs}ms
                    </span>
                  )}
                  <button
                    type="button"
                    className="el-btn is-primary"
                    onClick={() => {
                      patch({ onboardingDone: true });
                      void nexApi.hideSettings();
                    }}
                  >
                    Começar a usar
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // Two-Column ElevenLabs Studio Hub
  // =========================================================================
  return (
    <div className="el-hub">
      <aside className="el-sidebar">
        <div>
          <BrandMark
            phase={training?.active ? "listening" : voicePhase}
            binsRef={binsRef}
            levelRef={levelRef}
          />
          <nav className="el-nav" aria-label="Navegação">
            <button
              type="button"
              className={"el-nav-btn" + (tab === "mic" ? " is-active" : "")}
              onClick={() => setTab("mic")}
            >
              <NavIcon kind="mic" /> Microfone
            </button>
            <button
              type="button"
              className={"el-nav-btn" + (tab === "voice" ? " is-active" : "")}
              onClick={() => setTab("voice")}
            >
              <NavIcon kind="voice" /> Fluxo de voz
            </button>
            <button type="button" className={"el-nav-btn" + (tab === "writing" ? " is-active" : "")} onClick={() => { setWritingStyle(settings.writingStyle); setWritingError(""); setWritingSaved(false); setTab("writing"); }}>
              <NavIcon kind="writing" /> Escrita inteligente
            </button>
            <button type="button" className={"el-nav-btn" + (tab === "dictionary" ? " is-active" : "")} onClick={() => setTab("dictionary")}>
              <NavIcon kind="dictionary" /> Dicionário
            </button>
            <button
              type="button"
              className={"el-nav-btn" + (tab === "engines" ? " is-active" : "")}
              onClick={() => setTab("engines")}
            >
              <NavIcon kind="engines" /> Motores e conta
            </button>
          </nav>
        </div>

        <div className="el-sidebar-foot">
          <div className="el-status-chip">
            <span className={"el-dot" + (status.activeEngine !== "none" ? " is-ok" : "")} />
            <span>{ENGINE_NAMES[status.activeEngine]}</span>
          </div>
          <div className="el-status-chip">
            <span
              className={
                "el-dot" +
                (settings.wakeWordEnabled && settings.wakeProfileSamples > 0 ? " is-voice" : "")
              }
            />
            <span>
              {settings.wakeWordEnabled && settings.wakeProfileSamples > 0
                ? '“Oi Nex” mãos livres'
                : "Mãos livres (não treinado)"}
            </span>
          </div>
          <div className="el-status-chip">
            <span className="el-kbd">{hotkeyLabel}</span>
            <span>Falar agora</span>
          </div>
          <button
            type="button"
            className="el-link-btn"
            onClick={() => {
              setStep(0);
              patch({ onboardingDone: false });
            }}
          >
            Refazer onboarding →
          </button>
        </div>
      </aside>

      <main className="el-main">
        {tab === "mic" && (
          <>
            <div>
              <h1 className="el-page-title">Microfone</h1>
              <p className="el-page-sub">
                Escolha o microfone e acompanhe o nível de entrada.
              </p>
            </div>
            <div className="el-card">{renderMicSection()}</div>
          </>
        )}

        {tab === "voice" && (
          <>
            <div>
              <h1 className="el-page-title">Fluxo de voz</h1>
              <p className="el-page-sub">
                Configure o comando mãos livres “Oi Nex”, Voice Match local e o envio nos aplicativos.
              </p>
            </div>

            <div className="el-card">
              <div className="el-row">
                <div>
                  <div className="el-row-title">Escutar “Oi Nex” (mãos livres)</div>
                  <div className="el-row-hint">
                    {settings.wakeProfileSamples > 0
                      ? "Ativa a escuta automaticamente quando você fala “Oi Nex”."
                      : "Treine 5 amostras para ativar o comando de voz."}
                  </div>
                </div>
                <Switch
                  checked={settings.wakeWordEnabled && settings.wakeProfileSamples > 0}
                  onChange={(v) => {
                    if (v && settings.wakeProfileSamples === 0) {
                      void nexApi.startWakeTraining();
                    } else {
                      patch({ wakeWordEnabled: v });
                    }
                  }}
                  label="Escutar Oi Nex mãos livres"
                />
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Voice Match (só minha voz)</div>
                  <div className="el-row-hint">
                    Compara seu timbre vocal para evitar ativações por reuniões ou vídeos.
                  </div>
                </div>
                <Switch
                  checked={settings.voiceMatchEnabled}
                  onChange={(v) => patch({ voiceMatchEnabled: v })}
                  label="Voice Match"
                />
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Sensibilidade do “Oi Nex”</div>
                  <div className="el-row-hint">Alta responde mais fácil; baixa reduz falsos positivos.</div>
                </div>
                <div className="el-seg">
                  {SENSITIVITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={
                        "el-seg-btn" + (settings.wakeSensitivity === opt.value ? " is-selected" : "")
                      }
                      onClick={() => patch({ wakeSensitivity: opt.value })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">
                    Perfil vocal ({settings.wakeProfileSamples}/5 amostras)
                  </div>
                  <div className="el-row-hint">
                    {training?.active
                      ? `Gravando ${Math.min(training.step + 1, training.total)}/${training.total} · ${training.hint}`
                      : settings.wakeProfileSamples > 0
                        ? "Calibrado localmente no seu computador."
                        : "Grave 5 repetições curtas de “Oi Nex” no seu microfone atual."}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {settings.wakeProfileSamples > 0 && !training?.active && (
                    <button
                      type="button"
                      className="el-link-btn"
                      onClick={() => void nexApi.clearWakeProfile().then(setSettings)}
                    >
                      Limpar
                    </button>
                  )}
                  {training?.active ? (
                    <button
                      type="button"
                      className="el-btn is-sm"
                      onClick={() => void nexApi.cancelWakeTraining()}
                    >
                      Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={
                        settings.wakeProfileSamples > 0
                          ? "el-btn is-sm"
                          : "el-btn is-primary is-sm"
                      }
                      onClick={() => void nexApi.startWakeTraining()}
                    >
                      {settings.wakeProfileSamples > 0 ? "Refazer treino (5x)" : "Treinar minha voz (5x)"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="el-card">
              <div className="el-row">
                <div>
                  <div className="el-row-title">Ao terminar de falar</div>
                  <div className="el-row-hint">Só colar para documentos ou colar + Enter para chats.</div>
                </div>
                <div className="el-seg">
                  <button
                    type="button"
                    className={"el-seg-btn" + (settings.pasteMode === "paste" ? " is-selected" : "")}
                    onClick={() => patch({ pasteMode: "paste" })}
                  >
                    Só colar
                  </button>
                  <button
                    type="button"
                    className={"el-seg-btn" + (settings.pasteMode === "paste-enter" ? " is-selected" : "")}
                    onClick={() => patch({ pasteMode: "paste-enter" })}
                  >
                    Colar + Enter
                  </button>
                </div>
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Silêncio para finalizar</div>
                  <div className="el-row-hint">A barrinha discreta só aparece após 0,6s.</div>
                </div>
                <div className="el-seg">
                  {DELAY_PRESETS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={"el-seg-btn" + (settings.silenceDelayMs === opt.value ? " is-selected" : "")}
                      onClick={() => patch({ silenceDelayMs: opt.value })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Pílula visível em standby</div>
                  <div className="el-row-hint">Mantém a pílula discreta na base da tela.</div>
                </div>
                <Switch
                  checked={settings.showStandbyPill}
                  onChange={(v) => patch({ showStandbyPill: v })}
                  label="Pílula em standby"
                />
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Sons sutis de confirmação</div>
                </div>
                <Switch
                  checked={settings.sounds}
                  onChange={(v) => patch({ sounds: v })}
                  label="Sons de confirmação"
                />
              </div>
            </div>
          </>
        )}

        {tab === "writing" && (
          <>
            <div><h1 className="el-page-title">Escrita inteligente</h1>
              <p className="el-page-sub">Transforme sua fala em texto pronto para enviar, mantendo seu jeito de escrever.</p></div>
            <div className="el-card">
              <div className="el-row"><div>
                <div className="el-row-title">Revisar e formatar ditados</div>
                <div className="el-row-hint">Corrige pontuação e gramática, remove hesitações e organiza listas quando fizer sentido.</div>
              </div><Switch checked={settings.smartFormatEnabled} label="Revisar e formatar ditados" onChange={(v) => {
                setWritingError("");
                void nexApi.updateSettings({ smartFormatEnabled: v }).then(setSettings).catch((err) => setWritingError(String(err)));
              }} /></div>
              <p className="el-note">A revisão envia cada transcrição e seus exemplos para {status.hasGroqKey ? "Groq" : status.hasOpenaiKey ? "OpenAI" : "Groq ou OpenAI"} e pode gerar custo. {(!status.hasGroqKey && !status.hasOpenaiKey) ? "Configure uma chave em Motores e conta. " : ""}Se a revisão falhar, o texto original será usado.</p>
            </div>
            <form className="el-card el-writing-form" onSubmit={(e) => {
              e.preventDefault(); setWritingError(""); setWritingSaved(false); setWritingBusy(true);
              void nexApi.updateSettings({ writingStyle }).then((next) => { setSettings(next); setWritingSaved(true); }).catch((err) => setWritingError(String(err))).finally(() => setWritingBusy(false));
            }}>
              <label htmlFor="writing-style" className="el-row-title">Seu jeito de escrever</label>
              <p className="el-note">Cole exemplos de mensagens que você escreveu ou descreva suas preferências. Por exemplo: como você manda uma mensagem para a equipe, explica uma ideia e organiza uma lista. Você pode ditar e editar o texto aqui.</p>
              <textarea id="writing-style" className="el-sandbox el-writing-input" maxLength={6000} value={writingStyle} onChange={(e) => { setWritingStyle(e.target.value); setWritingSaved(false); }} placeholder="Ex.: Escrevo de forma direta e informal. Prefiro listas curtas quando há vários pontos..." />
              <button className="el-btn is-primary" type="submit" disabled={writingBusy}>Salvar exemplos</button>
              {writingSaved && <p className="el-note" role="status">Exemplos salvos neste computador.</p>}
            </form>
            {writingError && <p className="el-error" role="alert">{writingError}</p>}
          </>
        )}

        {tab === "dictionary" && (
          <>
            <div><h1 className="el-page-title">Dicionário</h1>
              <p className="el-page-sub">Ensine ao Nex Voice como corrigir palavras e expressões que ele costuma entender errado. As regras ficam neste computador.</p></div>
            <form className="el-card el-dict-form" onSubmit={(e) => {
              e.preventDefault();
              const from = dictFrom.trim(); const to = dictTo.trim();
              if (!from || !to) { setDictError("Preencha os dois campos."); return; }
              if (settings.dictionary.some((entry) => entry.from.toLocaleLowerCase() === from.toLocaleLowerCase())) { setDictError("Essa correção já existe. Remova a regra anterior para alterá-la."); return; }
              setDictBusy(true); setDictError("");
              void nexApi.updateSettings({ dictionary: [...settings.dictionary, { from, to }] }).then((next) => { setSettings(next); setDictFrom(""); setDictTo(""); }).catch((err) => setDictError(String(err))).finally(() => setDictBusy(false));
            }}>
              <div className="el-dict-fields">
                <label>Quando reconhecer<input className="el-input" value={dictFrom} onChange={(e) => setDictFrom(e.target.value)} placeholder="Ex.: Next" /></label>
                <label>Escrever<input className="el-input" value={dictTo} onChange={(e) => setDictTo(e.target.value)} placeholder="Ex.: Nex" /></label>
              </div>
              <p className="el-note">A correção ignora maiúsculas e minúsculas e respeita palavras completas.</p>
              {dictError && <p className="el-error" role="alert">{dictError}</p>}
              <button className="el-btn is-primary" type="submit" disabled={dictBusy}>Adicionar correção</button>
            </form>
            <div className="el-card">
              <div className="el-row-title">Suas correções ({settings.dictionary.length})</div>
              {settings.dictionary.length === 0 && <p className="el-note">Nenhuma correção adicionada ainda.</p>}
              {settings.dictionary.map((entry, index) => <div className="el-row" key={`${entry.from}-${index}`}>
                <div className="el-dict-rule"><span>{entry.from}</span><span aria-hidden="true">→</span><strong>{entry.to}</strong></div>
                <button type="button" className="el-link-btn" disabled={dictBusy} aria-label={`Remover correção ${entry.from}`} onClick={() => {
                  setDictBusy(true); setDictError("");
                  void nexApi.updateSettings({ dictionary: settings.dictionary.filter((_, i) => i !== index) }).then(setSettings).catch((err) => setDictError(String(err))).finally(() => setDictBusy(false));
                }}>Remover</button>
              </div>)}
            </div>
          </>
        )}

        {tab === "engines" && (
          <>
            <div>
              <h1 className="el-page-title">Motores e Conta</h1>
              <p className="el-page-sub">
                Credenciais salvas exclusivamente no cofre criptografado do sistema operacional (Keychain / Windows Credential Manager).
              </p>
            </div>

            <div className="el-card">
              <div className="el-row">
                <div>
                  <div className="el-row-title">Motor preferido</div>
                </div>
                <select
                  className="el-select"
                  value={settings.engine}
                  onChange={(e) => patch({ engine: e.target.value as EngineOption })}
                >
                  <option value="auto">Automático (ChatGPT → Groq → OpenAI)</option>
                  <option value="chatgpt-realtime">ChatGPT Realtime</option>
                  <option value="groq">Groq Whisper Turbo</option>
                  <option value="openai">OpenAI Platform API</option>
                </select>
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Idioma principal</div>
                </div>
                <select
                  className="el-select"
                  value={settings.language}
                  onChange={(e) => patch({ language: e.target.value as "pt" | "en" | "auto" })}
                >
                  <option value="pt">Português</option>
                  <option value="en">English</option>
                  <option value="auto">Automático</option>
                </select>
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">ChatGPT Realtime</div>
                  <div className="el-row-hint">
                    {status.chatgpt.connected
                      ? status.chatgpt.source === "codex-cli"
                        ? "Ativo via ~/.codex/auth.json"
                        : "Conectado via login ChatGPT"
                      : "Desconectado"}
                  </div>
                </div>
                {status.chatgpt.connected && status.chatgpt.source === "oauth" ? (
                  <button
                    type="button"
                    className="el-btn is-sm"
                    onClick={() =>
                      void nexApi.logoutChatGpt().then(() => nexApi.getEngineStatus().then(setStatus))
                    }
                  >
                    Sair
                  </button>
                ) : !status.chatgpt.connected ? (
                  <button
                    type="button"
                    className="el-btn is-primary is-sm"
                    disabled={authBusy}
                    onClick={() => void handleChatGptLogin()}
                  >
                    {authBusy ? "Conectando…" : "Entrar com ChatGPT"}
                  </button>
                ) : (
                  <span className="el-pill-ok">
                    <span className="el-dot is-ok" />
                    Codex ativo
                  </span>
                )}
              </div>
              {authError && <p className="el-error">{authError}</p>}

              <div className="el-row">
                <div style={{ flex: 1 }}>
                  <div className="el-row-title">Groq API Key {status.hasGroqKey ? "(salva)" : ""}</div>
                  <div className="el-input-row" style={{ marginTop: 8 }}>
                    <input
                      type="password"
                      className="el-input"
                      placeholder={status.hasGroqKey ? "•••••••• (cole para trocar)" : "gsk_…"}
                      value={groqInput}
                      onChange={(e) => setGroqInput(e.target.value)}
                    />
                    <button type="button" className="el-btn is-sm" onClick={() => void handleSaveGroq()}>
                      Salvar
                    </button>
                  </div>
                </div>
              </div>

              <div className="el-row">
                <div style={{ flex: 1 }}>
                  <div className="el-row-title">
                    OpenAI API Key {status.hasOpenaiKey ? "(salva)" : "(opcional)"}
                  </div>
                  <div className="el-input-row" style={{ marginTop: 8 }}>
                    <input
                      type="password"
                      className="el-input"
                      placeholder={status.hasOpenaiKey ? "••••••••" : "sk-…"}
                      value={openaiInput}
                      onChange={(e) => setOpenaiInput(e.target.value)}
                    />
                    <button type="button" className="el-btn is-sm" onClick={() => void handleSaveOpenAi()}>
                      Salvar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
