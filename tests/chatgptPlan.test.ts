/**
 * The ChatGPT plan provider (docs/chatgpt-plan-design.md, implementation plan
 * slices 2 and 3) against a scripted desktop shell
 * (tests/helpers/fakeChatGptPlan.ts). No request reaches OpenAI.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", async () => (await import("./helpers/fakeChatGptPlan")).fakeTauriCore);

import { fakePlan } from "./helpers/fakeChatGptPlan";
import { chatgptPlanFetch, toResponsesRequest, planEffort, UNAVAILABLE_RETRY_MS } from "@/app/misc/chatgptPlan";
import {
  canRunPlanModel,
  chatgptPlanBlockReason,
  getCachedPlanModel,
  getPlanConnection,
  refreshPlanModels,
  refreshPlanStatus,
  resetChatGptPlanState,
  setPartyTableOpen,
  setPlanConnection,
  setPlanHelpersEnabled,
} from "@/app/misc/chatgptPlanModels";
import { setOnlineSessionActive } from "@/app/misc/claudeCliModels";
import { getModelConfig, getAvailableModels } from "@/app/misc/ai_prices";
import { getEffectiveSlot } from "@/app/misc/reasoningTiers";
import { resolveSideCallModel } from "@/app/misc/layerSettings";
import { generateNonStreaming, GenerateRequestBody } from "@/app/misc/providerCall";
import { providerFetch } from "@/app/misc/providerFetch";
import { generateStoryTurn } from "@/app/misc/generation";
import { isStoppedTurnError } from "@/app/misc/stoppedTurn";
import type { StoryData } from "@/app/misc/structs";

class MemoryStorage {
  map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

const MODEL = "chatgpt:gpt-5.6";
const PLAN_TIER = { modelKey: MODEL, reasoningEffort: "high" };

let storage: MemoryStorage;
let httpCalls: string[];

beforeEach(() => {
  fakePlan.reset();
  resetChatGptPlanState();
  setOnlineSessionActive(false);
  storage = new MemoryStorage();
  storage.setItem("ys:chatgptPlan:connection", "signedIn");
  storage.setItem(
    "ys:chatgptPlan:models",
    JSON.stringify([{ slug: "gpt-5.6", displayName: "GPT 5.6", contextWindow: 200000, reasoningLevels: ["low", "medium", "high"] }]),
  );
  storage.setItem("reasoningTierOverrides", JSON.stringify([PLAN_TIER, PLAN_TIER, PLAN_TIER, PLAN_TIER]));
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", {
    localStorage: storage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  httpCalls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      httpCalls.push(String(url));
      throw new Error("no HTTP provider in this test");
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setOnlineSessionActive(false);
  resetChatGptPlanState();
});

const TOOL = {
  type: "function",
  function: { name: "roll", description: "Roll dice.", parameters: { type: "object", properties: {} } },
};

function body(extra: Partial<GenerateRequestBody> = {}): GenerateRequestBody {
  return {
    model: MODEL,
    messages: [
      { role: "system", content: "You are the GM." },
      { role: "user", content: "I open the door." },
    ],
    reasoningEffort: "normal",
    cacheKey: "ys:story:gm",
    temperature: 0.7,
    maxTokens: 500,
    ...extra,
  };
}

interface SseEvent {
  type: string;
  content?: string;
  error?: string;
  code?: string;
  toolCalls?: { id: string; function: { name: string; arguments: unknown } }[];
  details?: unknown[];
  meta?: { provider: string; estimatedCost: number; finishReason: string; usage: { cachedTokens?: number } };
}

async function readSse(response: Response): Promise<SseEvent[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)) as SseEvent);
}

describe("the request", () => {
  it("is a stored-nowhere, streamed Responses request with no sampling fields or token", () => {
    const request = toResponsesRequest(body({ tools: [TOOL], toolChoice: "required" }), getCachedPlanModel(MODEL));
    expect(request).toMatchObject({
      model: "gpt-5.6",
      instructions: "You are the GM.",
      store: false,
      stream: true,
      tool_choice: "required",
      reasoning: { effort: "medium" },
      prompt_cache_key: "ys:story:gm",
      include: ["reasoning.encrypted_content"],
    });
    expect(request.tools).toEqual([
      {
        type: "namespace",
        name: "game",
        description: expect.any(String),
        tools: [{ type: "function", name: "roll", description: "Roll dice.", strict: false, parameters: TOOL.function.parameters }],
      },
    ]);
    const sent = JSON.stringify(request);
    for (const field of ["temperature", "top_p", "max_output_tokens", "metadata", "Key", "token"]) {
      expect(sent).not.toContain(field);
    }
  });

  it("keeps earlier items byte-identical when a round only appends", () => {
    const base = body({ tools: [TOOL] });
    const first = toResponsesRequest(base, getCachedPlanModel(MODEL));
    const second = toResponsesRequest(
      {
        ...base,
        messages: [
          ...base.messages,
          {
            role: "assistant",
            content: "",
            reasoning_details: [{ type: "chatgpt.reasoning", item: { type: "reasoning", id: "rs_1", encrypted_content: "x" } }],
            tool_calls: [
              { id: "a", type: "function", function: { name: "roll", arguments: "{}" } },
              { id: "b", type: "function", function: { name: "roll", arguments: "{}" } },
            ],
          },
          { role: "tool", tool_call_id: "a", content: "7" },
        ],
      },
      getCachedPlanModel(MODEL),
    );
    expect(second.input.slice(0, first.input.length)).toEqual(first.input);
    expect(second.instructions).toBe(first.instructions);
    const added = second.input.slice(first.input.length);
    // Reasoning first, both calls, then their outputs: the unanswered one is filled.
    expect(added.map((i) => i.type)).toEqual([
      "reasoning",
      "function_call",
      "function_call",
      "function_call_output",
      "function_call_output",
    ]);
    expect(added[1]).toMatchObject({ namespace: "game", call_id: "a" });
    expect(added[4]).toMatchObject({ call_id: "b", output: "(no result)" });
  });

  it("drops reasoning from other providers and from earlier turns", () => {
    const request = toResponsesRequest(
      {
        model: MODEL,
        messages: [
          { role: "user", content: "one" },
          {
            role: "assistant",
            content: "old",
            reasoning_details: [{ type: "chatgpt.reasoning", item: { type: "reasoning", encrypted_content: "old" } }],
          },
          { role: "user", content: "two" },
          { role: "assistant", content: "new", reasoning_details: [{ type: "reasoning.text", text: "foreign" }] },
        ],
      },
      getCachedPlanModel(MODEL),
    );
    expect(JSON.stringify(request.input)).not.toMatch(/encrypted_content|foreign/);
  });

  it("takes the nearest listed effort", () => {
    expect(planEffort("none", ["low", "high"])).toBe("low");
    expect(planEffort("xhigh", [])).toBe("high");
    expect(planEffort(undefined, [])).toBeUndefined();
  });

  it("never sends this route's reasoning to another provider", async () => {
    // The web path, so the provider call goes through the stubbed fetch.
    fakePlan.platform = false;
    let sent = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        sent = String(init?.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), { status: 200 });
      }),
    );
    await generateNonStreaming({
      model: "DeepSeek V4 Flash (OpenRouter)",
      openRouterKey: "test-key",
      messages: [
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: "there",
          reasoning_details: [{ type: "chatgpt.reasoning", item: { encrypted_content: "sealed" } }],
        },
        { role: "user", content: "again" },
      ],
    });
    expect(sent).toContain("there");
    expect(sent).not.toContain("sealed");
    expect(sent).not.toContain("chatgpt.reasoning");
  });
});

describe("the reply", () => {
  it("streams text, reasoning items, tool calls and a free done event", async () => {
    fakePlan.respond = () => ({
      events: fakePlan.reply({
        reasoning: true,
        text: ["The door ", "opens."],
        calls: [
          { id: "c1", name: "roll", args: { n: 1 } },
          { id: "c2", name: "roll", args: { n: 2 } },
        ],
      }),
    });
    const events = await readSse(await providerFetch("/api/generate-stream", body({ tools: [TOOL] })));
    expect(events.filter((e) => e.type === "content").map((e) => e.content).join("")).toBe("The door opens.");
    expect(events.find((e) => e.type === "reasoning_details")?.details).toHaveLength(1);
    const calls = events.find((e) => e.type === "tool_calls")?.toolCalls;
    expect(calls?.map((c) => [c.id, c.function.arguments])).toEqual([
      ["c1", { n: 1 }],
      ["c2", { n: 2 }],
    ]);
    const done = events.find((e) => e.type === "done")?.meta;
    expect(done).toMatchObject({ provider: "chatgpt-plan", estimatedCost: 0, finishReason: "tool_calls" });
    expect(done?.usage.cachedTokens).toBe(40);
    expect(httpCalls).toEqual([]);
  });

  it("answers a non-streamed request with the usual JSON, cutting at a stop sequence", async () => {
    fakePlan.respond = () => ({ events: fakePlan.reply({ text: ["Yes STOP no"], incomplete: true }) });
    const response = await chatgptPlanFetch("/api/generate", body({ stop: ["STOP"] }));
    expect(response.status).toBe(200);
    const json = (await response.json()) as { content: string; finishReason: string };
    expect(json.content).toBe("Yes ");
    expect(json.finishReason).toBe("length");
  });

  const failures: [string, object, string, RegExp][] = [
    ["usage limit", { status: 429, error: '{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}' }, "PLAN_USAGE_LIMIT", /usage limit/],
    ["not eligible", { status: 403, error: '{"error":{"code":"subscription_sharing_user_not_eligible"}}' }, "PLAN_NOT_ELIGIBLE", /cannot be used/],
    ["refused field", { status: 400, error: '{"error":{"code":"subscription_sharing_unsupported_capability","param":"tools[0].strict"}}' }, "PLAN_UNSUPPORTED", /tools\[0\]\.strict/],
    ["refused sign-in", { status: 401, error: '{"error":{"code":"subscription_sharing_invalid_user"}}' }, "PLAN_SIGN_IN", /sign in again/],
    ["failed mid-stream", { events: [{ type: "response.failed", response: { error: { code: "server_error", message: "boom" } } }] }, "PLAN_FAILED", /boom/],
    ["cut connection", { events: [] }, "PLAN_FAILED", /interrupted/],
  ];
  it.each(failures)("stops with a message on %s, without moving to another provider", async (_name, script, code, message) => {
    fakePlan.respond = () => script;
    const events = await readSse(await providerFetch("/api/generate-stream", body()));
    const error = events.find((e) => e.type === "error");
    expect(error?.code).toBe(code);
    expect(error?.error).toMatch(message);
    expect(fakePlan.requests).toHaveLength(1);
    expect(httpCalls).toEqual([]);
  });

  it("marks the sign-in ended when the shell says so, and keeps the choice", async () => {
    fakePlan.respond = () => ({ invokeError: "SIGN_IN_AGAIN: Your ChatGPT sign-in has ended. Sign in again." });
    const response = await chatgptPlanFetch("/api/generate", body());
    expect(response.status).toBe(502);
    expect(getPlanConnection()).toBe("ended");
    expect(getEffectiveSlot("default").modelKey).toBe(MODEL);
  });

  it("retries an unavailable route twice, only while nothing is shown", async () => {
    vi.useFakeTimers();
    const unavailable = { status: 503, error: '{"error":{"code":"subscription_sharing_usage_unavailable"}}' };
    fakePlan.respond = () => unavailable;
    const pending = chatgptPlanFetch("/api/generate", body());
    for (const wait of [1, ...UNAVAILABLE_RETRY_MS]) await vi.advanceTimersByTimeAsync(wait);
    expect((await pending).status).toBe(502);
    expect(fakePlan.requests).toHaveLength(3);

    fakePlan.requests = [];
    fakePlan.respond = () => ({
      events: [
        { type: "response.output_text.delta", delta: "Half" },
        { type: "response.failed", response: { error: { code: "subscription_sharing_usage_unavailable" } } },
      ],
    });
    await chatgptPlanFetch("/api/generate", body());
    expect(fakePlan.requests).toHaveLength(1);
  });

  it("aborts with an AbortError and cancels the request in the shell", async () => {
    fakePlan.respond = () => ({ hang: true });
    const controller = new AbortController();
    const pending = chatgptPlanFetch("/api/generate", body(), controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fakePlan.cancels).toHaveLength(1);
  });
});

describe("where the plan may be used", () => {
  it("is off the desktop, online, at a party table and signed out, and sends nothing then", async () => {
    fakePlan.respond = () => ({ events: fakePlan.reply({ text: ["no"] }) });
    const cases: [string, () => void, () => void][] = [
      ["device", () => (fakePlan.platform = false), () => (fakePlan.platform = true)],
      ["online", () => setOnlineSessionActive(true), () => setOnlineSessionActive(false)],
      ["party", () => setPartyTableOpen(true), () => setPartyTableOpen(false)],
      ["signedOut", () => setPlanConnection("signedOut"), () => setPlanConnection("signedIn")],
    ];
    for (const [reason, on, off] of cases) {
      on();
      expect(chatgptPlanBlockReason()).toBe(reason);
      expect(getEffectiveSlot("default").modelKey).not.toBe(MODEL);
      const response = await chatgptPlanFetch("/api/generate", body());
      expect(response.status).toBe(502);
      off();
    }
    expect(fakePlan.requests).toHaveLength(0);
  });

  it("falls back when OpenAI stops listing a model, and keeps the list on an empty answer", async () => {
    fakePlan.models = { models: [] };
    await refreshPlanModels();
    expect(canRunPlanModel(MODEL)).toBe(true);
    fakePlan.models = { models: [{ slug: "gpt-6", visibility: "list" }, { slug: "hidden", visibility: "hide" }] };
    await refreshPlanModels();
    expect(canRunPlanModel(MODEL)).toBe(false);
    expect(canRunPlanModel("chatgpt:gpt-6")).toBe(true);
    expect(canRunPlanModel("chatgpt:hidden")).toBe(false);
  });

  it("offers plan models without any API key, and never maps one to a catalog model", () => {
    const available = getAvailableModels({
      openRouterKey: false,
      deepseekKey: false,
      googleKey: false,
      mistralKey: false,
      deepinfraKey: false,
      zaiKey: false,
    });
    expect(available.map(([key]) => key)).toContain(MODEL);
    expect(getModelConfig(MODEL)).toMatchObject({ provider: "chatgpt-plan", model: "gpt-5.6", inputPrice: 0 });
  });

  it("keeps background helpers off the plan until the switch is on", () => {
    const keys = { openRouterKey: "k" };
    const pinned = { modelKey: MODEL, reasoningEffort: "low" as const };
    expect(resolveSideCallModel(null, keys).model).not.toBe(MODEL);
    expect(resolveSideCallModel(pinned, keys).model).not.toBe(MODEL);
    // With the voice on the plan and only a Mistral key, helpers stay runnable.
    const mistralOnly = resolveSideCallModel(null, { mistralKey: "k" }).model;
    expect(getModelConfig(mistralOnly).provider).toBe("mistral");
    setPlanHelpersEnabled(true);
    expect(resolveSideCallModel(pinned, keys).model).toBe(MODEL);
    // An unpinned helper keeps its own key; with none it follows the plan.
    expect(resolveSideCallModel(null, keys).model).not.toBe(MODEL);
    expect(resolveSideCallModel(null, {}).model).toBe(MODEL);
  });

  it("records only the connection state from a status check", async () => {
    storage.removeItem("ys:chatgptPlan:connection");
    await refreshPlanStatus();
    expect(getPlanConnection()).toBe("signedIn");
    fakePlan.status = { signedIn: false, planUsageGranted: false };
    await refreshPlanStatus();
    expect(getPlanConnection()).toBe("ended");
    expect([...storage.map.values()].join(" ")).not.toMatch(/access_token|refresh_token|Bearer/);
  });
});

describe("a turn on the plan", () => {
  it("runs a tool round, executes it and narrates, all on the plan", async () => {
    let round = 0;
    fakePlan.respond = () => {
      round++;
      return round === 1
        ? {
            events: fakePlan.reply({
              reasoning: true,
              calls: [{ id: "call_1", name: "calculate", args: { expression: "14+3 >= 15" } }],
            }),
          }
        : { events: fakePlan.reply({ text: ["Your blade bites deep; the goblin staggers back."] }) };
    };
    const story = {
      story_name: "Test",
      premise: "A goblin on a bridge.",
      player_name: "Player",
      player_summary: "A sellsword.",
      intro: "The bridge sways.",
      scene: { parts: [] },
      chapters: [],
      lore: [],
      memory: [],
      npcs: [],
    } as unknown as StoryData;

    const result = await generateStoryTurn(
      story,
      "I attack the goblin",
      { storyModel: "test-model", toolsModel: "test-model", choicesModel: "test-model", enableTools: true, skipChoices: true },
      {},
    );

    expect(result.success).toBe(true);
    expect(result.content).toContain("Your blade bites deep");
    expect(fakePlan.requests).toHaveLength(2);
    expect(fakePlan.requests[0].model).toBe("gpt-5.6");
    const second = fakePlan.requests[1].input as Record<string, unknown>[];
    const first = fakePlan.requests[0].input as Record<string, unknown>[];
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second.slice(first.length).map((i) => i.type)).toEqual(["reasoning", "function_call", "function_call_output"]);
    expect(fakePlan.requests[1].instructions).toBe(fakePlan.requests[0].instructions);
  });

  it("reports nothing when the player presses Stop", async () => {
    fakePlan.respond = () => ({ hang: true });
    const controller = new AbortController();
    const onError = vi.fn();
    const story = { story_name: "Test", premise: "", player_name: "P", player_summary: "", intro: "", scene: { parts: [] }, chapters: [], lore: [], memory: [], npcs: [] } as unknown as StoryData;
    const turn = generateStoryTurn(
      story,
      "I wait",
      { storyModel: "test-model", toolsModel: "test-model", choicesModel: "test-model", enableTools: true, skipChoices: true, abortSignal: controller.signal },
      { onError },
    );
    const outcome = turn.then(() => null, (error: unknown) => error);
    await vi.waitFor(() => expect(fakePlan.requests.length).toBeGreaterThan(0));
    controller.abort();
    expect(isStoppedTurnError(await outcome)).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });
});
