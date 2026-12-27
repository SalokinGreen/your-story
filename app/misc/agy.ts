/**
 * Playing on the player's Antigravity plan (docs/agy-design.md, implementation
 * plan slice 2). Desktop only.
 *
 * `agy` runs its own loop, and the app's GM loop asks for one step at a time.
 * This bridge holds one `agy` turn open and translates between the two:
 *
 * - The first request of a turn starts `agy` and sends the conversation.
 * - When `agy` calls a game tool, the call stays unanswered and the request
 *   returns it as an ordinary tool call.
 * - The app runs it, and the next request carries the result, which answers
 *   the waiting call.
 * - When `agy` finishes, the request returns its text. A message from the app
 *   (a gate) is sent as a further prompt in the same session.
 *
 * providerFetch.ts sends every request for an `agy:` model here, and this
 * returns the same SSE frames as /api/generate-stream and the same JSON as
 * /api/generate. Antigravity still decides every step; the app only answers
 * tools. Nothing here ever moves a turn to another provider.
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import {
  abortErrorFor,
  ChatMessage,
  GenerateRequestBody,
  GenerateSuccess,
} from "./providerCall";
import { dropPrefills } from "./claudeCli";
import { StopCutter } from "./stopCutter";
import { planEffort } from "./chatgptPlan";
import {
  agyBlockReason,
  AgyBlockReason,
  getCachedAgyModel,
  isAgyModel,
  markAgyLost,
  AGY_LOGIN_COMMAND,
} from "./agyModels";
import type { MessageToolCall } from "./chatMessage";
import { logger } from "./logger";

/** How long after a tool call another one may still join the same round. */
export const CALL_GROUP_MS = 250;

// ============================================================
// Errors
// ============================================================

export type AgyErrorCode =
  | "AGY_NOT_FOUND"
  | "AGY_SIGNED_OUT"
  | "AGY_QUOTA"
  | "AGY_BLOCKED"
  | "AGY_FAILED";

export class AgyError extends Error {
  constructor(
    public readonly code: AgyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AgyError";
  }
}

const NOT_SWITCHED = "The turn was not switched to a paid provider.";

function agyError(code: string, detail: string): AgyError {
  switch (code) {
    case "AGY_NOT_FOUND":
      markAgyLost();
      return new AgyError(code, `Antigravity (agy) was not found on this computer. Install it, then check it under Settings, AI. ${NOT_SWITCHED}`);
    case "AGY_SIGNED_OUT":
      markAgyLost();
      return new AgyError(code, `Antigravity is not signed in. Run "${AGY_LOGIN_COMMAND}" in a terminal, then check it under Settings, AI. ${NOT_SWITCHED}`);
    case "AGY_QUOTA":
      return new AgyError(code, `Your Antigravity plan's quota is used up for now${detail ? ` (${detail})` : ""}. ${NOT_SWITCHED}`);
    default:
      return new AgyError("AGY_FAILED", `The Antigravity turn failed: ${detail || "agy stopped without saying why"}. ${NOT_SWITCHED}`);
  }
}

/** The Rust commands' errors arrive as "CODE: detail". */
function splitCoded(raw: unknown): { code: string; detail: string } {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw);
  const match = /^([A-Z_]+):\s*([\s\S]*)$/.exec(text);
  return match ? { code: match[1], detail: match[2] } : { code: "AGY_FAILED", detail: text };
}

const BLOCKED: Record<AgyBlockReason, string> = {
  device: "Antigravity models run only in the desktop app. Pick another model on this device.",
  online: "Your Antigravity plan is not used during online play, because other players' input would run on your plan. Pick another model, or leave the online session.",
  party: "Your Antigravity plan is not used while a party table is open, because a plan cannot be shared. Pick another model, or close the table.",
  missing: "Antigravity (agy) was not found on this computer.",
  signedOut: `Antigravity is not set up on this computer. Run "${AGY_LOGIN_COMMAND}" in a terminal, then check it under Settings, AI.`,
};

// ============================================================
// The conversation as agy sees it
// ============================================================

export interface AgyToolDef {
  name: string;
  description: string;
  parameters: unknown;
}

