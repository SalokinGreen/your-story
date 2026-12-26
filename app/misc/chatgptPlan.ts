/**
 * Playing on the player's ChatGPT plan through "Sign in with ChatGPT"
 * (docs/chatgpt-plan-design.md, implementation plan slice 2). Desktop only.
 *
 * providerFetch.ts sends every request for a plan model here, before anything
 * else, so the GM loop, its gates, callSideModel and the Designer need no
 * changes: this returns the same SSE frames as /api/generate-stream and the
 * same JSON as /api/generate.
 *
 * The app speaks Chat Completions and this route speaks Responses, so this
 * module translates both ways. It builds the request body only: the desktop
 * shell (src-tauri/src/chatgpt_plan.rs) adds the address and the token, so no
 * token is ever in the webview.
 *
 * Nothing here ever moves a turn to another provider.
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
import {
  CHATGPT_MANAGE_USAGE_URL,
  chatgptPlanBlockReason,
  getCachedPlanModel,
  isChatGptPlanModel,
  PlanBlockReason,
  PlanModel,
  setPlanConnection,
} from "./chatgptPlanModels";
import type { MessageToolCall } from "./chatMessage";
import type { ReasoningDetail } from "./structs";
import { logger } from "./logger";

/** The namespace the preview wants function tools grouped in. */
const TOOL_NAMESPACE = "game";
const CALL_ID_LIMIT = 64;
const CACHE_KEY_LIMIT = 64;
/** Pauses before the two retries of an unavailable route. */
export const UNAVAILABLE_RETRY_MS = [1000, 3000];

// ============================================================
// Errors
// ============================================================

export type PlanErrorCode =
  | "PLAN_USAGE_LIMIT"
  | "PLAN_NOT_ELIGIBLE"
  | "PLAN_UNAVAILABLE"
  | "PLAN_UNSUPPORTED"
  | "PLAN_SIGN_IN"
  | "PLAN_BLOCKED"
  | "PLAN_FAILED";

export class ChatGptPlanError extends Error {
  constructor(
    public readonly code: PlanErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChatGptPlanError";
  }
}

interface ApiError {
  code?: string;
  message?: string;
  param?: string;
}

/** An OpenAI error body: `{error: {...}}`, `{detail: "..."}` or plain text. */
export function readApiError(body: string | null | undefined): ApiError {
  if (!body) return {};
  try {
    const parsed = JSON.parse(body) as { error?: ApiError; detail?: unknown };
    if (parsed.error && typeof parsed.error === "object") return parsed.error;
    if (typeof parsed.detail === "string") return { message: parsed.detail };
  } catch {
    // Not JSON.
  }
  return { message: body.slice(0, 300) };
}

/** The message the turn stops with, from an HTTP status (0: none) and error. */
export function classifyPlanFailure(status: number, error: ApiError): ChatGptPlanError {
  const code = error.code ?? "";
  const detail = error.message ? ` (${error.message})` : "";
  if (code === "subscription_sharing_usage_limit_exceeded" || status === 429) {
    return new ChatGptPlanError(
      "PLAN_USAGE_LIMIT",
      `Your ChatGPT plan's usage limit is reached. See ${CHATGPT_MANAGE_USAGE_URL}. The turn was not switched to a paid provider.`,
    );
  }
  if (code === "subscription_sharing_usage_unavailable" || code === "subscription_sharing_user_unavailable" || status === 503) {
    return new ChatGptPlanError(
      "PLAN_UNAVAILABLE",
      "OpenAI cannot serve ChatGPT plan requests right now. Try again in a moment.",
    );
  }
  if (code === "subscription_sharing_unsupported_capability" || status === 400) {
    const param = error.param ? ` Field: ${error.param}.` : "";
    return new ChatGptPlanError(
      "PLAN_UNSUPPORTED",
      `OpenAI refused something this app sent on your ChatGPT plan.${param}${detail}`,
    );
  }
  if (code === "subscription_sharing_invalid_user" || status === 401) {
    return new ChatGptPlanError("PLAN_SIGN_IN", "Your ChatGPT sign-in was not accepted. In Settings, sign out and sign in again.");
  }
  if (code === "subscription_sharing_user_not_eligible" || status === 403) {
    return new ChatGptPlanError(
      "PLAN_NOT_ELIGIBLE",
      `This ChatGPT plan, region or workspace cannot be used here${detail}. Pick another model in Settings.`,
    );
  }
  const where = status > 0 ? ` (${status})` : "";
  return new ChatGptPlanError("PLAN_FAILED", `The ChatGPT plan request failed${where}${detail || ": the connection was interrupted"}`);
}

