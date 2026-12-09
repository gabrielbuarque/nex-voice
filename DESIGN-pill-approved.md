# DESIGN.md — Nex Voice Design System

Direction: **Unified Obsidian Pill Design System** — the approved Master `#050505` Jarvis Particle Pill defines the visual language across the entire application (Floating Pill, 5x Training Card, Onboarding, and 2-Column Studio Hub), pairing `#050505` / `#0E0E0D` obsidian specular surfaces and `nnex.us` orange (`#F28B54`) with ElevenLabs-grade `Instrument Serif` + `Inter` editorial hierarchy.

## 1. Unified Obsidian Tokens (All Surfaces)

| Token | Value | Role |
|---|---|---|
| `--canvas` | `#050505` | Master obsidian ground (identical to the floating pill) |
| `--canvas-soft` | `#090908` | Sidebar, recessed meters, input wells |
| `--surface-card` | `#0E0E0D` | Elevated obsidian cards (`20px` radius, `1px solid rgba(255,255,255,0.09)`, top specular hairline) |
| `--surface-strong` | `#171715` | Chips, keyboard shortcuts, switch track |
| `--ink` | `#F2F0EA` | Warm `nnex.us` off-white primary ink & display titles |
| `--ink-action` | `#FFFFFF` | High-contrast white pill CTAs with `#050505` ink (matches pill retry CTA) |
| `--body` | `rgba(242,240,234,0.72)` | Secondary body copy |
| `--muted` | `#8B8982` | Captions, hints, metadata (`nnex.us` muted stone) |
| `--accent-voice` | `#F28B54` | `nnex.us` orange strictly for active voice energy, mic selection, live meter bars, active switches, and JarvisCore listening state |
| `--accent-voice-hi` | `#FFAB78` | Rim highlight on active 3D JarvisCore particles |

## 2. Typography

- **Display Headings:** `Instrument Serif` (fallback `Georgia, serif`), weight `400`, `36px–38px`, `-0.015em` tracking.
- **UI & Body:** `Inter` (`400 / 500 / 600`), `tabular-nums` on timers, latency, and step counters.

## 3. Signature Visual Anchor: Jarvis 3D Particle Core

- Shared across the Floating Pill (`28px`), 5x Training Card (`76px`), and Hub/Onboarding `BrandMark` (`24px`, live audio-reactive).
- 520 micro-particles, silver/white in standby → smooth `#F28B54` / `#FFAB78` orange transition when listening, training, or transcribing.

## 4. Approved Master Surface: Floating Voice Pill

- Fixed height `40px`, `border-radius: 999px`, `#050505` obsidian with `1px solid rgba(255,255,255,0.11)` and `backdrop-filter: blur(24px)`.
- **Dynamic Island width morphing:** measured width transitioned over `320ms cubic-bezier(0.22, 1, 0.36, 1)`.
- Centered `12x12` SVG `×`, `"Tentar novamente"` on error, hairline silence bar delayed `600ms`.
