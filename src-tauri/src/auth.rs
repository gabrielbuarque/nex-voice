use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

use crate::store::{delete_secret, get_secret, set_secret};

const OAUTH_AUTHORIZE_URL: &str = "https://auth.openai.com/oauth/authorize";
const OAUTH_TOKEN_URL: &str = "https://auth.openai.com/oauth/token";
const OAUTH_CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";
const OAUTH_REDIRECT_PORT: u16 = 1455;
const OAUTH_REDIRECT_URI: &str = "http://localhost:1455/auth/callback";
const OAUTH_SCOPE: &str = "openid profile email offline_access";
const EXPIRY_MARGIN_MS: u64 = 60_000;

const KEY_ACCESS: &str = "chatgpt_access_token";
const KEY_REFRESH: &str = "chatgpt_refresh_token";
const KEY_EXPIRES: &str = "chatgpt_expires_at";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatGptAuthStatus {
    pub connected: bool,
    pub source: String, // "oauth" | "codex-cli" | "none"
    pub expires_at: Option<u64>,
}

pub struct ValidToken {
    pub access_token: String,
    pub source: String,
    pub expires_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_valid_jwt_syntax(token: &str) -> bool {
    let parts: Vec<&str> = token.split('.').collect();
    parts.len() == 3
        && !parts[0].is_empty()
        && !parts[1].is_empty()
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

fn decode_jwt_expiry(token: &str) -> Option<u64> {
    let part = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(part).ok()?;
    let val: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    let exp = val.get("exp")?.as_u64()?;
    exp.checked_mul(1000)
}

/// Strictly read-only detection of Codex CLI's `~/.codex/auth.json`.
fn read_codex_cli_token() -> Option<(String, u64)> {
    let codex_dir = std::env::var("CODEX_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".codex")))?;
    let raw = fs::read_to_string(codex_dir.join("auth.json")).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let token = val
        .get("tokens")?
        .get("access_token")?
        .as_str()?
        .trim()
        .to_string();
    if !is_valid_jwt_syntax(&token) {
        return None;
    }
    let exp = decode_jwt_expiry(&token)?;
    if exp.saturating_sub(EXPIRY_MARGIN_MS) <= now_ms() {
        return None;
    }
    Some((token, exp))
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
}

async fn refresh_oauth_token(refresh_token: &str) -> Option<(String, u64)> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .ok()?;
    let res = client
        .post(OAUTH_TOKEN_URL)
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", OAUTH_CLIENT_ID),
            ("refresh_token", refresh_token),
        ])
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let body: TokenResponse = res.json().await.ok()?;
    let access = body.access_token?.trim().to_string();
    if !is_valid_jwt_syntax(&access) {
        return None;
    }
    let exp = decode_jwt_expiry(&access)
        .unwrap_or_else(|| now_ms() + body.expires_in.unwrap_or(3600) * 1000);
    let _ = set_secret(KEY_ACCESS, &access);
    if let Some(rt) = body.refresh_token {
        let _ = set_secret(KEY_REFRESH, &rt);
    }
    let _ = set_secret(KEY_EXPIRES, &exp.to_string());
    Some((access, exp))
}

pub async fn get_valid_chatgpt_token() -> Option<ValidToken> {
    if let Some(token) = get_secret(KEY_ACCESS) {
        if is_valid_jwt_syntax(&token) {
            let exp = get_secret(KEY_EXPIRES)
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| decode_jwt_expiry(&token))
                .unwrap_or(0);
            if exp.saturating_sub(EXPIRY_MARGIN_MS) > now_ms() {
                return Some(ValidToken {
                    access_token: token,
                    source: "oauth".to_string(),
                    expires_at: exp,
                });
            }
            if let Some(rt) = get_secret(KEY_REFRESH) {
                if let Some((new_token, new_exp)) = refresh_oauth_token(&rt).await {
                    return Some(ValidToken {
                        access_token: new_token,
                        source: "oauth".to_string(),
                        expires_at: new_exp,
                    });
                }
            }
        }
    }

    if let Some((token, exp)) = read_codex_cli_token() {
        return Some(ValidToken {
            access_token: token,
            source: "codex-cli".to_string(),
            expires_at: exp,
        });
    }

    None
}

pub async fn get_chatgpt_status() -> ChatGptAuthStatus {
    match get_valid_chatgpt_token().await {
        Some(valid) => ChatGptAuthStatus {
            connected: true,
            source: valid.source,
            expires_at: Some(valid.expires_at),
        },
        None => ChatGptAuthStatus {
            connected: false,
            source: "none".to_string(),
            expires_at: None,
        },
    }
}

