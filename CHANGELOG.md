# Changelog

All notable changes to Nex Voice are documented in this file.

## [0.0.4] - 2026-12-11

### Changed
- **Settings reorganized** into clear sections: Ativação por voz (hands-free), Ditado (sensitivity, pause, paste), Aparência e sons, Dicionário, and Motores e contas (accounts and keys first, then transcription engine, then optional text review). Every ambiguous option now explains what it does.
- Sound toggles now come after the master "Sons de confirmação" switch.

### Added
- Custom wake phrase, wake feedback ("was it right?") and learned rejections, wake test mode.
- Writing styles per app (Windows), adaptive pause, quiet mode, island size and motion level, per-event sounds, review-time breakdown.
- README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY and GitHub templates for open source.

### Added
- ChatGPT plan connection for optional dictation polishing, with model, reasoning effort, custom instructions and locally measured review times.
- Wake-word diagnostics and separate sensitivity controls for wake detection and dictation.

### Changed
- Calibrate wake-word matching against variation in the saved voice samples.
- Refine the Dynamic Island text and the particle-core delivery animation.

### Fixed
- Prevent the Dynamic Island from repeatedly growing during width measurement.
- Preserve valid wake-word match boundaries and advance the audio window through silence.
- Store the ChatGPT plan connection in bounded OS-keyring entries.

## [0.0.3] - 2026-12-09

### Added
- **Dynamic Island overlay**: the floating pill is now a PC dynamic island flush with the top edge of the screen (flat top, rounded bottom, inverted corners). It grows downward and shows live text on a second row.
- **Send animation**: an orb leaves the Jarvis core and lands on the text field; the text appears on landing. Falls back to the mouse position when the app does not expose the text cursor, and is skipped with "reduce motion" or when the target is on another monitor.
- **New app icon and favicon** (Jarvis Core), also regenerated for `.ico` / `.icns`.

### Changed
- **Design v2**: one black (`#050505`, the pill's) across the whole app, corner scale 24 / 18 / 12 with pill-shaped controls, Instrument Serif headings, inset row dividers and more breathing room. Prototype in `design/nex-voice-v2/`.
- **Paste target**: text goes to the field focused when the dictation ends (like Wispr Flow), even if you moved while speaking. With no window to receive it (desktop, taskbar) it only copies and says "Copiado, é só colar". This replaces the old "same window as the start" guard.
- The overlay is no longer draggable; it always sits at the top center.

### Fixed
- **Wake word training** dropped the quiet "Oi" (cut at 22% of peak), so some samples kept only "Nex" and short words like "não" could trigger it. The cut is now 10%, samples under 60% of the longest are discarded, and High sensitivity needs 2 template hits. Existing voice profiles should be retrained.

### Known limits
- macOS has no text-cursor target yet: the orb flies to the lower center of the screen.
- The app cannot tell whether the focused window has an editable field; with none, the text stays on the clipboard.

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
