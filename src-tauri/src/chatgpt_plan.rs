//! Playing on the player's ChatGPT plan through OpenAI's "Sign in with
//! ChatGPT" route for open-source and local apps (docs/chatgpt-plan-design.md,
//! docs/chatgpt-plan-implementation-plan.md slice 1). Desktop only.
//!
//! The webview never sees a token. It sends a request body; this module adds
//! the address and the access token and passes the stream back. Rules here:
//!
//! - The two hosts are constants. Nothing from the webview chooses a URL.
//! - `store: false` and `stream: true` are set over whatever arrives.
//! - No command returns a token, no log line holds one, and an error body from
//!   OpenAI is scrubbed of them before it goes anywhere.
//! - Tokens live in one file in the app's local data folder, written to a
//!   temporary file and renamed. Refreshes run one at a time: the refresh
//!   token rotates, so two at once would end the session.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Mutex};

const AUTH_BASE: &str = "https://auth.openai.com/api/accounts";
const DISCOVERY_URL: &str = "https://auth.openai.com/.well-known/openid-configuration";
const AUTH_HOST: &str = "auth.openai.com";
const API_BASE: &str = "https://api.openai.com/v1";

const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const SCOPES: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const FIRST_CLIENT_ID: &str = "dynamic_agent_client";
const AGENT_NAME: &str = "Endless Adventure";
const LOOPBACK_PORT: u16 = 1455;
const CALLBACK_PATH: &str = "/auth/callback";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// A token is refreshed when less than this is left of it.
const REFRESH_MARGIN_SECS: u64 = 5 * 60;
/// The longest a stream may say nothing before it is given up.
const IDLE_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const ERROR_BODY_LIMIT: usize = 4_000;
const SIGN_IN_AGAIN: &str = "SIGN_IN_AGAIN: Your ChatGPT sign-in has ended. Sign in again in Settings.";

// ============================================================
// Where OpenAI is
// ============================================================

/// The addresses used. Production has exactly one value, `openai()`; only the
/// tests below build another, to point at a local server.
#[derive(Clone)]
struct Endpoints {
    auth_base: String,
    discovery: String,
    api_base: String,
    /// The only host a discovered revocation endpoint may be on.
    revocation_host: String,
}

impl Endpoints {
    fn openai() -> Self {
        Self {
            auth_base: AUTH_BASE.into(),
            discovery: DISCOVERY_URL.into(),
            api_base: API_BASE.into(),
            revocation_host: AUTH_HOST.into(),
        }
    }
}

// ============================================================
// The token file
// ============================================================

#[derive(Serialize, Deserialize, Clone, Default)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    /// Unix seconds.
    expires_at: u64,
    #[serde(default)]
    scope: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Store {
    /// A stable id for this install, not a credential.
    #[serde(default)]
    host_id: Option<String>,
    /// The client OpenAI registered for this install, not a credential.
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    tokens: Option<Tokens>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn load_store(path: &Path) -> Store {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_store(path: &Path, store: &Store) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("PLAN_FAILED: could not save the sign-in ({})", e.kind());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    let temporary = path.with_extension("json.tmp");
    let _ = std::fs::remove_file(&temporary);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    {
        use std::io::Write;
        let mut file = options.open(&temporary).map_err(fail)?;
        let bytes = serde_json::to_vec(store).map_err(|_| "PLAN_FAILED: could not save the sign-in".to_string())?;
        file.write_all(&bytes).map_err(fail)?;
        file.sync_all().map_err(fail)?;
    }
    std::fs::rename(&temporary, path).map_err(fail)
}

// ============================================================
// What the webview hears
// ============================================================

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlanStatus {
    pub signed_in: bool,
    pub plan_usage_granted: bool,
}

#[derive(Serialize, Debug)]
pub struct SignOut {
    pub revoked: bool,
}

/// A request's events in order: each SSE `data:` payload, then one `Exit`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PlanEvent {
    Line { json: String },
    /// `status` is OpenAI's HTTP status, 0 when none arrived. `error` is its
    /// error body, or why the connection failed. Both absent-ish on success.
    Exit { status: u16, error: Option<String> },
}

fn status_of(store: &Store) -> PlanStatus {
    match &store.tokens {
        Some(tokens) => PlanStatus {
            signed_in: true,
            plan_usage_granted: tokens.scope.split_whitespace().any(|s| s == PLAN_SCOPE),
        },
        None => PlanStatus { signed_in: false, plan_usage_granted: false },
    }
}

// ============================================================
// The client
// ============================================================

#[derive(Clone)]
struct Plan {
    http: Client,
    endpoints: Endpoints,
    file: PathBuf,
    /// Held for every read-then-write of the token file.
    lock: Arc<Mutex<()>>,
}

fn http_client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(IDLE_TIMEOUT)
        // A redirect would carry the request somewhere this module did not choose.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "PLAN_FAILED: could not start the connection".to_string())
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    scope: Option<String>,
}

