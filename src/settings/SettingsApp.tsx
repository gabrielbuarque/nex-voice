import { useEffect, useRef, useState } from "react";
import type { EngineStatus, MicDevice } from "../../electron/preload";
import type { EngineOption, NexSettings } from "../../electron/store";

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

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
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

function useLiveMicMeter(deviceId: string) {
  const [level, setLevel] = useState(0);
  const [mics, setMics] = useState<MicDevice[]>([]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    let audio: AudioContext | undefined;
    let raf = 0;

    async function load() {
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: deviceId ? { deviceId: { exact: deviceId } } : true,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const devices = await navigator.mediaDevices.enumerateDevices();
        const list = devices
          .filter((d) => d.kind === "audioinput")
          .map((d) => ({ deviceId: d.deviceId, label: d.label || "Microfone" }));
        if (!cancelled) {
          setMics(list);
          window.nexApi.reportMicrophones(list);
        }

        audio = new AudioContext();
        const src = audio.createMediaStreamSource(stream);
        const analyser = audio.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(bins);
          let sum = 0;
          for (let i = 1; i < 24; i++) sum += bins[i];
          setLevel(Math.min(1, sum / (23 * 80)));
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // mic unavailable
      }
    }

    void load();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void audio?.close();
    };
  }, [deviceId]);

  return { level, mics };
}

