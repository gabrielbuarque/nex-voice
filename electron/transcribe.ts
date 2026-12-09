import { getSecrets, getSettings } from "./store";

export interface TranscribeResult {
  text: string;
  engine: "groq" | "openai";
  latencyMs: number;
}

export async function transcribeWithRest(params: {
  engine: "groq" | "openai";
  audioBase64: string;
  prompt?: string;
}): Promise<TranscribeResult> {
  const secrets = getSecrets();
  const lang = getSettings().language;
  const bytes = Buffer.from(params.audioBase64, "base64");
  const startedAt = Date.now();

  if (params.engine === "groq") {
    const apiKey = secrets.groqApiKey?.trim();
    if (!apiKey) throw new Error("Groq API Key não configurada.");
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "audio/wav" }), "voice.wav");
    form.append("model", "whisper-large-v3-turbo");
    form.append("response_format", "json");
    form.append("temperature", "0");
    if (lang !== "auto") form.append("language", lang);
    if (params.prompt?.trim()) form.append("prompt", params.prompt.trim().slice(-240));

    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Groq HTTP ${res.status}: ${detail.slice(0, 160)}`);
    }
    const payload = (await res.json()) as { text?: string };
    return { text: (payload.text ?? "").trim(), engine: "groq", latencyMs: Date.now() - startedAt };
  }

  const apiKey = secrets.openaiApiKey?.trim();
  if (!apiKey) throw new Error("OpenAI API Key não configurada.");
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/wav" }), "voice.wav");
  form.append("model", "gpt-4o-mini-transcribe");
  form.append("response_format", "json");
  if (lang !== "auto") form.append("language", lang);

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`OpenAI HTTP ${res.status}: ${detail.slice(0, 160)}`);
  }
  const payload = (await res.json()) as { text?: string };
  return { text: (payload.text ?? "").trim(), engine: "openai", latencyMs: Date.now() - startedAt };
}
