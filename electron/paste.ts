import { clipboard, systemPreferences } from "electron";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { PasteMode } from "./store";

let winHelper: ChildProcessWithoutNullStreams | null = null;

/**
 * Keeps a tiny hidden PowerShell worker warm on Windows so sending Ctrl+V (+ Enter)
 * takes ~15ms instead of a 400ms process cold start.
 */
function ensureWindowsHelper(): ChildProcessWithoutNullStreams {
  if (winHelper && !winHelper.killed && winHelper.exitCode === null) return winHelper;

  const psScript = [
    "Add-Type -AssemblyName System.Windows.Forms;",
    "while (($line = [Console]::In.ReadLine()) -ne $null) {",
    "  if ($line -eq 'PASTE') { [System.Windows.Forms.SendKeys]::SendWait('^v'); [Console]::Out.WriteLine('OK') }",
    "  elseif ($line -eq 'PASTE_ENTER') { [System.Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 35; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); [Console]::Out.WriteLine('OK') }",
    "}",
  ].join(" ");

  const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  proc.on("exit", () => {
    if (winHelper === proc) winHelper = null;
  });
  winHelper = proc;
  return proc;
}

function sendKeysWindows(mode: PasteMode): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = ensureWindowsHelper();
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, 1500);

    const onData = (chunk: Buffer) => {
      if (chunk.toString("utf8").includes("OK")) {
        cleanup();
        resolve();
      }
    };
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout.off("data", onData);
      proc.off("error", onErr);
    };

    proc.stdout.on("data", onData);
    proc.once("error", onErr);
    proc.stdin.write(mode === "paste-enter" ? "PASTE_ENTER\n" : "PASTE\n");
  });
}

function sendKeysMac(mode: PasteMode): Promise<void> {
  const script =
    mode === "paste-enter"
      ? 'tell application "System Events" to keystroke "v" using command down\ndelay 0.04\ntell application "System Events" to key code 36'
      : 'tell application "System Events" to keystroke "v" using command down';

  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export function warmPasteHelper(): void {
  if (process.platform === "win32") {
    try {
      ensureWindowsHelper();
    } catch {
      // ignore
    }
  }
}

export function disposePasteHelper(): void {
  if (winHelper && !winHelper.killed) {
    winHelper.kill();
    winHelper = null;
  }
}

export function checkMacAccessibility(prompt = false): boolean {
  if (process.platform !== "darwin") return true;
  return systemPreferences.isTrustedAccessibilityClient(prompt);
}

/**
 * Pastes text into the currently focused application across Windows & macOS,
 * preserving and restoring the user's previous clipboard contents.
 */
export async function pasteTextGlobally(text: string, mode: PasteMode): Promise<void> {
  const previousText = clipboard.readText();
  clipboard.writeText(text);

  // Brief settle time for OS clipboard sync
  await new Promise((r) => setTimeout(r, 25));

  if (process.platform === "win32") {
    await sendKeysWindows(mode);
  } else if (process.platform === "darwin") {
    await sendKeysMac(mode);
  }

  // Restore previous clipboard after the target app finishes reading Ctrl+V / Cmd+V
  setTimeout(() => {
    if (clipboard.readText() === text) {
      clipboard.writeText(previousText);
    }
  }, 260);
}
