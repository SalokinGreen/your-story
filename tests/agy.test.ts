/**
 * The Antigravity provider (docs/agy-implementation-plan.md) against a scripted
 * desktop shell (tests/helpers/fakeAgy.ts). No request reaches Google.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", async () => (await import("./helpers/fakeAgy")).fakeTauriCore);

import { fakeAgy } from "./helpers/fakeAgy";
import { agyFetch, closeAgyTurn, readAgyUsage, renderConversation } from "@/app/misc/agy";
import {
  agyBlockReason,
  canRunAgyModel,
  getAgyConnection,
  getCachedAgyModel,
  refreshAgyModels,
  refreshAgyStatus,
} from "@/app/misc/agyModels";
import { resetChatGptPlanState, setPartyTableOpen } from "@/app/misc/chatgptPlanModels";
import { setOnlineSessionActive } from "@/app/misc/claudeCliModels";
import { confirmModelFamily, getAvailableModels, getModelConfig, hasKeyForModel } from "@/app/misc/ai_prices";
import {
  getEffectiveNarrationModelKey,
  getEffectiveSlot,
  getSubscriptionFallbacks,
  REASONING_TIERS,
} from "@/app/misc/reasoningTiers";
import { resolveObserverRewriteModel, resolveSideCallModel } from "@/app/misc/layerSettings";
import { getModelPrice } from "@/app/misc/turnCost";
import { generateNonStreaming, ChatMessage, GenerateRequestBody } from "@/app/misc/providerCall";
import { providerFetch } from "@/app/misc/providerFetch";
import { resolveConfirmModel } from "@/app/misc/judges/confirm";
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

const MODEL = "agy:gemini-4-hydrogen";
const TIER = { modelKey: MODEL, reasoningEffort: "high" };

let storage: MemoryStorage;
let httpCalls: string[];
let httpBodies: string[];

beforeEach(async () => {
  await closeAgyTurn();
  fakeAgy.reset();
  resetChatGptPlanState();
  setOnlineSessionActive(false);
  storage = new MemoryStorage();
  storage.setItem("ys:agy:connection", "signedIn");
  storage.setItem(
    "ys:agy:models",
    JSON.stringify([{ slug: "gemini-4-hydrogen", name: "Gemini Hydrogen", levels: ["low", "medium", "high"] }]),
  );
  storage.setItem("reasoningTierOverrides", JSON.stringify([TIER, TIER, TIER, TIER]));
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", {
    localStorage: storage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  httpCalls = [];
  httpBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: { body?: unknown }) => {
      httpCalls.push(String(url));
      httpBodies.push(String(init?.body ?? ""));
      throw new Error("no HTTP provider in this test");
    }),
  );
});

afterEach(async () => {
  await closeAgyTurn();
  vi.unstubAllGlobals();
  setOnlineSessionActive(false);
  resetChatGptPlanState();
});

const TOOL = {
  type: "function",
  function: { name: "roll", description: "Roll dice.", parameters: { type: "object", properties: {} } },
};

const BASE: ChatMessage[] = [
  { role: "system", content: "You are the game master." },
  { role: "user", content: "I jump the gap." },
];

function body(messages: ChatMessage[] = BASE, extra: Partial<GenerateRequestBody> = {}): GenerateRequestBody {
  return { messages, tools: [TOOL], model: MODEL, reasoningEffort: "high", cacheKey: "ys:s1:gm", ...extra };
}

async function round(request: GenerateRequestBody, signal?: AbortSignal) {
  const response = await agyFetch("/api/generate", request, signal);
  return (await response.json()) as {
    content?: string;
    error?: string;
    code?: string;
    finishReason?: string;
    toolCalls?: { id: string; function: { name: string; arguments: string } }[];
    meta?: { provider: string; usage: { promptTokens: number; completionTokens: number; cachedTokens?: number } };
  };
}

/** The request the GM loop makes after running a round's calls. */
function after(
  messages: ChatMessage[],
  reply: Awaited<ReturnType<typeof round>>,
  results: string[] = [],
  says?: string,
): ChatMessage[] {
  const calls = reply.toolCalls ?? [];
  return [
    ...messages,
    { role: "assistant", content: reply.content ?? "", ...(calls.length ? { tool_calls: calls } : {}) } as ChatMessage,
    ...calls.map((c, i) => ({ role: "tool", tool_call_id: c.id, content: results[i] ?? "ok" }) as ChatMessage),
    ...(says ? [{ role: "user", content: says } as ChatMessage] : []),
  ];
}