export function SettingsApp() {
  const [settings, setSettings] = useState<NexSettings | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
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
    void window.nexApi.getSettings().then(setSettings);
    void window.nexApi.getEngineStatus().then(setStatus);
    const offS = window.nexApi.onSettingsChanged(setSettings);
    const offE = window.nexApi.onEngineStatusChanged(setStatus);
    const offD = window.nexApi.onTranscriptDelivered((payload) => {
      setLastTrial({ latencyMs: payload.latencyMs, engine: payload.engine });
    });
    return () => {
      offS();
      offE();
      offD();
    };
  }, []);

  const { level, mics } = useLiveMicMeter(settings?.micDeviceId ?? "");

  if (!settings || !status) {
    return (
      <div className="el-onboard-wrap">
        <p className="el-note">Carregando Nex Voice…</p>
      </div>
    );
  }

  const isMac = status.platform === "darwin";
  const hotkeyLabel = isMac ? settings.hotkey.replace("Alt", "⌥") : settings.hotkey;
  const selectableMics = mics.filter(
    (m) => m.deviceId && m.deviceId !== "default" && m.deviceId !== "communications",
  );
  const litBars = Math.round(level * METER_BARS);

  const patch = (next: Partial<NexSettings>) => {
    void window.nexApi.updateSettings(next).then(setSettings);
  };

  const handleChatGptLogin = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await window.nexApi.loginChatGpt();
      setStatus(await window.nexApi.getEngineStatus());
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Falha ao entrar com ChatGPT");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveGroq = async () => {
    if (!groqInput.trim()) return;
    setStatus(await window.nexApi.saveApiKey("groq", groqInput.trim()));
    setGroqInput("");
  };

  const handleSaveOpenAi = async () => {
    if (!openaiInput.trim()) return;
    setStatus(await window.nexApi.saveApiKey("openai", openaiInput.trim()));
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
      </div>

      <div className="el-mic-list">
        <button
          type="button"
          className={"el-mic-row" + (settings.micDeviceId === "" ? " is-selected" : "")}
          onClick={() => patch({ micDeviceId: "", micLabel: "Padrão do sistema" })}
        >
          <span className="el-mic-name">Padrão do sistema</span>
          {settings.micDeviceId === "" && <span className="el-mic-badge">Em uso</span>}
        </button>

        {selectableMics.map((mic) => (
          <button
            key={mic.deviceId}
            type="button"
            className={"el-mic-row" + (settings.micDeviceId === mic.deviceId ? " is-selected" : "")}
            onClick={() => patch({ micDeviceId: mic.deviceId, micLabel: mic.label })}
          >
            <span className="el-mic-name">{mic.label}</span>
            {settings.micDeviceId === mic.deviceId && <span className="el-mic-badge">Em uso</span>}
          </button>
        ))}
      </div>

      <p className="el-note">
        Se usa fone Bluetooth, prefira o microfone do notebook ou USB para evitar modo ligação. Você também troca em 1 clique direto pela bandeja.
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
                        ? "Chave Groq salva com segurança."
                        : "Gere em console.groq.com/keys (~250ms de latência)."}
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
                  Fale normalmente e veja a barra responder em tempo real.
                </p>
              </div>

              {renderMicSection()}

              {isMac && !status.macAccessibilityGranted && (
                <div className="el-card">
                  <div className="el-row">
                    <div>
                      <div className="el-row-title">Permissão de Acessibilidade (macOS)</div>
                      <div className="el-row-hint">Permite colar o texto ditado nos outros aplicativos.</div>
                    </div>
                    <button
                      type="button"
                      className="el-btn is-sm"
                      onClick={() => void window.nexApi.requestMacAccessibility()}
                    >
                      Autorizar Mac
                    </button>
                  </div>
                </div>
              )}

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
                  Clique no campo abaixo, diga <strong>&ldquo;Oi Nex&rdquo;</strong> ou aperte{" "}
                  <span className="el-kbd">{hotkeyLabel}</span> e fale qualquer frase.
                </p>
              </div>

              <textarea
                ref={sandboxRef}
                className="el-sandbox"
                placeholder='Clique aqui e diga: "Oi Nex, testando minha voz no computador."'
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
                      window.nexApi.closeSettings();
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
                Selecione qual entrada o Nex Voice escuta em segundo plano.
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
                Ajuste como o texto entra nos seus aplicativos e quando o Oi Nex ativa.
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
                  <div className="el-row-title">Escutar &ldquo;Oi Nex&rdquo; mãos livres</div>
                  <div className="el-row-hint">Além do atalho global {hotkeyLabel}.</div>
                </div>
                <Switch
                  checked={settings.wakeWordEnabled}
                  onChange={(v) => patch({ wakeWordEnabled: v })}
                  label="Ativação mãos livres"
                />
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Aceitar só &ldquo;Nex&rdquo;</div>
                  <div className="el-row-hint">Ativa falando apenas &ldquo;Nex&rdquo;.</div>
                </div>
                <Switch
                  checked={settings.allowSoloNex}
                  onChange={(v) => patch({ allowSoloNex: v })}
                  label="Aceitar só Nex"
                />
              </div>

              <div className="el-row">
                <div>
                  <div className="el-row-title">Voice Match</div>
                  <div className="el-row-hint">
                    {settings.voiceProfile
                      ? "Voz calibrada (5/5). Ignora outras pessoas falando perto."
                      : "Treine com 5 frases curtas para reconhecer sua voz."}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {settings.voiceProfile && (
                    <Switch
                      checked={settings.voiceMatchEnabled}
                      onChange={(v) => patch({ voiceMatchEnabled: v })}
                      label="Ativar Voice Match"
                    />
                  )}
                  <button
                    type="button"
                    className="el-btn is-sm"
                    onClick={() => window.nexApi.triggerVoiceCommand("start-training")}
                  >
                    {settings.voiceProfile ? "Refazer" : "Treinar (0/5)"}
                  </button>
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
                Todas as credenciais ficam criptografadas no cofre do sistema operacional.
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
                      void window.nexApi
                        .logoutChatGpt()
                        .then(() => window.nexApi.getEngineStatus().then(setStatus))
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
                    OpenAI API Key {status.hasOpenAiKey ? "(salva)" : "(opcional)"}
                  </div>
                  <div className="el-input-row" style={{ marginTop: 8 }}>
                    <input
                      type="password"
                      className="el-input"
                      placeholder={status.hasOpenAiKey ? "••••••••" : "sk-…"}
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
