<div align="center">

<img src="public/favicon.svg" width="88" alt="Nex Voice" />

# Nex Voice

**Talk. It types. Anywhere.**

Open-source voice dictation for **Windows** and **macOS**.
Native, tiny (~10–18 MB RAM) and hands-free: say *"Oi Nex"* and just speak.

[![Release](https://img.shields.io/github/v/release/gabrielbuarque/nex-voice?color=f28b54&labelColor=050505)](https://github.com/gabrielbuarque/nex-voice/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-f28b54?labelColor=050505)](LICENSE)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%20v2-f28b54?labelColor=050505)](https://tauri.app)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-f28b54?labelColor=050505)](CONTRIBUTING.md)

[Download](https://github.com/gabrielbuarque/nex-voice/releases) · [Features](#features) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

</div>

---

## What is it?

Nex Voice turns your voice into text in whatever app you are using: chat, editor, browser, email. Hold a shortcut (or just say your wake phrase), speak, and the text lands in the field that has focus when you finish. A small floating island at the top of your screen reacts to your voice and never steals focus.

It is a native app written in Rust, not an Electron wrapper, so it stays out of your way: ~8 MB installer, ~10–18 MB of RAM.

## Who is it for?

- People who write a lot (messages, emails, prompts, docs) and think faster than they type.
- Developers who talk to AI assistants all day and want to dictate prompts hands-free.
- Anyone who uses a ChatGPT Plus/Pro plan or a free Groq key and does not want yet another subscription.
- Portuguese and English speakers: both are first-class, with an automatic mode.
- People who care about privacy: keys live in the OS keychain, audio is never saved.

## Features

| | |
|---|---|
| **Hands-free** | Say your own wake phrase (default "Oi Nex"). Train it with 5 samples, optionally lock it to your voice with Voice Match, and see why a detection failed in the diagnostics. |
| **Hold to talk** | Global shortcut (`Alt+Space`, `⌥+Space` on Mac, plus optional `Fn` on Mac). |
| **Pastes where you are** | Text goes to the field focused when you finish, restores your clipboard, and only copies if nothing can receive it. Optional Enter to send. |
| **Two engines, auto fallback** | ChatGPT Realtime (sign in with your plan, no API key) or Groq Whisper Large v3 Turbo (~250 ms), plus OpenAI. Automatic mode falls back when one fails. |
| **Optional text review** | Cleans punctuation and style with a ChatGPT model you choose, with writing styles per app (e.g. formal in your browser, casual in chat). |
| **Dictionary** | Teach it names and jargon, or fix a word straight from your history. |
| **Dynamic Island** | A black pill at the top of your screen with a live particle core, delivery animation, sizes, motion levels and a quiet mode for meetings. |
| **Adaptive** | Calibrates to your background noise and your natural pauses. |

## Install

Download the installer for your system from [**Releases**](https://github.com/gabrielbuarque/nex-voice/releases):

- **Windows:** `.exe` / `.msi`
- **macOS:** `.dmg` (Apple Silicon and Intel). On first run, allow Microphone (and Input Monitoring if you enable `Fn`).

Then follow the 3-step onboarding: pick your microphone, connect an engine, train your wake phrase.

## Privacy and security

- API keys and tokens live **only** in Rust and the OS keychain (Windows Credential Manager / macOS Keychain). The UI never sees them and they are never written in plaintext.
- Audio is processed for transcription and is **not stored**. Wake-phrase training keeps only acoustic features, never raw audio.
- `~/.codex/auth.json` is read-only. Nex Voice never writes to it.
- The overlay never takes focus and never writes outside the focused window.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Build from source

Requires Node.js 22+ and the [Rust toolchain](https://rustup.rs/).

```bash
git clone https://github.com/gabrielbuarque/nex-voice.git
cd nex-voice
npm install
npx tauri dev        # run locally
npx tauri build      # build the installer
npm run typecheck    # TypeScript check
```

Architecture, invariants and design rules are in [AGENTS.md](AGENTS.md) and [DESIGN.md](DESIGN.md).

## Open source

Nex Voice is free software under the [MIT License](LICENSE). Use it, fork it, ship it.

Contributions are very welcome: bug reports, ideas, translations, docs, code.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) to set up and open a pull request.
- Follow our [Code of Conduct](CODE_OF_CONDUCT.md).
- Look for issues labeled `good first issue`.

## Credits

Built by [Gabriel Buarque](https://github.com/gabrielbuarque) with Rust, Tauri v2, React, `cpal`, `enigo`, `arboard` and `keyring`.

<div align="center"><sub>If Nex Voice saves you time, leave a ⭐ on the repo.</sub></div>
