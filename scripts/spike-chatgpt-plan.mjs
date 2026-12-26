#!/usr/bin/env node
// Spike for docs/chatgpt-plan-design.md section 6: what "Sign in with ChatGPT"
// accepts, asked with a handful of small requests on the runner's own plan.
//
//   node scripts/spike-chatgpt-plan.mjs [--model slug] [--out results.json]
//   node scripts/spike-chatgpt-plan.mjs --mock   (no network, no browser)
//
// Tokens live in this process's memory only and are revoked at the end. The
// client id and host id, which are not credentials, are kept in
// ~/.endless-adventure/chatgpt-spike.json so a rerun reuses the registration.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const MOCK = argv.includes("--mock");
const OUT = flag("--out") ?? "chatgpt-spike-results.json";
const AUTH = "https://auth.openai.com/api/accounts";
const API = "https://api.openai.com/v1";
const STATE_FILE = join(homedir(), ".endless-adventure", "chatgpt-spike.json");

const results = { startedAt: new Date().toISOString(), model: null, models: [], checks: {} };
const save = () => writeFileSync(OUT, JSON.stringify(results, null, 2));
const log = (...a) => console.log(...a);

const b64url = (buf) => buf.toString("base64url");

function loadState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveState(state) {
  if (MOCK) return;
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function openBrowser(url) {
  if (process.platform === "win32") {
    spawn("rundll32", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
  }
}

/** Loopback listener on 127.0.0.1: 1455 first, any free port if it is taken. */
function listen(expectedState) {
  return new Promise((resolveReady, rejectReady) => {
    let settle;
    const callback = new Promise((resolve, reject) => (settle = { resolve, reject }));
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname !== "/auth/callback" || url.searchParams.get("state") !== expectedState) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("Endless Adventure test: you can close this tab.");
      server.close();
      const error = url.searchParams.get("error");
      if (error) settle.reject(new Error(`Sign-in refused: ${error}`));
      else settle.resolve(url.searchParams);
    });
    const ready = () =>
      resolveReady({ redirect: `http://127.0.0.1:${server.address().port}/auth/callback`, callback });
    server.once("error", (e) => {
      if (e.code !== "EADDRINUSE") return rejectReady(e);
      server.listen(0, "127.0.0.1", ready);
    });
    server.listen(1455, "127.0.0.1", ready);
    setTimeout(() => settle.reject(new Error("No sign-in within 15 minutes")), 15 * 60_000).unref();
  });
}

async function form(url, fields) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* an empty 200 on revocation */
  }
  return { status: res.status, json, text };
}

async function signIn() {
  const state = loadState();
  state.hostId ??= `urn:uuid:${randomUUID()}`;
  const oauthState = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const { redirect, callback } = await listen(oauthState);
  const params = new URLSearchParams({
    client_id: state.clientId ?? "dynamic_agent_client",
    ext_agent_host_id: state.hostId,
    response_type: "code",
    redirect_uri: redirect,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    resource: API,
    state: oauthState,
    nonce: b64url(randomBytes(24)),
    code_challenge_method: "S256",
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
  });
  if (!state.clientId) params.set("agent_name_hint", "Endless Adventure");
  const url = `${AUTH}/authorize?${params}`;
  log(`Listening on ${redirect}\nSign in to ChatGPT in the browser tab that opens. If none opens, use:\n${url}\n`);
  openBrowser(url);

  const query = await callback;
  const clientId = query.get("client_id") ?? state.clientId;
  if (!clientId) throw new Error("The callback carried no client id");
  const token = await form(`${AUTH}/oauth/token`, {
    grant_type: "authorization_code",
    client_id: clientId,
    code: query.get("code"),
    code_verifier: verifier,
    redirect_uri: redirect,
    resource: API,
  });
  if (token.status !== 200) {
    throw new Error(`Token exchange failed: ${token.status} ${token.json?.error ?? ""} ${token.json?.error_description ?? ""}`);
  }
  saveState({ hostId: state.hostId, clientId });
  results.signIn = {
    redirectPort: new URL(redirect).port,
    scope: token.json.scope,
    expiresIn: token.json.expires_in,
    fields: Object.keys(token.json),
  };
  if (!String(token.json.scope).includes("chatgpt.tokens.use.direct")) {
    throw new Error("Signed in, but plan usage was not granted (chatgpt.tokens.use.direct missing)");
  }
  return { access: token.json.access_token, refresh: token.json.refresh_token, clientId };
}