const BLOCKED: Record<PlanBlockReason, string> = {
  device: "ChatGPT plan models run only in the desktop app. Pick another model on this device.",
  online: "Your ChatGPT plan is not used during online play, because other players' input would run on your plan. Pick another model, or leave the online session.",
  party: "Your ChatGPT plan is not used while a party table is open, because plan usage cannot be shared. Pick another model, or close the table.",
  signedOut: "You are not signed in to ChatGPT. Sign in under Settings, AI.",
};

// ============================================================
// The request
// ============================================================

export type ResponsesInputItem = Record<string, unknown>;

export interface ResponsesRequest {
  model: string;
  instructions?: string;
  input: ResponsesInputItem[];
  tools?: unknown[];
  tool_choice?: "required" | "auto";
  reasoning?: { effort: string };
  include: string[];
  prompt_cache_key?: string;
  store: false;
  stream: true;
}

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * The nearest of the model's listed levels to the app's effort (the lower one
 * on a tie). Without a list, the three levels every listed model takes.
 */
export function planEffort(effort: string | undefined, levels: string[]): string | undefined {
  if (!effort) return undefined;
  const wanted = EFFORT_ORDER.indexOf(effort === "normal" ? "medium" : effort);
  if (wanted < 0) return undefined;
  const known = (levels.length > 0 ? levels : ["low", "medium", "high"]).filter((l) => EFFORT_ORDER.includes(l));
  let best: string | undefined;
  let distance = Infinity;
  for (const level of [...known].sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b))) {
    const d = Math.abs(EFFORT_ORDER.indexOf(level) - wanted);
    if (d < distance) {
      best = level;
      distance = d;
    }
  }
  return best;
}

interface ToolDefinition {
  function?: { name?: string; description?: string; parameters?: unknown };
}

function toFunctionTools(tools: unknown[]): unknown[] {
  return (tools as ToolDefinition[])
    .filter((t) => t?.function?.name)
    .map((t) => ({
      type: "function",
      name: t.function!.name,
      description: t.function!.description ?? "",
      // The app's schemas have optional fields, which strict mode forbids.
      strict: false,
      parameters: t.function!.parameters ?? { type: "object", properties: {} },
    }));
}

function shortCallId(id: string): string {
  return id.length > CALL_ID_LIMIT ? id.slice(-CALL_ID_LIMIT) : id;
}

function reasoningItems(details: ReasoningDetail[] | undefined): ResponsesInputItem[] {
  return (details ?? [])
    .filter((d) => d.type === "chatgpt.reasoning" && d.item)
    .map((d) => d.item as ResponsesInputItem);
}

/**
 * The conversation as `instructions` plus `input` items. Deterministic, and a
 * request that only appends messages only appends items, so the provider's
 * prompt cache can serve the earlier ones.
 */
function toInput(messages: ChatMessage[]): { instructions: string; input: ResponsesInputItem[] } {
  const usable = dropPrefills(messages);
  let first = 0;
  while (first < usable.length && usable[first].role === "system") first++;
  const instructions = usable
    .slice(0, first)
    .map((m) => m.content)
    .filter(Boolean)
    .join("\n\n");
  const conversation = usable.slice(first);
  // Encrypted reasoning goes back for the current turn only.
  const lastUser = conversation.map((m) => m.role).lastIndexOf("user");

  const input: ResponsesInputItem[] = [];
  // Calls still waiting for their output; the route refuses a call without one.
  const waiting = new Set<string>();
  const closeCalls = () => {
    for (const id of waiting) input.push({ type: "function_call_output", call_id: id, output: "(no result)" });
    waiting.clear();
  };

  conversation.forEach((m, i) => {
    if (m.role === "tool") {
      const id = shortCallId(m.tool_call_id ?? "");
      if (waiting.delete(id)) {
        input.push({ type: "function_call_output", call_id: id, output: m.content ?? "" });
      } else {
        input.push({ role: "developer", content: `Tool result:\n${m.content ?? ""}` });
      }
      return;
    }
    closeCalls();
    if (m.role === "user") {
      input.push({ role: "user", content: m.content ?? "" });
    } else if (m.role === "system") {
      input.push({ role: "developer", content: m.content ?? "" });
    } else {
      const calls = (m.tool_calls ?? []).filter((tc) => tc?.function?.name);
      if (!m.content && calls.length === 0) return;
      if (i > lastUser) input.push(...reasoningItems(m.reasoning_details));
      if (m.content) input.push({ role: "assistant", content: m.content });
      for (const call of calls) {
        const id = shortCallId(call.id);
        const args = call.function.arguments as unknown;
        input.push({
          type: "function_call",
          call_id: id,
          namespace: TOOL_NAMESPACE,
          name: call.function.name,
          arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}),
        });
        waiting.add(id);
      }
    }
  });
  closeCalls();
  return { instructions, input };
}

