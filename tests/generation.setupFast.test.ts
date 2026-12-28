/**
 * Faster setup inside generateStoryTurn's loop
 * (docs/session-zero-fast-design.md 3.5-3.6): question rounds think less,
 * rounds that make progress don't count against the round limit, and the
 * answered forms are reported as they arrive.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateStoryTurn, type GenerationCallbacks, type GenerationOptions } from "@/app/misc/generation";
import { logger } from "@/app/misc/logger";
import type { StoryData, StoryLore } from "@/app/misc/structs";
import { createMockGMFetch, type ScriptedGMRound } from "./helpers/mockGMFetch";

const note = (title: string, type: StoryLore["type"], content: string) =>
  ({ title, content, type, relatedCharacters: [], relatedLocations: [], secrtet: false, keys: [] }) as StoryLore;
const SHEET = note("Character: Mara", "character_sheet", "Mara, a courier.");
const PLAN = note("Campaign Plan", "gm_plan", "# Plan\n## Current beat - Opening Image");

function story(overrides: Partial<StoryData> = {}): StoryData {
  return {
    story_name: "New Story",
    premise: "",
    player_name: "Mara",
    intro: "",
    scene: { parts: [] },
    lore: [],
    memory: [],
    npcs: [],
    sessionZeroActive: true,
    setup: { mode: "quick" },
    ...overrides,
  } as unknown as StoryData;
}

const options: GenerationOptions = {
  storyModel: "test-model",
  toolsModel: "test-model",
  choicesModel: "test-model",
  enableTools: true,
  skipChoices: true,
};

const ask = (...steps: string[]) => ({
  name: "ask_question",
  arguments: {
    questions: steps.map((step) => ({
      question: `About ${step}?`,
      intro: "Why.",
      options: [{ label: "A" }, { label: "B" }],
      setup_step: step,
    })),
  },
});
const sheetNote = {
  name: "create_note",
  arguments: { title: "Character: Mara", type: "character_sheet", content: "Mara." },
};
const readNote = { name: "read_notes", arguments: { titles: ["Nothing"] } };

const callbacks: GenerationCallbacks = {
  onAskQuestion: async (r) => ({ answers: r.questions.map(() => ({ selectedLabel: "A", skipped: false })) }),
};

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

async function turn(
  s: StoryData,
  rounds: ScriptedGMRound[],
  extra: Partial<GenerationOptions> = {},
  cb: GenerationCallbacks = callbacks,
) {
  const mock = createMockGMFetch(rounds);
  global.fetch = mock.fetchMock as unknown as typeof fetch;
  const result = await generateStoryTurn(s, "go", { ...options, ...extra }, cb);
  const efforts = mock.gmStageCalls().map((c) => (c.body as { reasoningEffort?: string }).reasoningEffort);
  return { result, efforts, rounds: mock.gmStageCalls().length };
}

describe("lighter thinking for questions", () => {
  it("is light while asking, full while writing and confirming", async () => {
    const s = story({ lore: [PLAN] });
    const { efforts } = await turn(s, [
      { toolCalls: [ask("setting", "tone", "tone_safety")] }, // interview
      { toolCalls: [sheetNote] }, // character
      { content: "Ready when you are.", toolCalls: [ask("setting")] }, // confirm: the campaign may still be growing
      { content: "Ready?" },
    ]);
    expect(efforts[0]).toBe("low");
    expect(efforts[1]).not.toBe("low");
    expect(efforts[2]).not.toBe("low");
  });

  it("keeps full effort on a turn that opens on confirm", async () => {
    const s = story({
      lore: [SHEET, PLAN],
      setup: { mode: "quick", covered: { table: ["setting", "tone", "tone_safety"], players: {} } },
    });
    const { efforts } = await turn(s, [{ toolCalls: [ask("setting")] }, { content: "What next?" }]);
    expect(efforts.every((e) => e !== "low")).toBe(true);
  });

  it("goes back to full effort after the gate rejects a round", async () => {
    const { efforts } = await turn(story(), [
      { content: "Where is it set?" }, // rejected: prose, no progress
      { toolCalls: [ask("setting")] },
      { content: "And the tone?" },
    ]);
    expect(efforts[0]).toBe("low");
    expect(efforts.slice(1).every((e) => e !== "low")).toBe(true);
  });
});

describe("the round limit", () => {
  it("does not count rounds that made progress", async () => {
    const { rounds, result } = await turn(
      story(),
      [{ toolCalls: [ask("setting")] }, { toolCalls: [ask("tone")] }, { toolCalls: [sheetNote] }, { content: "Done for now." }],
      { maxToolLoops: 2 },
    );
    expect(rounds).toBe(4);
    expect(result.content).toBe("Done for now.");
  });

  it("still stops rounds without progress at the player's limit", async () => {
    const { rounds } = await turn(
      story(),
      [{ toolCalls: [readNote] }, { toolCalls: [readNote] }],
      { maxToolLoops: 2 },
    );
    expect(rounds).toBe(2);
  });

  it("a refused call adds nothing", async () => {
    const { rounds } = await turn(
      story({ setup: { mode: "full" } }),
      [{ toolCalls: [ask("setting")] }, { toolCalls: [ask("setting")] }, { content: "Ok." }],
      { maxToolLoops: 2 },
    );
    // Round 1 is refused (the form holds tone too); round 2 is let through and
    // answered, which buys the third.
    expect(rounds).toBe(3);
  });
});

describe("what the page hears", () => {
  it("reports the answers and logs each round's timing", async () => {
    const log = vi.spyOn(logger, "action");
    const onSetupAnswered = vi.fn();
    await turn(story(), [{ toolCalls: [ask("setting")] }, { content: "Next?" }], {}, { ...callbacks, onSetupAnswered });
    expect(onSetupAnswered).toHaveBeenCalledTimes(1);
    expect(onSetupAnswered.mock.calls[0][0].answers).toEqual([
      { step: "setting", items: [{ question: expect.any(String), answer: "A" }] },
    ]);
    const timings = log.mock.calls.filter((c) => c[0] === "Setup round timing");
    expect(timings).toHaveLength(2);
    expect(timings[0][1]).toMatchObject({ round: 1, effort: "low" });
  });
});
