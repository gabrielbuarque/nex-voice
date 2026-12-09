# DESIGN.md — Nex Voice Design System

Direction: **Ambient Restraint (Wispr Flow + Grok Voice) meets `nnex.us` Warm Obsidian**.
Zero generic SaaS AI-slop: no rainbow neon gradients, no nested bordered boxes inside bordered cards, no decorative clutter.

## 1. Color Tokens

| Token | Value | Role |
|---|---|---|
| `--bg-pill` | `#050505` (`rgba(5,5,5,0.94)`) | Floating voice pill surface (approved master) |
| `--bg-canvas` | `#0E0E0D` | Onboarding & Settings window ground (`nnex.us` obsidian) |
| `--bg-surface` | `#171715` | Elevated setting groups / interactive cards |
| `--bg-surface-hover` | `#1F1F1C` | Subtle hover elevation |
| `--border-hairline` | `rgba(242, 240, 234, 0.09)` | Crisp 1px structural separation |
| `--border-active` | `rgba(242, 139, 84, 0.42)` | Active selection / focused input |
| `--ink-primary` | `#F2F0EA` | Primary warm ink text |
| `--ink-muted` | `#8B8982` | Secondary labels, hints, metadata |
| `--accent` | `#F28B54` | Signature `nnex.us` orange — Jarvis active core, live mic meter, primary CTA only |
| `--accent-peak` | `#FFAB78` | Highlight rim on high-energy Jarvis particles |
| `--danger` | `#EF4444` | Error state only |
| `--success` | `#34D399` | Connected / ready dot only |

## 2. Typography

- System geometric sans (`-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif`).
- Tight negative tracking (`-0.02em`) on titles; `font-variant-numeric: tabular-nums` on timers, latencies, and shortcuts.
- Sentence case everywhere. Concise, human Portuguese (BR) / English copy.

## 3. Approved Master Surface: Floating Voice Pill

- Fixed height `40px`, `border-radius: 999px`, `#050505` with `1px solid rgba(255,255,255,0.11)` and `backdrop-filter: blur(24px)`.
- **Dynamic Island width morphing:** explicit measured width transitioned over `320ms cubic-bezier(0.22, 1, 0.36, 1)` + subtle crossfade/slide on phase changes (`standby -> listening -> transcribing -> sent -> standby`).
- **Jarvis 3D Particle Core (`28px`):** 520 micro-particles on a 3D displaced Fibonacci sphere.
  - Standby: calm monochrome silver/white (`#FFFFFF`).
  - Listening / Transcribing: smooth color interpolation (`orangeMix`) to full `nnex.us` orange (`#F28B54` with `#FFAB78` rim peaks), reacting organically to live voice energy.
- **No "Enviar" button in the pill.** Only a mathematically centered `12x12` SVG `×` cancel button (`24x24` hit area) during listening, and a `"Tentar novamente"` button on error.
- **Anti-anxiety silence bar:** hairline 2px white progress bar at bottom edge appears only after `600ms` of silence.

## 4. Onboarding & Settings Hub (Wispr Flow Pattern)

- **3-step real-world interactive onboarding** (progressive disclosure, never a wall of settings):
  1. **Conectar voz:** Auto-detects `~/.codex/auth.json` (0 clicks!) or offers 1-click **"Entrar com ChatGPT"** OAuth, plus free **Groq API Key** option.
  2. **Escolher microfone:** Immediate hardware list with **live audio-level bar** so the user sees which mic is picking up their voice right now, plus a friendly Bluetooth headset tip.
  3. **Teste ao vivo ("Aha Moment"):** Real live text box where the user says **"Oi Nex"** or presses `Alt+Espaço` / `⌥+Espaço` and watches their speech turn into text immediately.
- **1-click Microphone Switcher:** Pinned at the top of Settings AND mirrored directly in the System Tray menu.
