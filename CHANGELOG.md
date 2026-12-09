# Changelog

All notable changes to Nex Voice are documented in this file.

## [0.0.2] - 2026-12-09

### Added
- **Dictation History**: Local history tracking (`src/lib/history.ts`) with timestamps, latency, and engine metadata.
- **Redesigned Settings Hub & Onboarding**: Updated UI/CSS for Settings, Onboarding, and Overlay pill, plus SVG favicon and Inter typography.
- **macOS Ad-hoc Bundle Signing**: Configured `bundle.macOS.signingIdentity = "-"` so `.app` bundles are ad-hoc signed during release builds.

### Improved
- **Wake Word ("Oi Nex") Accuracy**: Tighter DTW calibration using median pairwise self-distance, stricter duration bounds, dual-half voiced energy checks, and head/tail endpoint verification to reject partial/false triggers.

### macOS Installation Note (Gatekeeper)
Until Apple Developer ID notarization is enabled, macOS may display `"Nex Voice.app" is damaged and can't be opened` on downloaded DMGs due to the browser quarantine flag. After dragging **Nex Voice** to `/Applications`, run once in Terminal:

```bash
xattr -cr "/Applications/Nex Voice.app"
```

## [0.0.1] - 2026-12-09

### Added
- Initial native Rust + Tauri v2 release for Windows (`.exe`/`.msi`) and macOS (Apple Silicon & Intel `.dmg`).
- Floating `#050505` Jarvis 3D particle overlay pill with click-through hit testing.
- Hands-free `"Oi Nex"` wake word detection with 5-sample local Voice Match calibration.
- Custom replacement dictionary (`src-tauri/src/dictionary.rs`) and smart dictation formatting (`src-tauri/src/polish.rs`).
- ChatGPT Realtime (OAuth PKCE / read-only `~/.codex/auth.json`), Groq Whisper Large v3 Turbo, and OpenAI Platform API support.
- OS keyring credential storage and foreground-window paste safety guard.
