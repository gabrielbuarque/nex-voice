import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { playChime } from "../lib/chimes";
import { JarvisCore, type VoicePhase } from "../lib/jarvis-core";
import { nexApi, type NexSettings, type TrainingEvent } from "../lib/tauri-api";

const TRAINING_VARIATIONS = [
  { phrase: "“Oi Nex”", style: "fale no seu tom normal" },
  { phrase: "“Oi Nex”", style: "um pouco mais rápido" },
  { phrase: "“Oi Nex”", style: "num tom mais baixo e calmo" },
  { phrase: "“Oi Nex”", style: "firme e bem claro" },
  { phrase: "“Oi Nex”", style: "como você fala no dia a dia" },
] as const;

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
  const [training, setTraining] = useState<TrainingEvent | null>(null);

  const soundsRef = useRef(true);
  soundsRef.current = settings?.sounds ?? true;
  const prevPhaseRef = useRef<VoicePhase>("standby");
  const draggingRef = useRef(false);
  const dragTimerRef = useRef<number | undefined>(undefined);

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
      nexApi.onTraining((ev) => {
        if (soundsRef.current) {
          if (ev.completed) {
            playChime("send");
          }
        }
        setTraining(ev.active ? ev : null);
      }),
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

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let interactive = false;
    const timer = window.setInterval(async () => {
      if (inFlight || draggingRef.current) return;
      inFlight = true;
      try {
        const element = document.querySelector(".nex-train-card, .nex-hud-container");
        const r = element?.getBoundingClientRect();
        const inside = r ? await nexApi.overlayContainsCursor({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }) : false;
        if (!disposed && !draggingRef.current && inside !== interactive) {
          await nexApi.setOverlayInteractive(inside);
          interactive = inside;
        }
      } catch (error) {
        console.error("Overlay hit testing failed", error);
      } finally { inFlight = false; }
    }, 80);
    return () => { disposed = true; window.clearInterval(timer); void nexApi.setOverlayInteractive(false); };
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const unlisten = getCurrentWindow().onMoved(({ payload }) => {
      window.clearTimeout(timer);
      window.clearTimeout(dragTimerRef.current);
      dragTimerRef.current = window.setTimeout(() => { draggingRef.current = false; }, 1000);
      timer = window.setTimeout(() => {
        void nexApi.saveOverlayPosition(payload.x, payload.y);
      }, 500);
    });
    return () => { window.clearTimeout(timer); window.clearTimeout(dragTimerRef.current); void unlisten.then((fn) => fn()); };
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

  if (training?.active) {
    const idx = Math.min(training.step, TRAINING_VARIATIONS.length - 1);
    const prompt = TRAINING_VARIATIONS[idx];
    return (
      <div className="nex-stage">
        <div
          className="nex-train-card"
        >
          <div className="nex-train-head">
            <span>Treino de voz · {Math.min(training.step + 1, training.total)}/{training.total}</span>
            <button
              type="button"
              className="nex-hud-close"
              onClick={() => void nexApi.cancelWakeTraining()}
              aria-label="Cancelar treino"
            >
              <CloseIcon />
            </button>
          </div>

          <JarvisCore phase="listening" binsRef={binsRef} levelRef={levelRef} size={68} />

          <div>
            <p className="nex-train-phrase">Diga {prompt.phrase}</p>
            <p className="nex-train-sub">
              {prompt.style}
              {training.hint ? ` · ${training.hint}` : ""}
            </p>
          </div>

          <div className="nex-train-dots" aria-hidden="true">
            {Array.from({ length: training.total }, (_, i) => (
              <span
                key={i}
                className={
                  "nex-train-dot" +
                  (i < training.step ? " is-done" : i === training.step ? " is-current" : "")
                }
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const showActive = phase !== "standby" && phase !== "off";
  const showStandby = phase === "standby" && (settings?.showStandbyPill ?? true);
  if (!showActive && !showStandby) return null;

  const isStandby = phase === "standby";
  const hasActions = phase === "listening" || phase === "error";
  const wakeReady = Boolean(settings?.wakeWordEnabled && (settings?.wakeProfileSamples ?? 0) > 0);

  return (
    <div className="nex-stage">
      <div className="nex-hud-container">
      <div
        className={`nex-hud-pill is-${phase}${hasActions ? " has-actions" : ""}${settings?.overlayStyle === "pill" ? " is-simple" : ""}`}
        style={pillWidth ? { width: pillWidth } : undefined}
        onClick={isStandby ? () => void nexApi.toggleListening() : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          void nexApi.openSettings();
        }}
        title={
          isStandby
            ? wakeReady
              ? 'Diga "Oi Nex", clique ou aperte Alt+Espaço · Botão direito para Ajustes'
              : "Clique ou aperte Alt+Espaço · Botão direito para Ajustes"
            : undefined
        }
      >
        <div className="nex-hud-inner" ref={innerRef}>
          {phase === "sent" ? (
            <CheckIcon />
          ) : settings?.overlayStyle === "pill" ? (
            <span className="nex-simple-dot" aria-hidden="true" />
          ) : (
            <JarvisCore phase={phase} binsRef={binsRef} levelRef={levelRef} size={24} />
          )}

          <div className="nex-hud-phase" key={phase}>
            {isStandby ? (
              <span className="nex-hud-standby-label">Oi Nex</span>
            ) : (
              <div className="nex-hud-body">
                <p className={"nex-hud-caption" + (!preview && phase !== "error" ? " is-placeholder" : "")}>
                  {phase === "error" || (phase === "sent" && status.startsWith("Enviado sem revisão"))
                    ? status
                    : preview ||
                      (phase === "listening"
                        ? "Ouvindo…"
                        : phase === "transcribing"
                          ? "Transcrevendo…"
                          : phase === "sent"
                            ? `${status}${latencyMs !== null ? ` · ${formatLatency(latencyMs)}` : ""}`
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
      <button type="button" className="nex-drag-handle" aria-label="Arrastar pílula" title="Arrastar pílula" onMouseDown={(event) => {
        if (event.button === 0) {
          draggingRef.current = true;
          window.clearTimeout(dragTimerRef.current);
          dragTimerRef.current = window.setTimeout(() => { draggingRef.current = false; }, 1000);
          void getCurrentWindow().startDragging().catch(() => { draggingRef.current = false; });
        }
      }} />
      </div>
    </div>
  );
}
