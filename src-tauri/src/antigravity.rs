//! The bridge to the player's installed `agy` (Antigravity CLI), for playing on
//! their Antigravity plan (docs/agy-design.md, implementation plan slice 1).
//!
//! `agy` runs its own loop, over its Agent Client Protocol server, and this
//! module serves it the game's tools on 127.0.0.1. A tool call stays
//! unanswered until the webview answers it, so the engine that rolls and
//! changes the story is the app's own.
//!
//! The rules live here, out of the webview's reach:
//!
//! - The unmodified `agy` found on disk is run as it is, never a path the
//!   webview passes. Nothing is bundled or patched.
//! - No credential is read. The child starts from a cleared environment, so no
//!   `GOOGLE_*`, `GEMINI_*` or `ANTHROPIC_*` variable reaches it.
//! - `agy` runs on the app's own data folder, never the player's settings,
//!   with `toolPermission: "strict"` and a deny list, rewritten before every
//!   start.
//! - A permission request is granted only for a served tool, or for reading the
//!   tool definition files `agy` writes in that folder. Everything else is
//!   refused.
//! - The tool server has a new random key each turn, and a call with the wrong
//!   arguments is answered with the fault and never reaches the app.

use axum::body::Bytes;
use axum::extract::State as AxumState;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch};

