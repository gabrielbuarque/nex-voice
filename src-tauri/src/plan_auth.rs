use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

use crate::store::{get_secret, set_secret};

const PROFILE: &str = "chatgpt_plan_profile";
const HOST: &str = "chatgpt_plan_host";
const RESOURCE: &str = "https://api.openai.com/v1";
const TOKEN_URL: &str = "https://auth.openai.com/api/accounts/oauth/token";

#[derive(Serialize, Deserialize)]
struct Profile {
    client_id: String,
    subject: String,
    access_token: String,
    refresh_token: String,
    expires_at: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    scope: Option<String>,
    expires_in: Option<u64>,
}

#[derive(Deserialize)]
struct Claims { sub: String, nonce: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanModel { pub slug: String, pub name: String }

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
fn random() -> String { let mut b = [0u8; 32]; rand::thread_rng().fill_bytes(&mut b); URL_SAFE_NO_PAD.encode(b) }
fn profile() -> Option<Profile> {
    if let Some(marker) = get_secret("chatgpt_plan_active") {
        let (slot, count) = marker.split_once(':')?;
        if !matches!(slot, "a" | "b") { return None; }
        let count: usize = count.parse().ok()?;
        if count == 0 || count > 32 { return None; }
        let mut encoded = String::new();
        for i in 0..count { encoded.push_str(&get_secret(&format!("chatgpt_plan_{slot}_{i}"))?); }
        let bytes = URL_SAFE_NO_PAD.decode(encoded).ok()?;
        return serde_json::from_slice(&bytes).ok();
    }
    serde_json::from_str(&get_secret(PROFILE)?).ok()
}
fn save(p: &Profile) -> Result<(), String> {
    let serialized = serde_json::to_vec(p).map_err(|_| "Falha ao salvar conexão")?;
    let encoded = URL_SAFE_NO_PAD.encode(serialized);
    let slot = if get_secret("chatgpt_plan_active").as_deref().unwrap_or("").starts_with("a:") { "b" } else { "a" };
    let parts: Vec<&[u8]> = encoded.as_bytes().chunks(900).collect();
    if parts.len() > 32 { return Err("Conexão excede o limite do cofre".into()); }
    for (i, part) in parts.iter().enumerate() {
        set_secret(&format!("chatgpt_plan_{slot}_{i}"), std::str::from_utf8(part).map_err(|_| "Falha ao salvar conexão")?)?;
    }
    set_secret("chatgpt_plan_active", &format!("{slot}:{}", parts.len()))
}

pub async fn connect() -> Result<(), String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|_| "Não foi possível abrir o login local")?;
    let redirect = format!("http://127.0.0.1:{}/auth/callback", listener.local_addr().map_err(|_| "Porta indisponível")?.port());
    let state = random(); let nonce = random(); let verifier = random();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let host = match get_secret(HOST) { Some(v) => v, None => {
        let mut b = [0u8; 16]; rand::thread_rng().fill_bytes(&mut b); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
        let id = format!("urn:uuid:{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}", b[0],b[1],b[2],b[3],b[4],b[5],b[6],b[7],b[8],b[9],b[10],b[11],b[12],b[13],b[14],b[15]);
        set_secret(HOST, &id)?; id
    }};
    let old = profile();
    let client_id = old.as_ref().map(|p| p.client_id.as_str()).unwrap_or("dynamic_agent_client");
    let mut url = Url::parse("https://auth.openai.com/api/accounts/authorize").map_err(|_| "URL de login inválida")?;
    { let mut q = url.query_pairs_mut();
      q.append_pair("client_id", client_id).append_pair("ext_agent_host_id", &host).append_pair("response_type", "code")
       .append_pair("redirect_uri", &redirect).append_pair("scope", "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct")
       .append_pair("resource", RESOURCE).append_pair("state", &state).append_pair("nonce", &nonce)
       .append_pair("code_challenge_method", "S256").append_pair("code_challenge", &challenge);
      if old.is_none() { q.append_pair("agent_name_hint", "Nex Voice"); }
    }
    open::that(url.as_str()).map_err(|_| "Não foi possível abrir o navegador")?;
    let (code, issued) = tokio::time::timeout(Duration::from_secs(180), async {
        loop {
            let (mut stream, _) = listener.accept().await.map_err(|_| "Falha no login local")?;
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).await.map_err(|_| "Falha ao ler retorno")?;
            let request = String::from_utf8_lossy(&buf[..n]);
            let path = request.lines().next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("");
            let parsed = Url::parse(&format!("http://127.0.0.1{path}")).map_err(|_| "Retorno inválido")?;
            if parsed.path() != "/auth/callback" { let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n").await; continue; }
            let params: std::collections::HashMap<String,String> = parsed.query_pairs().map(|(k,v)| (k.into_owned(),v.into_owned())).collect();
            let valid_state = params.get("state") == Some(&state);
            let result = if !valid_state { Err("Estado de login inválido".to_string()) }
                else if params.contains_key("error") { Err("Autorização cancelada ou negada".to_string()) }
                else { let code = params.get("code").cloned().ok_or("Código ausente")?;
                    let issued = params.get("client_id").cloned().or_else(|| old.as_ref().map(|p| p.client_id.clone())).ok_or("Identificador ausente")?;
                    if issued == "dynamic_agent_client" || old.as_ref().is_some_and(|p| p.client_id != issued) { Err("Identificador de conexão inválido".into()) } else { Ok((code, issued)) }
                };
            let body = if result.is_ok() {
                "<!doctype html><meta charset=utf-8><script>history.replaceState(null,'','/auth/callback')</script><p>Autorização recebida. Volte ao Nex Voice e aguarde a confirmação da conexão.</p>"
            } else {
                "<!doctype html><meta charset=utf-8><script>history.replaceState(null,'','/auth/callback')</script><p>Não foi possível concluir a autorização. Volte ao Nex Voice para ver o erro.</p>"
            };
            let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\n\r\n{}", body.len(), body);
            let _ = stream.write_all(response.as_bytes()).await;
            return result;
        }
    }).await.map_err(|_| "Tempo de login esgotado")??;
    let client = reqwest::Client::builder().timeout(Duration::from_secs(15)).build().map_err(|_| "Falha de rede")?;
    let token: TokenResponse = client.post(TOKEN_URL).form(&[("grant_type","authorization_code"),("client_id",issued.as_str()),("code",code.as_str()),("code_verifier",verifier.as_str()),("redirect_uri",redirect.as_str()),("resource",RESOURCE)])
        .send().await.map_err(|_| "Falha na conexão de login")?.error_for_status().map_err(|e| format!("Falha no login: HTTP {}", e.status().unwrap_or(reqwest::StatusCode::BAD_REQUEST)))?.json().await.map_err(|_| "Resposta de login inválida")?;
    if !token.scope.as_deref().unwrap_or("").split_whitespace().any(|s| s == "chatgpt.tokens.use.direct") { return Err("Uso do plano não autorizado".into()); }
    let id = token.id_token.as_deref().ok_or("Identidade ausente")?;
    let header = decode_header(id).map_err(|_| "Identidade inválida")?;
    if header.alg != Algorithm::RS256 { return Err("Algoritmo de identidade inválido".into()); }
    let jwks: jsonwebtoken::jwk::JwkSet = client.get("https://auth.openai.com/.well-known/jwks.json").send().await.map_err(|_| "Falha ao validar identidade")?.error_for_status().map_err(|_| "Falha ao obter chaves de identidade")?.json().await.map_err(|_| "Chaves de identidade inválidas")?;
    let jwk = jwks.find(header.kid.as_deref().ok_or("Chave de identidade ausente")?).ok_or("Chave de identidade desconhecida")?;
    let key = DecodingKey::from_jwk(jwk).map_err(|_| "Chave de identidade inválida")?;
    let mut validation = Validation::new(Algorithm::RS256); validation.set_audience(&[issued.as_str()]); validation.set_issuer(&["https://auth.openai.com"]);
    let claims = decode::<Claims>(id, &key, &validation).map_err(|_| "Falha ao validar identidade")?.claims;
    if claims.nonce != nonce || old.as_ref().is_some_and(|p| p.subject != claims.sub) { return Err("Identidade da conexão não corresponde".into()); }
    let refresh = token.refresh_token.ok_or("Permissão para renovar acesso ausente")?;
    save(&Profile { client_id: issued, subject: claims.sub, access_token: token.access_token, refresh_token: refresh, expires_at: now() + token.expires_in.unwrap_or(3600) })
}

