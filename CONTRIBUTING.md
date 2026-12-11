# Contributing to Nex Voice

Thanks for helping. Nex Voice is MIT-licensed and open to everyone.

## Ways to help

- Report a bug or propose a feature (use the issue templates).
- Improve docs or translate the UI.
- Fix an issue, especially those labeled `good first issue`.

## Setup

Requires Node.js 22+ and the [Rust toolchain](https://rustup.rs/).

```bash
git clone https://github.com/<you>/nex-voice.git
cd nex-voice
npm install
npx tauri dev
```

Before opening a PR:

```bash
npm run typecheck
cd src-tauri && cargo check && cargo test
```

CI builds Windows and macOS. If you can, test on both; if you can only test on one, say so in the PR.

## Pull requests

1. Fork, then branch from `main` (`fix/short-name` or `feat/short-name`).
2. Keep the change small and focused. One idea per PR.
3. Explain what and why in the description; add screenshots for UI changes.
4. Update `CHANGELOG.md` under "Unreleased" for user-visible changes.
5. Be patient and kind in review.

## Non-negotiable rules

These protect users. PRs that break them will not be merged (details in [AGENTS.md](AGENTS.md)):

1. Secrets stay in Rust and the OS keychain. Never expose keys to the frontend or save them in plaintext.
2. The overlay never steals focus.
3. Never write to `~/.codex/auth.json`.
4. Never paste outside the focused window.
5. Follow the visual system in [DESIGN.md](DESIGN.md).

## Commits

Short, imperative, conventional style: `fix(paste): keep clipboard on failure`.

## Security

Do not open public issues for vulnerabilities. See [SECURITY.md](SECURITY.md).

By contributing you agree your work is released under the [MIT License](LICENSE) and you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