pub fn disconnect_chatgpt_oauth() {
    delete_secret(KEY_ACCESS);
    delete_secret(KEY_REFRESH);
    delete_secret(KEY_EXPIRES);
}

pub async fn start_chatgpt_oauth_login() -> Result<ChatGptAuthStatus, String> {
    let mut verifier_bytes = [0u8; 32];
    let mut state_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    rand::thread_rng().fill_bytes(&mut state_bytes);

    let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    let mut auth_url = Url::parse(OAUTH_AUTHORIZE_URL).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", OAUTH_CLIENT_ID)
        .append_pair("redirect_uri", OAUTH_REDIRECT_URI)
        .append_pair("scope", OAUTH_SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state)
        .append_pair("codex_cli_simplified_flow", "true");

    let listener = TcpListener::bind(("127.0.0.1", OAUTH_REDIRECT_PORT))
        .await
        .map_err(|e| format!("Porta {OAUTH_REDIRECT_PORT} ocupada ({e})."))?;

    open::that(auth_url.as_str()).map_err(|e| format!("Não foi possível abrir o navegador: {e}"))?;

    let code = tokio::time::timeout(Duration::from_secs(180), async {
        loop {
            let (mut stream, _) = listener.accept().await.map_err(|e| e.to_string())?;
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let path = first_line.split_whitespace().nth(1).unwrap_or("/");
            if !path.starts_with("/auth/callback") {
                let _ = stream
                    .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\n\r\nNot found")
                    .await;
                continue;
            }

            let parsed = Url::parse(&format!("http://localhost:{OAUTH_REDIRECT_PORT}{path}"))
                .map_err(|e| e.to_string())?;
            let mut got_code = None;
            let mut got_state = None;
            let mut got_err = None;
            for (k, v) in parsed.query_pairs() {
                match k.as_ref() {
                    "code" => got_code = Some(v.into_owned()),
                    "state" => got_state = Some(v.into_owned()),
                    "error" => got_err = Some(v.into_owned()),
                    _ => {}
                }
            }

            if let (Some(c), Some(s)) = (got_code, got_state) {
                if s == state && got_err.is_none() {
                    let html = "<html><body style=\"background:#f5f5f5;color:#0c0a09;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Conectado ao Nex Voice</h2><p style=\"color:#777169\">Você já pode fechar esta aba e voltar ao app.</p></div></body></html>";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    return Ok::<String, String>(c);
                }
            }

            let html = "<html><body style=\"background:#f5f5f5;color:#0c0a09;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Login cancelado</h2><p style=\"color:#777169\">Feche esta aba e tente novamente.</p></div></body></html>";
            let resp = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",
                html.len(),
                html
            );
            let _ = stream.write_all(resp.as_bytes()).await;
            return Err(got_err.unwrap_or_else(|| "Falha na autenticação com ChatGPT".to_string()));
        }
    })
    .await
    .map_err(|_| "Tempo esgotado aguardando login no navegador.".to_string())??;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(OAUTH_TOKEN_URL)
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", OAUTH_CLIENT_ID),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("redirect_uri", OAUTH_REDIRECT_URI),
        ])
        .send()
        .await
        .map_err(|e| format!("Erro de rede ao trocar token: {e}"))?;

    if !res.status().is_success() {
        let code = res.status();
        let detail = res.text().await.unwrap_or_default();
        return Err(format!("Falha ao autenticar ({code}): {}", &detail[..detail.len().min(140)]));
    }

    let tokens: TokenResponse = res.json().await.map_err(|e| e.to_string())?;
    let access = tokens
        .access_token
        .map(|s| s.trim().to_string())
        .filter(|s| is_valid_jwt_syntax(s))
        .ok_or_else(|| "Token inválido retornado pela OpenAI.".to_string())?;

    let exp = decode_jwt_expiry(&access)
        .unwrap_or_else(|| now_ms() + tokens.expires_in.unwrap_or(3600) * 1000);

    set_secret(KEY_ACCESS, &access)?;
    if let Some(rt) = tokens.refresh_token {
        set_secret(KEY_REFRESH, &rt)?;
    }
    set_secret(KEY_EXPIRES, &exp.to_string())?;

    Ok(ChatGptAuthStatus {
        connected: true,
        source: "oauth".to_string(),
        expires_at: Some(exp),
    })
}