/// The `error` code of an OAuth error reply, and nothing else from it: a token
/// endpoint's body is never passed on.
fn oauth_error_code(body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.as_str().map(str::to_string).or_else(|| e.get("code")?.as_str().map(str::to_string)))
        })
        .filter(|code| code.len() <= 64 && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .unwrap_or_default()
}

/// Refresh errors after which the session is over (OpenAI's errors page).
fn ends_session(code: &str) -> bool {
    matches!(
        code,
        "invalid_grant"
            | "invalid_refresh_token"
            | "token_expired"
            | "refresh_token_expired"
            | "refresh_token_invalidated"
            | "refresh_token_reused"
    )
}

fn scrub(text: &str, secrets: &[&str]) -> String {
    let mut out = text.to_string();
    for secret in secrets {
        if !secret.is_empty() {
            out = out.replace(secret, "[removed]");
        }
    }
    out.chars().take(ERROR_BODY_LIMIT).collect()
}

fn transport_error(error: &reqwest::Error) -> String {
    let what = if error.is_timeout() {
        "the connection timed out"
    } else if error.is_connect() {
        "could not connect"
    } else {
        "the connection failed"
    };
    what.to_string()
}

impl Plan {
    /// A current access token. `stale` is a token OpenAI just refused: it is
    /// refreshed unless another caller has already replaced it.
    async fn access_token(&self, stale: Option<&str>) -> Result<String, String> {
        let _guard = self.lock.lock().await;
        let mut store = load_store(&self.file);
        let Some(tokens) = store.tokens.clone() else {
            return Err(SIGN_IN_AGAIN.into());
        };
        let still_good = match stale {
            Some(stale) => tokens.access_token != stale,
            None => tokens.expires_at > now_secs() + REFRESH_MARGIN_SECS,
        };
        if still_good {
            return Ok(tokens.access_token);
        }
        let Some(client_id) = store.client_id.clone() else {
            store.tokens = None;
            save_store(&self.file, &store)?;
            return Err(SIGN_IN_AGAIN.into());
        };
        let response = self
            .http
            .post(format!("{}/oauth/token", self.endpoints.auth_base))
            .form(&[
                ("grant_type", "refresh_token"),
                ("client_id", client_id.as_str()),
                ("refresh_token", tokens.refresh_token.as_str()),
                ("resource", self.endpoints.api_base.as_str()),
            ])
            .send()
            .await
            .map_err(|e| format!("PLAN_FAILED: could not renew the ChatGPT sign-in ({})", transport_error(&e)))?;
        let status = response.status();
        let body = response.bytes().await.unwrap_or_default();
        if !status.is_success() {
            let code = oauth_error_code(&body);
            log::warn!("ChatGPT token refresh refused: HTTP {} {}", status.as_u16(), code);
            if ends_session(&code) {
                // Another copy of the app may have rotated the token meanwhile.
                let current = load_store(&self.file);
                if let Some(other) = current.tokens {
                    if other.refresh_token != tokens.refresh_token {
                        return Ok(other.access_token);
                    }
                }
                store.tokens = None;
                save_store(&self.file, &store)?;
                return Err(SIGN_IN_AGAIN.into());
            }
            return Err(format!(
                "PLAN_FAILED: could not renew the ChatGPT sign-in (HTTP {} {code})",
                status.as_u16()
            ));
        }
        let reply: TokenReply = serde_json::from_slice(&body)
            .map_err(|_| "PLAN_FAILED: OpenAI's sign-in answer could not be read".to_string())?;
        let Some(access) = reply.access_token.filter(|t| !t.is_empty()) else {
            return Err("PLAN_FAILED: OpenAI's sign-in answer had no access token".into());
        };
        store.tokens = Some(Tokens {
            access_token: access.clone(),
            refresh_token: reply.refresh_token.unwrap_or(tokens.refresh_token),
            expires_at: now_secs() + reply.expires_in.unwrap_or(3600),
            scope: reply.scope.unwrap_or(tokens.scope),
        });
        save_store(&self.file, &store)?;
        Ok(access)
    }

    /// Sends a request with a current token, and once more with a new one if
    /// OpenAI answers 401. `cancelled` interrupts the request, never a refresh:
    /// dropping a refresh halfway would lose the rotated token.
    async fn send_authorized(
        &self,
        build: impl Fn(&str) -> reqwest::RequestBuilder,
        cancelled: &mut oneshot::Receiver<()>,
    ) -> Result<Option<(reqwest::Response, String)>, String> {
        let mut token = self.access_token(None).await?;
        for attempt in 0..2 {
            let response = tokio::select! {
                response = build(&token).send() => response
                    .map_err(|e| format!("TRANSPORT: {}", transport_error(&e)))?,
                _ = &mut *cancelled => return Ok(None),
            };
            if response.status().as_u16() == 401 && attempt == 0 {
                token = self.access_token(Some(&token)).await?;
                continue;
            }
            return Ok(Some((response, token)));
        }
        unreachable!("the second attempt always returns")
    }

