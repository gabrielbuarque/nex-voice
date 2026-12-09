---
name: verify-nex-voice
description: "Verify Nex Voice (Rust + Tauri v2) types, frontend build, Rust compilation, and design invariants."
---

# Verify Nex Voice

1. `npm run typecheck` — must exit 0.
2. `npm run build` — must emit `dist/index.html` and `dist/settings.html`.
3. Where Rust is installed (or via GitHub Actions): `cargo check --manifest-path src-tauri/Cargo.toml` and `npx tauri build`.
4. Verify invariants in `AGENTS.md` and `DESIGN.md`:
   - Secrets stored only in OS `keyring`, never plaintext, never sent to WebView.
   - Foreground window checked before global paste/Enter.
   - Pill `#050505` + `JarvisCore` `#F28B54` active; Hub & Onboarding ElevenLabs Editorial Light.
