use futures_util::{SinkExt, StreamExt};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, Message},
};

use crate::auth::get_valid_chatgpt_token;

const REALTIME_URL: &str = "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1";

enum RelayCmd {
    Audio(String),
    Commit(oneshot::Sender<Result<(String, u64), String>>),
    Cancel,
}

pub struct RealtimeSession {
    tx: mpsc::Sender<RelayCmd>,
}

impl RealtimeSession {
    /// Opens an OpenAI Realtime WebSocket transcription session in the background.
    /// Audio frames sent before `session.updated` are buffered (bounded) so no
    /// beginning-of-speech audio is ever lost.
    pub fn spawn<F>(language: String, on_delta: F) -> Self
    where
        F: Fn(String) + Send + 'static,
    {
        let (tx, mut rx) = mpsc::channel::<RelayCmd>(256);

        tokio::spawn(async move {
            let mut pending_audio: Vec<String> = Vec::new();
            let mut commit_waiter: Option<oneshot::Sender<Result<(String, u64), String>>> = None;

            let token = match get_valid_chatgpt_token().await {
                Some(t) => t.access_token,
                None => {
                    while let Some(cmd) = rx.recv().await {
                        if let RelayCmd::Commit(reply) = cmd {
                            let _ = reply.send(Err("Faça login com o ChatGPT nos Ajustes.".into()));
                            break;
                        }
                        if matches!(cmd, RelayCmd::Cancel) {
                            break;
                        }
                    }
                    return;
                }
            };

            let mut request = match REALTIME_URL.into_client_request() {
                Ok(r) => r,
                Err(e) => {
                    drain_with_error(&mut rx, format!("URL inválida: {e}")).await;
                    return;
                }
            };
            let bearer = match HeaderValue::from_str(&format!("Bearer {token}")) {
                Ok(v) => v,
                Err(_) => {
                    drain_with_error(&mut rx, "Token inválido.".into()).await;
                    return;
                }
            };
            request.headers_mut().insert("Authorization", bearer);

            let ws_stream = match tokio::time::timeout(Duration::from_secs(10), connect_async(request)).await {
                Ok(Ok((stream, _))) => stream,
                Ok(Err(e)) => {
                    drain_with_error(&mut rx, format!("Falha ao conectar ChatGPT Realtime: {e}")).await;
                    return;
                }
                Err(_) => {
                    drain_with_error(&mut rx, "Timeout conectando ao ChatGPT Realtime.".into()).await;
                    return;
                }
            };

            let (mut write, mut read) = ws_stream.split();

            let mut transcription = serde_json::json!({ "model": "gpt-4o-mini-transcribe" });
            if language != "auto" {
                transcription["language"] = serde_json::json!(language);
            }
            let session_update = serde_json::json!({
                "type": "session.update",
                "session": {
                    "type": "realtime",
                    "output_modalities": ["text"],
                    "audio": {
                        "input": {
                            "format": { "type": "audio/pcm", "rate": 24000 },
                            "transcription": transcription,
                            "turn_detection": null
                        }
                    }
                }
            });

            if write.send(Message::Text(session_update.to_string().into())).await.is_err() {
                drain_with_error(&mut rx, "Conexão Realtime encerrada ao configurar sessão.".into()).await;
                return;
            }

            let mut session_ready = false;
            let mut delta_accum = String::new();
            let mut final_transcript: Option<String> = None;
            let mut commit_started = Instant::now();
            let mut commit_deadline: Option<tokio::time::Instant> = None;

            loop {
                let sleep_until = commit_deadline.unwrap_or_else(|| {
                    tokio::time::Instant::now() + Duration::from_secs(3600)
                });

                tokio::select! {
                    cmd = rx.recv() => {
                        match cmd {
                            Some(RelayCmd::Audio(b64)) => {
                                let frame = serde_json::json!({
                                    "type": "input_audio_buffer.append",
                                    "audio": b64
                                }).to_string();
                                if session_ready {
                                    let _ = write.send(Message::Text(frame.into())).await;
                                } else if pending_audio.len() < 240 {
                                    pending_audio.push(frame);
                                }
                            }
                            Some(RelayCmd::Commit(reply)) => {
                                commit_started = Instant::now();
                                if let Some(done) = final_transcript.take() {
                                    let _ = reply.send(Ok((done, 0)));
                                    break;
                                }
                                commit_waiter = Some(reply);
                                commit_deadline = Some(tokio::time::Instant::now() + Duration::from_secs(6));
                                let commit_msg = serde_json::json!({ "type": "input_audio_buffer.commit" }).to_string();
                                if session_ready {
                                    let _ = write.send(Message::Text(commit_msg.into())).await;
                                } else {
                                    pending_audio.push(commit_msg);
                                }
                            }
                            Some(RelayCmd::Cancel) | None => {
                                let _ = write.close().await;
                                break;
                            }
                        }
                    }
                    incoming = read.next() => {
                        match incoming {
                            Some(Ok(Message::Text(txt))) => {
                                let Ok(ev) = serde_json::from_str::<serde_json::Value>(&txt) else { continue };
                                match ev.get("type").and_then(|v| v.as_str()).unwrap_or("") {
                                    "session.updated" if !session_ready => {
                                        session_ready = true;
                                        for frame in pending_audio.drain(..) {
                                            let _ = write.send(Message::Text(frame.into())).await;
                                        }
                                    }
                                    "conversation.item.input_audio_transcription.delta" => {
                                        if let Some(d) = ev.get("delta").and_then(|v| v.as_str()) {
                                            delta_accum.push_str(d);
                                            on_delta(delta_accum.trim().to_string());
                                        }
                                    }
                                    "conversation.item.input_audio_transcription.completed" => {
                                        let text = ev
                                            .get("transcript")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .trim()
                                            .to_string();
                                        if let Some(reply) = commit_waiter.take() {
                                            let _ = reply.send(Ok((text, commit_started.elapsed().as_millis() as u64)));
                                            let _ = write.close().await;
                                            break;
                                        } else {
                                            final_transcript = Some(text);
                                        }
                                    }
                                    "conversation.item.input_audio_transcription.failed" | "error" => {
                                        let msg = ev
                                            .get("error")
                                            .and_then(|e| e.get("message"))
                                            .and_then(|m| m.as_str())
                                            .unwrap_or("Erro na transcrição Realtime")
                                            .to_string();
                                        if let Some(reply) = commit_waiter.take() {
                                            let _ = reply.send(Err(msg));
                                        }
                                        let _ = write.close().await;
                                        break;
                                    }
                                    _ => {}
                                }
                            }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => {
                                if let Some(reply) = commit_waiter.take() {
                                    let fallback = delta_accum.trim().to_string();
                                    if !fallback.is_empty() {
                                        let _ = reply.send(Ok((fallback, commit_started.elapsed().as_millis() as u64)));
                                    } else {
                                        let _ = reply.send(Err("Conexão Realtime encerrada.".into()));
                                    }
                                }
                                break;
                            }
                            _ => {}
                        }
                    }
                    _ = tokio::time::sleep_until(sleep_until), if commit_deadline.is_some() => {
                        if let Some(reply) = commit_waiter.take() {
                            let fallback = delta_accum.trim().to_string();
                            if !fallback.is_empty() {
                                let _ = reply.send(Ok((fallback, commit_started.elapsed().as_millis() as u64)));
                            } else {
                                let _ = reply.send(Err("Tempo esgotado na transcrição Realtime.".into()));
                            }
                        }
                        let _ = write.close().await;
                        break;
                    }
                }
            }
        });

        Self { tx }
    }

    pub fn append_pcm24k_base64(&self, b64: String) {
        let _ = self.tx.try_send(RelayCmd::Audio(b64));
    }

    pub async fn commit_and_wait(&self) -> Result<(String, u64), String> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(RelayCmd::Commit(reply_tx))
            .await
            .map_err(|_| "Sessão Realtime já encerrada.".to_string())?;
        reply_rx
            .await
            .map_err(|_| "Sessão Realtime encerrada sem resposta.".to_string())?
    }

    pub fn cancel(&self) {
        let _ = self.tx.try_send(RelayCmd::Cancel);
    }
}

async fn drain_with_error(rx: &mut mpsc::Receiver<RelayCmd>, err: String) {
    while let Some(cmd) = rx.recv().await {
        match cmd {
            RelayCmd::Commit(reply) => {
                let _ = reply.send(Err(err));
                break;
            }
            RelayCmd::Cancel => break,
            RelayCmd::Audio(_) => {}
        }
    }
}