    async fn models(&self) -> Result<Value, String> {
        let url = format!("{}/models", self.endpoints.api_base);
        let (_keep, mut never) = oneshot::channel::<()>();
        let sent = self
            .send_authorized(|token| self.http.get(&url).bearer_auth(token), &mut never)
            .await?;
        let Some((response, token)) = sent else {
            return Err("PLAN_FAILED: the model list was cancelled".into());
        };
        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("TRANSPORT: {}", transport_error(&e)))?;
        if !status.is_success() {
            return Err(format!("HTTP_{}: {}", status.as_u16(), scrub(&body, &[&token])));
        }
        serde_json::from_str(&body).map_err(|_| "PLAN_FAILED: OpenAI's model list could not be read".into())
    }

    /// One `POST /responses`, streamed to `emit`.
    async fn respond(
        &self,
        mut body: Value,
        mut cancelled: oneshot::Receiver<()>,
        emit: impl Fn(PlanEvent),
    ) -> Result<(), String> {
        let Some(object) = body.as_object_mut() else {
            return Err("PLAN_FAILED: the request body is not an object".into());
        };
        object.insert("store".into(), Value::Bool(false));
        object.insert("stream".into(), Value::Bool(true));

        let url = format!("{}/responses", self.endpoints.api_base);
        let sent = self
            .send_authorized(|token| self.http.post(&url).bearer_auth(token).json(&body), &mut cancelled)
            .await;
        let (mut response, token) = match sent {
            Ok(Some(sent)) => sent,
            Ok(None) => return Ok(()),
            Err(error) => {
                if let Some(detail) = error.strip_prefix("TRANSPORT: ") {
                    emit(PlanEvent::Exit { status: 0, error: Some(detail.to_string()) });
                    return Ok(());
                }
                return Err(error);
            }
        };

        let status = response.status().as_u16();
        if !response.status().is_success() {
            let text = tokio::select! {
                text = response.text() => text.unwrap_or_default(),
                _ = &mut cancelled => return Ok(()),
            };
            log::warn!("ChatGPT request refused: HTTP {status}");
            emit(PlanEvent::Exit { status, error: Some(scrub(&text, &[&token])) });
            return Ok(());
        }

        let mut reader = SseReader::default();
        loop {
            let chunk = tokio::select! {
                chunk = response.chunk() => chunk,
                _ = &mut cancelled => return Ok(()),
            };
            match chunk {
                Ok(Some(bytes)) => {
                    for data in reader.push(&bytes) {
                        emit(PlanEvent::Line { json: data });
                    }
                }
                Ok(None) => break,
                Err(error) => {
                    emit(PlanEvent::Exit { status, error: Some(transport_error(&error)) });
                    return Ok(());
                }
            }
        }
        for data in reader.finish() {
            emit(PlanEvent::Line { json: data });
        }
        emit(PlanEvent::Exit { status, error: None });
        Ok(())
    }

    /// Revokes the session and deletes the tokens. The registered client and
    /// the host id are kept for the next sign-in.
    async fn sign_out(&self) -> Result<SignOut, String> {
        let _guard = self.lock.lock().await;
        let mut store = load_store(&self.file);
        let Some(tokens) = store.tokens.take() else {
            return Ok(SignOut { revoked: true });
        };
        let client_id = store.client_id.clone().unwrap_or_default();
        let revoked = self.revoke(&tokens.refresh_token, &client_id).await;
        save_store(&self.file, &store)?;
        Ok(SignOut { revoked })
    }

    async fn revocation_endpoint(&self) -> Option<Url> {
        let response = self.http.get(&self.endpoints.discovery).send().await.ok()?;
        let config: Value = serde_json::from_slice(&response.bytes().await.ok()?).ok()?;
        let url = Url::parse(config.get("revocation_endpoint")?.as_str()?).ok()?;
        // The token goes nowhere but OpenAI's sign-in host.
        let https_or_test = url.scheme() == "https" || self.endpoints.revocation_host != AUTH_HOST;
        (url.host_str() == Some(self.endpoints.revocation_host.as_str()) && https_or_test).then_some(url)
    }

    async fn revoke(&self, refresh_token: &str, client_id: &str) -> bool {
        for attempt in 0..3u64 {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_secs(attempt)).await;
            }
            let Some(url) = self.revocation_endpoint().await else {
                continue;
            };
            let sent = self
                .http
                .post(url)
                .form(&[
                    ("token", refresh_token),
                    ("token_type_hint", "refresh_token"),
                    ("client_id", client_id),
                ])
                .send()
                .await;
            match sent {
                Ok(response) if response.status().is_success() => return true,
                Ok(response) if response.status().is_client_error() => return false,
                _ => {}
            }
        }
        false
    }

    // -------------------------- sign-in ----------------------------

    /// The browser sign-in with PKCE. `open` shows the player the address.
    async fn sign_in(
        &self,
        port: u16,
        mut cancelled: oneshot::Receiver<()>,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<PlanStatus, String> {
        let (host_id, saved_client) = {
            let _guard = self.lock.lock().await;
            let mut store = load_store(&self.file);
            if store.host_id.is_none() {
                store.host_id = Some(new_host_id());
                save_store(&self.file, &store)?;
            }
            (store.host_id.unwrap_or_default(), store.client_id)
        };

        let listener = bind_loopback(port).await?;
        let port = listener
            .local_addr()
            .map_err(|_| "SIGN_IN_FAILED: could not listen for the sign-in".to_string())?
            .port();
        let redirect = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");
        let state = random_token::<24>();
        let verifier = random_token::<48>();
        let url = authorize_url(
            &self.endpoints,
            saved_client.as_deref(),
            &host_id,
            &redirect,
            &state,
            &random_token::<24>(),
            &code_challenge(&verifier),
        )?;
        open(&url)?;

        let callback = tokio::select! {
            callback = wait_for_callback(listener, &state) => callback?,
            _ = &mut cancelled => return Err("SIGN_IN_CANCELLED: the sign-in was cancelled".into()),
            _ = tokio::time::sleep(SIGN_IN_TIMEOUT) => {
                return Err("SIGN_IN_TIMEOUT: nobody signed in within 15 minutes".into())
            }
        };

        let Some(client_id) = callback.client_id.or(saved_client) else {
            return Err("SIGN_IN_FAILED: OpenAI sent no client id".into());
        };
        let exchange = self
            .http
            .post(format!("{}/oauth/token", self.endpoints.auth_base))
            .form(&[
                ("grant_type", "authorization_code"),
                ("client_id", client_id.as_str()),
                ("code", callback.code.as_str()),
                ("code_verifier", verifier.as_str()),
                ("redirect_uri", redirect.as_str()),
                ("resource", self.endpoints.api_base.as_str()),
            ])
            .send();
        let response = tokio::select! {
            response = exchange => response
                .map_err(|e| format!("SIGN_IN_FAILED: {}", transport_error(&e)))?,
            _ = &mut cancelled => return Err("SIGN_IN_CANCELLED: the sign-in was cancelled".into()),
        };
        let status = response.status();
        let body = response.bytes().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format!(
                "SIGN_IN_FAILED: OpenAI refused the sign-in (HTTP {} {})",
                status.as_u16(),
                oauth_error_code(&body)
            ));
        }
        let reply: TokenReply = serde_json::from_slice(&body)
            .map_err(|_| "SIGN_IN_FAILED: OpenAI's answer could not be read".to_string())?;
        let (Some(access), Some(refresh)) = (reply.access_token, reply.refresh_token) else {
            return Err("SIGN_IN_FAILED: OpenAI's answer had no tokens".into());
        };

        let _guard = self.lock.lock().await;
        let mut store = load_store(&self.file);
        store.client_id = Some(client_id);
        store.tokens = Some(Tokens {
            access_token: access,
            refresh_token: refresh,
            expires_at: now_secs() + reply.expires_in.unwrap_or(3600),
            scope: reply.scope.unwrap_or_default(),
        });
        save_store(&self.file, &store)?;
        Ok(status_of(&store))
    }
}