describe("the bridge", () => {
  it("hands the loop one step at a time and answers the waiting calls", async () => {
    fakeAgy.scripts.push(async (agy) => {
      const roll = await agy.call("roll", { formula: "1d20" });
      agy.text(`You fall. (${roll})`);
      const note = await agy.call("roll");
      agy.text(` Then ${note}.`);
      agy.done({ inputTokens: 100, outputTokens: 20, cachedReadTokens: 40, totalTokens: 160 });
    });

    const one = await round(body());
    expect(one.finishReason).toBe("tool_calls");
    expect(one.toolCalls![0].function).toEqual({ name: "roll", arguments: '{"formula":"1d20"}' });
    expect(fakeAgy.turns[0]).toMatchObject({ model: "gemini-4-hydrogen", effort: "high" });
    expect(fakeAgy.turns[0].system).toBe("You are the game master.");
    expect(fakeAgy.turns[0].prompt).toContain("I jump the gap.");
    expect(fakeAgy.turns[0].tools.map((t) => t.name)).toEqual(["roll"]);

    const second = after(BASE, one, ["rolled 3"]);
    const two = await round(body(second));
    expect(two.content).toBe("You fall. (rolled 3)");
    const three = await round(body(after(second, two, ["the door"])));
    expect(three.content).toBe(" Then the door.");
    expect(three.finishReason).toBe("stop");
    expect(three.meta).toMatchObject({
      provider: "antigravity",
      usage: { promptTokens: 140, completionTokens: 20, cachedTokens: 40 },
    });
    expect(fakeAgy.turns).toHaveLength(1);
    expect(fakeAgy.results.map((r) => r.text)).toEqual(["rolled 3", "the door"]);
  });

  it("returns calls that arrive together in one round", async () => {
    fakeAgy.scripts.push(async (agy) => {
      await Promise.all([agy.call("roll"), agy.call("roll")]);
      agy.text("Done.");
      agy.done();
    });
    const one = await round(body());
    expect(one.toolCalls).toHaveLength(2);
    const two = await round(body(after(BASE, one, ["a", "b"])));
    expect(two.content).toBe("Done.");
  });

  it("sends a gate message as a further prompt in the same session", async () => {
    fakeAgy.scripts.push(
      (agy) => {
        agy.text("You stand there.");
        agy.done();
      },
      (agy) => {
        agy.text("Roll it then.");
        agy.done();
      },
    );
    const one = await round(body());
    const two = await round(body(after(BASE, one, [], "[roll first]")));
    expect(two.content).toBe("Roll it then.");
    expect(fakeAgy.prompts[1]).toBe("[roll first]");
    expect(fakeAgy.turns).toHaveLength(1);
  });

  it("starts again from the whole conversation when agy stopped waiting", async () => {
    let dropped: () => void = () => {};
    fakeAgy.scripts.push(
      (agy) => {
        void agy.call("roll", { formula: "2d6" });
        dropped = () => agy.emit({ type: "call_dropped", callId: "agy_0" });
      },
      (agy) => {
        agy.text("So it goes.");
        agy.done();
      },
    );
    const one = await round(body());
    dropped(); // the player took too long over the question
    const two = await round(body(after(BASE, one, ["rolled 9"])));
    expect(two.content).toBe("So it goes.");
    expect(fakeAgy.turns).toHaveLength(2);
    expect(fakeAgy.closed).toContain(fakeAgy.turns[0].requestId);
    expect(fakeAgy.turns[1].prompt).toContain("### Result of roll\nrolled 9");
    expect(fakeAgy.turns[1].prompt).toContain("do not call them again");
    expect(fakeAgy.results).toEqual([]);
  });

  it("starts again when the request no longer continues the session", async () => {
    const script = (agy: { text(t: string): void; done(): void }) => {
      agy.text("Once.");
      agy.done();
    };
    fakeAgy.scripts.push(script, script);
    await round(body());
    await round(body([BASE[0], { role: "user", content: "Something else entirely." }, BASE[1]]));
    expect(fakeAgy.turns).toHaveLength(2);
  });

  it("closes agy on Stop", async () => {
    fakeAgy.scripts.push((agy) => agy.text("You begin"));
    const controller = new AbortController();
    const pending = round(body(), controller.signal);
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fakeAgy.closed).toEqual([fakeAgy.turns[0].requestId]);
  });

  it.each([
    ["AGY_QUOTA", "quota is used up"],
    ["AGY_SIGNED_OUT", "agy login"],
    ["AGY_NOT_FOUND", "was not found"],
    ["AGY_FAILED", "turn failed"],
  ])("stops the turn on %s and never goes elsewhere", async (code, words) => {
    fakeAgy.scripts.push((agy) => agy.emit({ type: "error", code, message: "boom" }));
    const reply = await round(body());
    expect(reply.code).toBe(code);
    expect(reply.error).toContain(words);
    expect(reply.error).toContain("not switched to a paid provider");
    expect(httpCalls).toEqual([]);
    expect(fakeAgy.closed).toHaveLength(1);
    expect(getAgyConnection()).toBe(code === "AGY_SIGNED_OUT" || code === "AGY_NOT_FOUND" ? "ended" : "signedIn");
  });

  it("reports a command that fails to start", async () => {
    fakeAgy.turnError = "AGY_NOT_FOUND: not installed";
    expect((await round(body())).code).toBe("AGY_NOT_FOUND");
  });

  it("streams the same frames as the other providers", async () => {
    fakeAgy.scripts.push((agy) => {
      agy.text("Hello[STOP]hidden");
      agy.done();
    });
    const response = await providerFetch("/api/generate-stream", body(BASE, { stop: ["[STOP]"] }));
    const frames = (await response.text())
      .split("\n\n")
      .filter(Boolean)
      .map((f) => JSON.parse(f.slice(6)));
    expect(frames.filter((f) => f.type === "content").map((f) => f.content).join("")).toBe("Hello");
    expect(frames.at(-1)).toMatchObject({ type: "done", meta: { provider: "antigravity", estimatedCost: 0 } });
  });

  it("takes only a game-master request: one with tools", async () => {
    const reply = await round(body(BASE, { tools: undefined }));
    expect(reply.code).toBe("AGY_BLOCKED");
    expect(fakeAgy.turns).toEqual([]);
  });

  it("renders a saved history with its calls", () => {
    const { system, prompt } = renderConversation(
      [
        BASE[0],
        { role: "assistant", content: "Ready." },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "c1", type: "function", function: { name: "roll", arguments: '{"formula":"1d6"}' } }],
        },
        { role: "tool", tool_call_id: "c1", content: "4" },
      ],
      false,
    );
    expect(system).toBe("You are the game master.");
    expect(prompt).toContain('[You called roll with {"formula":"1d6"}]');
    expect(prompt).toContain("### Result of roll\n4");
  });

  it("does not take earlier turns' tool results for a restart", async () => {
    const history: ChatMessage[] = [
      BASE[0],
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "old", type: "function", function: { name: "roll", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "old", content: "4" },
      { role: "user", content: "I open the door.", cacheBreakpoint: "turn" },
    ];
    fakeAgy.scripts.push((agy) => agy.done());
    await round(body(history));
    expect(fakeAgy.turns[0].prompt).toContain("using the game's tools");
  });

  it("counts cached input as input", () => {
    expect(readAgyUsage({ inputTokens: 5, outputTokens: 2 })).toEqual({
      promptTokens: 5,
      completionTokens: 2,
      totalTokens: 7,
    });
  });
});