interface OpenAiTool {
  function?: { name?: string; description?: string; parameters?: unknown };
}

export function toAgyTools(tools: unknown[]): AgyToolDef[] {
  return (tools as OpenAiTool[])
    .filter((t) => t?.function?.name)
    .map((t) => ({
      name: t.function!.name!,
      description: t.function!.description ?? "",
      parameters: t.function!.parameters ?? { type: "object", properties: {} },
    }));
}

function argsText(args: unknown): string {
  return typeof args === "string" ? args : JSON.stringify(args ?? {});
}

/**
 * The conversation as one prompt: `system` is appended to agy's own, the rest
 * is labelled text. `restarted` marks a turn that had already run tools, so
 * agy goes on from their results instead of calling them again.
 */
export function renderConversation(
  messages: ChatMessage[],
  restarted: boolean,
): { system: string; prompt: string } {
  const usable = dropPrefills(messages);
  const system = usable
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .filter(Boolean)
    .join("\n\n");
  const names = new Map<string, string>();
  const blocks: string[] = [];
  for (const m of usable) {
    if (m.role === "system") continue;
    if (m.role === "user") {
      blocks.push(`### From the game\n${m.content ?? ""}`);
    } else if (m.role === "tool") {
      const name = names.get(m.tool_call_id ?? "") ?? "a tool";
      blocks.push(`### Result of ${name}\n${m.content ?? ""}`);
    } else {
      const calls = (m.tool_calls ?? []).filter((tc) => tc?.function?.name);
      for (const call of calls) names.set(call.id, call.function.name);
      const lines = [
        m.content ?? "",
        ...calls.map((c) => `[You called ${c.function.name} with ${argsText(c.function.arguments)}]`),
      ].filter(Boolean);
      if (lines.length > 0) blocks.push(`### You, the game master, earlier\n${lines.join("\n")}`);
    }
  }
  const closing = restarted
    ? "Go on from here. The tool calls and results above already happened: do not call them again. Reply as the game master with what comes next."
    : "Reply as the game master to the last message above, using the game's tools.";
  return {
    system,
    prompt: `The conversation so far, oldest first.\n\n${blocks.join("\n\n")}\n\n${closing}`,
  };
}

/** What must not have changed for a request to continue the live session. */
function signature(m: ChatMessage): string {
  // An assistant message is compared by its calls only: the app may tidy or
  // rewrite prose it has already shown, which is no reason to start again.
  if (m.role === "assistant") return `a:${(m.tool_calls ?? []).map((c) => c.id).join(",")}`;
  return `${m.role}:${m.tool_call_id ?? ""}:${m.content ?? ""}`;
}

// ============================================================
// The live turn
// ============================================================

type RustEvent =
  | { type: "tool_call"; callId: string; name: string; args: unknown }
  | { type: "call_dropped"; callId: string }
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | { type: "refused"; title: string }
  | { type: "usage"; usage: unknown }
  | { type: "done"; stopReason: string }
  | { type: "error"; code: string; message: string };

interface LiveTurn {
  requestId: string;
  key: string;
  model: string;
  effort: string;
  tools: string;
  /** The messages agy has seen, by signature. */
  seen: string[];
  /** The app's call ids of the calls still waiting, to agy's. */
  waiting: Map<string, string>;
  queue: RustEvent[];
  wake: (() => void) | null;
  /** A prompt is running. */
  running: boolean;
  /** agy stopped waiting for a call: this session cannot go on. */
  lost: boolean;
  closed: boolean;
}

let live: LiveTurn | null = null;
let turnCounter = 0;

function push(turn: LiveTurn, event: RustEvent): void {
  if (turn.closed) return;
  // Seen as it arrives, not when a round reads it: the app may be busy running
  // the dropped call's tool.
  if (event.type === "call_dropped") turn.lost = true;
  turn.queue.push(event);
  turn.wake?.();
  turn.wake = null;
}

function channelFor(turn: LiveTurn): Channel<RustEvent> {
  const channel = new Channel<RustEvent>();
  channel.onmessage = (event) => push(turn, event);
  return channel;
}

