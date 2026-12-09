import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Vosk from "vosk-browser";
import { MicVAD } from "@ricky0123/vad-web";
import type { EngineStatus } from "../../electron/preload";
import type { NexSettings, ResolvedEngine } from "../../electron/store";
import { blobToBase64, downsampleToPcm16Base64, encodeTrimmedWav16k, playChime } from "../lib/audio";
import { JarvisCore, type VoicePhase } from "../lib/jarvis-core";
import {
  buildVoiceProfile,
  cosineSimilarity,
  extractVoiceEmbedding,
  matchesWakeWord,
} from "../lib/voiceprint";

const WAKE_MODEL =
  "https://huggingface.co/Andesprit/vosk-small/resolve/main/vosk-model-small-en-us-0.15.tar.gz";

const TRAINING_PROMPTS = [
  "Oi Nex",
  "Oi Nex (mais rápido)",
  "Oi Nex (tom mais baixo)",
  "Nex",
  "Oi Nex",
] as const;

function formatLatency(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1).replace(".", ",")}s`;
}

function mergePcmRing(ring: Float32Array[]): Float32Array {
  let len = 0;
  for (const c of ring) len += c.length;
  const out = new Float32Array(len);
  let offset = 0;
  for (const c of ring) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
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
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [phase, setPhase] = useState<VoicePhase>("loading");
  const [status, setStatus] = useState("Iniciando…");
  const [preview, setPreview] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [trainingStep, setTrainingStep] = useState<number | null>(null);
  const [trainingHint, setTrainingHint] = useState("");

  const settingsRef = useRef<NexSettings | null>(null);
  settingsRef.current = settings;
  const engineRef = useRef<ResolvedEngine>("none");
  engineRef.current = engineStatus?.activeEngine ?? "none";

  const levelRef = useRef(0);
  const binsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(64));

  const actionsRef = useRef({
    toggleListen: () => {},
    cancelNow: () => {},
    retryLast: () => {},
    dismissError: () => {},
    startTraining: () => {},
    cancelTraining: () => {},
  });

  // Load initial settings & subscribe to updates from main process
  useEffect(() => {
    void window.nexApi.getSettings().then(setSettings);
    void window.nexApi.getEngineStatus().then(setEngineStatus);
    const offS = window.nexApi.onSettingsChanged(setSettings);
    const offE = window.nexApi.onEngineStatusChanged(setEngineStatus);
    const offCmd = window.nexApi.onVoiceCommand((cmd) => {
      if (cmd === "toggle-listen") actionsRef.current.toggleListen();
      else if (cmd === "start-training") actionsRef.current.startTraining();
    });
    return () => {
      offS();
      offE();
      offCmd();
    };
  }, []);

  // Enumerate hardware microphones and sync to System Tray
  useEffect(() => {
    const syncMics = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices
          .filter((d) => d.kind === "audioinput")
          .map((d) => ({ deviceId: d.deviceId, label: d.label || "Microfone" }));
        window.nexApi.reportMicrophones(mics);
      } catch {
        // ignore before permission
      }
    };
    void syncMics();
    navigator.mediaDevices.addEventListener("devicechange", syncMics);
    return () => navigator.mediaDevices.removeEventListener("devicechange", syncMics);
  }, []);

  const micDeviceId = settings?.micDeviceId ?? "";
  const wakeWordEnabled = settings?.wakeWordEnabled ?? true;

  // Core audio, VAD, wake-word, Realtime & Groq engine lifecycle (restarts cleanly when mic changes)
  useEffect(() => {
    if (!settings) return;

    let cancelled = false;
    let listening = false;
    let transcribing = false;
    let heard = false;
    let lastSpeechTime = 0;
    let startedAt = 0;
    let raf = 0;
    let sentTimer = 0;

    let stream: MediaStream | undefined;
    let audio: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    let wakeModel: Awaited<ReturnType<typeof Vosk.createModel>> | undefined;
    let wakeRecognizer: InstanceType<Awaited<ReturnType<typeof Vosk.createModel>>["KaldiRecognizer"]> | undefined;
    let vad: MicVAD | undefined;

    let pcmChunks: Float32Array[] = [];
    let totalSamples = 0;
    let firstSpeechSample = 0;
    let lastSpeechSample = 0;
    let standbyRing: Float32Array[] = [];
    let standbyRingSamples = 0;

    let lastFailedCapture: { chunks: Float32Array[]; sampleRate: number; start: number; end: number } | null = null;

    // Training state
    let isTraining = false;
    let trainIndex = 0;
    let trainHeard = false;
    let trainLastSpeech = 0;
    let trainPcm: Float32Array[] = [];
    let trainEmbeddings: number[][] = [];
    let trainPhrases: string[] = [];
    let trainTranscript = "";

    // Groq chunked streaming state
    let sessionId = 0;
    let committedSampleCursor = 0;
    let chunkStartSpeechSample = 0;
    let chunkPromises: Promise<string>[] = [];
    let streamedChunks: string[] = [];
    let streamingFailed = false;

    // ChatGPT Realtime state
    let realtimeDeltaText = "";
    let realtimeFinalText: string | null = null;
    let realtimeFailed = false;
    let realtimeResolver: ((text: string | null) => void) | undefined;

    const offRealtime = window.nexApi.onRealtimeEvent((ev) => {
      if (cancelled) return;
      if (ev.type === "delta" && ev.text) {
        realtimeDeltaText += ev.text;
        if (listening) setPreview(realtimeDeltaText.trim());
      } else if (ev.type === "completed") {
        realtimeFinalText = (ev.text ?? "").trim();
        if (listening && realtimeFinalText) setPreview(realtimeFinalText);
        realtimeResolver?.(realtimeFinalText);
        realtimeResolver = undefined;
      } else if (ev.type === "error") {
        realtimeFailed = true;
        realtimeResolver?.(null);
        realtimeResolver = undefined;
      } else if (ev.type === "closed") {
        if (realtimeResolver) {
          realtimeResolver(realtimeFinalText);
          realtimeResolver = undefined;
        }
      }
    });

    const joinParts = (parts: string[]) =>
      parts
        .map((p) => p.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+([,.;!?])/g, "$1")
        .trim();

    const resetWakeRecognizer = () => {
      if (!wakeModel || !audio) return;
      wakeRecognizer?.remove();
      wakeRecognizer = new wakeModel.KaldiRecognizer(audio.sampleRate);
      wakeRecognizer.on("partialresult", (e) => {
        if (e.event === "partialresult") {
          if (isTraining) {
            if (e.result.partial) trainTranscript = e.result.partial;
          } else {
            tryWake(e.result.partial);
          }
        }
      });
      wakeRecognizer.on("result", (e) => {
        if (e.event === "result") {
          if (isTraining) {
            if (e.result.text) trainTranscript = [trainTranscript, e.result.text].filter(Boolean).join(" ").trim();
          } else {
            tryWake(e.result.text);
          }
        }
      });
    };

    const returnToStandby = (msg = 'Escutando "Oi Nex"', nextPhase: VoicePhase = "standby") => {
      if (cancelled) return;
      listening = false;
      transcribing = false;
      setCountdown(0);
      setPreview("");
      setStatus(msg);
      setPhase(nextPhase);
      resetWakeRecognizer();
    };

    const tryWake = (heardText: string) => {
      const s = settingsRef.current;
      if (!s || !s.wakeWordEnabled || listening || transcribing || isTraining || cancelled) return;
      const learned = s.voiceProfile?.learnedPhrases ?? [];
      if (!matchesWakeWord(heardText, s.allowSoloNex, learned)) return;

      if (s.voiceMatchEnabled && s.voiceProfile && audio && standbyRingSamples > 0) {
        const recent = mergePcmRing(standbyRing);
        const emb = extractVoiceEmbedding(recent, audio.sampleRate);
        if (emb) {
          const sim = cosineSimilarity(emb, s.voiceProfile.centroid);
          if (sim < s.voiceProfile.threshold) {
            resetWakeRecognizer();
            return;
          }
        }
      }
      beginListening();
    };

    const dispatchGroqChunk = (startSample: number, endSample: number) => {
      if (
        cancelled ||
        streamingFailed ||
        engineRef.current !== "groq" ||
        !audio ||
        endSample <= startSample + audio.sampleRate * 0.25
      ) {
        return;
      }
      const mySession = sessionId;
      const idx = chunkPromises.length;
      const wavBlob = encodeTrimmedWav16k(pcmChunks, audio.sampleRate, startSample, endSample);
      const promptTail = joinParts(streamedChunks).slice(-180) || undefined;

      const p = blobToBase64(wavBlob)
        .then((audioBase64) =>
          window.nexApi.transcribeRest({ engine: "groq", audioBase64, prompt: promptTail }),
        )
        .then((res) => {
          const txt = res.text.trim();
          if (!cancelled && mySession === sessionId) {
            streamedChunks[idx] = txt;
            if (listening) setPreview(joinParts(streamedChunks));
          }
          return txt;
        })
        .catch(() => {
          if (mySession === sessionId) streamingFailed = true;
          return "";
        });

      chunkPromises.push(p);
    };

    const beginListening = () => {
      if (listening || transcribing || isTraining || cancelled) return;
      if (engineRef.current === "none") {
        setPhase("error");
        setStatus("Conecte o ChatGPT ou Groq nos Ajustes");
        window.nexApi.openSettings();
        return;
      }

      window.clearTimeout(sentTimer);
      sessionId += 1;
      listening = true;
      heard = false;
      startedAt = Date.now();
      lastSpeechTime = startedAt;
      pcmChunks = [];
      totalSamples = 0;
      firstSpeechSample = 0;
      lastSpeechSample = 0;
      committedSampleCursor = 0;
      chunkStartSpeechSample = 0;
      chunkPromises = [];
      streamedChunks = [];
      streamingFailed = false;
      realtimeDeltaText = "";
      realtimeFinalText = null;
      realtimeFailed = false;

      if (settingsRef.current?.sounds) playChime("wake");
      if (engineRef.current === "chatgpt-realtime") {
        void window.nexApi.realtimeStart();
      }

      setPreview("");
      setCountdown(0);
      setStatus("Ouvindo…");
      setPhase("listening");
    };

    const cancelListening = () => {
      if (!listening) return;
      sessionId += 1;
      window.nexApi.realtimeClose();
      if (settingsRef.current?.sounds) playChime("cancel");
      pcmChunks = [];
      chunkPromises = [];
      streamedChunks = [];
      returnToStandby('Escutando "Oi Nex"', "standby");
    };

    const deliverText = async (text: string, latencyMs: number, usedEngine: ResolvedEngine) => {
      await window.nexApi.pasteText(text);
      window.nexApi.notifyTranscriptDelivered({ text, latencyMs, engine: usedEngine });
      if (settingsRef.current?.sounds) playChime("send");
      lastFailedCapture = null;
      transcribing = false;
      resetWakeRecognizer();
      setLastLatencyMs(latencyMs);
      setPreview(text);
      setStatus(`Enviado · ${formatLatency(latencyMs)}`);
      setPhase("sent");

      sentTimer = window.setTimeout(() => {
        if (!cancelled && !listening && !transcribing && !isTraining) {
          setPreview("");
          setStatus('Escutando "Oi Nex"');
          setPhase("standby");
        }
      }, 1500);
    };

    const finishAndTranscribe = async () => {
      if (!listening || transcribing) return;
      listening = false;
      transcribing = true;
      setCountdown(0);

      const mySession = sessionId;
      const capturedChunks = pcmChunks;
      const capturedStart = firstSpeechSample;
      const capturedEnd = lastSpeechSample;
      const capturedCommitted = committedSampleCursor;
      const capturedChunkStart = chunkStartSpeechSample;
      const sampleRate = audio?.sampleRate || 48000;
      const pendingPromises = [...chunkPromises];
      const wasStreamingFailed = streamingFailed;
      pcmChunks = [];
      chunkPromises = [];

      if (cancelled || !heard || capturedChunks.length === 0) {
        window.nexApi.realtimeClose();
        returnToStandby('Escutando "Oi Nex"');
        return;
      }

      setStatus("Transcrevendo…");
      setPhase("transcribing");

      try {
        const t0 = performance.now();
        const activeEngine = engineRef.current;
        let finalText = "";
        let latencyMs = 0;

        if (activeEngine === "chatgpt-realtime" && !realtimeFailed) {
          const text = await new Promise<string | null>((resolve) => {
            if (realtimeFinalText !== null) {
              resolve(realtimeFinalText);
              return;
            }
            const timer = window.setTimeout(() => {
              realtimeResolver = undefined;
              resolve(realtimeDeltaText.trim() || null);
            }, 5500);
            realtimeResolver = (val) => {
              window.clearTimeout(timer);
              resolve(val);
            };
            window.nexApi.realtimeCommit();
          });
          window.nexApi.realtimeClose();
          if (!text || !text.trim()) throw new Error("Falha no ChatGPT Realtime");
          finalText = text.trim();
          latencyMs = Math.round(performance.now() - t0);
        } else if (activeEngine === "groq" && !wasStreamingFailed && pendingPromises.length > 0) {
          const hasTail = capturedEnd > capturedCommitted + sampleRate * 0.25;
          if (hasTail) {
            const tailStart = capturedChunkStart > capturedCommitted ? capturedChunkStart : capturedCommitted;
            const tailWav = encodeTrimmedWav16k(capturedChunks, sampleRate, tailStart, capturedEnd);
            const tailPrompt = joinParts(streamedChunks).slice(-180) || undefined;
            pendingPromises.push(
              blobToBase64(tailWav)
                .then((audioBase64) =>
                  window.nexApi.transcribeRest({ engine: "groq", audioBase64, prompt: tailPrompt }),
                )
                .then((r) => r.text.trim()),
            );
          }
          const parts = await Promise.all(pendingPromises);
          if (mySession !== sessionId || cancelled) return;
          finalText = joinParts(parts);
          latencyMs = Math.round(performance.now() - t0);
        } else if (activeEngine === "groq" || activeEngine === "openai") {
          const wav = encodeTrimmedWav16k(capturedChunks, sampleRate, capturedStart, capturedEnd);
          const audioBase64 = await blobToBase64(wav);
          const res = await window.nexApi.transcribeRest({ engine: activeEngine, audioBase64 });
          finalText = res.text.trim();
          latencyMs = res.latencyMs;
        } else {
          throw new Error("Nenhum motor configurado");
        }

        if (cancelled) return;
        if (!finalText) {
          returnToStandby('Nenhuma fala · "Oi Nex"');
          return;
        }

        await deliverText(finalText, latencyMs, activeEngine);
      } catch (err) {
        window.nexApi.realtimeClose();
        if (settingsRef.current?.sounds) playChime("cancel");
        lastFailedCapture = {
          chunks: capturedChunks,
          sampleRate,
          start: capturedStart,
          end: capturedEnd,
        };
        returnToStandby(
          err instanceof Error ? err.message : "Falha na transcrição",
          "error",
        );
      }
    };

    const retryLast = async () => {
      if (!lastFailedCapture || listening || transcribing || cancelled) {
        beginListening();
        return;
      }
      const saved = lastFailedCapture;
      const activeEngine = engineRef.current;
      if (activeEngine !== "groq" && activeEngine !== "openai") {
        lastFailedCapture = null;
        beginListening();
        return;
      }
      transcribing = true;
      setPhase("transcribing");
      setStatus("Tentando novamente…");
      try {
        const wav = encodeTrimmedWav16k(saved.chunks, saved.sampleRate, saved.start, saved.end);
        const audioBase64 = await blobToBase64(wav);
        const res = await window.nexApi.transcribeRest({ engine: activeEngine, audioBase64 });
        if (!res.text.trim()) {
          returnToStandby('Nenhuma fala · "Oi Nex"');
          return;
        }
        await deliverText(res.text.trim(), res.latencyMs, activeEngine);
      } catch (err) {
        returnToStandby(err instanceof Error ? err.message : "Falha novamente", "error");
      }
    };

    const beginTraining = () => {
      if (cancelled || !audio || !wakeModel) return;
      if (listening) cancelListening();
      isTraining = true;
      trainIndex = 0;
      trainHeard = false;
      trainLastSpeech = 0;
      trainPcm = [];
      trainEmbeddings = [];
      trainPhrases = [];
      trainTranscript = "";
      resetWakeRecognizer();
      setTrainingStep(0);
      setTrainingHint("Fale naturalmente no seu microfone");
      setPhase("listening");
    };

    const finishTrainingSample = () => {
      if (!isTraining || !audio) return;
      const merged = mergePcmRing(trainPcm);
      const emb = extractVoiceEmbedding(merged, audio.sampleRate);
      trainPcm = [];
      trainHeard = false;
      if (!emb) {
        setTrainingHint("Não ouvi direito, pode repetir?");
        return;
      }
      trainEmbeddings.push(emb);
      if (trainTranscript.trim()) trainPhrases.push(trainTranscript.trim());
      trainTranscript = "";
      if (settingsRef.current?.sounds) playChime("wake");

      trainIndex += 1;
      if (trainIndex >= TRAINING_PROMPTS.length) {
        const profile = buildVoiceProfile(trainEmbeddings, trainPhrases);
        isTraining = false;
        resetWakeRecognizer();
        if (settingsRef.current?.sounds) playChime("send");
        void window.nexApi.updateSettings({ voiceProfile: profile, voiceMatchEnabled: true });
        setTrainingStep(null);
        setTrainingHint("");
        setPhase("standby");
        setStatus('Voz calibrada · "Oi Nex"');
      } else {
        resetWakeRecognizer();
        setTrainingStep(trainIndex);
        setTrainingHint("Ótimo! Fale a próxima variação");
      }
    };

    const cancelTraining = () => {
      if (!isTraining) return;
      isTraining = false;
      trainPcm = [];
      resetWakeRecognizer();
      setTrainingStep(null);
      setTrainingHint("");
      setPhase("standby");
      setStatus('Escutando "Oi Nex"');
    };

    actionsRef.current = {
      toggleListen: () => {
        if (listening) void finishAndTranscribe();
        else if (!transcribing && !isTraining) beginListening();
      },
      cancelNow: cancelListening,
      retryLast: () => void retryLast(),
      dismissError: () => {
        lastFailedCapture = null;
        returnToStandby('Escutando "Oi Nex"', "standby");
      },
      startTraining: beginTraining,
      cancelTraining,
    };

    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(sentTimer);
      offRealtime();
      window.nexApi.realtimeClose();
      wakeRecognizer?.remove();
      void vad?.destroy();
      stream?.getTracks().forEach((t) => t.stop());
      void audio?.close();
      wakeModel?.terminate();
    };

    let vadActive = false;

    async function start() {
      try {
        setPhase("loading");
        setStatus("Ativando…");

        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          ...(micDeviceId ? { deviceId: { exact: micDeviceId } } : {}),
        };

        // 1. Open mic immediately (never block standby on CDN downloads!)
        let mediaStream: MediaStream;
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        } catch {
          // Fallback to default mic if saved deviceId was unplugged
          mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          });
        }

        if (cancelled) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = mediaStream;

        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          window.nexApi.reportMicrophones(
            devices
              .filter((d) => d.kind === "audioinput")
              .map((d) => ({ deviceId: d.deviceId, label: d.label || "Microfone" })),
          );
        } catch {
          // ignore
        }

        audio = new AudioContext();
        const source = audio.createMediaStreamSource(stream);
        analyser = audio.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        binsRef.current = new Uint8Array(analyser.frequencyBinCount);

        const processor = audio.createScriptProcessor(4096, 1, 1);
        const silentGain = audio.createGain();
        silentGain.gain.value = 0;
        source.connect(analyser);
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audio.destination);

        const maxRingSamples = Math.round(audio.sampleRate * 1.6);

        processor.onaudioprocess = (e) => {
          if (cancelled) return;
          const ch = e.inputBuffer.getChannelData(0);

          // RMS fallback speech detection while/if Silero VAD is still warming up
          if (!vadActive && (listening || isTraining)) {
            let sumSq = 0;
            for (let i = 0; i < ch.length; i++) sumSq += ch[i] * ch[i];
            if (Math.sqrt(sumSq / ch.length) > 0.018) {
              if (isTraining) {
                trainHeard = true;
                trainLastSpeech = Date.now();
              } else if (listening) {
                if (!heard) {
                  heard = true;
                  firstSpeechSample = totalSamples;
                }
                if (chunkStartSpeechSample <= committedSampleCursor) {
                  chunkStartSpeechSample = totalSamples;
                }
                lastSpeechTime = Date.now();
                lastSpeechSample = totalSamples;
              }
            }
          }

          if (isTraining) {
            const copy = new Float32Array(ch.length);
            copy.set(ch);
            trainPcm.push(copy);
            wakeRecognizer?.acceptWaveform(e.inputBuffer);
            return;
          }

          if (!listening && !transcribing) {
            const copy = new Float32Array(ch.length);
            copy.set(ch);
            standbyRing.push(copy);
            standbyRingSamples += copy.length;
            while (standbyRingSamples > maxRingSamples && standbyRing.length > 1) {
              const dropped = standbyRing.shift();
              if (dropped) standbyRingSamples -= dropped.length;
            }
            if (settingsRef.current?.wakeWordEnabled) {
              wakeRecognizer?.acceptWaveform(e.inputBuffer);
            }
          } else if (listening) {
            const copy = new Float32Array(ch.length);
            copy.set(ch);
            pcmChunks.push(copy);
            totalSamples += copy.length;
            if (engineRef.current === "chatgpt-realtime" && audio) {
              const pcm24k = downsampleToPcm16Base64(copy, audio.sampleRate, 24000);
              window.nexApi.realtimeAppendAudio(pcm24k);
            }
          }
        };

        let lastCountdownSync = 0;

        const tick = () => {
          if (cancelled) return;
          const now = Date.now();

          if (analyser) {
            const bins = binsRef.current;
            analyser.getByteFrequencyData(bins);
            let sum = 0;
            let peak = 0;
            for (let i = 1; i < 24; i++) {
              const v = bins[i];
              sum += v;
              if (v > peak) peak = v;
            }
            levelRef.current = Math.min(1, (sum / (23 * 95)) * 0.55 + (peak / 165) * 0.65);
          }

          if (isTraining && trainHeard && now - trainLastSpeech >= 650) {
            finishTrainingSample();
          }

          if (listening) {
            const silenceMs = now - lastSpeechTime;
            const currentDelay = settingsRef.current?.silenceDelayMs ?? 1500;
            const nextProgress =
              heard && silenceMs >= 600
                ? Math.min(1, (silenceMs - 600) / Math.max(200, currentDelay - 600))
                : 0;

            if (now - lastCountdownSync > 70) {
              lastCountdownSync = now;
              setCountdown(nextProgress);
            }

            if (heard && engineRef.current === "groq" && !streamingFailed && audio) {
              const sr = audio.sampleRate;
              const uncommitted = lastSpeechSample - Math.max(committedSampleCursor, chunkStartSpeechSample);
              const hitShortPause =
                silenceMs >= 420 && silenceMs < currentDelay - 120 && uncommitted >= sr * 1.8;
              const hitLongSpan = uncommitted >= sr * 6.5;
              if (hitShortPause || hitLongSpan) {
                const startS = Math.max(committedSampleCursor, chunkStartSpeechSample);
                const endS = lastSpeechSample;
                committedSampleCursor = endS;
                chunkStartSpeechSample = endS;
                dispatchGroqChunk(startS, endS);
              }
            }

            if (
              (heard && silenceMs >= currentDelay) ||
              (!heard && now - startedAt > 12000) ||
              now - startedAt > 120000
            ) {
              void finishAndTranscribe();
            }
          }

          raf = requestAnimationFrame(tick);
        };

        // 2. Enter standby IMMEDIATELY so Alt+Space & click work in <200ms!
        tick();
        setPhase("standby");
        setStatus('Escutando "Oi Nex"');

        // 3. Warm up Silero VAD & Vosk wake-word asynchronously in background
        void MicVAD.new({
          model: "v5",
          baseAssetPath: "https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.31/dist/",
          onnxWASMBasePath: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/",
          processorType: "ScriptProcessor",
          startOnLoad: false,
          getStream: async () => stream!,
          pauseStream: async () => {},
          resumeStream: async () => stream!,
          onFrameProcessed: (prob) => {
            if (prob.isSpeech >= 0.45) {
              if (isTraining) {
                trainHeard = true;
                trainLastSpeech = Date.now();
              } else if (listening) {
                if (!heard) {
                  heard = true;
                  firstSpeechSample = totalSamples;
                }
                if (chunkStartSpeechSample <= committedSampleCursor) {
                  chunkStartSpeechSample = totalSamples;
                }
                lastSpeechTime = Date.now();
                lastSpeechSample = totalSamples;
              }
            }
          },
        })
          .then(async (loadedVad) => {
            if (cancelled) {
              await loadedVad.destroy();
              return;
            }
            vad = loadedVad;
            await loadedVad.start();
            vadActive = true;
          })
          .catch(() => {
            // Keeps RMS speech detection running cleanly
          });

        if (wakeWordEnabled) {
          void Vosk.createModel(WAKE_MODEL)
            .then((loadedModel) => {
              if (cancelled) {
                loadedModel.terminate();
                return;
              }
              wakeModel = loadedModel;
              resetWakeRecognizer();
            })
            .catch(() => {
              // Hotkey & pill click still work cleanly
            });
        }
      } catch (err) {
        if (!cancelled) {
          setPhase("error");
          setStatus(err instanceof Error ? err.message : "Erro no microfone");
        }
        cleanup();
      }
    }

    void start();
    return cleanup;
  }, [Boolean(settings), micDeviceId, wakeWordEnabled]);

  // Dynamic Island width morphing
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
  }, [phase, preview, status, trainingStep, settings?.showStandbyPill]);

  const enterInteractive = () => window.nexApi.setOverlayInteractive(true);
  const leaveInteractive = () => window.nexApi.setOverlayInteractive(false);

  if (trainingStep !== null) {
    const prompt = TRAINING_PROMPTS[trainingStep] ?? TRAINING_PROMPTS[0];
    return (
      <div className="nex-stage">
        <div
          className="nex-train-card"
          onMouseEnter={enterInteractive}
          onMouseLeave={leaveInteractive}
        >
          <div className="nex-train-head">
            <span>Voice Match · {trainingStep + 1} de 5</span>
            <button
              type="button"
              className="nex-hud-close"
              onClick={() => actionsRef.current.cancelTraining()}
              aria-label="Cancelar treino"
            >
              <CloseIcon />
            </button>
          </div>
          <JarvisCore phase="listening" binsRef={binsRef} levelRef={levelRef} size={78} />
          <p className="nex-train-phrase">&ldquo;{prompt}&rdquo;</p>
          <p className="nex-train-sub">{trainingHint || "Fale a frase acima em voz natural"}</p>
          <div className="nex-train-dots">
            {TRAINING_PROMPTS.map((_, idx) => (
              <span
                key={idx}
                className={
                  "nex-train-dot" +
                  (idx < trainingStep ? " is-done" : idx === trainingStep ? " is-current" : "")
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

  return (
    <div className="nex-stage">
      <div
        className={`nex-hud-pill is-${phase}${hasActions ? " has-actions" : ""}`}
        style={pillWidth ? { width: pillWidth } : undefined}
        onMouseEnter={enterInteractive}
        onMouseLeave={leaveInteractive}
        onClick={isStandby ? () => actionsRef.current.toggleListen() : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          window.nexApi.openSettings();
        }}
        title={isStandby ? 'Clique ou diga "Oi Nex" · Botão direito para Ajustes' : undefined}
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
                            ? `Enviado${lastLatencyMs !== null ? ` · ${formatLatency(lastLatencyMs)}` : ""}`
                            : "Iniciando…")}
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
                    actionsRef.current.cancelNow();
                  }}
                  aria-label="Cancelar"
                >
                  <CloseIcon />
                </button>
              </div>
            )}

            {phase === "error" && (
              <div className="nex-hud-actions">
                <button
                  type="button"
                  className="nex-hud-retry"
                  onClick={(e) => {
                    e.stopPropagation();
                    actionsRef.current.retryLast();
                  }}
                >
                  Tentar novamente
                </button>
                <button
                  type="button"
                  className="nex-hud-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    actionsRef.current.dismissError();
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
