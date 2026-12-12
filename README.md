<div align="center">

# Nex Voice

**Voice dictation that types where you are. Hold a key, speak, release.**

Open-source, native and fast, for macOS and Windows. Built with Rust and Tauri v2.

[![Release](https://img.shields.io/github/v/release/gabrielbuarque/nex-voice?include_prereleases&style=flat-square&color=F28B54&label=release)](../../releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-050505?style=flat-square)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-050505?style=flat-square)
![Rust](https://img.shields.io/badge/Rust-2021-050505?style=flat-square&logo=rust)
![Tauri](https://img.shields.io/badge/Tauri-v2-050505?style=flat-square&logo=tauri)

[Download](../../releases) · [Features](#features) · [How it works](#how-it-works) · [Build from source](#build-from-source) · [Contributing](#contributing)

</div>

---

## Overview

Nex Voice turns speech into text in whatever app has your focus: browser, editor, chat, email. A small floating pill shows that it is listening, reacts to your voice, and never takes focus away from what you are typing in.

It is a native app. Audio capture, networking, clipboard and keyboard injection all run in Rust, so there is no Electron runtime: roughly **10–18 MB of RAM** and an installer of about **8 MB**.

## Features

**Dictation**
- **Push-to-talk and toggle.** Global shortcut (`Alt+Space` by default). On macOS you can also hold **Fn** to talk and release to send.
- **Hands-free wake word.** Train your own "Oi Nex" with five voice samples and start dictating without touching the keyboard.
- **Text polish.** Optional cleanup of spoken language: filler words, false starts and repetitions are removed while names, numbers and meaning are kept.
- **Personal dictionary.** Replacement rules for names, jargon and acronyms, applied before the text is pasted.

**Engines**
- **ChatGPT Realtime.** Use your existing ChatGPT Plus/Pro plan through one-click *Sign in with ChatGPT* (OAuth 2.0 PKCE). If you use Codex CLI, `~/.codex/auth.json` is detected automatically, read-only.
- **Groq Whisper Large v3 Turbo.** Around 250 ms on the free tier, also used as automatic fallback when Realtime fails.
- **OpenAI Platform** transcription with your own API key.

**Interface**
- **Dynamic Island overlay.** A `#050505` pill that morphs with your voice and turns orange `#F28B54` while it listens. It is click-through outside the pill and never steals focus.
- **Placement.** Choose the overlay style and screen corner. With several displays it appears on the monitor your cursor is on.
- **Microphone picker.** Live 20-bar level meter in Settings and instant switching from the system tray.
- **History.** Local dictation history with timestamps, latency and engine used.

**Safety**
- **Paste goes to the focused field.** Text is pasted into the field focused when you finish speaking. If nothing can receive it (desktop, taskbar), it is only copied to the clipboard and the app tells you.
- **Clipboard restored.** Your previous clipboard text is put back right after pasting.
- **Secrets in the OS keychain.** API keys and tokens live in Windows Credential Manager or macOS Keychain, never in plain text and never exposed to the UI layer.

## How it works

```mermaid
flowchart LR
    A[Microphone<br/>cpal] --> B{Engine}
    B -->|primary| C[ChatGPT Realtime<br/>WebSocket]
    B -->|fallback| D[Groq Whisper<br/>HTTPS]
    C --> E[Dictionary<br/>+ optional polish]
    D --> E
    E --> F[Focused field<br/>Cmd/Ctrl+V]
    A -.level.-> G[Overlay pill<br/>React + Canvas]
```

| Layer | Technology |
|---|---|
| Core | Rust, Tauri v2 |
| Audio capture | `cpal` |
| Realtime / HTTP | `tokio-tungstenite`, `reqwest` |
| Secrets | `keyring` (Keychain / Credential Manager) |
| Paste | `arboard` + `enigo` |
| UI | React, TypeScript, Vite |

## Install

Download the latest installer from **[Releases](../../releases)**:

- **macOS:** `.dmg` for Apple Silicon and Intel.
- **Windows:** `.exe` installer.

Installers are built by the workflow in [`.github/workflows/release.yml`](.github/workflows/release.yml).

### macOS permissions

On first launch macOS asks for three permissions. Nex Voice needs all of them:

| Permission | Why |
|---|---|
| Microphone | Capture your voice |
| Accessibility | Send the paste keystroke to the focused app |
| Input Monitoring | Detect the **Fn** key for hold-to-talk |

If a permission is missing, open *System Settings › Privacy & Security*, enable Nex Voice, and reopen the app. Without Accessibility, the text is copied to the clipboard so you can paste it yourself with ⌘V.

## Build from source

Requirements: **Node.js 22+** and the [Rust toolchain](https://rustup.rs/).

```bash
npm install
npx tauri dev          # run the app with hot reload
```

```bash
npm run typecheck      # TypeScript strict check
npm run build          # frontend bundle
npx tauri build        # native installer (.dmg / .exe)
```

## Project structure

```
src/
  overlay/        floating pill (React + Canvas particle core)
  settings/       onboarding and settings hub
  lib/            history, chimes, Tauri API bindings
src-tauri/src/
  audio.rs        microphone capture, level meter, speech detection
  realtime.rs     ChatGPT Realtime WebSocket client
  transcribe.rs   Groq and OpenAI transcription
  paste.rs        focus guard, clipboard-safe paste
  store.rs        settings and keychain-backed secrets
  wakeword.rs     "Oi Nex" training and detection
  lib.rs          windows, tray, shortcuts, session orchestration
design/           design prototypes (see DESIGN.md)
```

Architecture notes and engineering rules are in [AGENTS.md](AGENTS.md). The visual system is documented in [DESIGN.md](DESIGN.md). Release notes are in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Issues and pull requests are welcome.

1. Fork the repository and create a branch from `main`.
2. Run `npm run typecheck` and `cargo test` (inside `src-tauri/`) before opening a PR.
3. Keep changes focused, and explain the user-visible effect in the PR description.

Please read the invariants in [AGENTS.md](AGENTS.md) first. In short: secrets stay in Rust and the keychain, the overlay never steals focus, and text is never written outside the focused window.

## Authors

| | |
|---|---|
| **[Gabriel Buarque](https://github.com/gabrielbuarque)** | Creator and maintainer. Architecture, voice engines, design system. |
| **[Lucas Buarque](https://github.com/lucasbuarque23)** | macOS microphone onboarding and permissions, hold-Fn dictation, movable overlay with multi-monitor placement, paste reliability fixes. |

## License

Released under the [MIT License](LICENSE).
