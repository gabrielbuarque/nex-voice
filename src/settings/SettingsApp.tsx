import { useEffect, useRef, useState } from "react";
import {
  nexApi,
  type EngineOption,
  type EngineStatus,
  type MicInfo,
  type NexSettings,
} from "../lib/tauri-api";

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

type TabId = "mic" | "voice" | "engines";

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

function BrandMark() {
  return (
    <span className="el-mark">
      <span className="el-bars" aria-hidden="true">
        <span />
        <span />
      </span>
      Nex Voice
    </span>
  );
}

export function SettingsApp() {
  const [settings, setSettings] = useState<NexSettings | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [mics, setMics] = useState<MicInfo[]>([]);
  const [level, setLevel] = useState(0);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [tab, setTab] = useState<TabId>("mic");
  const [groqInput, setGroqInput] = useState("");
  const [openaiInput, setOpenaiInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [sandboxText, setSandboxText] = useState("");
  const [lastTrial, setLastTrial] = useState<{ latencyMs: number; engine: string } | null>(null);
  const sandboxRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void nexApi.getSettings().then(setSettings);
    void nexApi.getEngineStatus().then(setStatus);
    void nexApi.getMicrophones().then(setMics);

    const unsubs = [
      nexApi.onSettingsChanged(setSettings),
      nexApi.onEngineStatusChanged(setStatus),
      nexApi.onLevel((p) => setLevel(p.level)),
      nexApi.onDelivered((payload) => {
        setLastTrial({ latencyMs: payload.latencyMs, engine: payload.engine });
      }),
    ];
    return () => {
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
    void nexApi.updateSettings(next).then(setSettings);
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

      <p className="el-note">
        Se usa fone Bluetooth, prefira o microfone do notebook ou USB para manter o som em estéreo. Você também troca em 1 clique direto pela bandeja.
      </p>
    </>
  );

  // =========================================================================
  // 3-Step ElevenLabs Editorial Onboarding
  // =========================================================================
  if (!settings.onboardingDone) {
    const hasEngine = status.activeEngine !== "none";

    return (
      <div className="el-onboard-wrap">
        <div className="el-onboard-card">
          <div className="el-onboard-top">
            <BrandMark />
            <div className="el-step-dots" aria-label={`Passo ${step + 1} de 3`}>
              {[0, 1, 2].map((i) => (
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
                  Conecte sua assinatura do ChatGPT para transcrição em tempo real sem custo extra, ou use uma chave gratuita da Groq.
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
                        : "Login rápido pelo navegador com sua conta Plus/Pro."}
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
                    <div className="el-row-title">Groq Whisper Turbo (alternativa grátis)</div>
                    <div className="el-row-hint">
                      {status.hasGroqKey
                        ? "Chave Groq salva no cofre do sistema."
                        : "Gere grátis em console.groq.com/keys (~250ms)."}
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
                  onClick={() => {
                    setStep(2);
                    setTimeout(() => sandboxRef.current?.focus(), 60);
                  }}
                >
                  Testar ao vivo →
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <h1 className="el-display">Experimente agora.</h1>
                <p className="el-lead">
                  Clique no campo abaixo, aperte <span className="el-kbd">{hotkeyLabel}</span> (ou clique na pílula na base da tela) e fale qualquer frase.
                </p>
              </div>

              <textarea
                ref={sandboxRef}
                className="el-sandbox"
                placeholder={`Clique aqui, aperte ${hotkeyLabel} e fale algo agora…`}
                value={sandboxText}
                onChange={(e) => setSandboxText(e.target.value)}
              />

              <div className="el-footer">
                <button type="button" className="el-btn" onClick={() => setStep(1)}>
                  ← Microfone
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
          <BrandMark />
          <nav className="el-nav" aria-label="Navegação">
            <button
              type="button"
              className={"el-nav-btn" + (tab === "mic" ? " is-active" : "")}
              onClick={() => setTab("mic")}
            >
              Microfone
            </button>
            <button
              type="button"
              className={"el-nav-btn" + (tab === "voice" ? " is-active" : "")}
              onClick={() => setTab("voice")}
            >
              Fluxo de voz
            </button>
            <button
              type="button"
              className={"el-nav-btn" + (tab === "engines" ? " is-active" : "")}
              onClick={() => setTab("engines")}
            >
              Motores e Conta
            </button>
          </nav>
        </div>

        <div className="el-sidebar-foot">
          <div className="el-status-chip">
            <span className={"el-dot" + (status.activeEngine !== "none" ? " is-ok" : "")} />
            <span>{ENGINE_NAMES[status.activeEngine]}</span>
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
                Captura nativa em Rust (`cpal`) com troca instantânea sem reiniciar.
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
                Controle como o texto entra nos seus aplicativos e a pausa para envio.
              </p>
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
