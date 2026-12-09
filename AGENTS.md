# AGENTS.md — Nex Voice

You own this codebase and evolve it cleanly. Prefer simple, verifiable changes over speculative abstractions.

## What this repo is

**Nex Voice** is an open-source, cross-platform (Windows & macOS) hands-free voice dictation desktop app inspired by Wispr Flow / Superwhisper, with a Jarvis-style 3D particle pill and zero-cost real-time transcription via the user's ChatGPT subscription (`gpt-realtime-2.1` + `gpt-4o-mini-transcribe`) or Groq Whisper Large v3 Turbo (~250ms).

## Architecture

- `electron/main.ts` — App lifecycle, frameless always-on-top non-focusable pill overlay window, Settings/Onboarding window, System Tray (with quick microphone switcher & mode toggle), global shortcut (`Alt+Space` / `Option+Space`), and IPC handlers.
- `electron/store.ts` — Typed settings persistence with OS-level encryption via Electron `safeStorage` (Windows DPAPI / macOS Keychain) for tokens and API keys. Never persist raw secrets in plain JSON.
- `electron/auth.ts` — ChatGPT OAuth 2.0 PKCE login (`https://auth.openai.com/oauth/authorize` -> `http://localhost:1455/auth/callback`) plus automatic read-only fallback to `~/.codex/auth.json` when Codex CLI is already signed in. Never writes to `~/.codex/auth.json`.
- `electron/realtime.ts` — Local WebSocket bridge in main process connecting to OpenAI Realtime API (`wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1`) with the bearer token strictly kept in the main process (never sent to renderer).
- `electron/transcribe.ts` — Fast REST transcription for Groq (`whisper-large-v3-turbo`) and OpenAI Platform (`gpt-4o-mini-transcribe`).
- `electron/paste.ts` — Cross-platform text injection into the currently focused app (saves clipboard -> writes transcript -> simulates `Ctrl+V` on Windows / `Cmd+V` on macOS -> optional `Enter` -> restores original clipboard).
- `electron/preload.ts` — Strict `contextBridge` API exposed as `window.nexApi`.
- `src/overlay/` — Frameless transparent pill window (`#050505` Dynamic Island morph + `JarvisCore` 3D particle sphere + Silero VAD + wake word `"Oi Nex"` / `"Nex"` + 5-step Voice Match training).
- `src/settings/` — Warm obsidian Hub + Wispr Flow-style interactive real-world Onboarding + 1-click Microphone picker with live audio meter.
- `src/lib/` — Shared pure browser DSP (`audio.ts`, `voiceprint.ts`, `jarvis-core.tsx`).

## Non-negotiable invariants

1. **Secrets stay in the Electron main process.** Renderer receives only `{ connected, source, expiresAt, hasGroqKey, hasOpenAiKey }`, never raw bearer tokens or API keys.
2. **Never steal focus from the user's active app.** The pill overlay window must stay `focusable: false` (except briefly if needed, prefer zero focus steal) so global paste lands cleanly in whatever app the user was typing in.
3. **Never touch `~/.codex/auth.json` for writing.** Read-only detection only; tokens acquired by Nex Voice's own OAuth flow live in Nex Voice's encrypted `safeStorage` store.
4. **Always respect `DESIGN.md`.** The floating pill (`#050505` + `JarvisCore` `#F28B54` orange on listen/transcribe) is an approved master reference — do not clutter it with extra borders, gradients, or oversized elements.
5. **Microphone switching must stay effortless.** Always expose live microphone selection in both Settings/Onboarding (with real-time audio meter) and the System Tray menu.

## Commands

```bash
npm run typecheck     # Strict TypeScript check across electron/ and src/
npm run build         # Vite renderer build + esbuild Electron bundle
npm run dev           # Hot-reload renderer + Electron main
npm run dist:win      # Build Windows NSIS + portable .exe
npm run dist:mac      # Build macOS universal/arm64/x64 .dmg
```

## Verification before claiming done

- Run `npm run typecheck` and `npm run build` — both must exit 0.
- For UI changes, check `DESIGN.md` compliance (no nested borders, centered icons, smooth transitions).
- For paste/hotkey/auth changes, verify both error handling and resource cleanup (WebSocket close, AudioContext stop, shortcut unregister on quit).

## Agent skills

- Read `DESIGN.md` before changing any visual component, window chrome, or onboarding step.
- Keep commits small, focused, and verifiable.