describe("where the plan is used", () => {
  it.each([
    ["device", () => (fakeAgy.platform = false)],
    ["online", () => setOnlineSessionActive(true)],
    ["party", () => setPartyTableOpen(true)],
    ["signedOut", () => storage.removeItem("ys:agy:connection")],
  ])("is off for %s, and the slot falls back", async (reason, block) => {
    block();
    expect(agyBlockReason()).toBe(reason);
    expect(getEffectiveSlot("default").modelKey).toBe(REASONING_TIERS[1].modelKey);
    expect(getSubscriptionFallbacks().map((f) => f.reason)).toContain(reason);
    if (reason !== "device") {
      expect((await round(body())).code).toBe("AGY_BLOCKED");
      expect(fakeAgy.turns).toEqual([]);
    }
  });

  it("keeps the choice after a lost sign-in, so the turn says so", async () => {
    fakeAgy.status = { installed: true, version: "1.6.4", signedIn: false, error: null };
    await refreshAgyStatus();
    expect(getAgyConnection()).toBe("ended");
    expect(getEffectiveSlot("default").modelKey).toBe(MODEL);
  });

  it("drops a model agy no longer lists, and keeps the list on an empty answer", async () => {
    expect(canRunAgyModel("agy:gone")).toBe(false);
    await refreshAgyModels();
    expect(getCachedAgyModel(MODEL).name).toBe("Gemini Hydrogen");
  });

  it("is never used by the narrator, the helpers or the judges", () => {
    const keys = { openRouterKey: "k" };
    expect(getEffectiveSlot("default").modelKey).toBe(MODEL);
    expect(getEffectiveNarrationModelKey()).toBe(REASONING_TIERS[1].modelKey);
    expect(resolveSideCallModel({ modelKey: MODEL, reasoningEffort: "low" }, keys).model).not.toBe(MODEL);
    expect(resolveSideCallModel(null, {}).model).not.toBe(MODEL);
    expect(
      resolveObserverRewriteModel(null, String(getEffectiveNarrationModelKey()), "none", keys).model,
    ).not.toBe(MODEL);
    expect(hasKeyForModel(MODEL, keys)).toBe(false);
    expect(getAvailableModels({ openRouterKey: true } as never).map(([k]) => k)).not.toContain(MODEL);
  });

  it("is never used by a helper pinned to it or as the confirming judge", () => {
    const pinned = { modelKey: MODEL, reasoningEffort: "low" as const };
    expect(resolveSideCallModel(pinned, {}).model).not.toBe(MODEL);
    const confirm = (keys: { openRouterKey?: string }) =>
      resolveConfirmModel({
        judgeModel: "Claude Haiku 5.5",
        keys,
        pick: { model: MODEL, reasoningEffort: "low" },
        fallbackModel: "GLM 5.3",
      });
    expect(confirm({})).toMatchObject({ ok: false, reason: "cannot_run" });
    expect(confirm({ openRouterKey: "k" })).toMatchObject({ ok: true, fellBackFrom: { model: MODEL } });
  });

  it("has no price and no catalog fallback", () => {
    expect(getModelConfig(MODEL)).toMatchObject({ provider: "antigravity", model: "gemini-4-hydrogen" });
    expect(getModelPrice(MODEL)).toMatchObject({ inputPrice: 0, onSubscription: true });
    expect(confirmModelFamily(MODEL)).toBe("antigravity");
  });

  it("is refused by the paid route off the desktop", async () => {
    const result = await generateNonStreaming({ messages: BASE, model: MODEL });
    expect(result).toMatchObject({ code: "AGY_BLOCKED" });
    expect(httpCalls).toEqual([]);
  });
});