/** Stops the live turn and deletes what agy kept of it. */
export async function closeAgyTurn(): Promise<void> {
  const turn = live;
  if (!turn) return;
  live = null;
  turn.closed = true;
  turn.wake?.();
  turn.wake = null;
  try {
    await invoke("agy_close", { requestId: turn.requestId });
  } catch (error) {
    logger.warn("Could not close the Antigravity turn", { error: String(error) });
  }
}

/** A command that runs a prompt: its own failure arrives as an event. */
function runPrompt(turn: LiveTurn, command: "agy_turn" | "agy_prompt", args: Record<string, unknown>): void {
  turn.running = true;
  invoke(command, args).catch((error: unknown) => {
    const { code, detail } = splitCoded(error);
    push(turn, { type: "error", code, message: detail });
  });
}

function startTurn(body: GenerateRequestBody, restarted: boolean): LiveTurn {
  const model = getCachedAgyModel(body.model!);
  const effort = planEffort(body.reasoningEffort, model.levels) ?? "low";
  const tools = toAgyTools(body.tools ?? []);
  const { system, prompt } = renderConversation(body.messages, restarted);
  const turn: LiveTurn = {
    requestId: `agy_${Date.now().toString(36)}_${turnCounter++}`,
    key: body.cacheKey ?? "",
    model: model.slug,
    effort,
    tools: JSON.stringify(tools),
    seen: body.messages.map(signature),
    waiting: new Map(),
    queue: [],
    wake: null,
    running: false,
    lost: false,
    closed: false,
  };
  live = turn;
  runPrompt(turn, "agy_turn", {
    req: { requestId: turn.requestId, system, prompt, tools, model: model.slug, effort },
    onEvent: channelFor(turn),
  });
  return turn;
}

/**
 * Carries a request into the live session: results answer the waiting calls,
 * and a message from the app becomes a further prompt. False when the session
 * cannot take it, and the turn must start again.
 */
async function continueTurn(turn: LiveTurn, body: GenerateRequestBody): Promise<boolean> {
  const messages = body.messages;
  const effort = planEffort(body.reasoningEffort, getCachedAgyModel(body.model!).levels) ?? "low";
  if (
    turn.lost ||
    turn.key !== (body.cacheKey ?? "") ||
    turn.model !== getCachedAgyModel(body.model!).slug ||
    turn.effort !== effort ||
    turn.tools !== JSON.stringify(toAgyTools(body.tools ?? [])) ||
    messages.length <= turn.seen.length ||
    turn.seen.some((s, i) => signature(messages[i]) !== s)
  ) {
    return false;
  }

  const results = new Map<string, string>();
  const said: string[] = [];
  for (const m of messages.slice(turn.seen.length)) {
    if (m.role === "tool") {
      const id = m.tool_call_id ?? "";
      if (!turn.waiting.has(id)) return false;
      results.set(id, m.content ?? "");
    } else if (m.role === "user") {
      said.push(m.content ?? "");
    } else if (m.role === "assistant") {
      if ((m.tool_calls ?? []).some((c) => !turn.waiting.has(c.id))) return false;
    } else {
      return false;
    }
  }
  turn.seen = messages.map(signature);

  if (turn.waiting.size > 0) {
    // A running prompt takes no second one: a message that arrives with the
    // results goes back with the last of them.
    const ids = [...turn.waiting.keys()];
    for (const [i, id] of ids.entries()) {
      let text = results.get(id) ?? "(no result)";
      if (i === ids.length - 1 && said.length > 0) text += `\n\n[From the game] ${said.join("\n\n")}`;
      try {
        await invoke("agy_tool_result", { requestId: turn.requestId, callId: turn.waiting.get(id), text });
      } catch (error) {
        logger.warn("Antigravity no longer waits for a tool result", { error: String(error) });
        return false;
      }
      turn.waiting.delete(id);
    }
    return true;
  }

  if (turn.running || said.length === 0) return false;
  runPrompt(turn, "agy_prompt", {
    requestId: turn.requestId,
    text: said.join("\n\n"),
    onEvent: channelFor(turn),
  });
  return true;
}

// ============================================================
// One round
// ============================================================

export interface AgyUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
}

