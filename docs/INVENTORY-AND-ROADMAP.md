# Nex Voice — Inventário Atual e 20 Melhorias Prioritárias

Atualizado em: 2026-12-16 · Base: `main` (`v0.0.4`, commit `47a109f`)

---

## 1. Inventário Atual (Concluídas, Aprovadas e Prontas para Release)

### Prontas para release (já na `main`)
1. **Overlay Dynamic Island v2 (`src/overlay/`)**
   - Pílula fixa no topo (ou posição configurável) com cantos invertidos, fundo `#050505` e núcleo de partículas `JarvisCore` (`#F28B54`).
   - Janela transparente sem roubo de foco (`focus: false`) e click-through fora da pílula.
   - Animação de envio (`fly.ts`) com orb indo até o campo de texto (fallback para cursor do mouse; respeita redução de movimento).
2. **Captura de áudio nativa multiplataforma (`src-tauri/src/audio.rs`)**
   - Captura `cpal` em thread dedicada, medidor de 16/20 bandas em tempo real, detecção adaptativa de piso de ruído, WAV 16kHz e streaming PCM 24kHz.
   - Seleção de microfone na interface e no menu da bandeja (System Tray) + permissão nativa de microfone no macOS (`microphone_permission.rs`).
3. **Motores de transcrição e autenticação segura (`auth.rs`, `realtime.rs`, `transcribe.rs`, `store.rs`)**
   - ChatGPT Realtime via OAuth 2.0 PKCE ou leitura somente-leitura de `~/.codex/auth.json`.
   - Groq Whisper Large v3 Turbo e OpenAI Platform com fallback automático (`ChatGPT → Groq`) e timeout de 15s.
   - Credenciais armazenadas exclusivamente no cofre do sistema (`keyring`), nunca em texto puro nem enviadas ao frontend.
4. **Entrega inteligente no campo em foco (`paste.rs`)**
   - Cola no campo em foco ao final do ditado (`Ctrl+V` / `Cmd+V`, com opção `Colar + Enter`), preservando a área de transferência.
   - Sem janela receptora (desktop/barra de tarefas), copia e avisa sem escrever fora do foco.
5. **Ativação por voz e atalhos (`wakeword.rs`, `fn_shortcut.rs`)**
   - Atalho global (`Alt+Space` / `⌥+Space`), suporte a segurar `Fn` no macOS.
   - Frase de ativação personalizável, treino local em 5 amostras, Voice Match, sensibilidade separada (ativação vs ditado), modo de teste e diagnóstico exportável.
6. **Revisão de texto, estilos e dicionário (`polish.rs`, `plan_auth.rs`, `dictionary.rs`)**
   - Revisão opcional pelo plano ChatGPT com escolha de modelo, esforço de raciocínio e instruções personalizadas.
   - Estilos de escrita com detecção automática por aplicativo (Windows).
   - Dicionário de substituições + "Ensinar correção" direto do histórico recente.
7. **Hub de Ajustes e Onboarding (`src/settings/`)**
   - Onboarding em 4 passos com teste ao vivo, microfone, treino de voz e conexão de motor.
   - Hub 2 colunas em Design v2 com busca de ajustes, histórico local (`history.ts`), pausa adaptativa, modo discreto e sons por evento.
8. **Empacotamento e documentação open-source**
   - Workflow de release automatizado (`.github/workflows/release.yml`) para Windows (`.exe`/`.msi`) e macOS (Apple Silicon & Intel `.dmg`).
   - `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`.

### Em andamento local (fora da `main`, pendente de decisão/aprovação)
- Motor neural 96D de wake word (`tract-onnx` + `embedding_model.onnx` + `melspectrogram.onnx`).
- Revisão ultra-rápida via modelos Groq (`llama-3.3-70b-versatile`, `gpt-oss-120b`, `gpt-oss-20b`, `llama-3.1-8b-instant`) e Modo Fast.
- Botão de recompilação em dev (`scripts/dev-launcher.ps1`) e sonda experimental (`src-tauri/src/agent.rs` — **não deve ir para release**).

---

## 2. Top 20 Melhorias Prioritárias (Ordenadas por Impacto Imediato)

