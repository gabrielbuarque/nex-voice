# Nex Voice

Open-source hands-free voice dictation for **Windows** and **macOS** — inspired by Wispr Flow and Jarvis.

Speak naturally into **any app** (WhatsApp, Slack, Notion, VS Code, Chrome, ChatGPT, terminals) using **"Oi Nex"** wake word or **`Alt+Space` / `⌥+Space`**, with a minimalist floating 3D particle pill and sub-second transcription.

## Highlights

- **ChatGPT Realtime included** — uses your existing ChatGPT Plus/Pro subscription via 1-click Sign in with ChatGPT (or auto-detects `~/.codex/auth.json` if you use Codex CLI). No separate API billing required.
- **Groq Whisper Large v3 Turbo (~250ms)** — free tier alternative with background chunked streaming.
- **Jarvis 3D Particle Pill** — floating `#050505` Dynamic Island pill that never steals focus from your active app, smoothly morphing into `#F28B54` orange while reacting to your voice.
- **Effortless Microphone Picker** — switch microphones in 1 click from the System Tray or Settings with a live audio-level meter.
- **Hands-free or Push-to-Talk** — wake up with `"Oi Nex"` / `"Nex"` (with 5-sample local Voice Match) or press `Alt+Space` (`⌥+Space` on macOS).
- **Paste or Paste + Enter** — choose between dictating into documents (paste only) or auto-sending in chat apps (paste + Enter), always restoring your previous clipboard.

## Quick Start (Development)

```bash
npm install
npm run start
```

## Build Installers

```bash
npm run dist:win   # Windows (.exe NSIS + portable)
npm run dist:mac   # macOS (.dmg arm64 + x64)
```

Pushing a git tag `v*` triggers `.github/workflows/release.yml` to automatically build and publish Windows + macOS installers on GitHub Releases.

## License

MIT
