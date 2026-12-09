import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import {
  disconnectChatGptOAuth,
  getChatGptAuthStatus,
  startChatGptOAuthLogin,
} from "./auth";
import {
  checkMacAccessibility,
  disposePasteHelper,
  pasteTextGlobally,
  warmPasteHelper,
} from "./paste";
import type { EngineStatus, MicDevice } from "./preload";
import { RealtimeRelay } from "./realtime";
import {
  getSecrets,
  getSettings,
  updateSecrets,
  updateSettings,
  type NexSettings,
  type PasteMode,
  type ResolvedEngine,
} from "./store";
import { transcribeWithRest } from "./transcribe";

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || "";
const isDev = !app.isPackaged && process.argv.includes("--dev");

let overlayWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let staticServer: Server | null = null;
let appBaseUrl = "";
let knownMics: MicDevice[] = [];
let currentHotkey = "";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
};

/**
 * Serves built renderer assets from 127.0.0.1 so Chromium runs in a real
 * Secure Context (required for Web Workers, Vosk WASM, ONNX VAD & getUserMedia).
 */
function startLocalAssetServer(): Promise<string> {
  if (isDev || DEV_SERVER_URL) {
    return Promise.resolve((DEV_SERVER_URL || "http://127.0.0.1:5179").replace(/\/$/, ""));
  }
  const distDir = join(__dirname, "../dist");
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = normalize(join(distDir, rel));
      if (!filePath.startsWith(distDir) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const mime = MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" });
      createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Could not bind local asset server"));
        return;
      }
      staticServer = server;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

const realtimeRelay = new RealtimeRelay((ev) => {
  overlayWin?.webContents.send("realtime:event", ev);
});

async function computeEngineStatus(): Promise<EngineStatus> {
  const settings = getSettings();
  const secrets = getSecrets();
  const chatgpt = await getChatGptAuthStatus();
  const hasGroqKey = Boolean(secrets.groqApiKey?.trim());
  const hasOpenAiKey = Boolean(secrets.openaiApiKey?.trim());

  let activeEngine: ResolvedEngine = "none";
  if (settings.engine === "chatgpt-realtime" && chatgpt.connected) activeEngine = "chatgpt-realtime";
  else if (settings.engine === "groq" && hasGroqKey) activeEngine = "groq";
  else if (settings.engine === "openai" && hasOpenAiKey) activeEngine = "openai";
  else if (chatgpt.connected) activeEngine = "chatgpt-realtime";
  else if (hasGroqKey) activeEngine = "groq";
  else if (hasOpenAiKey) activeEngine = "openai";

  return {
    activeEngine,
    chatgpt,
    hasGroqKey,
    hasOpenAiKey,
    platform: process.platform,
    macAccessibilityGranted: checkMacAccessibility(false),
  };
}

async function broadcastEngineStatus(): Promise<EngineStatus> {
  const status = await computeEngineStatus();
  overlayWin?.webContents.send("engine:statusChanged", status);
  settingsWin?.webContents.send("engine:statusChanged", status);
  rebuildTrayMenu();
  return status;
}

function broadcastSettings(next: NexSettings): void {
  overlayWin?.webContents.send("settings:changed", next);
  settingsWin?.webContents.send("settings:changed", next);
  registerConfiguredHotkey(next.hotkey);
  rebuildTrayMenu();
}

function createTrayIcon(): Electron.NativeImage {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="13" fill="#0C0A09" stroke="#F5F5F5" stroke-width="2" stroke-opacity="0.9"/>
    <circle cx="16" cy="16" r="5" fill="#F28B54"/>
  </svg>`;
  const img = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
  return img.resize({ width: 16, height: 16 });
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const s = getSettings();

  const micItems: MenuItemConstructorOptions[] = [
    {
      label: "Padrão do sistema",
      type: "radio",
      checked: s.micDeviceId === "",
      click: () => {
        const next = updateSettings({ micDeviceId: "", micLabel: "Padrão do sistema" });
        broadcastSettings(next);
      },
    },
    ...knownMics
      .filter((m) => m.deviceId && m.deviceId !== "default" && m.deviceId !== "communications")
      .map((m) => ({
        label: m.label || "Microfone",
        type: "radio" as const,
        checked: s.micDeviceId === m.deviceId,
        click: () => {
          const next = updateSettings({ micDeviceId: m.deviceId, micLabel: m.label || "Microfone" });
          broadcastSettings(next);
        },
      })),
  ];

  const menu = Menu.buildFromTemplate([
    {
      label: `Falar agora (${s.hotkey})`,
      click: () => overlayWin?.webContents.send("voice:command", "toggle-listen"),
    },
    { type: "separator" },
    {
      label: `Microfone: ${s.micLabel}`,
      submenu: micItems,
    },
    {
      label: "Ação ao terminar",
      submenu: [
        {
          label: "Só colar texto (Ctrl+V / Cmd+V)",
          type: "radio",
          checked: s.pasteMode === "paste",
          click: () => broadcastSettings(updateSettings({ pasteMode: "paste" })),
        },
        {
          label: "Colar e enviar (Enter automático)",
          type: "radio",
          checked: s.pasteMode === "paste-enter",
          click: () => broadcastSettings(updateSettings({ pasteMode: "paste-enter" })),
        },
      ],
    },
    {
      label: 'Escutar "Oi Nex" (mãos livres)',
      type: "checkbox",
      checked: s.wakeWordEnabled,
      click: (item) => broadcastSettings(updateSettings({ wakeWordEnabled: item.checked })),
    },
    { type: "separator" },
    {
      label: "Abrir Nex Voice…",
      click: () => openSettingsWindow(),
    },
    {
      label: "Sair",
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(menu);
}

function registerConfiguredHotkey(hotkey: string): void {
  if (currentHotkey) {
    try {
      globalShortcut.unregister(currentHotkey);
    } catch {
      // ignore
    }
    currentHotkey = "";
  }
  const accel = hotkey.trim() || "Alt+Space";
  try {
    const ok = globalShortcut.register(accel, () => {
      overlayWin?.webContents.send("voice:command", "toggle-listen");
    });
    if (ok) currentHotkey = accel;
  } catch {
    // invalid accelerator
  }
}

function getOverlayBounds() {
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const width = 540;
  const height = 340;
  const x = Math.round(wa.x + (wa.width - width) / 2);
  const y = Math.round(wa.y + wa.height - height);
  return { x, y, width, height };
}

function createOverlayWindow(): void {
  const bounds = getOverlayBounds();
  overlayWin = new BrowserWindow({
    ...bounds,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.setAlwaysOnTop(true, process.platform === "darwin" ? "screen-saver" : "floating");
  if (process.platform === "darwin") {
    overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  overlayWin.setIgnoreMouseEvents(true, { forward: true });

  overlayWin.webContents.on("console-message", (_e, level, message) => {
    if (level >= 2) console.error(`[overlay] ${message}`);
  });

  void overlayWin.loadURL(`${appBaseUrl}/index.html`);

  overlayWin.on("closed", () => {
    overlayWin = null;
  });

  screen.on("display-metrics-changed", () => {
    if (overlayWin) overlayWin.setBounds(getOverlayBounds());
  });
}

function openSettingsWindow(): void {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 880,
    height: 640,
    minWidth: 720,
    minHeight: 540,
    backgroundColor: "#F5F5F5",
    title: "Nex Voice",
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWin.webContents.on("console-message", (_e, level, message) => {
    if (level >= 2) console.error(`[settings] ${message}`);
  });

  void settingsWin.loadURL(`${appBaseUrl}/settings.html`);

  settingsWin.on("closed", () => {
    settingsWin = null;
  });
}

function wireIpc(): void {
  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:update", async (_e, patch: Partial<NexSettings>) => {
    const next = updateSettings(patch);
    broadcastSettings(next);
    await broadcastEngineStatus();
    return next;
  });

  ipcMain.handle("engine:status", () => computeEngineStatus());

  ipcMain.handle("secrets:setApiKey", async (_e, provider: "groq" | "openai", key: string) => {
    const cleaned = key.trim();
    if (provider === "groq") updateSecrets({ groqApiKey: cleaned || undefined });
    else updateSecrets({ openaiApiKey: cleaned || undefined });
    return broadcastEngineStatus();
  });

  ipcMain.handle("auth:loginChatGpt", async () => {
    const status = await startChatGptOAuthLogin();
    await broadcastEngineStatus();
    return status;
  });

  ipcMain.handle("auth:logoutChatGpt", async () => {
    disconnectChatGptOAuth();
    const status = await getChatGptAuthStatus();
    await broadcastEngineStatus();
    return status;
  });

  ipcMain.handle("system:requestMacAccessibility", async () => {
    const granted = checkMacAccessibility(true);
    await broadcastEngineStatus();
    return granted;
  });

  ipcMain.handle("realtime:start", () => realtimeRelay.start());
  ipcMain.on("realtime:audio", (_e, base64Pcm24k: string) => realtimeRelay.appendAudio(base64Pcm24k));
  ipcMain.on("realtime:commit", () => realtimeRelay.commit());
  ipcMain.on("realtime:close", () => realtimeRelay.close());

  ipcMain.handle(
    "transcribe:rest",
    (_e, params: { engine: "groq" | "openai"; audioBase64: string; prompt?: string }) =>
      transcribeWithRest(params),
  );

  ipcMain.handle("system:pasteText", async (_e, text: string, modeOverride?: PasteMode) => {
    const mode = modeOverride ?? getSettings().pasteMode;
    await pasteTextGlobally(text, mode);
  });

  ipcMain.on("overlay:interactive", (_e, interactive: boolean) => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    if (interactive) {
      overlayWin.setIgnoreMouseEvents(false);
    } else {
      overlayWin.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  ipcMain.on("window:openSettings", () => openSettingsWindow());
  ipcMain.on("window:closeSettings", () => settingsWin?.close());

  ipcMain.on("system:mics", (_e, mics: MicDevice[]) => {
    knownMics = mics;
    rebuildTrayMenu();
  });

  ipcMain.on("voice:command", (_e, cmd: "toggle-listen" | "start-training") => {
    overlayWin?.webContents.send("voice:command", cmd);
  });

  ipcMain.on(
    "voice:delivered",
    (_e, payload: { text: string; latencyMs: number; engine: string }) => {
      settingsWin?.webContents.send("voice:delivered", payload);
    },
  );
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => openSettingsWindow());

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "media");
    });

    appBaseUrl = await startLocalAssetServer();
    warmPasteHelper();
    wireIpc();
    createOverlayWindow();

    tray = new Tray(createTrayIcon());
    tray.setToolTip("Nex Voice");
    tray.on("double-click", () => openSettingsWindow());
    rebuildTrayMenu();

    const s = getSettings();
    registerConfiguredHotkey(s.hotkey);

    if (!s.onboardingDone) {
      openSettingsWindow();
    }
  });

  app.on("window-all-closed", () => {
    // Keep app alive in tray
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    realtimeRelay.close();
    disposePasteHelper();
    staticServer?.close();
  });
}