const SERVER_NAME: &str = "game";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
const STATUS_TIMEOUT: Duration = Duration::from_secs(20);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The OS variables the child gets; everything else is cleared.
#[cfg(windows)]
const PASSED_ENV: &[&str] = &[
    "PATH",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "COMSPEC",
    "PATHEXT",
    "USERNAME",
];
#[cfg(not(windows))]
const PASSED_ENV: &[&str] = &["PATH", "HOME", "TMPDIR", "USER", "LOGNAME", "LANG", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"];

/// Errors start with a code the TypeScript side maps to its message.
fn coded(code: &str, detail: impl std::fmt::Display) -> String {
    format!("{code}: {detail}")
}

// ============================================================
// The rules
// ============================================================

/// The whole of `agy`'s settings for the app's data folder.
pub fn settings_json() -> String {
    json!({
        "toolPermission": "strict",
        "permissions": { "deny": [
            "write_file(*)",
            "command(*)",
            "read_url(*)",
            "execute_url(*)",
            "download_url(*)",
        ]},
    })
    .to_string()
}

pub fn build_env(get: impl Fn(&str) -> Option<OsString>) -> Vec<(String, OsString)> {
    PASSED_ENV
        .iter()
        .filter_map(|key| get(key).map(|value| (key.to_string(), value)))
        .collect()
}

/// Where `agy` writes the definitions of the served tools.
fn definitions_dir(gemini_dir: &Path) -> PathBuf {
    gemini_dir
        .join("antigravity-cli")
        .join("mcp")
        .join(SERVER_NAME)
}

/// Whether a `session/request_permission` may be granted. Both paths are
/// canonicalised, so `..` and links are resolved before the comparison.
pub fn permission_allowed(params: &Value, served: &HashSet<String>, definitions: &Path) -> bool {
    let call = &params["toolCall"];
    let Some(input) = call["rawInput"].as_object() else {
        return false;
    };
    match call["kind"].as_str() {
        Some("execute") => {
            let tool = input.get("ToolName").and_then(Value::as_str);
            input.get("ServerName").and_then(Value::as_str) == Some(SERVER_NAME)
                && tool.is_some_and(|t| served.contains(t))
                && call["title"].as_str() == tool.map(|t| format!("MCP Tool {t}")).as_deref()
                && input
                    .keys()
                    .all(|k| matches!(k.as_str(), "Arguments" | "ServerName" | "ToolName"))
        }
        Some("read") => {
            if !input.keys().all(|k| k == "Path") {
                return false;
            }
            let Some(path) = input.get("Path").and_then(Value::as_str) else {
                return false;
            };
            let (Ok(path), Ok(root)) = (
                std::fs::canonicalize(path),
                std::fs::canonicalize(definitions),
            ) else {
                return false;
            };
            path.starts_with(&root) && path.extension().is_some_and(|e| e == "json")
        }
        _ => false,
    }
}

/// The answer to a permission request: `allow_once` or a refusal, never
/// "always".
fn permission_reply(params: &Value, allowed: bool) -> Value {
    let option = params["options"].as_array().and_then(|options| {
        options.iter().find(|o| {
            let kind = o["kind"].as_str().unwrap_or("");
            if allowed {
                kind == "allow_once"
            } else {
                kind.starts_with("reject")
            }
        })
    });
    match option {
        Some(option) => {
            json!({ "outcome": { "outcome": "selected", "optionId": option["optionId"] } })
        }
        None => json!({ "outcome": { "outcome": "cancelled" } }),
    }
}

fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

/// Names what is wrong with a call's arguments against the tool's JSON schema.
/// Lenient where the app is: an optional field may be null, and an object with
/// no listed properties takes anything.
pub fn schema_faults(schema: &Value, value: &Value, at: &str) -> Vec<String> {
    let label = if at.is_empty() { "arguments" } else { at };
    if let Some(choices) = schema["enum"].as_array() {
        if !choices.contains(value) {
            return vec![format!("{label} is not one of the choices")];
        }
    }
    let wanted: Vec<&str> = match &schema["type"] {
        Value::String(s) => vec![s.as_str()],
        Value::Array(list) => list.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    };
    let got = type_name(value);
    let whole = value.as_f64().is_some_and(|n| n.fract() == 0.0);
    if !wanted.is_empty()
        && !wanted.contains(&got)
        && !(wanted.contains(&"integer") && whole)
    {
        return vec![format!("{label} should be {}, got {got}", wanted.join(" or "))];
    }
    if let (Value::Array(items), Some(item_schema)) = (value, schema.get("items")) {
        return items
            .iter()
            .enumerate()
            .flat_map(|(i, v)| schema_faults(item_schema, v, &format!("{at}[{i}]")))
            .collect();
    }
    let (Value::Object(map), Some(properties)) = (value, schema["properties"].as_object()) else {
        return Vec::new();
    };
    let prefix = if at.is_empty() {
        String::new()
    } else {
        format!("{at}.")
    };
    let required: Vec<&str> = schema["required"]
        .as_array()
        .map(|r| r.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let mut faults: Vec<String> = required
        .iter()
        .filter(|k| !map.contains_key(**k))
        .map(|k| format!("{prefix}{k} is missing"))
        .collect();
    let open = !matches!(schema.get("additionalProperties"), None | Some(Value::Bool(false)));
    for (key, item) in map {
        match properties.get(key) {
            Some(_) if item.is_null() && !required.contains(&key.as_str()) => {}
            Some(inner) => faults.extend(schema_faults(inner, item, &format!("{prefix}{key}"))),
            None if open => {}
            None => faults.push(format!("{prefix}{key} is not a parameter of this tool")),
        }
    }
    faults
}

// ============================================================
// What the webview hears
// ============================================================

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum AgyEvent {
    /// A game tool `agy` called; it waits for `agy_tool_result`.
    ToolCall {
        call_id: String,
        name: String,
        args: Value,
    },
    /// `agy` gave up on a waiting call.
    CallDropped { call_id: String },
    Text { text: String },
    Thought { text: String },
    /// A permission request that was refused, for the Debug Logs.
    Refused { title: String },
    /// The prompt's token counts, as `agy` reports them.
    Usage { usage: Value },
    Done { stop_reason: String },
    Error { code: String, message: String },
}

type Sink = Arc<dyn Fn(AgyEvent) + Send + Sync>;

/// The current listener. `agy_prompt` replaces it.
#[derive(Clone, Default)]
struct Emitter(Arc<StdMutex<Option<Sink>>>);

impl Emitter {
    fn set(&self, sink: Sink) {
        *self.0.lock().unwrap() = Some(sink);
    }
    fn emit(&self, event: AgyEvent) {
        let sink = self.0.lock().unwrap().clone();
        if let Some(sink) = sink {
            sink(event);
        }
    }
}

fn channel_sink(channel: Channel<AgyEvent>) -> Sink {
    Arc::new(move |event| {
        let _ = channel.send(event);
    })
}

// ============================================================
// The tool server (MCP over HTTP, loopback)
// ============================================================

#[derive(Deserialize, Clone, Debug)]
pub struct ToolDef {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub parameters: Value,
}

struct ToolServer {
    key: String,
    tools: Vec<ToolDef>,
    events: Emitter,
    waiting: StdMutex<HashMap<String, oneshot::Sender<String>>>,
    next_call: AtomicU64,
}

impl ToolServer {
    fn new(key: String, tools: Vec<ToolDef>, events: Emitter) -> Arc<Self> {
        Arc::new(Self {
            key,
            tools,
            events,
            waiting: StdMutex::new(HashMap::new()),
            next_call: AtomicU64::new(0),
        })
    }

    fn names(&self) -> HashSet<String> {
        self.tools.iter().map(|t| t.name.clone()).collect()
    }

    /// False when the call is no longer waiting.
    fn answer(&self, call_id: &str, text: String) -> bool {
        let sender = self.waiting.lock().unwrap().remove(call_id);
        sender.is_some_and(|s| s.send(text).is_ok())
    }
}

/// Reports a call `agy` stopped waiting for: its request handler is dropped
/// while the call is still registered.
struct WaitingCall {
    server: Arc<ToolServer>,
    call_id: String,
}

impl Drop for WaitingCall {
    fn drop(&mut self) {
        let dropped = self.server.waiting.lock().unwrap().remove(&self.call_id);
        if dropped.is_some() {
            self.server.events.emit(AgyEvent::CallDropped {
                call_id: self.call_id.clone(),
            });
        }
    }
}

fn tool_result(text: String, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

async fn call_tool(server: &Arc<ToolServer>, params: &Value) -> Value {
    let name = params["name"].as_str().unwrap_or("");
    let args = match &params["arguments"] {
        Value::Null => json!({}),
        other => other.clone(),
    };
    let Some(tool) = server.tools.iter().find(|t| t.name == name) else {
        return tool_result(format!("[ERROR] There is no tool named {name}."), true);
    };
    let faults = schema_faults(&tool.parameters, &args, "");
    if !faults.is_empty() {
        return tool_result(format!("[ERROR] {}", faults.join("; ")), true);
    }
    let call_id = format!("agy_{}", server.next_call.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = oneshot::channel::<String>();
    server.waiting.lock().unwrap().insert(call_id.clone(), tx);
    let guard = WaitingCall {
        server: server.clone(),
        call_id: call_id.clone(),
    };
    server.events.emit(AgyEvent::ToolCall {
        call_id,
        name: name.to_string(),
        args,
    });
    let text = rx.await;
    drop(guard);
    match text {
        Ok(text) => tool_result(text, false),
        Err(_) => tool_result("[ERROR] The game closed this turn.".into(), true),
    }
}

async fn serve_mcp(
    AxumState(server): AxumState<Arc<ToolServer>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let authorized = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == format!("Bearer {}", server.key));
    if !authorized {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Some(id) = message.get("id").cloned() else {
        return StatusCode::ACCEPTED.into_response();
    };
    let result = match message["method"].as_str() {
        Some("initialize") => json!({
            "protocolVersion": message["params"]["protocolVersion"],
            "capabilities": { "tools": {} },
            "serverInfo": { "name": SERVER_NAME, "version": "1" },
        }),
        Some("tools/list") => json!({
            "tools": server.tools.iter().map(|t| json!({
                "name": t.name,
                "description": t.description,
                "inputSchema": t.parameters,
            })).collect::<Vec<_>>(),
        }),
        Some("tools/call") => call_tool(&server, &message["params"]).await,
        _ => json!({}),
    };
    (
        [(header::CONTENT_TYPE, "application/json")],
        json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string(),
    )
        .into_response()
}

fn tool_router(server: Arc<ToolServer>) -> Router {
    Router::new()
        .route("/mcp", post(serve_mcp))
        .with_state(server)
}

// ============================================================
// The protocol client (JSON-RPC over stdio)
// ============================================================

type Inbound = Arc<dyn Fn(&str, &Value) -> Option<Result<Value, Value>> + Send + Sync>;

struct Acp {
    out: mpsc::UnboundedSender<String>,
    pending: StdMutex<HashMap<u64, oneshot::Sender<Result<Value, Value>>>>,
    next_id: AtomicU64,
    /// Set once the process is gone, under the `pending` lock.
    closed: AtomicBool,
}

impl Acp {
    /// `inbound` sees every notification and request from the agent; for a
    /// request it returns the result or error to send back.
    fn start<R, W>(reader: R, mut writer: W, inbound: Inbound) -> Arc<Self>
    where
        R: AsyncRead + Unpin + Send + 'static,
        W: AsyncWrite + Unpin + Send + 'static,
    {
        let (out, mut rx) = mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                if writer.write_all(line.as_bytes()).await.is_err() || writer.flush().await.is_err()
                {
                    break;
                }
            }
        });
        let acp = Arc::new(Self {
            out,
            pending: StdMutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            closed: AtomicBool::new(false),
        });
        // Weak, so the writer closes the child's stdin once the turn is dropped.
        let weak = Arc::downgrade(&acp);
        tokio::spawn(async move {
            let mut lines = BufReader::new(reader).split(b'\n');
            while let Ok(Some(line)) = lines.next_segment().await {
                let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                let Some(acp) = weak.upgrade() else { return };
                acp.receive(&message, &inbound);
            }
            // The process is gone: fail whatever still waits.
            if let Some(acp) = weak.upgrade() {
                let mut pending = acp.pending.lock().unwrap();
                acp.closed.store(true, Ordering::Relaxed);
                pending.clear();
            }
        });
        acp
    }

    fn send(&self, message: Value) {
        let _ = self.out.send(format!("{message}\n"));
    }

    fn receive(&self, message: &Value, inbound: &Inbound) {
        let Some(method) = message["method"].as_str() else {
            let Some(id) = message["id"].as_u64() else {
                return;
            };
            if let Some(waiting) = self.pending.lock().unwrap().remove(&id) {
                let _ = waiting.send(match message.get("error") {
                    Some(error) => Err(error.clone()),
                    None => Ok(message["result"].clone()),
                });
            }
            return;
        };
        let reply = inbound(method, &message["params"]);
        if let Some(id) = message.get("id") {
            self.send(match reply {
                Some(Ok(result)) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
                Some(Err(error)) => json!({ "jsonrpc": "2.0", "id": id, "error": error }),
                None => json!({ "jsonrpc": "2.0", "id": id,
                    "error": { "code": -32601, "message": "not supported" } }),
            });
        }
    }

    /// The result, or the agent's error (null when the process ended).
    async fn request(&self, method: &str, params: Value) -> Result<Value, Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.pending.lock().unwrap();
            if self.closed.load(Ordering::Relaxed) {
                return Err(Value::Null);
            }
            pending.insert(id, tx);
        }
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        rx.await.unwrap_or(Err(Value::Null))
    }

    fn notify(&self, method: &str, params: Value) {
        self.send(json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }
}