/**
 * The request body. No temperature, top_p, penalties or output cap: the route
 * refuses them, so Response Length does not apply to these models. Stop
 * sequences are cut here, client-side.
 */
export function toResponsesRequest(body: GenerateRequestBody, model: PlanModel): ResponsesRequest {
  const { instructions, input } = toInput(body.messages);
  const tools = body.tools ? toFunctionTools(body.tools) : [];
  const effort = planEffort(body.reasoningEffort, model.reasoningLevels);
  return {
    model: model.slug,
    ...(instructions ? { instructions } : {}),
    input,
    ...(tools.length > 0
      ? {
          tools: [{ type: "namespace", name: TOOL_NAMESPACE, description: "The game engine's tools.", tools }],
          ...(body.toolChoice ? { tool_choice: body.toolChoice } : {}),
        }
      : {}),
    ...(effort ? { reasoning: { effort } } : {}),
    include: ["reasoning.encrypted_content"],
    ...(body.cacheKey ? { prompt_cache_key: body.cacheKey.slice(0, CACHE_KEY_LIMIT) } : {}),
    store: false,
    stream: true,
  };
}

// ============================================================
// The reply
// ============================================================

export interface PlanUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
}

export type PlanEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "reasoningItem"; item: Record<string, unknown> }
  | { type: "toolCall"; id: string; name: string; arguments: string }
  | { type: "done"; usage: PlanUsage; finishReason: "stop" | "length" };

interface RawEvent {
  type?: string;
  delta?: string;
  item?: Record<string, unknown> & { content?: { type?: string; text?: string }[] };
  response?: {
    error?: ApiError | null;
    incomplete_details?: { reason?: string } | null;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      total_tokens?: number;
      input_tokens_details?: { cached_tokens?: number } | null;
    } | null;
  };
  code?: string;
  message?: string;
  param?: string;
  error?: ApiError;
}

function usageOf(response: RawEvent["response"]): PlanUsage {
  const usage = response?.usage;
  const promptTokens = usage?.input_tokens ?? 0;
  const completionTokens = usage?.output_tokens ?? 0;
  const cached = usage?.input_tokens_details?.cached_tokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens: usage?.total_tokens ?? promptTokens + completionTokens,
    ...(cached ? { cachedTokens: cached } : {}),
  };
}

/**
 * Reads the stream's `data:` payloads. Success is only `response.completed`
 * (or `response.incomplete`, a reply cut off at a limit); a failure or a
 * stream that just ends throws.
 */
export async function* readResponsesEvents(lines: AsyncIterable<string>): AsyncGenerator<PlanEvent> {
  let sawText = false;
  for await (const line of lines) {
    let event: RawEvent;
    try {
      event = JSON.parse(line) as RawEvent;
    } catch {
      continue;
    }
    switch (event.type) {
      case "response.output_text.delta":
      case "response.refusal.delta":
        if (event.delta) {
          sawText = true;
          yield { type: "text", text: event.delta };
        }
        break;
      case "response.reasoning_summary_text.delta":
        if (event.delta) yield { type: "reasoning", text: event.delta };
        break;
      case "response.output_item.done": {
        const item = event.item;
        if (item?.type === "function_call") {
          const name = String(item.name ?? "").replace(new RegExp(`^${TOOL_NAMESPACE}\\.`), "");
          yield { type: "toolCall", id: String(item.call_id ?? ""), name, arguments: String(item.arguments ?? "") };
        } else if (item?.type === "reasoning" && item.encrypted_content) {
          yield { type: "reasoningItem", item };
        } else if (item?.type === "message" && !sawText) {
          // A reply that came whole, with no deltas before it.
          const text = (item.content ?? []).map((part) => part.text ?? "").join("");
          if (text) yield { type: "text", text };
        }
        break;
      }
      case "response.completed":
        yield { type: "done", usage: usageOf(event.response), finishReason: "stop" };
        return;
      case "response.incomplete":
        yield { type: "done", usage: usageOf(event.response), finishReason: "length" };
        return;
      case "response.failed":
      case "error": {
        const error = event.response?.error ?? event.error ?? event;
        throw classifyPlanFailure(0, { code: error.code, message: error.message, param: error.param });
      }
    }
  }
  throw classifyPlanFailure(0, {});
}

