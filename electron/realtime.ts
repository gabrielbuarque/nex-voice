import WebSocket from "ws";
import { getValidChatGptToken } from "./auth";
import { getSettings } from "./store";

const REALTIME_URL = "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1";

export type RealtimeEvent =
  | { type: "ready" }
  | { type: "delta"; text: string }
  | { type: "completed"; text: string }
  | { type: "error"; message: string }
  | { type: "closed" };

export class RealtimeRelay {
  private ws: WebSocket | null = null;
  private ready = false;
  private pending: string[] = [];
  private listener: (ev: RealtimeEvent) => void;

  constructor(listener: (ev: RealtimeEvent) => void) {
    this.listener = listener;
  }

  async start(): Promise<void> {
    this.close();
    const auth = await getValidChatGptToken();
    if (!auth) {
      this.listener({ type: "error", message: "Faça login com o ChatGPT nos Ajustes." });
      return;
    }

    const lang = getSettings().language;
    const ws = new WebSocket(REALTIME_URL, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    });
    this.ws = ws;
    this.ready = false;
    this.pending = [];

    ws.on("open", () => {
      const transcription: Record<string, unknown> = { model: "gpt-4o-mini-transcribe" };
      if (lang !== "auto") transcription.language = lang;

      ws.send(
        JSON.stringify({
          type: "session.update",
          session: {
            type: "realtime",
            output_modalities: ["text"],
            audio: {
              input: {
                format: { type: "audio/pcm", rate: 24000 },
                transcription,
                turn_detection: null,
              },
            },
          },
        }),
      );
    });

    ws.on("message", (data) => {
      if (this.ws !== ws) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = event.type;
      if (type === "session.updated" && !this.ready) {
        this.ready = true;
        for (const frame of this.pending.splice(0)) {
          if (ws.readyState === WebSocket.OPEN) ws.send(frame);
        }
        this.listener({ type: "ready" });
      } else if (type === "conversation.item.input_audio_transcription.delta") {
        this.listener({ type: "delta", text: String(event.delta ?? "") });
      } else if (type === "conversation.item.input_audio_transcription.completed") {
        this.listener({ type: "completed", text: String(event.transcript ?? "") });
      } else if (type === "conversation.item.input_audio_transcription.failed") {
        const err = event.error as { message?: string } | undefined;
        this.listener({ type: "error", message: err?.message ?? "Falha na transcrição" });
      } else if (type === "error") {
        const err = event.error as { message?: string; code?: string } | undefined;
        this.listener({ type: "error", message: err?.message ?? err?.code ?? "Erro no Realtime" });
      }
    });

    ws.on("error", (err) => {
      if (this.ws !== ws) return;
      this.listener({ type: "error", message: err.message || "Falha de conexão com ChatGPT Realtime" });
    });

    ws.on("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      this.listener({ type: "closed" });
    });
  }

  appendAudio(base64Pcm24k: string): void {
    const payload = JSON.stringify({ type: "input_audio_buffer.append", audio: base64Pcm24k });
    if (this.ws && this.ready && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
    } else if (this.ws && this.pending.length < 240) {
      this.pending.push(payload);
    }
  }

  commit(): void {
    const payload = JSON.stringify({ type: "input_audio_buffer.commit" });
    if (this.ws && this.ready && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
    } else if (this.ws) {
      this.pending.push(payload);
    }
  }

  close(): void {
    this.pending = [];
    this.ready = false;
    if (this.ws) {
      const target = this.ws;
      this.ws = null;
      try {
        if (target.readyState === WebSocket.OPEN || target.readyState === WebSocket.CONNECTING) {
          target.close(1000);
        }
      } catch {
        // ignore
      }
    }
  }
}
