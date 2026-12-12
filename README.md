<div align="center">

<img src="public/favicon.svg" width="96" alt="Nex Voice" />

# Nex Voice

### Fale. Solte a tecla. O texto aparece. ✨

Ditado por voz **ultrarrápido** e open-source para **macOS** e **Windows** —
feito em **Rust + Tauri v2**, sem o peso do Electron.

![Rust](https://img.shields.io/badge/Rust-000000?style=for-the-badge&logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri_v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![macOS](https://img.shields.io/badge/macOS-000000?style=for-the-badge&logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-F28B54?style=for-the-badge)

</div>

---

## 🎙️ O que é isso?

Você segura uma tecla, fala, e o texto cai **exatamente onde você está digitando** — no navegador, no Slack, no VS Code, no que for.
Sem abrir janela, sem copiar e colar na mão, sem roubar o foco.

> Pense em um *Wispr Flow* open-source, leve e com cara de ficção científica.

## 🚀 Destaques

| | |
|---|---|
| ⚡ **Rápido de verdade** | Captura de áudio nativa em Rust (`cpal`) e WebSockets (`tokio-tungstenite`). Nada de Electron comendo sua RAM. |
| 🧠 **ChatGPT Realtime incluso** | Use sua assinatura ChatGPT Plus/Pro com 1 clique em *Sign in with ChatGPT* (ou detecta o `~/.codex/auth.json` do Codex CLI). |
| 🏎️ **Groq Whisper Large v3 Turbo** | ~250 ms no plano grátis, com fallback automático. |
| 🫧 **Pílula Jarvis 3D** | Uma Dynamic Island flutuante que nunca rouba o foco e reage à sua voz, mudando de preto `#050505` para laranja `#F28B54`. |
| 🌍 **Overlay que te segue** | Escolha o estilo (Pílula ou Dynamic Island) e o canto da tela. Com vários monitores, ele aparece onde o seu mouse está. |
| ⌨️ **Segure o Fn e fale** | No macOS, *push-to-talk* com a tecla **Fn**. Solta, e o texto é enviado. |
| 👋 **Mãos livres: "Oi Nex"** | Treine a sua palavra de ativação e chame o Nex sem encostar no teclado. |
| 🎚️ **Microfone em 1 clique** | Medidor de 20 barras ao vivo nas Configurações e troca instantânea direto da bandeja do sistema. |
| 🛡️ **Colagem segura** | Confere a janela ativa antes de colar ou apertar Enter, e restaura o seu clipboard depois. |
| 🔐 **Chaves protegidas** | Credenciais ficam no Keychain do sistema (`keyring`), nunca em arquivo solto. |

## 📦 Instalação

Baixe o `.dmg` (Apple Silicon / Intel) ou o `.exe` (Windows) na página de **[Releases](../../releases)**.
Os instaladores são gerados automaticamente por `.github/workflows/release.yml`.

**No macOS**, na primeira vez o sistema vai pedir permissões — é normal:

- 🎤 **Microfone** — para ouvir você
- ⌨️ **Acessibilidade / Monitoramento de Entrada** — para detectar o **Fn** e colar o texto

## 🛠️ Rodando localmente

Precisa de **Node.js 22+** e do [toolchain Rust](https://rustup.rs/).

```bash
npm install
npx tauri dev
```

Para gerar o app:

```bash
npm run tauri build
```

## 🧱 Por dentro

```
src/           → interface (React + TypeScript): overlay, configurações, onboarding
src-tauri/     → núcleo em Rust: áudio, atalhos, colagem, motores de transcrição
design/        → protótipos e sistema visual (veja DESIGN.md)
```

Quer mexer? Leia o [AGENTS.md](AGENTS.md) (arquitetura e regras) e o [DESIGN.md](DESIGN.md) (sistema visual).
O histórico de mudanças está no [CHANGELOG.md](CHANGELOG.md).

## 🤝 Quem faz isso acontecer

<table>
  <tr>
    <td align="center" width="260">
      <a href="https://github.com/gabrielbuarque">
        <img src="https://github.com/gabrielbuarque.png" width="96" style="border-radius:50%" alt="Gabriel Buarque" /><br />
        <b>Gabriel Buarque</b>
      </a><br />
      <sub>Criador do Nex Voice<br />Arquitetura, motores de voz e design</sub>
    </td>
    <td align="center" width="260">
      <a href="https://github.com/lucasbuarque23">
        <img src="https://github.com/lucasbuarque23.png" width="96" style="border-radius:50%" alt="Lucas Buarque" /><br />
        <b>Lucas Buarque</b>
      </a><br />
      <sub>Contribuidor<br />Permissões de microfone no macOS, ditado com Fn, overlay móvel e multi-monitor</sub>
    </td>
  </tr>
</table>

Achou um bug ou teve uma ideia? Abra uma *issue* ou mande um PR. Toda ajuda é bem-vinda 💛

## 📄 Licença

[MIT](LICENSE) — use, modifique e compartilhe à vontade.

<div align="center">

Feito com ☕, Rust e muita fala.

</div>