// ============================================================
// Sign-in pieces
// ============================================================

fn random_token<const N: usize>() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; N]>())
}

fn new_host_id() -> String {
    let mut bytes = rand::random::<[u8; 16]>();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "urn:uuid:{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn authorize_url(
    endpoints: &Endpoints,
    client_id: Option<&str>,
    host_id: &str,
    redirect: &str,
    state: &str,
    nonce: &str,
    challenge: &str,
) -> Result<String, String> {
    let mut url = Url::parse(&format!("{}/authorize", endpoints.auth_base))
        .map_err(|_| "SIGN_IN_FAILED: bad address".to_string())?;
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("client_id", client_id.unwrap_or(FIRST_CLIENT_ID))
            .append_pair("ext_agent_host_id", host_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", redirect)
            .append_pair("scope", SCOPES)
            .append_pair("resource", &endpoints.api_base)
            .append_pair("state", state)
            .append_pair("nonce", nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", challenge);
        if client_id.is_none() {
            query.append_pair("agent_name_hint", AGENT_NAME);
        }
    }
    Ok(url.into())
}

/// 127.0.0.1 only: `port` first, any free port if it is taken.
async fn bind_loopback(port: u16) -> Result<TcpListener, String> {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)).await {
        return Ok(listener);
    }
    TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "SIGN_IN_FAILED: could not listen for the sign-in".to_string())
}

struct Callback {
    code: String,
    client_id: Option<String>,
}

