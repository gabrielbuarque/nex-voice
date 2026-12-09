import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { playChime } from "../lib/chimes";
import { JarvisCore, type VoicePhase } from "../lib/jarvis-core";
import { nexApi, type NexSettings } from "../lib/tauri-api";

function formatLatency(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1).replace(".", ",")}s`;
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}

export function OverlayApp() {
  const [settings, setSettings] = useState<NexSettings | null>(null);
  const [phase, setPhase] = useState<VoicePhase>("standby");
  const [status, setStatus] = useState("Pronto");
  const [preview, setPreview] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [canRetry, setCanRetry] = useState(false);

  const soundsRef = useRef(true);
  soundsRef.current = settings?.sounds ?? true;
  const prevPhaseRef = useRef<VoicePhase>("standby");

  const levelRef = useRef(0);
  const binsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(32));

  useEffect(() => {
    void nexApi.getSettings().then(setSettings);

    const unsubs: Array<Promise<() => void>> = [
      nexApi.onSettingsChanged(setSettings),
      nexApi.onLevel((p) => {
        levelRef.current = p.level;
        const arr = binsRef.current;
        for (let i = 0; i < arr.length; i++) {
          arr[i] = p.bins[i % Math.max(1, p.bins.length)] ?? 0;
        }
      }),
      nexApi.onCountdown(setCountdown),
      nexApi.onVoiceState((ev) => {
        const prev = prevPhaseRef.current;
        prevPhaseRef.current = ev.phase;
        if (soundsRef.current && prev !== ev.phase) {
          if (ev.phase === "listening") playChime("wake");
          else if (ev.phase === "sent") playChime("send");
          else if (ev.phase === "error") playChime("cancel");
        }
        setPhase(ev.phase);
        setStatus(ev.status);
        setPreview(ev.preview);
        setCountdown(ev.countdown);
        setLatencyMs(ev.latencyMs);
        setCanRetry(ev.canRetry);
      }),
    ];

    return () => {
      for (const p of unsubs) void p.then((fn) => fn());
    };
  }, []);

  // Dynamic Island smooth width morphing
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [pillWidth, setPillWidth] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.ceil(el.getBoundingClientRect().width) + 2;
      if (w > 20) setPillWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phase, preview, status, settings?.showStandbyPill]);

  const showActive = phase !== "standby" && phase !== "off";
  const showStandby = phase === "standby" && (settings?.showStandbyPill ?? true);
  if (!showActive && !showStandby) return null;

  const isStandby = phase === "standby";
  const hasActions = phase === "listening" || phase === "error";

  return (
    <div className="nex-stage">
      <div
        className={`nex-hud-pill is-${phase}${hasActions ? " has-actions" : ""}`}
        style={pillWidth ? { width: pillWidth } : undefined}
        onMouseEnter={() => void nexApi.setOverlayInteractive(true)}
        onMouseLeave={() => void nexApi.setOverlayInteractive(false)}
        onClick={isStandby ? () => void nexApi.toggleListening() : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          void nexApi.openSettings();
        }}
        title={isStandby ? "Clique ou aperte Alt+Espaço · Botão direito para Ajustes" : undefined}
      >
        <div className="nex-hud-inner" ref={innerRef}>
          {phase === "sent" ? (
            <CheckIcon />
          ) : (
            <JarvisCore phase={phase} binsRef={binsRef} levelRef={levelRef} size={28} />
          )}

          <div className="nex-hud-phase" key={phase}>
            {isStandby ? (
              <span className="nex-hud-standby-label">Oi Nex</span>
            ) : (
              <div className="nex-hud-body">
                <p className={"nex-hud-caption" + (!preview && phase !== "error" ? " is-placeholder" : "")}>
                  {phase === "error"
                    ? status
                    : preview ||
                      (phase === "listening"
                        ? "Ouvindo…"
                        : phase === "transcribing"
                          ? "Transcrevendo…"
                          : phase === "sent"
                            ? `Enviado${latencyMs !== null ? ` · ${formatLatency(latencyMs)}` : ""}`
                            : status)}
                </p>
              </div>
            )}

            {phase === "listening" && (
              <div className="nex-hud-actions">
                <button
                  type="button"
                  className="nex-hud-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    void nexApi.cancelListening();
                  }}
                  aria-label="Cancelar"
                >
                  <CloseIcon />
                </button>
              </div>
            )}

            {phase === "error" && (
              <div className="nex-hud-actions">
                {canRetry && (
                  <button
                    type="button"
                    className="nex-hud-retry"
                    onClick={(e) => {
                      e.stopPropagation();
                      void nexApi.retryLast();
                    }}
                  >
                    Tentar novamente
                  </button>
                )}
                <button
                  type="button"
                  className="nex-hud-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    void nexApi.cancelListening();
                  }}
                  aria-label="Fechar"
                >
                  <CloseIcon />
                </button>
              </div>
            )}
          </div>
        </div>

        {phase === "listening" && countdown > 0.03 && (
          <div className="nex-hud-progress" style={{ width: `${Math.round(countdown * 100)}%` }} />
        )}
      </div>
    </div>
  );
}
