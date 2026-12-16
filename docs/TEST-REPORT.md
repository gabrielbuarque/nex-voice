# Relatório de Testes — Nex Voice

Data: 2026-12-16 · Branch: `feat/engine-layout-and-offline-whisper` (base `main`, `v0.0.4`)

---

## 1. Testes Automatizados Executados

| Suite / Verificação | Comando | Resultado | Cobertura / Evidência |
| --- | --- | --- | --- |
| **TypeScript (tipagem estrita)** | `npm run typecheck` | **PASSOU (0 erros)** | Todo o frontend (`src/overlay`, `src/settings`, `src/lib`) |
| **Build de produção (Vite)** | `npm run build` | **PASSOU (7.97s)** | Gerou `dist/index.html`, `dist/settings.html` e bundles CSS/JS |
| **Testes unitários Rust** | `cargo test --manifest-path src-tauri/Cargo.toml` | **PASSOU (17/17)** | 0 falhas, 0 ignorados (0.07s) |

### Detalhamento dos 17 testes unitários Rust (`17 passed; 0 failed`)
- **Modo 100% offline (Fast Whisper opcional):**
  - `offline_engine_tests::offline_fallback_keeps_online_modes_when_model_not_downloaded`
  - `offline::tests::model_not_installed_when_missing_or_empty`
  - `offline::tests::detects_insufficient_disk_space_errors`
  - `offline::tests::status_exposes_manual_download_url_and_fast_whisper_id`
- **Atalho Fn (macOS):** `fn_shortcut::tests::fn_hold_starts_and_release_finishes_without_triggering_combinations`
- **Posicionamento do Overlay:** `overlay_position_tests::positions_overlay_in_area_including_offset_displays`, `store::overlay_tests::old_settings_keep_the_existing_overlay_style`
- **Dicionário:** `dictionary::tests::corrects_whole_words_without_cascading`, `dictionary::tests::prefers_longest_phrase_and_handles_unicode_and_literal_replacement`
- **Estilos de escrita:** `writing_profile_tests::app_profile_takes_precedence_and_manual_is_fallback`
- **Revisão de texto (Polish):**
  - `polish::tests::keeps_dictation_and_examples_as_data`
  - `polish::tests::plan_stream_requires_completed_nonempty_output`
  - `polish::tests::rejects_empty_and_truncated_responses`
  - `polish::tests::sends_dictation_and_accepts_formatted_response`
- **Ativação por voz (Wake Word):**
  - `wakeword::tests::finds_valid_length_when_unconstrained_path_is_too_short`
  - `wakeword::tests::old_profiles_keep_default_phrase`
  - `wakeword::tests::enrolled_phrase_matches_and_unrelated_rejects`

---

## 2. Verificação de Invariantes e Áreas Aprovadas

- **Segurança de segredos (`store.rs`, `plan_auth.rs`, `auth.rs`):** Chaves e tokens permanecem apenas no cofre do sistema (`keyring`); `~/.codex/auth.json` é somente leitura.
- **Proteção de foco e colagem (`paste.rs`, `tauri.conf.json`):** `overlay` com `focus: false` e verificação de janela em foco antes de colar.
- **Tamanho do instalador e modo offline opcional (`offline.rs`):** Nenhum peso de modelo é embutido no bundle; download é manual ou sob demanda via streaming com barra de progresso, cancelamento, detecção de erro de rede/disco cheio e ativação sem reiniciar.
- **Layout "Motores e contas" (`SettingsApp.tsx`, `settings.css`):** Hierarquia em 5 seções (Contas e chaves, Transcrição + Fast Whisper offline, Revisão de texto, Estilos de escrita, Métricas e benchmark), campos alinhados (`280px`), contraste aprimorado e consistência com Design v2.

---

## 3. Observações / Itens Manuais

- **Aviso não bloqueante em Rust:** `hold_to_talk` em `ActiveSession` (`src-tauri/src/lib.rs:93`) gera 1 warning de compilação (pré-existente na `main`).
- **Validação manual recomendada após abrir o app:** conferir visualmente a aba **Motores e contas** em 880×640 e testar o fluxo de download/cancelamento do Fast Whisper com conexão real.
