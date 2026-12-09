# AGENTS.md — Nex Voice (Rust + Tauri v2)

You own this codebase and evolve it cleanly. Prefer simple, verifiable, low-memory native changes over speculative abstractions.

## What this repo is

**Nex Voice** is an open-source, cross-platform (**Windows & macOS**) voice dictation app built with **Rust + Tauri v2** (~10–18 MB RAM, ~8 MB installer). It combines a minimalist floating `#050505` Jarvis 3D particle pill with an **ElevenLabs Light Editorial** onboarding & settings hub, **ChatGPT Realtime** (OAuth PKCE or read-only `~/.codex/auth.json`), and **Groq Whisper Large v3 Turbo** (~250ms).

## Architecture

- `src-tauri/src/audio.rs` — Native `cpal` cross-platform microphone capture on a dedicated thread, live 16-band vocal energy emitter (`voice:level`), adaptive noise-floor speech detection, 16kHz trimmed WAV encoder, and 24kHz PCM base64 streaming frames.
- `src-tauri/src/store.rs` — Settings JSON (`dirs::config_dir()/nex-voice/settings.json`) + strict OS-encrypted secrets via `keyring` (Windows Credential Manager / macOS Keychain). Never falls back to plaintext.
- `src-tauri/src/auth.rs` — Read-only `~/.codex/auth.json` detection + built-in 1-click "Sign in with ChatGPT" OAuth 2.0 PKCE (`http://localhost:1455/auth/callback`) with token refresh.
- `src-tauri/src/realtime.rs` — Native `tokio-tungstenite` WebSocket to OpenAI Realtime API (`gpt-realtime-2.1` + `gpt-4o-mini-transcribe`) with pre-connect audio buffering so no early speech is dropped.
- `src-tauri/src/transcribe.rs` — Native `reqwest` multipart transcription for Groq (`whisper-large-v3-turbo`) and OpenAI Platform (`gpt-4o-mini-transcribe`) with 15s timeouts.
- `src-tauri/src/paste.rs` — Native foreground window identity guard (Windows `GetForegroundWindow` / macOS frontmost PID) + `arboard` clipboard preservation + `enigo` `Ctrl+V` / `Cmd+V` (+ optional `Enter`). Refuses to auto-paste into a different window if focus changed while transcribing.
- `src-tauri/src/lib.rs` — Tauri v2 windows (`overlay` non-focusable transparent pill + `settings` ElevenLabs Hub), System Tray with 1-click microphone submenu, global shortcut (`Alt+Space` / `⌥+Space`), session orchestration with Realtime → Groq fallback and retry.
- `src/overlay/` — Ultra-lightweight React presentation for the `#050505` Dynamic Island pill + 520-particle `JarvisCore` Canvas (no browser mic/AudioContext capture).
- `src/settings/` — ElevenLabs Light Editorial 3-step real-world Onboarding + 2-column Hub wired to Rust `cpal` mics & live 20-bar audio meter.

## Non-negotiable invariants

1. **Secrets stay strictly in Rust + OS `keyring`.** Frontend never receives raw bearer tokens or API keys, and secrets are never persisted in plaintext.
2. **Never steal focus from the active app.** The `overlay` window stays `focus: false` and click-through outside the pill.
3. **Never paste into the wrong window.** Capture foreground window identity at start of speech and verify before injecting keystrokes.
4. **Never write to `~/.codex/auth.json`.** Strictly read-only.
5. **Follow `DESIGN.md`** as the user-provided Superwhisper design reference for future design work. Preserve the approved floating pill; its previous design is documented in `DESIGN-pill-approved.md`. The existing UI has not yet been redesigned to match the new reference.

## Commands

```bash
npm run typecheck          # TypeScript strict check
npm run build              # Vite frontend bundle (dist/)
npx tauri dev              # Run native Rust + Vite locally (requires Rust toolchain)
npx tauri build            # Build native installer (.exe/.msi or .dmg)
```