/** agy's counts: input excludes the cached tokens, output includes thoughts. */
export function readAgyUsage(raw: unknown): AgyUsage {
  const u = (raw ?? {}) as Record<string, unknown>;
  const count = (key: string) => (typeof u[key] === "number" ? (u[key] as number) : 0);
  const cached = count("cachedReadTokens");
  const promptTokens = count("inputTokens") + cached;
  const completionTokens = count("outputTokens");
  return {
    promptTokens,
    completionTokens,
    totalTokens: count("totalTokens") || promptTokens + completionTokens,
    ...(cached ? { cachedTokens: cached } : {}),
  };
}

interface Outcome {
  content: string;
  reasoning: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  usage: AgyUsage;
}

/** The next event, or null after `waitMs` with none. */
async function nextEvent(turn: LiveTurn, signal: AbortSignal | undefined, waitMs?: number): Promise<RustEvent | null> {
  while (true) {
    if (signal?.aborted) throw abortErrorFor(signal);
    const event = turn.queue.shift();
    if (event) return event;
    if (turn.closed) throw agyError("AGY_FAILED", "the turn was closed");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let onAbort: (() => void) | undefined;
    await new Promise<void>((resolve) => {
      turn.wake = resolve;
      if (waitMs !== undefined) {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, waitMs);
      }
      onAbort = () => resolve();
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    if (timedOut && turn.queue.length === 0) return null;
  }
}

/** Reads events until agy calls a tool or finishes its prompt. */
async function readRound(
  turn: LiveTurn,
  onText: (text: string) => void,
  onReasoning: (text: string) => void,
  signal?: AbortSignal,
): Promise<Outcome> {
  const outcome: Outcome = {
    content: "",
    reasoning: "",
    toolCalls: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  };
  while (true) {
    const event = await nextEvent(turn, signal, outcome.toolCalls.length > 0 ? CALL_GROUP_MS : undefined);
    if (!event) return outcome;
    switch (event.type) {
      case "text":
        outcome.content += event.text;
        onText(event.text);
        break;
      case "thought":
        outcome.reasoning += event.text;
        onReasoning(event.text);
        break;
      case "tool_call": {
        const id = `${turn.requestId}_${event.callId}`;
        turn.waiting.set(id, event.callId);
        outcome.toolCalls.push({ id, name: event.name, arguments: JSON.stringify(event.args ?? {}) });
        break;
      }
      case "call_dropped":
        logger.warn("Antigravity stopped waiting for a tool call; the next step starts it again", {
          callId: event.callId,
        });
        turn.lost = true;
        break;
      case "refused":
        logger.warn("Refused an Antigravity permission request", { title: event.title });
        break;
      case "usage":
        outcome.usage = readAgyUsage(event.usage);
        break;
      case "done":
        turn.running = false;
        // It finished without waiting for its own calls.
        if (turn.waiting.size > 0) turn.lost = true;
        if (event.stopReason && event.stopReason !== "end_turn") {
          logger.warn("Antigravity ended its turn early", { stopReason: event.stopReason });
        }
        return outcome;
      case "error":
        turn.running = false;
        // With calls to run first, the next request starts again.
        if (outcome.toolCalls.length > 0) {
          turn.lost = true;
          return outcome;
        }
        throw agyError(event.code, event.message);
    }
  }
}

async function runRound(
  body: GenerateRequestBody,
  onText: (text: string) => void,
  onReasoning: (text: string) => void,
  signal?: AbortSignal,
): Promise<Outcome> {
  if (signal?.aborted) {
    await closeAgyTurn();
    throw abortErrorFor(signal);
  }
  const blocked = agyBlockReason();
  if (blocked) throw new AgyError("AGY_BLOCKED", BLOCKED[blocked]);
  if (!body.tools?.length) {
    // A bare request to the model would be the raw proxy Google forbids.
    throw new AgyError("AGY_BLOCKED", "Antigravity only writes the game master's turns. Pick another model for this.");
  }

  try {
    let turn = live;
    if (!turn || !(await continueTurn(turn, body))) {
      // Only this turn's calls make it a restart: earlier turns are replayed
      // with their tool results too.
      const turnStart = body.messages.map((m) => m.cacheBreakpoint === "turn").lastIndexOf(true);
      const restarted =
        turnStart >= 0
          ? body.messages.slice(turnStart).some((m) => m.role === "tool")
          : body.messages.at(-1)?.role === "tool";
      await closeAgyTurn();
      turn = startTurn(body, restarted);
    }
    const cutter = new StopCutter(body.stop ?? []);
    let shown = "";
    const show = (text: string) => {
      if (!text) return;
      shown += text;
      onText(text);
    };
    const outcome = await readRound(turn, (t) => show(cutter.push(t)), onReasoning, signal);
    show(cutter.flush());
    outcome.content = shown;
    logger.action("Antigravity round complete", {
      model: turn.model,
      effort: turn.effort,
      toolCalls: outcome.toolCalls.map((c) => c.name),
      ...outcome.usage,
    });
    return outcome;
  } catch (error) {
    await closeAgyTurn();
    throw error;
  }
}

// ============================================================
// The providerFetch branch
// ============================================================

function metaFor(body: GenerateRequestBody, outcome: Outcome) {
  return {
    model: getCachedAgyModel(body.model!).slug,
    modelName: body.model as string,
    provider: "antigravity" as const,
    usage: outcome.usage,
    // On the player's plan: no per-call charge.
    estimatedCost: 0,
    finishReason: outcome.toolCalls.length > 0 ? "tool_calls" : "stop",
  };
}

function asAgyError(error: unknown): AgyError {
  return error instanceof AgyError ? error : agyError("AGY_FAILED", String(error));
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-store, must-revalidate",
  Connection: "keep-alive",
};

export async function agyFetch(
  path: "/api/generate" | "/api/generate-stream",
  body: GenerateRequestBody,
  signal?: AbortSignal,
): Promise<Response> {
  if (!isAgyModel(body.model)) {
    throw new Error(`agyFetch called for another model: ${body.model}`);
  }

  if (path === "/api/generate-stream") {
    const encoder = new TextEncoder();
    // A reader that gives up (cancel) drops the turn too.
    const local = new AbortController();
    const onAbort = () => local.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) local.abort();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const emit = (data: unknown) => {
          if (open) controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };
        try {
          const outcome = await runRound(
            body,
            (content) => emit({ type: "content", content }),
            (content) => emit({ type: "reasoning", content }),
            local.signal,
          );
          if (outcome.toolCalls.length > 0) {
            emit({
              type: "tool_calls",
              toolCalls: outcome.toolCalls.map((c) => ({
                id: c.id,
                type: "function",
                function: { name: c.name, arguments: JSON.parse(c.arguments) },
              })),
            });
          }
          emit({ type: "done", meta: metaFor(body, outcome) });
          if (open) controller.close();
        } catch (error) {
          if (signal?.aborted) {
            if (open) controller.error(abortErrorFor(signal));
          } else if (open) {
            const failure = asAgyError(error);
            logger.error("Antigravity request failed", { code: failure.code, error: failure.message });
            emit({ type: "error", error: failure.message, code: failure.code });
            controller.close();
          }
        } finally {
          open = false;
          signal?.removeEventListener("abort", onAbort);
        }
      },
      cancel() {
        local.abort();
      },
    });
    return new Response(stream, { headers: SSE_HEADERS });
  }

  try {
    const outcome = await runRound(body, () => {}, () => {}, signal);
    const toolCalls: MessageToolCall[] = outcome.toolCalls.map((c) => ({
      id: c.id,
      type: "function",
      function: { name: c.name, arguments: c.arguments },
    }));
    const meta = metaFor(body, outcome);
    const success: GenerateSuccess = {
      content: outcome.content,
      reasoning: outcome.reasoning,
      reasoning_details: [],
      toolCalls,
      finishReason: meta.finishReason,
      meta,
    };
    return new Response(JSON.stringify(success), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw abortErrorFor(signal);
    const failure = asAgyError(error);
    logger.error("Antigravity request failed", { code: failure.code, error: failure.message });
    return new Response(JSON.stringify({ error: failure.message, status: 502, code: failure.code }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }
}
