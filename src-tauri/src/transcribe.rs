use reqwest::multipart::{Form, Part};
use serde::Deserialize;
use std::time::{Duration, Instant};

use crate::offline;
use crate::store::get_secret;

pub const FAST_WHISPER_MODEL: &str = "whisper-large-v3-turbo";

#[derive(Deserialize)]
struct ApiTranscript {
    text: Option<String>,
}

pub async fn transcribe_groq(
    wav_bytes: Vec<u8>,
    language: &str,
    prompt: Option<&str>,
) -> Result<(String, u64), String> {
    let api_key = get_secret("groq_api_key")
        .ok_or_else(|| "Groq API Key não configurada.".to_string())?;
    let started = Instant::now();

    let file_part = Part::bytes(wav_bytes)
        .file_name("voice.wav")
        .mime_str("audio/wav")
        .map_err(|e| e.to_string())?;

    let mut form = Form::new()
        .part("file", file_part)
        .text("model", FAST_WHISPER_MODEL)
        .text("response_format", "json")
        .text("temperature", "0");

    if language != "auto" {
        form = form.text("language", language.to_string());
    }
    if let Some(p) = prompt {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            let tail: String = trimmed
                .chars()
                .rev()
                .take(240)
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            form = form.text("prompt", tail);
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .post("https://api.groq.com/openai/v1/audio/transcriptions")
        .bearer_auth(api_key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Erro de rede Groq: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let detail = res.text().await.unwrap_or_default();
        return Err(format!("Groq HTTP {status}: {}", &detail[..detail.len().min(160)]));
    }

    let body: ApiTranscript = res.json().await.map_err(|e| e.to_string())?;
    Ok((
        body.text.unwrap_or_default().trim().to_string(),
        started.elapsed().as_millis() as u64,
    ))
}

pub async fn transcribe_openai(wav_bytes: Vec<u8>, language: &str) -> Result<(String, u64), String> {
    let api_key = get_secret("openai_api_key")
        .ok_or_else(|| "OpenAI API Key não configurada.".to_string())?;
    let started = Instant::now();

    let file_part = Part::bytes(wav_bytes)
        .file_name("voice.wav")
        .mime_str("audio/wav")
        .map_err(|e| e.to_string())?;

    let mut form = Form::new()
        .part("file", file_part)
        .text("model", "gpt-4o-mini-transcribe")
        .text("response_format", "json");

    if language != "auto" {
        form = form.text("language", language.to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(18))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .post("https://api.openai.com/openai/v1/audio/transcriptions")
        .bearer_auth(api_key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Erro de rede OpenAI: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let detail = res.text().await.unwrap_or_default();
        return Err(format!("OpenAI HTTP {status}: {}", &detail[..detail.len().min(160)]));
    }

    let body: ApiTranscript = res.json().await.map_err(|e| e.to_string())?;
    Ok((
        body.text.unwrap_or_default().trim().to_string(),
        started.elapsed().as_millis() as u64,
    ))
}

pub async fn transcribe_fast_whisper(
    wav_bytes: Vec<u8>,
    language: &str,
) -> Result<(String, u64), String> {
    offline::transcribe_fast_whisper(wav_bytes, language).await
}