async function revoke(session) {
  try {
    const conf = await (await fetch("https://auth.openai.com/.well-known/openid-configuration")).json();
    const res = await form(conf.revocation_endpoint, {
      token: session.refresh,
      token_type_hint: "refresh_token",
      client_id: session.clientId,
    });
    results.signOut = { status: res.status };
    log(`Signed out: ${res.status}`);
  } catch (e) {
    results.signOut = { error: String(e) };
    log("Sign-out was not confirmed. Disconnect the app in ChatGPT settings.");
  }
}

/** One streamed request. Returns what the app would need from it, never a token. */
async function respond(access, body) {
  const started = Date.now();
  const res = await fetch(`${API}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
    body: JSON.stringify({ store: false, stream: true, ...body }),
  });
  if (!res.ok) {
    const text = await res.text();
    let error = text.slice(0, 400);
    try {
      const j = JSON.parse(text);
      error = j.error ? { code: j.error.code, param: j.error.param, message: j.error.message } : j;
    } catch {
      /* not JSON */
    }
    return { ok: false, status: res.status, error };
  }
  const events = new Set();
  const items = [];
  let text = "";
  let final = null;
  let failure = null;
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const data = buffer
        .slice(0, cut)
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("\n");
      buffer = buffer.slice(cut + 2);
      if (!data || data === "[DONE]") continue;
      const event = JSON.parse(data);
      events.add(event.type);
      if (event.type === "response.output_text.delta") text += event.delta;
      if (event.type === "response.output_item.done") items.push(event.item);
      if (event.type === "response.completed") final = event.response;
      if (["response.failed", "response.incomplete", "error"].includes(event.type)) {
        failure = event.response?.error ?? event.response?.incomplete_details ?? event;
      }
    }
  }
  return {
    ok: Boolean(final) && !failure,
    status: res.status,
    ms: Date.now() - started,
    text,
    items,
    usage: final?.usage,
    events: [...events],
    ...(failure ? { error: failure } : {}),
  };
}

const ROLL = {
  type: "function",
  name: "formula_roll",
  description: "Throws dice for the game.",
  strict: false,
  parameters: {
    type: "object",
    properties: { formulas: { type: "array", items: { type: "string" } }, reason: { type: "string" } },
    required: ["formulas", "reason"],
  },
};
const NAMESPACE = { type: "namespace", name: "game", description: "The game engine.", tools: [ROLL] };
const GM = "You are the game master. Use formula_roll for every die. Be brief.";
const ASK = [{ role: "user", content: "I swing at the goblin, then leap the gap. Roll each separately, both now." }];

const calls = (r) => (r.items ?? []).filter((i) => i.type === "function_call");

/** What is kept in the results file: no encrypted reasoning blobs. */
function summary(r) {
  return {
    ok: r.ok,
    status: r.status,
    ms: r.ms,
    error: r.error,
    text: r.text?.slice(0, 200),
    itemTypes: r.items?.map((i) => i.type),
    calls: calls(r).map((c) => ({ name: c.name, namespace: c.namespace, arguments: c.arguments })),
    hasEncryptedReasoning: r.items?.some((i) => i.type === "reasoning" && Boolean(i.encrypted_content)),
    usage: r.usage,
    events: r.events,
  };
}

async function run(access) {
  const list = await (await fetch(`${API}/models`, { headers: { authorization: `Bearer ${access}` } })).json();
  results.models = (list.models ?? [])
    .filter((m) => m.visibility === "list")
    .map((m) => ({ slug: m.slug, name: m.display_name, fields: Object.keys(m) }));
  const model = flag("--model") ?? results.models[0]?.slug;
  if (!model) throw new Error(`No model listed: ${JSON.stringify(list).slice(0, 300)}`);
  results.model = model;
  log(`Models: ${results.models.map((m) => m.slug).join(", ")}\nTesting with ${model}`);

  async function check(name, body) {
    const r = await respond(access, { model, ...body });
    results.checks[name] = summary(r);
    save();
    log(`${r.ok ? "ok  " : "FAIL"} ${name} ${r.ms ?? ""}ms ${r.ok ? "" : JSON.stringify(r.error)}`);
    if (JSON.stringify(r.error ?? "").includes("usage_limit")) throw new Error("Plan usage limit reached");
    return r;
  }

  await check("plain_text", { instructions: GM, input: [{ role: "user", content: "Say one line about a door." }] });

  const inNamespace = await check("tools_in_namespace", {
    instructions: GM,
    input: ASK,
    tools: [NAMESPACE],
    include: ["reasoning.encrypted_content"],
  });
  if (calls(inNamespace).length > 0) {
    const outputs = calls(inNamespace).map((c, i) => ({
      type: "function_call_output",
      call_id: c.call_id,
      output: JSON.stringify({ total: 14 - i * 9 }),
    }));
    await check("tool_round_trip_with_reasoning_replay", {
      instructions: GM,
      input: [...ASK, ...inNamespace.items, ...outputs],
      tools: [NAMESPACE],
      include: ["reasoning.encrypted_content"],
    });
  }

  await check("tools_top_level", { instructions: GM, input: ASK, tools: [ROLL] });
  await check("tools_additional_item", {
    instructions: GM,
    input: [{ type: "additional_tools", role: "developer", tools: [ROLL] }, ...ASK],
  });
  await check("tool_choice_required", {
    instructions: GM,
    input: [{ role: "user", content: "I look at the sky." }],
    tools: [NAMESPACE],
    tool_choice: "required",
  });
  for (const effort of ["low", "high"]) {
    await check(`reasoning_effort_${effort}`, {
      instructions: GM,
      input: [{ role: "user", content: "A riddle: what has keys but opens no lock? One line." }],
      reasoning: { effort },
    });
  }
  await check("json_schema_output", {
    input: [{ role: "user", content: "Did the night end here: 'Dawn broke over the roofs.'?" }],
    text: {
      format: {
        type: "json_schema",
        name: "verdict",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["night_ended"],
          properties: { night_ended: { type: "boolean" } },
        },
      },
    },
  });

  // A long stable prefix, twice: cached_tokens on the second shows whether it caches.
  const prefix = `${GM}\n${"The city of Vell has nine gates, and each gate has its own watch and toll.\n".repeat(200)}`;
  for (const n of [1, 2]) {
    await check(`prompt_cache_${n}`, {
      instructions: prefix,
      input: [{ role: "user", content: "How many gates? One word." }],
      prompt_cache_key: "ys:spike:gm",
    });
  }
}

async function mock() {
  let step = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/models")) {
      return Response.json({ models: [{ slug: "mock-model", display_name: "Mock", visibility: "list" }] });
    }
    step += 1;
    const events = [
      { type: "response.output_item.done", item: { type: "function_call", call_id: `c${step}`, name: "formula_roll", arguments: "{}" } },
      { type: "response.output_text.delta", delta: "hi" },
      { type: "response.completed", response: { usage: { input_tokens: 1 } } },
    ];
    return new Response(events.map((e) => `event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join(""));
  };
  await run("mock-token");
}

let session = null;
try {
  if (MOCK) await mock();
  else {
    session = await signIn();
    await run(session.access);
  }
} catch (e) {
  results.error = String(e.message ?? e);
  log(results.error);
  process.exitCode = 1;
} finally {
  if (session) await revoke(session);
  save();
  log(`Results: ${OUT}`);
}
process.exit();
