/**
 * Gemini gets every tool the caller offers, and the short list only after it
 * refuses the whole one (status report 6.14).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateNonStreaming,
  GOOGLE_ESSENTIAL_TOOLS,
  resetGoogleToolListRejected,
  toolsForGoogle,
} from "@/app/misc/providerCall";
import { buildGMStagePrompt } from "@/app/misc/ai_staged";
import { getDesignerToolsForAPI } from "@/app/misc/designer_tools";
import type { StoryData } from "@/app/misc/structs";

const tool = (name: string) => ({
  type: "function" as const,
  function: { name, description: "d", parameters: { type: "object", properties: { a: { type: "string" } } } },
});
const TOOLS = [tool("formula_roll"), tool("advance_plan"), tool("create_goal")];
const OK = {
  choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
};

/** Answers each request with the next status; returns the tool names each one sent. */
function stub(answers: { status: number; text?: string }[]) {
  const sent: string[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push((body.tools ?? []).map((t: { function: { name: string } }) => t.function.name));
      const a = answers[Math.min(sent.length - 1, answers.length - 1)];
      return new Response(a.status === 200 ? JSON.stringify(OK) : (a.text ?? "bad schema"), {
        status: a.status,
      });
    }),
  );
  return sent;
}
const call = (tools: unknown[]) =>
  generateNonStreaming({
    messages: [{ role: "user", content: "go" }],
    tools,
    model: "Google Gemini 2.5 Flash",
    googleKey: "k",
    reasoningEffort: "none",
  } as Parameters<typeof generateNonStreaming>[0]);

beforeEach(() => resetGoogleToolListRejected());
afterEach(() => vi.unstubAllGlobals());

describe("the tools Gemini is sent", () => {
  it("are all of the GM's and all of the Designer's, under Google's limit of 128", () => {
    const story = { story_name: "T", premise: "", player_name: "P", scene: { parts: [] }, lore: [], memory: [], npcs: [] };
    const gm = buildGMStagePrompt({ storyData: story as unknown as StoryData, userChoice: "go" }).tools;
    for (const tools of [gm, getDesignerToolsForAPI()]) {
      expect(toolsForGoogle(tools as unknown[])).toHaveLength(tools.length);
      expect(tools.length).toBeLessThanOrEqual(128);
    }
  });

  it("go out whole in one request when Gemini accepts them", async () => {
    const sent = stub([{ status: 200 }]);
    await call(TOOLS);
    expect(sent).toEqual([["formula_roll", "advance_plan", "create_goal"]]);
  });

  it("are cut to the essential ones after a 400, and stay cut for the session", async () => {
    const sent = stub([{ status: 400 }, { status: 200 }]);
    expect(await call(TOOLS)).toMatchObject({ content: "hi" });
    await call(TOOLS);
    expect(sent.slice(1)).toEqual([["formula_roll"], ["formula_roll"]]);
    expect(GOOGLE_ESSENTIAL_TOOLS.has("formula_roll")).toBe(true);
  });

  it("are whole again next time when the short list was refused too", async () => {
    const sent = stub([{ status: 400 }]);
    await call(TOOLS);
    await call(TOOLS);
    expect(sent.map((s) => s.length)).toEqual([3, 1, 3, 1]);
  });

  it("are not retried for a bad key, or when none is essential (the Designer's)", async () => {
    let sent = stub([{ status: 400, text: "API key not valid" }]);
    await call(TOOLS);
    expect(sent).toHaveLength(1);
    sent = stub([{ status: 400 }]);
    await call([tool("write_note"), tool("set_premise")]);
    expect(sent).toHaveLength(1);
  });
});