// ============================================================
// One request through the desktop shell
// ============================================================

type RustPlanEvent = { type: "line"; json: string } | { type: "exit"; status: number; error: string | null };

let requestCounter = 0;

/** The Rust command's errors arrive as "CODE: detail". */
function errorFromInvoke(raw: unknown): ChatGptPlanError {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw);
  const match = /^([A-Z_0-9]+):\s*([\s\S]*)$/.exec(text);
  if (match?.[1] === "SIGN_IN_AGAIN") {
    setPlanConnection("ended");
    return new ChatGptPlanError("PLAN_SIGN_IN", match[2]);
  }
  return new ChatGptPlanError("PLAN_FAILED", `The ChatGPT plan request failed: ${match ? match[2] : text}`);
}

/**
 * The request's `data:` lines as they arrive. Throws a ChatGptPlanError for a
 * refused or broken request and an AbortError when `signal` fires; leaving the
 * loop early drops the connection.
 */
async function* requestLines(request: ResponsesRequest, signal?: AbortSignal): AsyncGenerator<string> {
  if (signal?.aborted) throw abortErrorFor(signal);
  const requestId = `plan_${Date.now().toString(36)}_${requestCounter++}`;
  const queue: string[] = [];
  let ended = false;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };
  const cancel = () => {
    invoke("chatgpt_cancel", { requestId }).catch((error: unknown) => {
      logger.warn("Could not stop the ChatGPT request", { requestId, error: String(error) });
    });
  };
  const onAbort = () => {
    failure = abortErrorFor(signal);
    ended = true;
    cancel();
    notify();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const channel = new Channel<RustPlanEvent>();
  channel.onmessage = (event) => {
    if (ended) return;
    if (event.type === "line") {
      queue.push(event.json);
    } else {
      ended = true;
      if (event.status !== 200 || event.error) {
        const error = readApiError(event.error);
        if (event.status === 400) {
          logger.error("ChatGPT plan refused the request", { param: error.param, code: error.code, message: error.message });
        }
        failure = classifyPlanFailure(event.status === 200 ? 0 : event.status, error);
      }
    }
    notify();
  };

  invoke("chatgpt_request", { requestId, body: request, onEvent: channel }).catch((error: unknown) => {
    if (ended) return;
    failure = errorFromInvoke(error);
    ended = true;
    notify();
  });

  try {
    while (true) {
      // An abort or a refusal wins over lines still queued.
      if (failure) throw failure;
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (ended) return;
      await new Promise<void>((resolve) => (wake = resolve));
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!ended) {
      ended = true;
      cancel();
    }
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortErrorFor(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortErrorFor(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface Outcome {
  content: string;
  reasoning: string;
  reasoningDetails: ReasoningDetail[];
  toolCalls: { id: string; name: string; arguments: string }[];
  usage: PlanUsage;
  finishReason: string;
}

/**
 * Runs one request to its end, retrying an unavailable route twice as long as
 * nothing has been shown yet. `onText` and `onReasoning` receive text live.
 */
async function runRequest(
  body: GenerateRequestBody,
  onText: (text: string) => void,
  onReasoning: (text: string) => void,
  signal?: AbortSignal,
): Promise<Outcome> {
  const blocked = chatgptPlanBlockReason();
  if (blocked) throw new ChatGptPlanError("PLAN_BLOCKED", BLOCKED[blocked]);
  const model = getCachedPlanModel(body.model!);
  const request = toResponsesRequest(body, model);

  for (let attempt = 0; ; attempt++) {
    const cutter = new StopCutter(body.stop ?? []);
    const outcome: Outcome = {
      content: "",
      reasoning: "",
      reasoningDetails: [],
      toolCalls: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      finishReason: "stop",
    };
    let shown = false;
    const show = (text: string) => {
      if (!text) return;
      shown = true;
      outcome.content += text;
      onText(text);
    };
    try {
      for await (const event of readResponsesEvents(requestLines(request, signal))) {
        if (event.type === "text") {
          show(cutter.push(event.text));
        } else if (event.type === "reasoning") {
          shown = true;
          outcome.reasoning += event.text;
          onReasoning(event.text);
        } else if (event.type === "reasoningItem") {
          outcome.reasoningDetails.push({ type: "chatgpt.reasoning", item: event.item });
        } else if (event.type === "toolCall") {
          if (event.name) outcome.toolCalls.push({ id: event.id, name: event.name, arguments: event.arguments });
        } else {
          outcome.usage = event.usage;
          outcome.finishReason = outcome.toolCalls.length > 0 && event.finishReason === "stop" ? "tool_calls" : event.finishReason;
        }
      }
      show(cutter.flush());
      logger.action("ChatGPT plan request complete", {
        model: model.slug,
        effort: request.reasoning?.effort,
        toolCalls: outcome.toolCalls.map((c) => c.name),
        finishReason: outcome.finishReason,
        ...outcome.usage,
      });
      return outcome;
    } catch (error) {
      if (
        error instanceof ChatGptPlanError &&
        error.code === "PLAN_UNAVAILABLE" &&
        !shown &&
        attempt < UNAVAILABLE_RETRY_MS.length
      ) {
        await pause(UNAVAILABLE_RETRY_MS[attempt], signal);
        continue;
      }
      throw error;
    }
  }
}

// ============================================================
// The providerFetch branch
// ============================================================

function metaFor(body: GenerateRequestBody, outcome: Outcome) {
  return {
    model: getCachedPlanModel(body.model!).slug,
    modelName: body.model as string,
    provider: "chatgpt-plan" as const,
    usage: outcome.usage,
    // On the player's plan: no per-call charge.
    estimatedCost: 0,
    finishReason: outcome.finishReason,
  };
}

function toolCallsFor(outcome: Outcome): MessageToolCall[] {
  return outcome.toolCalls.map((call) => ({
    id: call.id,
    type: "function" as const,
    function: { name: call.name, arguments: call.arguments },
  }));
}

/** Parsed arguments, as the stream route sends them. */
function streamToolCalls(outcome: Outcome) {
  return toolCallsFor(outcome).map((call) => {
    const raw = call.function.arguments as string;
    try {
      return { ...call, function: { ...call.function, arguments: JSON.parse(raw || "{}") } };
    } catch {
      return {
        ...call,
        argsTruncated: outcome.finishReason === "length",
        rawArgumentsPreview: raw.substring(0, 200),
        function: { ...call.function, arguments: {} },
      };
    }
  });
}

function asPlanError(error: unknown): ChatGptPlanError {
  return error instanceof ChatGptPlanError
    ? error
    : new ChatGptPlanError("PLAN_FAILED", `The ChatGPT plan request failed: ${String(error)}`);
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-store, must-revalidate",
  Connection: "keep-alive",
};

export async function chatgptPlanFetch(
  path: "/api/generate" | "/api/generate-stream",
  body: GenerateRequestBody,
  signal?: AbortSignal,
): Promise<Response> {
  if (!isChatGptPlanModel(body.model)) {
    throw new Error(`chatgptPlanFetch called for another model: ${body.model}`);
  }

  if (path === "/api/generate-stream") {
    const encoder = new TextEncoder();
    // A reader that gives up (cancel) drops the request too.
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
          const outcome = await runRequest(
            body,
            (content) => emit({ type: "content", content }),
            (content) => emit({ type: "reasoning", content }),
            local.signal,
          );
          if (outcome.reasoningDetails.length > 0) {
            emit({ type: "reasoning_details", details: outcome.reasoningDetails });
          }
          const toolCalls = streamToolCalls(outcome);
          if (toolCalls.length > 0) emit({ type: "tool_calls", toolCalls });
          emit({ type: "done", meta: metaFor(body, outcome) });
          if (open) controller.close();
        } catch (error) {
          if (signal?.aborted) {
            if (open) controller.error(abortErrorFor(signal));
          } else if (open) {
            const planError = asPlanError(error);
            logger.error("ChatGPT plan request failed", { code: planError.code, error: planError.message });
            emit({ type: "error", error: planError.message, code: planError.code });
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
    const outcome = await runRequest(body, () => {}, () => {}, signal);
    const success: GenerateSuccess = {
      content: outcome.content,
      reasoning: outcome.reasoning,
      reasoning_details: outcome.reasoningDetails,
      toolCalls: toolCallsFor(outcome),
      finishReason: outcome.finishReason,
      meta: metaFor(body, outcome),
    };
    return new Response(JSON.stringify(success), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw abortErrorFor(signal);
    const planError = asPlanError(error);
    logger.error("ChatGPT plan request failed", { code: planError.code, error: planError.message });
    return new Response(JSON.stringify({ error: planError.message, status: 502, code: planError.code }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }
}
