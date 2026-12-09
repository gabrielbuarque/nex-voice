import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const env = { ...process.env };

if (process.platform === "win32") {
  // Keep Rust target outside OneDrive and without spaces (MinGW windres breaks on spaces)
  if (!env.CARGO_TARGET_DIR) {
    env.CARGO_TARGET_DIR = fs.existsSync("D:\\")
      ? "D:\\nex-voice-target"
      : path.join(os.tmpdir(), "nex-voice-target");
  }

  // Ensure WinLibs MinGW (dlltool, gcc, windres) is on PATH when using x86_64-pc-windows-gnu
  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const pkgRoot = path.join(localAppData, "Microsoft", "WinGet", "Packages");
  if (fs.existsSync(pkgRoot)) {
    const winlibsDir = fs
      .readdirSync(pkgRoot)
      .find((name) => name.startsWith("BrechtSanders.WinLibs.POSIX.MSVCRT"));
    if (winlibsDir) {
      const mingwBin = path.join(pkgRoot, winlibsDir, "mingw64", "bin");
      if (fs.existsSync(mingwBin) && !(env.PATH || "").includes(mingwBin)) {
        env.PATH = `${mingwBin};${env.PATH || ""}`;
      }
    }
  }
}

const extraArgs = process.argv.slice(2);
const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
const child = spawn(cmd, ["tauri", "dev", ...extraArgs], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

child.on("exit", (code) => process.exit(code ?? 0));
