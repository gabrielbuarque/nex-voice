---
name: verify-nex-voice
description: "Verify Nex Voice builds, types, design invariants, and Electron bundle before shipping changes."
---

# Verify Nex Voice

Run before declaring any change in `nex-voice` complete:

1. `npm run typecheck` — must exit 0 with zero TypeScript errors across `electron/` and `src/`.
2. `npm run build` — must emit `dist/index.html`, `dist/settings.html`, `dist-electron/main.cjs`, and `dist-electron/preload.cjs`.
3. Check invariants from `AGENTS.md`:
   - No raw tokens or API keys sent over IPC to renderer.
   - Overlay window remains `focusable: false` and `setIgnoreMouseEvents(true, { forward: true })` outside interactive pill elements.
   - `~/.codex/auth.json` is strictly read-only.
   - Microphone switching works in both Settings and System Tray.
4. Check `DESIGN.md`:
   - Pill remains `#050505`, 40px height, Dynamic Island width morph, centered SVG `×`, silver standby → `#F28B54` orange listening/transcribing.
   - No nested bordered boxes inside settings cards.