pub async fn access_token() -> Result<String, String> {
    let mut p = profile().ok_or("Conecte o plano ChatGPT para revisar")?;
    if p.expires_at > now() + 60 { return Ok(p.access_token); }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(15)).build().map_err(|_| "Falha de rede")?;
    let response: TokenResponse = client.post(TOKEN_URL).form(&[("grant_type","refresh_token"),("client_id",p.client_id.as_str()),("refresh_token",p.refresh_token.as_str()),("resource",RESOURCE)])
      .send().await.map_err(|_| "Falha ao renovar conexão")?.error_for_status().map_err(|_| "Reconecte o plano ChatGPT")?.json().await.map_err(|_| "Resposta de renovação inválida")?;
    if let Some(scope) = response.scope.as_deref() { if !scope.split_whitespace().any(|s| s == "chatgpt.tokens.use.direct") { return Err("Uso do plano não autorizado".into()); } }
    p.access_token = response.access_token; if let Some(v) = response.refresh_token { p.refresh_token = v; } p.expires_at = now() + response.expires_in.unwrap_or(3600); save(&p)?; Ok(p.access_token)
}

pub async fn models() -> Result<Vec<PlanModel>, String> {
    let token = access_token().await?;
    let body: serde_json::Value = reqwest::Client::new().get("https://api.openai.com/v1/models").bearer_auth(token).send().await.map_err(|_| "Falha ao buscar modelos")?.error_for_status().map_err(|_| "Não foi possível buscar modelos do plano")?.json().await.map_err(|_| "Lista de modelos inválida")?;
    Ok(body["models"].as_array().ok_or("Lista de modelos ausente")?.iter().filter(|m| m["visibility"] == "list").filter_map(|m| Some(PlanModel { slug: m["slug"].as_str()?.to_string(), name: m["display_name"].as_str()?.to_string() })).collect())
}