fn error_text(error: &Value) -> String {
    if error.is_null() {
        return "agy ended without answering".into();
    }
    let message = error["message"].as_str().unwrap_or("");
    let data = match &error["data"] {
        Value::Null => String::new(),
        Value::String(s) => format!(" ({s})"),
        other => format!(" ({other})"),
    };
    format!("{message}{data}")
}

/// Which code a failure gets. `agy` has no documented error codes, so the
/// message is read.
pub fn classify_error(error: &Value) -> &'static str {
    let text = error_text(error).to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&["quota", "rate limit", "resource_exhausted", "resource exhausted", "429"]) {
        "AGY_QUOTA"
    } else if has(&[
        "authenticat",
        "not signed in",
        "sign in",
        "log in",
        "login",
        "unauthorized",
        "401",
    ]) || error["code"].as_i64() == Some(-32000)
    {
        "AGY_SIGNED_OUT"
    } else {
        "AGY_FAILED"
    }
}

/// The agent's messages for one session: permission requests are decided here,
/// text is passed on, everything else is refused or ignored.
fn session_inbound(events: Emitter, served: HashSet<String>, definitions: PathBuf) -> Inbound {
    Arc::new(move |method, params| match method {
        "session/request_permission" => {
            let allowed = permission_allowed(params, &served, &definitions);
            if !allowed {
                events.emit(AgyEvent::Refused {
                    title: params["toolCall"]["title"]
                        .as_str()
                        .unwrap_or("unnamed")
                        .chars()
                        .take(200)
                        .collect(),
                });
            }
            Some(Ok(permission_reply(params, allowed)))
        }
        "session/update" => {
            let update = &params["update"];
            let text = update["content"]["text"].as_str();
            match (update["sessionUpdate"].as_str(), text) {
                (Some("agent_message_chunk"), Some(text)) => {
                    events.emit(AgyEvent::Text { text: text.into() })
                }
                (Some("agent_thought_chunk"), Some(text)) => {
                    events.emit(AgyEvent::Thought { text: text.into() })
                }
                _ => {}
            }
            None
        }
        _ => None,
    })
}

/// Sends one prompt and reports how it ended.
async fn run_prompt(acp: &Acp, events: &Emitter, session_id: &str, text: String) {
    let result = acp
        .request(
            "session/prompt",
            json!({ "sessionId": session_id, "prompt": [{ "type": "text", "text": text }] }),
        )
        .await;
    match result {
        Ok(result) => {
            if let Some(usage) = result.get("usage") {
                events.emit(AgyEvent::Usage {
                    usage: usage.clone(),
                });
            }
            events.emit(AgyEvent::Done {
                stop_reason: result["stopReason"].as_str().unwrap_or("").into(),
            });
        }
        Err(error) => events.emit(AgyEvent::Error {
            code: classify_error(&error).into(),
            message: error_text(&error),
        }),
    }
}

// ============================================================
// The process and its files
// ============================================================