/// What one request to the listener says: not ours, or the sign-in's outcome.
/// A wrong or missing `state` is not ours, so it cannot end the sign-in.
fn read_callback(request_target: &str, state: &str) -> Option<Result<Callback, String>> {
    let url = Url::parse(&format!("http://127.0.0.1{request_target}")).ok()?;
    if url.path() != CALLBACK_PATH {
        return None;
    }
    let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
    if query.get("state").map(String::as_str) != Some(state) {
        return None;
    }
    if let Some(error) = query.get("error") {
        let code: String = error.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(64).collect();
        return Some(Err(format!("SIGN_IN_FAILED: the sign-in was refused ({code})")));
    }
    let code = query.get("code").filter(|c| !c.is_empty())?.clone();
    Some(Ok(Callback {
        code,
        client_id: query.get("client_id").filter(|c| !c.is_empty()).cloned(),
    }))
}

async fn serve_callback(mut stream: TcpStream, state: String, done: mpsc::Sender<Result<Callback, String>>) {
    let mut head = Vec::new();
    let mut buffer = [0u8; 1024];
    let read = async {
        while head.len() < 16_384 && !head.windows(4).any(|w| w == b"\r\n\r\n") {
            match stream.read(&mut buffer).await {
                Ok(0) | Err(_) => break,
                Ok(n) => head.extend_from_slice(&buffer[..n]),
            }
        }
    };
    if tokio::time::timeout(Duration::from_secs(10), read).await.is_err() {
        return;
    }
    let text = String::from_utf8_lossy(&head);
    let mut first = text.lines().next().unwrap_or_default().split_whitespace();
    let outcome = match (first.next(), first.next()) {
        (Some("GET"), Some(target)) => read_callback(target, &state),
        _ => None,
    };
    let (status, page) = match &outcome {
        Some(Ok(_)) => ("200 OK", "Signed in. You can close this tab and go back to Endless Adventure."),
        Some(Err(_)) => ("200 OK", "Sign-in was not completed. Go back to Endless Adventure."),
        None => ("404 Not Found", ""),
    };
    let reply = format!(
        "HTTP/1.1 {status}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{page}",
        page.len()
    );
    let _ = stream.write_all(reply.as_bytes()).await;
    let _ = stream.shutdown().await;
    if let Some(outcome) = outcome {
        let _ = done.send(outcome).await;
    }
}

async fn wait_for_callback(listener: TcpListener, state: &str) -> Result<Callback, String> {
    let (done, mut outcome) = mpsc::channel(1);
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                if let Ok((stream, _)) = accepted {
                    tauri::async_runtime::spawn(serve_callback(stream, state.to_string(), done.clone()));
                }
            }
            Some(result) = outcome.recv() => return result,
        }
    }
}

// ============================================================
// Server-sent events
// ============================================================

/// Joins the `data:` lines of each event, across any chunking. Lines are cut
/// on bytes, so a character split between two chunks stays whole.
#[derive(Default)]
struct SseReader {
    pending: Vec<u8>,
    data: Vec<String>,
}

impl SseReader {
    fn line(&mut self, raw: &[u8], out: &mut Vec<String>) {
        let line = String::from_utf8_lossy(raw);
        let line = line.strip_suffix('\r').unwrap_or(&line);
        if line.is_empty() {
            if !self.data.is_empty() {
                let data = self.data.join("\n");
                self.data.clear();
                if data != "[DONE]" {
                    out.push(data);
                }
            }
        } else if let Some(value) = line.strip_prefix("data:") {
            self.data.push(value.trim().to_string());
        }
    }

    fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(bytes);
        let mut out = Vec::new();
        while let Some(end) = self.pending.iter().position(|&b| b == b'\n') {
            let raw: Vec<u8> = self.pending.drain(..=end).collect();
            self.line(&raw[..raw.len() - 1], &mut out);
        }
        out
    }

    fn finish(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        let rest = std::mem::take(&mut self.pending);
        if !rest.is_empty() {
            self.line(&rest, &mut out);
        }
        self.line(b"", &mut out);
        out
    }
}

// ============================================================
// Commands
// ============================================================

#[derive(Default)]
struct Runs {
    active: HashMap<String, oneshot::Sender<()>>,
    /// Cancels that arrived before their request did.
    early: HashSet<String>,
}

#[derive(Default)]
pub struct ChatGptPlan {
    lock: Arc<Mutex<()>>,
    runs: Mutex<Runs>,
    sign_in: Mutex<Option<oneshot::Sender<()>>>,
}

fn plan(app: &AppHandle, state: &ChatGptPlan) -> Result<Plan, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "PLAN_FAILED: no app data folder".to_string())?;
    Ok(Plan {
        http: http_client()?,
        endpoints: Endpoints::openai(),
        file: dir.join("chatgpt-plan.json"),
        lock: state.lock.clone(),
    })
}

#[tauri::command]
pub async fn chatgpt_status(app: AppHandle, state: State<'_, ChatGptPlan>) -> Result<PlanStatus, String> {
    let plan = plan(&app, &state)?;
    let _guard = plan.lock.lock().await;
    Ok(status_of(&load_store(&plan.file)))
}