1. **Refinar layout da página "Motores e contas"** *(UI/UX · Impacto Crítico)* — Quebrar o bloco único de 10 linhas em seções claras (Contas, Transcrição, Revisão, Estilos, Benchmark), corrigir padding vertical das caixas de texto, alinhar campos à direita e elevar contraste.
2. **Remover sonda experimental (`agent.rs`) e exposição global `window.nexApi` antes de release** *(Segurança · Impacto Crítico)* — Evitar expor bridge global no `window` em produção e manter o binário limpo.
3. **Auto-updater nativo (Tauri Updater)** *(Retenção · Impacto Alto)* — Permitir atualizar o app em 1 clique sem baixar instalador manual do GitHub Releases.
4. **Suíte de testes automatizados no frontend (Vitest + Testing Library)** *(Qualidade · Impacto Alto)* — Cobrir `history.ts`, fluxo de dicionário, validação de estilos e estados de erro na UI (hoje só existem testes unitários em Rust).
5. **Notarização Apple Developer ID no macOS** *(Distribuição · Impacto Alto)* — Eliminar o aviso de quarentena (`xattr -cr`) que bloqueia novos usuários no macOS.
6. **Atalho global configurável na UI** *(UX · Impacto Alto)* — Permitir trocar `Alt+Space` / `⌥+Space` direto na aba Ditado (atualmente fixo no padrão ou manual no JSON).
7. **Detecção de aplicativo em foco para Estilos de Escrita no macOS** *(Paridade · Impacto Alto)* — Hoje o estilo automático por app funciona apenas no Windows; usar `lsappinfo` (já presente no repo) para paridade no macOS.
8. **Feedback explícito de erro de transcrição e botão "Tentar novamente" no Hub** *(Confiabilidade · Impacto Alto)* — Exibir motivo claro quando ChatGPT/Groq falharem ou expirarem, com ação direta de reconexão/retry.
9. **Validação imediata de chave API (Groq / OpenAI) ao salvar** *(UX · Impacto Médio-Alto)* — Testar a chave com uma chamada leve antes de marcar como conectada, evitando erros silenciosos no primeiro ditado.
10. **Exportar/Importar Dicionário e Estilos de Escrita (JSON)** *(Produtividade · Impacto Médio-Alto)* — Facilitar backup e migração entre Windows e macOS.
11. **Indicador visual de nível de ruído ambiente no treino de wake word** *(Precisão · Impacto Médio-Alto)* — Avisar durante o treino das 5 amostras se o microfone está muito baixo ou saturando.
12. **Filtro de histórico por data/motor + botão "Limpar histórico"** *(Privacidade/UX · Impacto Médio)* — Dar controle ao usuário sobre os ditados salvos em `localStorage`.
13. **Target real do cursor de texto no macOS para a animação de envio** *(Polimento · Impacto Médio)* — Usar Accessibility API (`AXFocusedUIElement` / `AXBoundsForRange`) em vez do fallback central inferior.
14. **Pre-aquecimento de conexão WebSocket/TLS ao acordar o app** *(Latência · Impacto Médio)* — Reduzir o tempo da primeira transcrição após períodos ociosos.
15. **Atalho rápido para alternar Modo Discreto e Revisão na bandeja do sistema** *(Produtividade · Impacto Médio)* — Permitir ligar/desligar revisão ou modo reunião sem abrir a janela de ajustes.
16. **Ação de "Desfazer último envio" / "Colar original sem revisão"** *(UX · Impacto Médio)* — Atalho rápido para substituir o texto revisado pelo original transcrito quando a revisão mudar demais o tom.
17. **Indicador de status de rede/offline na pílula e no Hub** *(Confiabilidade · Impacto Médio)* — Avisar imediatamente quando não houver internet antes de tentar transcrever.
18. **Acessibilidade completa (navegação por teclado, foco visível e contraste WCAG AA)** *(Acessibilidade · Impacto Médio)* — Garantir contraste >= 4.5:1 em textos secundários (`--ink-muted`) e navegação por Tab/Esc em todos os formulários.
19. **Telemetria local de economia de tempo (palavras/minuto e total ditado)** *(Engajamento · Impacto Baixo-Médio)* — Expandir o painel lateral do Início com palavras ditadas hoje/semana sem enviar dados externos.
20. **Modo 100% offline opcional (Fast Whisper sob demanda, fora do instalador)** *(Privacidade · Impacto Estratégico)* — Download manual sob demanda com barra de progresso, tratamento de falhas (queda de rede/disco cheio), cancelamento/retry e ativação sem reiniciar o app, mantendo o instalador leve (~8 MB) e os modos online intocados enquanto o modelo não for baixado.