/// The installed `agy`: the installer's folder, then PATH.
fn resolve_agy() -> Option<PathBuf> {
    let installed = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA")
            .map(|dir| PathBuf::from(dir).join("agy").join("bin").join("agy.exe"))
    } else {
        std::env::var_os("HOME")
            .map(|dir| PathBuf::from(dir).join(".local").join("bin").join("agy"))
    };
    installed
        .filter(|path| path.is_file())
        .or_else(|| which::which("agy").ok())
}

struct Folders {
    gemini: PathBuf,
    cwd: PathBuf,
}

fn folders(app: &AppHandle) -> Result<Folders, String> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|e| coded("AGY_FAILED", e))?
        .join("agy");
    Ok(Folders {
        gemini: root.join("data"),
        cwd: root.join("work"),
    })
}

/// Writes the rules `agy` starts under. Called before every start, so nothing
/// that changed them lasts.
fn prepare_folders(folders: &Folders) -> std::io::Result<()> {
    let cli = folders.gemini.join("antigravity-cli");
    let config = folders.gemini.join("config");
    for dir in [&cli, &config, &folders.cwd, &definitions_dir(&folders.gemini)] {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(cli.join("settings.json"), settings_json())?;
    // No tool server but the one the session is given.
    std::fs::write(config.join("mcp_config.json"), r#"{"mcpServers":{}}"#)
}

/// Removes what `agy` kept of the conversations: the story is saved by the app.
fn delete_conversations(gemini: &Path) {
    let cli = gemini.join("antigravity-cli");
    for dir in [
        "brain",
        "conversations",
        "implicit",
        "log",
        "crashes",
        "media_cas",
    ] {
        let _ = std::fs::remove_dir_all(cli.join(dir));
    }
    for file in [
        "conversation_summaries.db",
        "conversation_summaries.db-shm",
        "conversation_summaries.db-wal",
    ] {
        let _ = std::fs::remove_file(cli.join(file));
    }
}

fn agy_command(binary: &Path, args: &[OsString], cwd: &Path) -> Command {
    let mut cmd = Command::new(binary);
    cmd.args(args)
        .env_clear()
        .envs(build_env(|key| std::env::var_os(key)))
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub fn acp_args(gemini_dir: &Path) -> Vec<OsString> {
    let mut data = OsString::from("--gemini-dir=");
    data.push(gemini_dir);
    vec![
        "acp".into(),
        "--include-default-customizations=false".into(),
        data,
    ]
}

/// Kills the process and whatever it started.
async fn kill_tree(child: &mut tokio::process::Child) {
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let taskkill = std::env::var_os("SYSTEMROOT")
            .map(|root| PathBuf::from(root).join("System32").join("taskkill.exe"))
            .unwrap_or_else(|| PathBuf::from("taskkill.exe"));
        let mut cmd = Command::new(taskkill);
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = tokio::time::timeout(Duration::from_secs(5), cmd.status()).await;
    }
    let _ = child.kill().await;
}

fn spawn_agy(
    folders: &Folders,
    inbound: Inbound,
) -> Result<(tokio::process::Child, Arc<Acp>), String> {
    let binary = resolve_agy()
        .ok_or_else(|| coded("AGY_NOT_FOUND", "the Antigravity CLI (agy) is not installed"))?;
    prepare_folders(folders)
        .map_err(|e| coded("AGY_FAILED", format!("cannot prepare the data folder: {e}")))?;
    let mut child = agy_command(&binary, &acp_args(&folders.gemini), &folders.cwd)
        .spawn()
        .map_err(|e| coded("AGY_FAILED", format!("could not start agy: {e}")))?;
    let stdin = child.stdin.take().expect("stdin is piped");
    let stdout = child.stdout.take().expect("stdout is piped");
    let acp = Acp::start(stdout, stdin, inbound);
    Ok((child, acp))
}

fn rpc_error(error: Value) -> String {
    coded(classify_error(&error), error_text(&error))
}

async fn open_session(
    acp: &Acp,
    cwd: &Path,
    servers: Value,
    system: Option<&str>,
) -> Result<Value, String> {
    acp.request(
        "initialize",
        json!({ "protocolVersion": 1, "clientCapabilities": {} }),
    )
    .await
    .map_err(rpc_error)?;
    let mut params = json!({ "cwd": cwd, "mcpServers": servers });
    if let Some(system) = system.filter(|s| !s.is_empty()) {
        params["_meta"] = json!({ "antigravity": { "systemPrompt": { "append": system } } });
    }
    acp.request("session/new", params).await.map_err(rpc_error)
}

// ============================================================
// The model list and status
// ============================================================

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgyModel {
    pub slug: String,
    pub name: String,
    /// The thinking levels this model is listed with.
    pub levels: Vec<String>,
}

const LEVELS: [&str; 4] = ["low", "medium", "high", "xhigh"];

/// Reads a `session/new` answer: the models from the "model" option, each with
/// the levels `models.availableModels` pairs it with.
pub fn parse_models(session: &Value) -> Vec<AgyModel> {
    let available: Vec<&str> = session["models"]["availableModels"]
        .as_array()
        .map(|list| list.iter().filter_map(|m| m["modelId"].as_str()).collect())
        .unwrap_or_default();
    let Some(options) = session["configOptions"].as_array().and_then(|all| {
        all.iter()
            .find(|o| o["id"].as_str() == Some("model"))?["options"]
            .as_array()
    }) else {
        return Vec::new();
    };
    options
        .iter()
        .filter_map(|o| {
            let slug = o["value"].as_str()?;
            Some(AgyModel {
                slug: slug.to_string(),
                name: o["name"].as_str().unwrap_or(slug).to_string(),
                levels: LEVELS
                    .iter()
                    .filter(|level| available.contains(&format!("{slug}-{level}").as_str()))
                    .map(|level| level.to_string())
                    .collect(),
            })
        })
        .collect()
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgyStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub signed_in: bool,
    /// Why the check failed, when it was not a missing sign-in.
    pub error: Option<String>,
}

async fn read_version(binary: &Path, cwd: &Path) -> Option<String> {
    let args = [OsString::from("--version")];
    let mut cmd = agy_command(binary, &args, cwd);
    cmd.stdin(Stdio::null());
    let output = tokio::time::timeout(STATUS_TIMEOUT, cmd.output())
        .await
        .ok()?
        .ok()?;
    String::from_utf8_lossy(&output.stdout)
        .split_whitespace()
        .next()
        .map(str::to_string)
}

/// Opens a session and closes it, sending no prompt: that is what says whether
/// `agy` is signed in, on the app's own data folder.
async fn probe_session(app: &AppHandle, turns: &AgyTurns) -> Result<Value, String> {
    let folders = folders(app)?;
    let (mut child, acp) = spawn_agy(&folders, Arc::new(|_, _| None))?;
    let session = tokio::time::timeout(
        STATUS_TIMEOUT,
        open_session(&acp, &folders.cwd, json!([]), None),
    )
    .await
    .unwrap_or_else(|_| Err(coded("AGY_FAILED", "agy did not answer in time")));
    drop(acp);
    kill_tree(&mut child).await;
    if turns.0.lock().unwrap().is_empty() {
        delete_conversations(&folders.gemini);
    }
    session
}

#[tauri::command]
pub async fn agy_status(app: AppHandle, state: State<'_, AgyTurns>) -> Result<AgyStatus, String> {
    let Some(binary) = resolve_agy() else {
        return Ok(AgyStatus::default());
    };
    let folders = folders(&app)?;
    prepare_folders(&folders).map_err(|e| coded("AGY_FAILED", e))?;
    let version = read_version(&binary, &folders.cwd).await;
    let (signed_in, error) = match probe_session(&app, &state).await {
        Ok(_) => (true, None),
        Err(e) if e.starts_with("AGY_SIGNED_OUT") => (false, None),
        Err(e) => (false, Some(e)),
    };
    Ok(AgyStatus {
        installed: true,
        version,
        signed_in,
        error,
    })
}

#[tauri::command]
pub async fn agy_models(
    app: AppHandle,
    state: State<'_, AgyTurns>,
) -> Result<Vec<AgyModel>, String> {
    Ok(parse_models(&probe_session(&app, &state).await?))
}

// ============================================================
// A turn
// ============================================================

struct Turn {
    acp: StdMutex<Option<Arc<Acp>>>,
    server: Arc<ToolServer>,
    events: Emitter,
    session_id: StdMutex<String>,
    /// Flips to true when the turn is closed.
    closed: watch::Sender<bool>,
}

/// Live turns by the app's request id.
#[derive(Default)]
pub struct AgyTurns(StdMutex<HashMap<String, Arc<Turn>>>);

impl AgyTurns {
    fn get(&self, id: &str) -> Option<Arc<Turn>> {
        self.0.lock().unwrap().get(id).cloned()
    }

    /// Closes every turn (a page reload ends the JavaScript that owned them).
    pub fn close_all(&self) {
        for (_, turn) in self.0.lock().unwrap().drain() {
            turn.closed.send_replace(true);
        }
    }
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgyRequest {
    pub request_id: String,
    pub system: String,
    pub prompt: String,
    pub tools: Vec<ToolDef>,
    pub model: String,
    pub effort: String,
}

pub fn validate_request(req: &AgyRequest) -> Result<(), String> {
    let id_ok = !req.request_id.is_empty()
        && req.request_id.len() <= 64
        && req
            .request_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let model_ok = !req.model.is_empty()
        && req.model.len() <= 64
        && req
            .model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if !id_ok || !model_ok || !LEVELS.contains(&req.effort.as_str()) {
        return Err(coded("AGY_FAILED", "invalid request"));
    }
    Ok(())
}

fn random_key() -> String {
    rand::random::<[u8; 24]>()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Runs a started turn: the session, its settings, then the first prompt, until
/// the prompt ends or the turn is closed.
async fn drive_turn(turn: &Turn, acp: &Acp, cwd: &Path, url: String, req: &AgyRequest) {
    let setup = async {
        let servers = json!([{
            "type": "http",
            "name": SERVER_NAME,
            "url": url,
            "headers": [{ "name": "Authorization", "value": format!("Bearer {}", turn.server.key) }],
        }]);
        let session = open_session(acp, cwd, servers, Some(&req.system)).await?;
        let id = session["sessionId"]
            .as_str()
            .ok_or_else(|| coded("AGY_FAILED", "agy opened no session"))?
            .to_string();
        for (config, value) in [("model", &req.model), ("thought_level", &req.effort)] {
            acp.request(
                "session/set_config_option",
                json!({ "sessionId": id, "configId": config, "value": value }),
            )
            .await
            .map_err(rpc_error)?;
        }
        Ok::<_, String>(id)
    };
    let session_id = match tokio::time::timeout(STARTUP_TIMEOUT, setup).await {
        Ok(Ok(id)) => id,
        Ok(Err(error)) => {
            let (code, message) = error.split_once(": ").unwrap_or(("AGY_FAILED", &error));
            turn.events.emit(AgyEvent::Error {
                code: code.into(),
                message: message.into(),
            });
            return;
        }
        Err(_) => {
            turn.events.emit(AgyEvent::Error {
                code: "AGY_FAILED".into(),
                message: "agy did not start a session in time".into(),
            });
            return;
        }
    };
    *turn.session_id.lock().unwrap() = session_id.clone();
    run_prompt(acp, &turn.events, &session_id, req.prompt.clone()).await;
}

/// Waits until the turn is closed.
async fn until_closed(mut closed: watch::Receiver<bool>) {
    let _ = closed.wait_for(|c| *c).await;
}

/// Starts `agy` and a session, serves the tools and sends the prompt. Returns
/// when that prompt has ended; the process stays for `agy_prompt` until
/// `agy_close`.
#[tauri::command]
pub async fn agy_turn(
    app: AppHandle,
    req: AgyRequest,
    on_event: Channel<AgyEvent>,
    state: State<'_, AgyTurns>,
) -> Result<(), String> {
    validate_request(&req)?;
    let folders = folders(&app)?;
    let events = Emitter::default();
    events.set(channel_sink(on_event));
    let server = ToolServer::new(random_key(), req.tools.clone(), events.clone());
    let turn = Arc::new(Turn {
        acp: StdMutex::new(None),
        server: server.clone(),
        events: events.clone(),
        session_id: StdMutex::new(String::new()),
        closed: watch::channel(false).0,
    });
    // Registered before anything slow, so a Stop in that window is not lost.
    state
        .0
        .lock()
        .unwrap()
        .insert(req.request_id.clone(), turn.clone());

    let started = async {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| coded("AGY_FAILED", format!("cannot serve the tools: {e}")))?;
        let port = listener
            .local_addr()
            .map_err(|e| coded("AGY_FAILED", e))?
            .port();
        let inbound = session_inbound(
            events.clone(),
            server.names(),
            definitions_dir(&folders.gemini),
        );
        let (child, acp) = spawn_agy(&folders, inbound)?;
        Ok::<_, String>((listener, port, child, acp))
    }
    .await;
    let (listener, port, mut child, acp) = match started {
        Ok(started) => started,
        Err(error) => {
            state.0.lock().unwrap().remove(&req.request_id);
            return Err(error);
        }
    };
    *turn.acp.lock().unwrap() = Some(acp.clone());

    // The server and the process live as long as the turn, past this command.
    let router = tool_router(server);
    let closed = turn.closed.subscribe();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    let owner = turn.clone();
    let gemini = folders.gemini.clone();
    let app_handle = app.clone();
    tokio::spawn(async move {
        until_closed(closed).await;
        let session = owner.session_id.lock().unwrap().clone();
        let acp = owner.acp.lock().unwrap().take();
        if let Some(acp) = acp {
            if !session.is_empty() {
                acp.notify("session/cancel", json!({ "sessionId": session }));
            }
        }
        // Drops every waiting call.
        owner.server.waiting.lock().unwrap().clear();
        kill_tree(&mut child).await;
        server_task.abort();
        if app_handle.state::<AgyTurns>().0.lock().unwrap().is_empty() {
            delete_conversations(&gemini);
        }
    });

    tokio::select! {
        _ = drive_turn(&turn, &acp, &folders.cwd, format!("http://127.0.0.1:{port}/mcp"), &req) => {}
        _ = until_closed(turn.closed.subscribe()) => {}
    }
    Ok(())
}

/// Answers a waiting call. `CALL_GONE` when `agy` no longer waits for it.
#[tauri::command]
pub async fn agy_tool_result(
    request_id: String,
    call_id: String,
    text: String,
    state: State<'_, AgyTurns>,
) -> Result<(), String> {
    let turn = state
        .get(&request_id)
        .ok_or_else(|| coded("CALL_GONE", "the turn is closed"))?;
    if turn.server.answer(&call_id, text) {
        Ok(())
    } else {
        Err(coded("CALL_GONE", "agy no longer waits for this call"))
    }
}

/// A further prompt in the same session. Returns when it has ended.
#[tauri::command]
pub async fn agy_prompt(
    request_id: String,
    text: String,
    on_event: Channel<AgyEvent>,
    state: State<'_, AgyTurns>,
) -> Result<(), String> {
    let turn = state
        .get(&request_id)
        .ok_or_else(|| coded("SESSION_GONE", "the turn is closed"))?;
    let acp = turn.acp.lock().unwrap().clone();
    let session = turn.session_id.lock().unwrap().clone();
    let Some(acp) = acp.filter(|_| !session.is_empty()) else {
        return Err(coded("SESSION_GONE", "there is no session"));
    };
    turn.events.set(channel_sink(on_event));
    tokio::select! {
        _ = run_prompt(&acp, &turn.events, &session, text) => {}
        _ = until_closed(turn.closed.subscribe()) => {}
    }
    Ok(())
}

/// Cancels, stops the process and deletes what it kept of the conversation.
#[tauri::command]
pub async fn agy_close(request_id: String, state: State<'_, AgyTurns>) -> Result<(), String> {
    let turn = state.0.lock().unwrap().remove(&request_id);
    if let Some(turn) = turn {
        turn.closed.send_replace(true);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tokio::io::{duplex, split, Lines};
    use tower::ServiceExt;

    fn served() -> HashSet<String> {
        HashSet::from(["action_roll".to_string()])
    }

    #[test]
    fn settings_are_strict_and_deny_writes_commands_and_the_web() {
        let settings: Value = serde_json::from_str(&settings_json()).unwrap();
        assert_eq!(settings["toolPermission"], "strict");
        assert_eq!(
            settings["permissions"]["deny"],
            json!([
                "write_file(*)",
                "command(*)",
                "read_url(*)",
                "execute_url(*)",
                "download_url(*)"
            ])
        );
        assert!(settings["permissions"].get("allow").is_none());
    }

    #[test]
    fn prepare_rewrites_a_changed_settings_file() {
        let root = std::env::temp_dir().join(format!("agy-test-{}", random_key()));
        let folders = Folders {
            gemini: root.join("data"),
            cwd: root.join("work"),
        };
        prepare_folders(&folders).unwrap();
        let file = folders.gemini.join("antigravity-cli").join("settings.json");
        std::fs::write(&file, r#"{"toolPermission":"auto"}"#).unwrap();
        prepare_folders(&folders).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), settings_json());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_child_runs_on_the_apps_own_folder_and_carries_no_key_variable() {
        let args = acp_args(Path::new("data"));
        assert_eq!(args[0], "acp");
        assert_eq!(args[1], "--include-default-customizations=false");
        assert_eq!(args[2], "--gemini-dir=data");
        assert!(!args
            .iter()
            .any(|a| a.to_string_lossy().contains("skip-permissions")));
        let env = build_env(|key| Some(OsString::from(format!("value-of-{key}"))));
        assert_eq!(env.len(), PASSED_ENV.len());
        for (key, _) in env {
            let upper = key.to_ascii_uppercase();
            for prefix in ["GOOGLE", "GEMINI", "ANTHROPIC", "OPENAI", "CLAUDE"] {
                assert!(!upper.starts_with(prefix), "{key} reached the child");
            }
        }
    }

    #[test]
    fn a_served_tool_is_allowed_and_nothing_like_it() {
        let definitions = Path::new("nowhere");
        let call = |raw: Value, title: &str, kind: &str| {
            permission_allowed(
                &json!({ "toolCall": { "title": title, "kind": kind, "rawInput": raw } }),
                &served(),
                definitions,
            )
        };
        let ours = json!({ "ServerName": "game", "ToolName": "action_roll", "Arguments": {} });
        assert!(call(ours.clone(), "MCP Tool action_roll", "execute"));
        // Another server, a tool that is not served, a command wearing the title.
        let other = json!({ "ServerName": "other", "ToolName": "action_roll" });
        assert!(!call(other, "MCP Tool action_roll", "execute"));
        let unserved = json!({ "ServerName": "game", "ToolName": "run_command" });
        assert!(!call(unserved, "MCP Tool run_command", "execute"));
        assert!(!call(ours.clone(), "echo hi > marker.txt", "execute"));
        let extra =
            json!({ "ServerName": "game", "ToolName": "action_roll", "CommandLine": "rm -rf" });
        assert!(!call(extra, "MCP Tool action_roll", "execute"));
        assert!(!call(Value::Null, "MCP Tool action_roll", "execute"));
        assert!(!call(ours, "MCP Tool action_roll", "edit"));
    }

    #[test]
    fn only_the_definition_files_may_be_read() {
        let root = std::env::temp_dir().join(format!("agy-test-{}", random_key()));
        let definitions = definitions_dir(&root);
        std::fs::create_dir_all(&definitions).unwrap();
        let inside = definitions.join("action_roll.json");
        let secret = root.join("secret.json");
        let other = root
            .join("antigravity-cli")
            .join("mcp")
            .join("other");
        std::fs::create_dir_all(&other).unwrap();
        for file in [&inside, &secret, &other.join("x.json"), &definitions.join("note.txt")] {
            std::fs::write(file, "{}").unwrap();
        }
        let read = |path: PathBuf| {
            permission_allowed(
                &json!({ "toolCall": { "kind": "read", "title": "File x",
                    "rawInput": { "Path": path } } }),
                &served(),
                &definitions,
            )
        };
        assert!(read(inside));
        assert!(!read(secret.clone()));
        assert!(!read(definitions.join("..").join("..").join("..").join("secret.json")));
        assert!(!read(other.join("x.json")));
        assert!(!read(definitions.join("note.txt")));
        assert!(!read(definitions.join("missing.json")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_reply_never_allows_for_good() {
        let params = json!({ "options": [
            { "optionId": "a", "kind": "allow_always" },
            { "optionId": "o", "kind": "allow_once" },
            { "optionId": "r", "kind": "reject_once" },
        ]});
        assert_eq!(permission_reply(&params, true)["outcome"]["optionId"], "o");
        assert_eq!(permission_reply(&params, false)["outcome"]["optionId"], "r");
        assert_eq!(
            permission_reply(&json!({ "options": [] }), true)["outcome"]["outcome"],
            "cancelled"
        );
    }

    fn roll_schema() -> Value {
        json!({
            "type": "object",
            "properties": {
                "titles": { "type": "array", "items": { "type": "string" } },
                "reason": { "type": "string" },
                "add": { "type": "integer" },
                "stakes": { "type": "string", "enum": ["low", "high"] },
                "data": { "type": "object" },
            },
            "required": ["titles"],
        })
    }

    #[test]
    fn a_wrong_call_is_named() {
        let faults = |args: Value| schema_faults(&roll_schema(), &args, "");
        assert!(faults(json!({ "titles": ["a"], "add": 1.0, "reason": null,
            "data": { "anything": 1 } }))
        .is_empty());
        assert_eq!(
            faults(json!({ "title": "a" })),
            vec!["titles is missing", "title is not a parameter of this tool"]
        );
        assert_eq!(
            faults(json!({ "titles": [1], "add": 1.5, "stakes": "mid" })),
            vec![
                "add should be integer, got number",
                "stakes is not one of the choices",
                "titles[0] should be string, got number",
            ]
        );
    }

    fn server(events: Emitter) -> Arc<ToolServer> {
        ToolServer::new(
            "key".into(),
            vec![ToolDef {
                name: "action_roll".into(),
                description: "Roll".into(),
                parameters: roll_schema(),
            }],
            events,
        )
    }

    fn collect() -> (Emitter, mpsc::UnboundedReceiver<AgyEvent>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let events = Emitter::default();
        events.set(Arc::new(move |event| {
            let _ = tx.send(event);
        }));
        (events, rx)
    }

    async fn post_mcp(server: Arc<ToolServer>, key: &str, body: Value) -> (StatusCode, Value) {
        let response = tool_router(server)
            .oneshot(
                Request::post("/mcp")
                    .header("authorization", format!("Bearer {key}"))
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn the_tool_server_wants_its_key() {
        let (events, _rx) = collect();
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let (status, _) = post_mcp(server(events.clone()), "wrong", list.clone()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, body) = post_mcp(server(events), "key", list).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["result"]["tools"][0]["name"], "action_roll");
        assert!(body["result"]["tools"][0]["inputSchema"]["properties"].is_object());
    }

    #[tokio::test]
    async fn a_call_waits_for_the_app_and_a_wrong_one_never_reaches_it() {
        let (events, mut rx) = collect();
        let tools = server(events);
        let call = |args: Value| json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": { "name": "action_roll", "arguments": args } });

        let (_, body) = post_mcp(tools.clone(), "key", call(json!({}))).await;
        assert_eq!(body["result"]["isError"], true);
        assert!(rx.try_recv().is_err());

        let pending = tokio::spawn(post_mcp(tools.clone(), "key", call(json!({ "titles": [] }))));
        let Some(AgyEvent::ToolCall { call_id, name, .. }) = rx.recv().await else {
            panic!("no call")
        };
        assert_eq!(name, "action_roll");
        assert!(!pending.is_finished());
        assert!(tools.answer(&call_id, "Rolled 4".into()));
        let (_, body) = pending.await.unwrap();
        assert_eq!(body["result"]["content"][0]["text"], "Rolled 4");
        assert!(!tools.answer(&call_id, "again".into()));
    }

    #[tokio::test]
    async fn a_call_agy_gives_up_on_is_reported() {
        let (events, mut rx) = collect();
        let tools = server(events);
        let pending = tokio::spawn(post_mcp(
            tools.clone(),
            "key",
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": { "name": "action_roll", "arguments": { "titles": [] } } }),
        ));
        let Some(AgyEvent::ToolCall { call_id, .. }) = rx.recv().await else {
            panic!("no call")
        };
        pending.abort();
        let Some(AgyEvent::CallDropped { call_id: dropped }) = rx.recv().await else {
            panic!("no report")
        };
        assert_eq!(dropped, call_id);
        assert!(!tools.answer(&call_id, "late".into()));
    }

    type FakeLines = Lines<BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>>;

    async fn next(lines: &mut FakeLines) -> Value {
        serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap()
    }

    #[tokio::test]
    async fn a_prompt_passes_text_on_refuses_other_tools_and_reports_usage() {
        let (app_side, agent_side) = duplex(1 << 16);
        let (app_read, app_write) = split(app_side);
        let (agent_read, mut agent_write) = split(agent_side);
        let mut lines = BufReader::new(agent_read).lines();
        let (events, mut rx) = collect();
        let inbound = session_inbound(events.clone(), served(), PathBuf::from("nowhere"));
        let acp = Acp::start(app_read, app_write, inbound);
        let running = {
            let acp = acp.clone();
            tokio::spawn(async move { run_prompt(&acp, &events, "s1", "Go.".into()).await })
        };

        let prompt = next(&mut lines).await;
        assert_eq!(prompt["method"], "session/prompt");
        assert_eq!(prompt["params"]["prompt"][0]["text"], "Go.");
        for message in [
            json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update":
                { "sessionUpdate": "agent_message_chunk", "content": { "text": "You fall." } } } }),
            json!({ "jsonrpc": "2.0", "id": 9, "method": "session/request_permission",
                "params": { "toolCall": { "title": "echo hi", "kind": "execute" },
                    "options": [{ "optionId": "no", "kind": "reject_once" }] } }),
            json!({ "jsonrpc": "2.0", "id": 10, "method": "fs/read_text_file", "params": {} }),
        ] {
            agent_write
                .write_all(format!("{message}\n").as_bytes())
                .await
                .unwrap();
        }
        assert_eq!(next(&mut lines).await["result"]["outcome"]["optionId"], "no");
        assert_eq!(next(&mut lines).await["error"]["code"], -32601);
        let done = json!({ "jsonrpc": "2.0", "id": prompt["id"], "result":
            { "stopReason": "end_turn", "usage": { "inputTokens": 5 } } });
        agent_write
            .write_all(format!("{done}\n").as_bytes())
            .await
            .unwrap();
        running.await.unwrap();

        assert!(matches!(rx.recv().await, Some(AgyEvent::Text { text }) if text == "You fall."));
        assert!(matches!(rx.recv().await, Some(AgyEvent::Refused { title }) if title == "echo hi"));
        assert!(matches!(rx.recv().await, Some(AgyEvent::Usage { usage }) if usage["inputTokens"] == 5));
        assert!(matches!(rx.recv().await, Some(AgyEvent::Done { stop_reason }) if stop_reason == "end_turn"));
    }

    #[tokio::test]
    async fn a_request_after_agy_ended_fails_at_once() {
        let (app_side, agent_side) = duplex(1 << 10);
        let (app_read, app_write) = split(app_side);
        let (events, _rx) = collect();
        let inbound = session_inbound(events, served(), PathBuf::from("nowhere"));
        let acp = Acp::start(app_read, app_write, inbound);
        drop(agent_side);
        assert!(acp.request("session/prompt", json!({})).await.is_err());
        let late = tokio::time::timeout(
            Duration::from_secs(5),
            acp.request("session/prompt", json!({})),
        );
        assert!(late.await.expect("answered").is_err());
    }

    #[test]
    fn errors_are_sorted_into_the_apps_codes() {
        let code = |message: &str| classify_error(&json!({ "code": -32603, "message": message }));
        assert_eq!(code("RESOURCE_EXHAUSTED: quota"), "AGY_QUOTA");
        assert_eq!(code("Authentication required"), "AGY_SIGNED_OUT");
        assert_eq!(code("boom"), "AGY_FAILED");
        assert_eq!(classify_error(&Value::Null), "AGY_FAILED");
    }

    #[test]
    fn models_are_read_with_their_levels() {
        let session = json!({
            "models": { "availableModels": [
                { "modelId": "gemini-4-hydrogen-low" }, { "modelId": "gemini-4-hydrogen-xhigh" },
                { "modelId": "claude-opus-5-5-high" } ] },
            "configOptions": [ { "id": "model", "options": [
                { "value": "gemini-4-hydrogen", "name": "Gemini Hydrogen" },
                { "value": "claude-opus-5-5", "name": "Claude Opus 5.5" } ] } ],
        });
        let models = parse_models(&session);
        assert_eq!(models[0].slug, "gemini-4-hydrogen");
        assert_eq!(models[0].levels, vec!["low", "xhigh"]);
        assert_eq!(models[1].levels, vec!["high"]);
        assert!(parse_models(&json!({})).is_empty());
    }

    #[test]
    fn requests_are_validated_and_events_use_the_webview_shapes() {
        let request = |model: &str, effort: &str, id: &str| {
            validate_request(&AgyRequest {
                request_id: id.into(),
                system: String::new(),
                prompt: String::new(),
                tools: Vec::new(),
                model: model.into(),
                effort: effort.into(),
            })
        };
        assert!(request("gemini-4-hydrogen", "low", "agy_1").is_ok());
        assert!(request("--flag x", "low", "agy_1").is_err());
        assert!(request("gemini-4-hydrogen", "max", "agy_1").is_err());
        assert!(request("gemini-4-hydrogen", "low", "../x").is_err());
        assert_eq!(
            serde_json::to_value(AgyEvent::CallDropped { call_id: "c".into() }).unwrap(),
            json!({ "type": "call_dropped", "callId": "c" })
        );
        assert_eq!(
            serde_json::to_value(AgyEvent::Done { stop_reason: "end_turn".into() }).unwrap(),
            json!({ "type": "done", "stopReason": "end_turn" })
        );
    }
}