#[tauri::command]
pub async fn chatgpt_sign_in(app: AppHandle, state: State<'_, ChatGptPlan>) -> Result<PlanStatus, String> {
    let plan = plan(&app, &state)?;
    let (cancel, cancelled) = oneshot::channel();
    // A second sign-in replaces the first, whose sender is dropped and so ends it.
    *state.sign_in.lock().await = Some(cancel);
    plan.sign_in(LOOPBACK_PORT, cancelled, |url| {
        tauri_plugin_opener::open_url(url, None::<&str>)
            .map_err(|_| "SIGN_IN_FAILED: could not open the browser".to_string())
    })
    .await
}

#[tauri::command]
pub async fn chatgpt_cancel_sign_in(state: State<'_, ChatGptPlan>) -> Result<(), String> {
    if let Some(cancel) = state.sign_in.lock().await.take() {
        let _ = cancel.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn chatgpt_sign_out(app: AppHandle, state: State<'_, ChatGptPlan>) -> Result<SignOut, String> {
    plan(&app, &state)?.sign_out().await
}

#[tauri::command]
pub async fn chatgpt_models(app: AppHandle, state: State<'_, ChatGptPlan>) -> Result<Value, String> {
    plan(&app, &state)?.models().await
}

#[tauri::command]
pub async fn chatgpt_request(
    app: AppHandle,
    request_id: String,
    body: Value,
    on_event: Channel<PlanEvent>,
    state: State<'_, ChatGptPlan>,
) -> Result<(), String> {
    let plan = plan(&app, &state)?;
    let (cancel, cancelled) = oneshot::channel();
    {
        let mut runs = state.runs.lock().await;
        if runs.early.remove(&request_id) {
            return Ok(());
        }
        runs.active.insert(request_id.clone(), cancel);
    }
    let result = plan
        .respond(body, cancelled, |event| {
            let _ = on_event.send(event);
        })
        .await;
    state.runs.lock().await.active.remove(&request_id);
    result
}

#[tauri::command]
pub async fn chatgpt_cancel(request_id: String, state: State<'_, ChatGptPlan>) -> Result<(), String> {
    let mut runs = state.runs.lock().await;
    match runs.active.remove(&request_id) {
        Some(cancel) => {
            let _ = cancel.send(());
        }
        None => {
            // Request ids are never reused, so a stale entry is harmless.
            if runs.early.len() >= 64 {
                runs.early.clear();
            }
            runs.early.insert(request_id);
        }
    }
    Ok(())
}

// ============================================================
// Tests
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::{Form, State as AxumState};
    use axum::http::{HeaderMap, StatusCode};
    use axum::response::IntoResponse;
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex as StdMutex;

    #[derive(Default)]
    struct Fake {
        refreshes: AtomicUsize,
        forms: StdMutex<Vec<HashMap<String, String>>>,
        bodies: StdMutex<Vec<Value>>,
        refuse_refresh: StdMutex<Option<&'static str>>,
        base: StdMutex<String>,
        /// The only access token /v1/responses accepts.
        good_token: StdMutex<String>,
    }

    async fn token(AxumState(fake): AxumState<Arc<Fake>>, Form(form): Form<HashMap<String, String>>) -> axum::response::Response {
        fake.forms.lock().unwrap().push(form.clone());
        if form["grant_type"] == "refresh_token" {
            let n = fake.refreshes.fetch_add(1, Ordering::SeqCst) + 1;
            if let Some(code) = *fake.refuse_refresh.lock().unwrap() {
                return (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": code }))).into_response();
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
            *fake.good_token.lock().unwrap() = format!("access-{n}");
            return Json(serde_json::json!({
                "access_token": format!("access-{n}"),
                "refresh_token": format!("refresh-{n}"),
                "expires_in": 3600,
            }))
            .into_response();
        }
        Json(serde_json::json!({
            "access_token": "access-signed-in",
            "refresh_token": "refresh-signed-in",
            "expires_in": 3600,
            "scope": SCOPES,
        }))
        .into_response()
    }

    async fn responses(AxumState(fake): AxumState<Arc<Fake>>, headers: HeaderMap, Json(body): Json<Value>) -> axum::response::Response {
        let sent = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
        if sent != format!("Bearer {}", fake.good_token.lock().unwrap()) {
            // Echoes what was sent, to prove it is scrubbed.
            return (StatusCode::UNAUTHORIZED, format!("bad token {sent}")).into_response();
        }
        let refuse = body.get("refuse").is_some();
        fake.bodies.lock().unwrap().push(body);
        if refuse {
            return (StatusCode::TOO_MANY_REQUESTS, format!("limit for {sent}")).into_response();
        }
        "event: a\r\ndata: {\"type\":\"a\"}\r\n\r\ndata: {\"type\":\"response.completed\"}\n\ndata: [DONE]\n\n".into_response()
    }

    async fn discovery(AxumState(fake): AxumState<Arc<Fake>>) -> Json<Value> {
        let base = fake.base.lock().unwrap().clone();
        Json(serde_json::json!({ "revocation_endpoint": format!("{base}/revoke") }))
    }

    async fn revoke(AxumState(fake): AxumState<Arc<Fake>>, Form(form): Form<HashMap<String, String>>) -> StatusCode {
        fake.forms.lock().unwrap().push(form);
        StatusCode::OK
    }

    async fn fake_plan(name: &str) -> (Plan, Arc<Fake>) {
        let fake = Arc::new(Fake::default());
        *fake.good_token.lock().unwrap() = "access-0".into();
        let app = Router::new()
            .route("/auth/oauth/token", post(token))
            .route("/v1/responses", post(responses))
            .route("/discovery", get(discovery))
            .route("/revoke", post(revoke))
            .with_state(fake.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        *fake.base.lock().unwrap() = base.clone();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let dir = std::env::temp_dir().join(format!("chatgpt-plan-{name}-{}", random_token::<8>()));
        let plan = Plan {
            http: Client::builder().no_proxy().build().unwrap(),
            endpoints: Endpoints {
                auth_base: format!("{base}/auth"),
                discovery: format!("{base}/discovery"),
                api_base: format!("{base}/v1"),
                revocation_host: "127.0.0.1".into(),
            },
            file: dir.join("chatgpt-plan.json"),
            lock: Arc::default(),
        };
        (plan, fake)
    }

    fn signed_in(plan: &Plan, access: &str, expires_at: u64) {
        save_store(
            &plan.file,
            &Store {
                host_id: Some("urn:uuid:host".into()),
                client_id: Some("client-1".into()),
                tokens: Some(Tokens {
                    access_token: access.into(),
                    refresh_token: "refresh-0".into(),
                    expires_at,
                    scope: SCOPES.into(),
                }),
            },
        )
        .unwrap();
    }

    async fn run(plan: &Plan, body: Value) -> Vec<PlanEvent> {
        let events = StdMutex::new(Vec::new());
        let (_keep, cancelled) = oneshot::channel();
        plan.respond(body, cancelled, |e| events.lock().unwrap().push(e)).await.unwrap();
        events.into_inner().unwrap()
    }

    #[test]
    fn pkce_matches_rfc_7636() {
        assert_eq!(
            code_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn authorize_url_registers_the_first_time_only() {
        let openai = Endpoints::openai();
        let url = |client| {
            let text = authorize_url(&openai, client, "urn:uuid:h", "http://127.0.0.1:1455/auth/callback", "st", "no", "ch").unwrap();
            let url = Url::parse(&text).unwrap();
            assert_eq!(url.host_str(), Some("auth.openai.com"));
            assert_eq!(url.path(), "/api/accounts/authorize");
            url.query_pairs().into_owned().collect::<HashMap<String, String>>()
        };
        let first = url(None);
        assert_eq!(first["client_id"], "dynamic_agent_client");
        assert_eq!(first["agent_name_hint"], "Endless Adventure");
        assert_eq!(first["code_challenge_method"], "S256");
        assert_eq!(first["resource"], "https://api.openai.com/v1");
        assert!(first["scope"].contains(PLAN_SCOPE));
        let again = url(Some("client-9"));
        assert_eq!(again["client_id"], "client-9");
        assert!(!again.contains_key("agent_name_hint"));
    }

    #[test]
    fn a_callback_with_the_wrong_state_is_refused() {
        assert!(read_callback("/auth/callback?state=other&code=c", "st").is_none());
        assert!(read_callback("/auth/callback?code=c", "st").is_none());
        assert!(read_callback("/favicon.ico", "st").is_none());
        assert!(matches!(read_callback("/auth/callback?state=st&error=access_denied", "st"), Some(Err(_))));
        let ok = read_callback("/auth/callback?state=st&code=c&client_id=x", "st").unwrap().unwrap();
        assert_eq!((ok.code.as_str(), ok.client_id.as_deref()), ("c", Some("x")));
    }

    #[tokio::test]
    async fn sign_in_uses_the_callbacks_client_id_and_returns_no_token() {
        let (plan, fake) = fake_plan("signin").await;
        let (_keep, cancelled) = oneshot::channel();
        let status = plan
            .sign_in(0, cancelled, |url| {
                let url = Url::parse(url).unwrap();
                let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
                let redirect = Url::parse(&query["redirect_uri"]).unwrap();
                let state = query["state"].clone();
                let port = redirect.port().unwrap();
                tokio::spawn(async move {
                    let client = Client::builder().no_proxy().build().unwrap();
                    let bad = client.get(format!("http://127.0.0.1:{port}/auth/callback?state=x&code=c")).send().await.unwrap();
                    assert_eq!(bad.status(), 404);
                    client
                        .get(format!("http://127.0.0.1:{port}/auth/callback?state={state}&code=the-code&client_id=client-new"))
                        .send()
                        .await
                        .unwrap();
                });
                Ok(())
            })
            .await
            .unwrap();
        assert_eq!(status, PlanStatus { signed_in: true, plan_usage_granted: true });
        let form = fake.forms.lock().unwrap()[0].clone();
        assert_eq!(form["client_id"], "client-new");
        assert_eq!(form["code"], "the-code");
        assert_eq!(load_store(&plan.file).client_id.as_deref(), Some("client-new"));
        assert!(!serde_json::to_string(&status).unwrap().contains("signed-in"));
    }

    #[tokio::test]
    async fn refresh_runs_once_for_many_callers() {
        let (plan, fake) = fake_plan("serial").await;
        signed_in(&plan, "access-0", now_secs() + 60);
        let calls: Vec<_> = (0..5)
            .map(|_| {
                let plan = plan.clone();
                tokio::spawn(async move { plan.access_token(None).await.unwrap() })
            })
            .collect();
        for call in calls {
            assert_eq!(call.await.unwrap(), "access-1");
        }
        assert_eq!(fake.refreshes.load(Ordering::SeqCst), 1);
        let form = fake.forms.lock().unwrap()[0].clone();
        assert_eq!(form["client_id"], "client-1");
        assert_eq!(form["refresh_token"], "refresh-0");
    }

    #[tokio::test]
    async fn a_refused_refresh_deletes_the_tokens_and_keeps_the_client() {
        let (plan, fake) = fake_plan("refused").await;
        signed_in(&plan, "access-0", now_secs());
        *fake.refuse_refresh.lock().unwrap() = Some("invalid_grant");
        let error = plan.access_token(None).await.unwrap_err();
        assert!(error.starts_with("SIGN_IN_AGAIN"));
        let store = load_store(&plan.file);
        assert!(store.tokens.is_none());
        assert_eq!(store.client_id.as_deref(), Some("client-1"));
    }

    #[tokio::test]
    async fn another_refresh_failure_keeps_the_tokens() {
        let (plan, fake) = fake_plan("kept").await;
        signed_in(&plan, "access-0", now_secs());
        *fake.refuse_refresh.lock().unwrap() = Some("invalid_client");
        assert!(plan.access_token(None).await.unwrap_err().starts_with("PLAN_FAILED"));
        assert!(load_store(&plan.file).tokens.is_some());
    }

    #[tokio::test]
    async fn a_request_forces_store_and_stream_and_streams_the_data_lines() {
        let (plan, fake) = fake_plan("stream").await;
        signed_in(&plan, "access-0", now_secs() + 3600);
        let events = run(&plan, serde_json::json!({ "model": "m", "store": true, "stream": false })).await;
        assert_eq!(
            events,
            vec![
                PlanEvent::Line { json: "{\"type\":\"a\"}".into() },
                PlanEvent::Line { json: "{\"type\":\"response.completed\"}".into() },
                PlanEvent::Exit { status: 200, error: None },
            ]
        );
        let body = fake.bodies.lock().unwrap()[0].clone();
        assert_eq!((body["store"].as_bool(), body["stream"].as_bool()), (Some(false), Some(true)));
    }

    #[tokio::test]
    async fn a_401_refreshes_once_and_errors_hold_no_token() {
        let (plan, fake) = fake_plan("retry").await;
        signed_in(&plan, "access-old", now_secs() + 3600);
        let events = run(&plan, serde_json::json!({ "refuse": true })).await;
        assert_eq!(fake.refreshes.load(Ordering::SeqCst), 1);
        assert_eq!(events, vec![PlanEvent::Exit { status: 429, error: Some("limit for Bearer [removed]".into()) }]);
    }

    #[tokio::test]
    async fn sign_out_revokes_and_deletes() {
        let (plan, fake) = fake_plan("signout").await;
        signed_in(&plan, "access-0", now_secs() + 3600);
        assert!(plan.sign_out().await.unwrap().revoked);
        let form = fake.forms.lock().unwrap()[0].clone();
        assert_eq!(form["token"], "refresh-0");
        assert_eq!(form["token_type_hint"], "refresh_token");
        let store = load_store(&plan.file);
        assert!(store.tokens.is_none() && store.client_id.is_some() && store.host_id.is_some());
    }

    #[test]
    fn sse_survives_any_chunking() {
        let whole = "event: x\r\ndata: {\"t\":\"é\"}\r\n\r\ndata: 2\n\ndata: [DONE]\n\n".as_bytes();
        for size in 1..whole.len() {
            let mut reader = SseReader::default();
            let mut out: Vec<String> = whole.chunks(size).flat_map(|c| reader.push(c)).collect();
            out.extend(reader.finish());
            assert_eq!(out, vec!["{\"t\":\"é\"}".to_string(), "2".to_string()], "chunk size {size}");
        }
    }

    #[test]
    fn host_ids_are_uuids() {
        let id = new_host_id();
        assert!(id.starts_with("urn:uuid:") && id.len() == 45, "{id}");
    }
}
