# Nex Voice

Ultra-fast open-source voice dictation for **Windows** and **macOS** — built in **Rust + Tauri v2**.

- **Tiny & native:** native Rust audio capture (`cpal`), WebSockets (`tokio-tungstenite`), OS Keychain (`keyring`), and global paste (`enigo` + `arboard`). No Electron memory bloat.
- **ChatGPT Realtime included:** uses your existing ChatGPT Plus/Pro subscription via 1-click Sign in with ChatGPT (or auto-detects `~/.codex/auth.json` if you use Codex CLI).
- **Groq Whisper Large v3 Turbo (~250ms):** free-tier alternative with automatic fallback.
- **Jarvis 3D Particle Pill:** floating `#050505` Dynamic Island pill that never steals focus, smoothly morphing into `#F28B54` orange while reacting to your voice.
- **Effortless 1-Click Microphone Picker:** live 20-bar audio meter in Settings/Onboarding + instant switching directly from the System Tray.
- **Window-safe Paste:** verifies your active window didn't change before pasting or pressing Enter, and restores your previous clipboard.

## Install (Windows & macOS)

Download the latest `.exe` (Windows) or `.dmg` (Apple Silicon / Intel Mac) from **GitHub Releases**, built automatically by `.github/workflows/release.yml`.

## Local Development

Requires Node.js 22+ and the [Rust toolchain](https://rustup.rs/).

```bash
npm install
npx tauri dev
```

## License

MIT