// ============================================================
// A whole turn through generation.ts
// ============================================================

function story(): StoryData {
  return {
    name: "Test",
    description: "",
    story_name: "Test",
    player_name: "Sam",
    premise: "",
    scene: {
      parts: [{ id: "p0", type: "story", content: "You stand at the gap.", choices: [], images: [] }],
    },
    memory: [],
    goals: [],
    lore: [],
  } as unknown as StoryData;
}

describe("a turn", () => {
  it("rolls through the engine and writes agy's story", async () => {
    fakeAgy.scripts.push(async (agy) => {
      const roll = await agy.call("formula_roll", { formulas: ["2d6"], reason: "the jump" });
      agy.text(roll.includes("2d6") ? "You clear the gap by a hand's width." : "No dice.");
      agy.done({ inputTokens: 10, outputTokens: 5 });
    });
    const result = await generateStoryTurn(story(), "I jump the gap.", { storyModel: "t", toolsModel: "t", choicesModel: "t", enableTools: true, skipChoices: true }, {});
    expect(result.content).toContain("You clear the gap");
    expect(fakeAgy.results[0].text).toContain("2d6");
    expect(fakeAgy.closed).toEqual([fakeAgy.turns[0].requestId]);
    // Helpers still go out on their own models; none of them is sent to agy.
    expect(httpBodies.filter((body) => body.includes("agy:"))).toEqual([]);
  });

  it("fails, without a paid narrator, when agy writes no story", async () => {
    const silent = (agy: { done(): void }) => agy.done();
    fakeAgy.scripts.push(silent, silent, silent, silent);
    await expect(
       generateStoryTurn(story(), "I wait.", { storyModel: "t", toolsModel: "t", choicesModel: "t", enableTools: true, skipChoices: true }, {}),
    ).rejects.toThrow("wrote no story");
    expect(httpCalls).toEqual([]);
  });

  it("is stopped cleanly", async () => {
    const controller = new AbortController();
    fakeAgy.scripts.push(() => {
      setTimeout(() => controller.abort(), 0);
    });
    const failure = await generateStoryTurn(
      story(),
      "I wait.",
      { storyModel: "t", toolsModel: "t", choicesModel: "t", enableTools: true, skipChoices: true, abortSignal: controller.signal },
      {},
    ).catch((e: unknown) => e);
    expect(isStoppedTurnError(failure)).toBe(true);
    expect(fakeAgy.closed).toHaveLength(1);
  });
});
