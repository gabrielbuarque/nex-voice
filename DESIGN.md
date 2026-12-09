# DESIGN.md — Nex Voice Design System

Direction: **ElevenLabs Editorial Light (from `styles.refero.design`)** for the desktop Hub & Onboarding, paired with the **Approved Master `#050505` Jarvis Particle Pill** for ambient voice capture.

## 1. Hub & Onboarding Tokens (ElevenLabs Light Editorial)

| Token | Value | Role |
|---|---|---|
| `--canvas` | `#F5F5F5` | Airy stone-warm off-white page ground |
| `--canvas-soft` | `#FAFAFA` | Soft secondary wash |
| `--surface-card` | `#FFFFFF` | Pure white elevated cards (`20px` radius, `1px solid #E6E4E0`, zero heavy shadows) |
| `--surface-strong` | `#F0EFED` | Stone-tinted pills, segmented controls, icon wells |
| `--ink` | `#0C0A09` | High-contrast warm near-black ink & display titles |
| `--ink-action` | `#1C1917` | Signature ElevenLabs solid ink pill buttons (`rounded-full`) |
| `--body` | `#4E4E4E` | Readable neutral body copy |
| `--muted` | `#777169` | Captions, hints, secondary metadata |
| `--border` | `#E6E4E0` | Crisp low-contrast hairline border |
| `--accent-voice` | `#F28B54` | Reserved strictly for live voice energy / active mic indicator (`nnex.us` orange) |
| `--atmos-peach` | `#F4C5A8` | Whisper-soft atmospheric onboarding halo (decorative only) |
| `--atmos-mint` | `#A7E5D3` | Whisper-soft atmospheric onboarding halo (decorative only) |

## 2. Typography (ElevenLabs Duality)

- **Display Headings:** `Instrument Serif` (fallback `Georgia, serif`), weight `400`, generous editorial scale (`32px–40px`), tight `-0.02em` tracking.
- **UI & Body:** `Inter` (`400 / 500`), airy `+0.008em` tracking, `tabular-nums` on timers and latency.

## 3. Approved Master Surface: Floating Voice Pill

- Fixed height `40px`, `border-radius: 999px`, `#050505` obsidian with `1px solid rgba(255,255,255,0.11)` and `backdrop-filter: blur(24px)`.
- **Dynamic Island width morphing:** measured width transitioned over `320ms cubic-bezier(0.22, 1, 0.36, 1)`.
- **Jarvis 3D Particle Core (`28px`):** 520 micro-particles, silver/white in standby → smooth `#F28B54` / `#FFAB78` orange when listening/transcribing.
- Centered `12x12` SVG `×`, `"Tentar novamente"` on error, hairline silence bar delayed `600ms`.
