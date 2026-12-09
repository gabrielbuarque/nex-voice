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
        stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId ? { deviceId: { exact: deviceId } } : true,
        });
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
          setLevel(Math.min(1, sum / (23 * 90)));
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
      <div className="nx-shell">
        <p className="nx-sub">Carregando Nex Voice…</p>
      </div>
    );
  }

  const isMac = status.platform === "darwin";
  const hotkeyLabel = isMac ? settings.hotkey.replace("Alt", "⌥") : settings.hotkey;
  const selectableMics = mics.filter(
    (m) => m.deviceId && m.deviceId !== "default" && m.deviceId !== "communications",
  );

  const patch = (next: Partial<NexSettings>) => {
    void window.nexApi.updateSettings(next).then(setSettings);
  };

  const handleChatGptLogin = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await window.nexApi.loginChatGpt();
      const refreshed = await window.nexApi.getEngineStatus();
      setStatus(refreshed);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Falha ao entrar com ChatGPT");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveGroq = async () => {
    if (!groqInput.trim()) return;
    const next = await window.nexApi.saveApiKey("groq", groqInput.trim());
    setStatus(next);
    setGroqInput("");
  };

  const handleSaveOpenAi = async () => {
    if (!openaiInput.trim()) return;
    const next = await window.nexApi.saveApiKey("openai", openaiInput.trim());
    setStatus(next);
    setOpenaiInput("");
  };

  const renderMicPicker = () => (
    <>
      <div className="nx-meter-wrap">
        <span className="nx-meter-label">Nível ao vivo</span>
        <div className="nx-meter-track">
          <div className="nx-meter-fill" style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      </div>

      <div className="nx-mic-list">
        <button
          type="button"
          className={"nx-mic-item" + (settings.micDeviceId === "" ? " is-selected" : "")}
          onClick={() => patch({ micDeviceId: "", micLabel: "Padrão do sistema" })}
        >
          <span className="nx-mic-name">Padrão do sistema</span>
          {settings.micDeviceId === "" && <span className="nx-mic-tag">Ativo</span>}
        </button>

        {selectableMics.map((mic) => (
          <button
            key={mic.deviceId}
            type="button"
            className={"nx-mic-item" + (settings.micDeviceId === mic.deviceId ? " is-selected" : "")}
            onClick={() => patch({ micDeviceId: mic.deviceId, micLabel: mic.label })}
          >
            <span className="nx-mic-name">{mic.label}</span>
            {settings.micDeviceId === mic.deviceId && <span className="nx-mic-tag">Ativo</span>}
          </button>
        ))}
      </div>

      <p className="nx-note">
        Dica: se usa fone Bluetooth, escolha o microfone do notebook ou USB para manter o áudio do fone em estéreo sem modo ligação. Você também pode trocar em 1 clique pelo ícone da bandeja.
      </p>
    </>
  );

  // =========================================================================
  // 3-Step Interactive Real-World Onboarding (Wispr Flow "Aha Moment")
  // =========================================================================
  if (!settings.onboardingDone) {
    const hasEngine = status.activeEngine !== "none";

    return (
      <div className="nx-shell">
        <header className="nx-header">
          <div className="nx-brand">
            <span className="nx-brand-dot" />
            <div>
              <h1 className="nx-title">Bem-vindo ao Nex Voice</h1>
              <p className="nx-sub">Fale em qualquer app no {isMac ? "Mac" : "Windows"} em 1 minuto.</p>
            </div>
          </div>
          <div className="nx-steps" aria-label={`Passo ${step + 1} de 3`}>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={
                  "nx-step-pill" + (i === step ? " is-active" : i < step ? " is-done" : "")
                }
              />
            ))}
          </div>
        </header>

        {step === 0 && (
          <section className="nx-card">
            <div>
              <h2 className="nx-card-title">1. Conecte sua voz</h2>
              <p className="nx-card-desc">
                Use sua própria assinatura do ChatGPT (Realtime em tempo real, sem custo extra) ou uma chave gratuita da Groq (~250ms).
              </p>
            </div>

            <div className="nx-row">
              <div>
                <div className="nx-row-label">ChatGPT Realtime (Recomendado)</div>
                <div className="nx-row-hint">
                  {status.chatgpt.connected
                    ? status.chatgpt.source === "codex-cli"
                      ? "Detectado automaticamente via login do Codex."
                      : "Conectado com sua conta ChatGPT."
                    : "Abre o navegador para login seguro com sua conta Plus/Pro."}
                </div>
              </div>
              {status.chatgpt.connected ? (
                <span className="nx-badge">
                  <span className="nx-status-dot is-ok" />
                  Conectado
                </span>
              ) : (
                <button
                  type="button"
                  className="nx-btn is-primary"
                  disabled={authBusy}
                  onClick={() => void handleChatGptLogin()}
                >
                  {authBusy ? "Aguardando navegador…" : "Entrar com ChatGPT"}
                </button>
              )}
            </div>

            {authError && <p className="nx-error">{authError}</p>}

            <div className="nx-row">
              <div style={{ flex: 1 }}>
                <div className="nx-row-label">Ou Groq Whisper Turbo (grátis)</div>
                <div className="nx-row-hint">
                  {status.hasGroqKey
                    ? "Chave Groq configurada."
                    : "Crie grátis em console.groq.com/keys e cole abaixo."}
                </div>
                {!status.hasGroqKey && (
                  <div className="nx-input-row" style={{ marginTop: 10 }}>
                    <input
                      type="password"
                      className="nx-input"
                      placeholder="gsk_…"
                      value={groqInput}
                      onChange={(e) => setGroqInput(e.target.value)}
                    />
                    <button type="button" className="nx-btn" onClick={() => void handleSaveGroq()}>
                      Salvar
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="nx-footer">
              <span className="nx-note">
                Motor ativo: <strong>{ENGINE_NAMES[status.activeEngine]}</strong>
              </span>
              <button
                type="button"
                className="nx-btn is-primary"
                disabled={!hasEngine}
                onClick={() => setStep(1)}
              >
                Continuar →
              </button>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="nx-card">
            <div>
              <h2 className="nx-card-title">2. Escolha seu microfone</h2>
              <p className="nx-card-desc">
                Fale algo agora e confirme se a barra laranja reage.
              </p>
            </div>

            {renderMicPicker()}

            {isMac && !status.macAccessibilityGranted && (
              <div className="nx-row">
                <div>
                  <div className="nx-row-label">Permissão de Acessibilidade (macOS)</div>
                  <div className="nx-row-hint">Necessária para colar texto automaticamente nos outros apps.</div>
                </div>
                <button
                  type="button"
                  className="nx-btn"
                  onClick={() => void window.nexApi.requestMacAccessibility()}
                >
                  Autorizar Mac
                </button>
              </div>
            )}

            <div className="nx-footer">
              <button type="button" className="nx-btn" onClick={() => setStep(0)}>
                ← Voltar
              </button>
              <button
                type="button"
                className="nx-btn is-primary"
                onClick={() => {
                  setStep(2);
                  setTimeout(() => sandboxRef.current?.focus(), 60);
                }}
              >
                Testar ao vivo →
              </button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="nx-card">
            <div>
              <h2 className="nx-card-title">3. Faça seu primeiro teste real</h2>
              <p className="nx-card-desc">
                Clique na caixa abaixo, diga <strong>&ldquo;Oi Nex&rdquo;</strong> ou aperte{" "}
                <span className="nx-kbd">{hotkeyLabel}</span> e fale uma frase. A pílula na base da tela acende em laranja e cola aqui automaticamente.
              </p>
            </div>

            <textarea
              ref={sandboxRef}
              className="nx-sandbox"
              placeholder='Clique aqui e diga: "Oi Nex, testando minha voz no computador."'
              value={sandboxText}
              onChange={(e) => setSandboxText(e.target.value)}
            />

            <div className="nx-footer">
              <button type="button" className="nx-btn" onClick={() => setStep(1)}>
                ← Microfone
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {lastTrial && (
                  <span className="nx-badge">
                    <span className="nx-status-dot is-ok" />
                    Recebido em {lastTrial.latencyMs}ms
                  </span>
                )}
                <button
                  type="button"
                  className="nx-btn is-primary"
                  onClick={() => {
                    patch({ onboardingDone: true });
                    window.nexApi.closeSettings();
                  }}
                >
                  Começar a usar
                </button>
              </div>
            </div>
          </section>
        )}
      </div>
    );
  }

  // =========================================================================
  // Settings Hub (Post-Onboarding)
  // =========================================================================
  return (
    <div className="nx-shell">
      <header className="nx-header">
        <div className="nx-brand">
          <span className="nx-brand-dot" />
          <div>
            <h1 className="nx-title">Nex Voice</h1>
            <p className="nx-sub">
              Motor ativo: <strong>{ENGINE_NAMES[status.activeEngine]}</strong> · Atalho{" "}
              <span className="nx-kbd">{hotkeyLabel}</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          className="nx-btn is-ghost"
          onClick={() => {
            setStep(0);
            patch({ onboardingDone: false });
          }}
        >
          Refazer onboarding
        </button>
      </header>

      {/* Pinned 1-Click Microphone Picker */}
      <section className="nx-card">
        <div className="nx-card-head">
          <div>
            <h2 className="nx-card-title">Microfone</h2>
            <p className="nx-card-desc">Troque em 1 clique aqui ou pelo ícone da bandeja.</p>
          </div>
        </div>
        {renderMicPicker()}
      </section>

      {/* Dictation Behavior */}
      <section className="nx-card">
        <h2 className="nx-card-title">Fluxo de voz</h2>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Ao terminar de falar</div>
            <div className="nx-row-hint">Escolha entre só colar no campo ou já enviar com Enter.</div>
          </div>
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
          <div>
            <div className="nx-row-label">Silêncio para finalizar</div>
            <div className="nx-row-hint">A barrinha discreta só aparece após 0,6s de pausa.</div>
          </div>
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
          <div>
            <div className="nx-row-label">Ativação mãos livres (&ldquo;Oi Nex&rdquo;)</div>
            <div className="nx-row-hint">Escuta continuamente pelo comando de voz além do atalho {hotkeyLabel}.</div>
          </div>
          <input
            type="checkbox"
            className="nx-toggle"
            checked={settings.wakeWordEnabled}
            onChange={(e) => patch({ wakeWordEnabled: e.target.checked })}
          />
        </div>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Aceitar só &ldquo;Nex&rdquo;</div>
            <div className="nx-row-hint">Ativa falando apenas &ldquo;Nex&rdquo; sem precisar do &ldquo;Oi&rdquo;.</div>
          </div>
          <input
            type="checkbox"
            className="nx-toggle"
            checked={settings.allowSoloNex}
            onChange={(e) => patch({ allowSoloNex: e.target.checked })}
          />
        </div>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Voice Match (treinar minha voz)</div>
            <div className="nx-row-hint">
              {settings.voiceProfile
                ? "Perfil vocal salvo (5/5). Filtra outras pessoas falando perto."
                : "Grave 5 variações curtas de 'Oi Nex' para calibrar sua voz."}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {settings.voiceProfile && (
              <input
                type="checkbox"
                className="nx-toggle"
                checked={settings.voiceMatchEnabled}
                onChange={(e) => patch({ voiceMatchEnabled: e.target.checked })}
                title="Ativar filtro Voice Match"
              />
            )}
            <button
              type="button"
              className="nx-btn"
              onClick={() => window.nexApi.triggerVoiceCommand("start-training")}
            >
              {settings.voiceProfile ? "Refazer treino" : "Treinar (0/5)"}
            </button>
          </div>
        </div>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Pílula visível em standby</div>
            <div className="nx-row-hint">Se desligar, a pílula só aparece quando você começar a falar.</div>
          </div>
          <input
            type="checkbox"
            className="nx-toggle"
            checked={settings.showStandbyPill}
            onChange={(e) => patch({ showStandbyPill: e.target.checked })}
          />
        </div>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Sons sutis de confirmação</div>
          </div>
          <input
            type="checkbox"
            className="nx-toggle"
            checked={settings.sounds}
            onChange={(e) => patch({ sounds: e.target.checked })}
          />
        </div>
      </section>

      {/* Engines & Accounts */}
      <section className="nx-card">
        <h2 className="nx-card-title">Motores e Conta</h2>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Motor preferido</div>
          </div>
          <select
            className="nx-select"
            value={settings.engine}
            onChange={(e) => patch({ engine: e.target.value as EngineOption })}
          >
            <option value="auto">Automático (ChatGPT → Groq → OpenAI)</option>
            <option value="chatgpt-realtime">ChatGPT Realtime (assinatura)</option>
            <option value="groq">Groq Whisper Turbo (~250ms)</option>
            <option value="openai">OpenAI Platform API</option>
          </select>
        </div>

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Idioma principal</div>
          </div>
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

        <div className="nx-row">
          <div>
            <div className="nx-row-label">Conta ChatGPT (Realtime)</div>
            <div className="nx-row-hint">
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
              className="nx-btn"
              onClick={() => void window.nexApi.logoutChatGpt().then(() => window.nexApi.getEngineStatus().then(setStatus))}
            >
              Sair
            </button>
          ) : !status.chatgpt.connected ? (
            <button
              type="button"
              className="nx-btn is-primary"
              disabled={authBusy}
              onClick={() => void handleChatGptLogin()}
            >
              {authBusy ? "Conectando…" : "Entrar com ChatGPT"}
            </button>
          ) : (
            <span className="nx-badge">
              <span className="nx-status-dot is-ok" />
              Codex ativo
            </span>
          )}
        </div>
        {authError && <p className="nx-error">{authError}</p>}

        <div className="nx-row">
          <div style={{ flex: 1 }}>
            <div className="nx-row-label">Groq API Key {status.hasGroqKey ? "(salva)" : ""}</div>
            <div className="nx-input-row" style={{ marginTop: 8 }}>
              <input
                type="password"
                className="nx-input"
                placeholder={status.hasGroqKey ? "•••••••• (cole nova chave para substituir)" : "gsk_…"}
                value={groqInput}
                onChange={(e) => setGroqInput(e.target.value)}
              />
              <button type="button" className="nx-btn" onClick={() => void handleSaveGroq()}>
                Salvar
              </button>
            </div>
          </div>
        </div>

        <div className="nx-row">
          <div style={{ flex: 1 }}>
            <div className="nx-row-label">OpenAI API Key {status.hasOpenAiKey ? "(salva)" : "(opcional)"}</div>
            <div className="nx-input-row" style={{ marginTop: 8 }}>
              <input
                type="password"
                className="nx-input"
                placeholder={status.hasOpenAiKey ? "••••••••" : "sk-…"}
                value={openaiInput}
                onChange={(e) => setOpenaiInput(e.target.value)}
              />
              <button type="button" className="nx-btn" onClick={() => void handleSaveOpenAi()}>
                Salvar
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
