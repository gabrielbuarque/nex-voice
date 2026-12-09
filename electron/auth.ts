import { shell } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { getSecrets, updateSecrets } from "./store";

const OAUTH_AUTHORIZE_URL = "https://auth.openai.com/oauth/authorize";
const OAUTH_TOKEN_URL = "https://auth.openai.com/oauth/token";
const OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const OAUTH_REDIRECT_PORT = 1455;
const OAUTH_REDIRECT_URI = `http://localhost:${OAUTH_REDIRECT_PORT}/auth/callback`;
const OAUTH_SCOPE = "openid profile email offline_access";
const EXPIRY_MARGIN_MS = 60_000;
const JWT_SYNTAX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/u;

export interface ChatGptAuthStatus {
  connected: boolean;
  source: "oauth" | "codex-cli" | "none";
  expiresAt: number | null;
}

function decodeJwtExpiry(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: unknown };
    if (typeof claims.exp !== "number") return null;
    const ms = claims.exp * 1000;
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

/** Read-only check of ~/.codex/auth.json (never modifies Codex CLI's file). */
async function readCodexCliToken(): Promise<{ accessToken: string; expiresAt: number } | null> {
  const codexHome = process.env.CODEX_HOME?.trim();
  const authPath = join(codexHome || join(homedir(), ".codex"), "auth.json");
  try {
    const text = await readFile(authPath, "utf8");
    const parsed = JSON.parse(text) as { tokens?: { access_token?: unknown } };
    const raw = parsed?.tokens?.access_token;
    if (typeof raw !== "string") return null;
    const token = raw.trim();
    if (!JWT_SYNTAX.test(token)) return null;
    const expiresAt = decodeJwtExpiry(token);
    if (!expiresAt || expiresAt - EXPIRY_MARGIN_MS <= Date.now()) return null;
    return { accessToken: token, expiresAt };
  } catch {
    return null;
  }
}

async function refreshStoredOAuthToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: number } | null> {
  try {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: OAUTH_CLIENT_ID,
      refresh_token: refreshToken,
    });
    const res = await fetch(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data.access_token || !JWT_SYNTAX.test(data.access_token)) return null;
    const expiresAt =
      decodeJwtExpiry(data.access_token) ?? Date.now() + (data.expires_in ?? 3600) * 1000;
    updateSecrets({
      chatgptAccessToken: data.access_token,
      chatgptRefreshToken: data.refresh_token ?? refreshToken,
      chatgptExpiresAt: expiresAt,
    });
    return { accessToken: data.access_token, expiresAt };
  } catch {
    return null;
  }
}

/** Resolves a valid ChatGPT access token from Nex Voice OAuth or ~/.codex/auth.json. */
export async function getValidChatGptToken(): Promise<{
  accessToken: string;
  source: "oauth" | "codex-cli";
  expiresAt: number;
} | null> {
  const secrets = getSecrets();
  if (secrets.chatgptAccessToken && JWT_SYNTAX.test(secrets.chatgptAccessToken)) {
    const exp = secrets.chatgptExpiresAt ?? decodeJwtExpiry(secrets.chatgptAccessToken) ?? 0;
    if (exp - EXPIRY_MARGIN_MS > Date.now()) {
      return { accessToken: secrets.chatgptAccessToken, source: "oauth", expiresAt: exp };
    }
    if (secrets.chatgptRefreshToken) {
      const refreshed = await refreshStoredOAuthToken(secrets.chatgptRefreshToken);
      if (refreshed) {
        return { ...refreshed, source: "oauth" };
      }
    }
  }

  const codex = await readCodexCliToken();
  if (codex) {
    return { ...codex, source: "codex-cli" };
  }
  return null;
}

export async function getChatGptAuthStatus(): Promise<ChatGptAuthStatus> {
  const valid = await getValidChatGptToken();
  if (!valid) return { connected: false, source: "none", expiresAt: null };
  return { connected: true, source: valid.source, expiresAt: valid.expiresAt };
}

export function disconnectChatGptOAuth(): void {
  updateSecrets({
    chatgptAccessToken: undefined,
    chatgptRefreshToken: undefined,
    chatgptExpiresAt: undefined,
  });
}

let activeAuthAbort: (() => void) | null = null;

/** Opens the system browser for 1-click "Sign in with ChatGPT" OAuth 2.0 PKCE. */
export async function startChatGptOAuthLogin(): Promise<ChatGptAuthStatus> {
  activeAuthAbort?.();

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");

  const authUrl = new URL(OAUTH_AUTHORIZE_URL);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", OAUTH_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", OAUTH_REDIRECT_URI);
  authUrl.searchParams.set("scope", OAUTH_SCOPE);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("codex_cli_simplified_flow", "true");

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${OAUTH_REDIRECT_PORT}`);
      if (url.pathname !== "/auth/callback") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const errParam = url.searchParams.get("error");
      const receivedState = url.searchParams.get("state");
      const authCode = url.searchParams.get("code");

      if (errParam || !authCode || receivedState !== state) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<html><body style="background:#0e0e0d;color:#f2f0ea;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2>Login cancelado</h2><p style="color:#8b8982">Você pode fechar esta aba e tentar novamente no Nex Voice.</p></div></body></html>`,
        );
        cleanup();
        reject(new Error(errParam || "Falha na autenticação com ChatGPT"));
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<html><body style="background:#0e0e0d;color:#f2f0ea;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#f28b54">Conectado ao Nex Voice</h2><p style="color:#8b8982">Tudo pronto. Você já pode fechar esta aba e voltar ao app.</p></div></body></html>`,
      );
      cleanup();
      resolve(authCode);
    });

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Tempo esgotado aguardando login no navegador."));
    }, 180_000);

    const cleanup = () => {
      clearTimeout(timeout);
      activeAuthAbort = null;
      server.close();
    };

    activeAuthAbort = () => {
      cleanup();
      reject(new Error("Login cancelado."));
    };

    server.on("error", (err) => {
      cleanup();
      reject(new Error(`Porta ${OAUTH_REDIRECT_PORT} ocupada (${err.message}).`));
    });

    server.listen(OAUTH_REDIRECT_PORT, "127.0.0.1", () => {
      void shell.openExternal(authUrl.toString());
    });
  });

  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: OAUTH_CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: OAUTH_REDIRECT_URI,
  });

  const tokenRes = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });

  if (!tokenRes.ok) {
    const detail = await tokenRes.text().catch(() => "");
    throw new Error(`Falha ao trocar token (${tokenRes.status}): ${detail.slice(0, 140)}`);
  }

  const tokens = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!tokens.access_token || !JWT_SYNTAX.test(tokens.access_token)) {
    throw new Error("Token inválido retornado pela OpenAI.");
  }

  const expiresAt =
    decodeJwtExpiry(tokens.access_token) ?? Date.now() + (tokens.expires_in ?? 3600) * 1000;

  updateSecrets({
    chatgptAccessToken: tokens.access_token,
    chatgptRefreshToken: tokens.refresh_token,
    chatgptExpiresAt: expiresAt,
  });

  return { connected: true, source: "oauth", expiresAt };
}
