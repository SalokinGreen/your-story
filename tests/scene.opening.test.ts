/**
 * Living world W5: while nothing has been played in the recorded scene (session
 * zero and the turn that starts the game) a time request states the clock; from
 * the next turn it passes time again.
 */
import { afterEach, describe, expect, it } from "vitest";
import { currentSetupHashes } from "@/app/misc/campaignPlan";
import { generateStoryTurn, type GenerationOptions } from "@/app/misc/generation";
import { executeGMTools, type GMInteractionHandlers } from "@/app/misc/gmExecutor";
import { buildAdventureWelcome } from "@/app/misc/presets";
import { closeOpening } from "@/app/misc/scene/state";
import { newTurnTime, setClock } from "@/app/misc/scene/time";
import type { StoryData } from "@/app/misc/structs";
import { BLOOD_AND_BONE } from "@/app/misc/systems/blood-and-bone";
import { createMockGMFetch } from "./helpers/mockGMFetch";

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const hollowHour = () =>
  structuredClone(
    BLOOD_AND_BONE.starters.find((s) => s.id.endsWith("hollow-hour"))!.adventure.storyTemplate!,
  ) as unknown as StoryData;

/** The Hollow Hour welcomed, with a sheet and the player's OK, still in session zero. */
function ready(overrides: Partial<StoryData> = {}): StoryData {
  const story = { ...hollowHour(), threads: [], ...overrides } as StoryData;
  story.lore.push({
    title: "Character: Ash",
    type: "character_sheet",
    content: "Name: Ash. A courier with a long memory.",
    relatedCharacters: [],
    relatedLocations: [],
    secrtet: false,
    keys: [],
    on: true,
  });
  story.scene = {
    parts: [
      { content: buildAdventureWelcome(story, { id: "custom", name: "Custom" }), imageUrl: "", user: false, role: "assistant" },
      { content: ">Yes, begin.", imageUrl: "", user: true, role: "user" },
    ],
  } as StoryData["scene"];
  story.sessionZeroActive = true;
  story.setup = { mode: "quick", conceptDone: true, covered: { table: ["setting", "tone", "tone_safety"], players: {} } };
  story.setup.approval = currentSetupHashes(story);
  return story;
}

let n = 0;
const call = (name: string, args: Record<string, unknown>) => ({
  id: `o${++n}`,
  function: { name, arguments: JSON.stringify(args) },
});
const START = () => call("start_game", { story_name: "Night" });
const time = (story: StoryData) => story.sceneState!.time;
const dayCounts = (story: StoryData) => story.campaign!.clocks.map((c) => c.dayCount ?? 0);

/** The next turn, as generation opens it: the last reply and a new line, then the calls. */
async function nextTurn(story: StoryData, calls: ReturnType<typeof call>[]) {
  story.scene.parts.push(
    { content: "The café.", imageUrl: "", user: false, role: "assistant" },
    { content: ">We wait.", imageUrl: "", user: true, role: "user" },
  );
  closeOpening(story);
  return executeGMTools(calls, story);
}

describe("setClock", () => {
  const now = { day: 1, part: "night" } as const;
  it("takes what is said as the clock and keeps the rest", () => {
    expect(setClock(now, { until: "morning" })).toEqual({ day: 1, part: "morning" });
    expect(setClock(now, { days: 1, until: "afternoon" })).toEqual({ day: 1, part: "afternoon" });
    expect(setClock(now, { days: 3 })).toEqual({ day: 3, part: "night" });
    expect(setClock(now, { days: 0 })).toEqual(now);
  });
});

describe("correcting the opening's time", () => {
  it.each([
    [{ until: "morning" }, "morning"],
    [{ days: 1, until: "afternoon" }, "afternoon"],
  ])("start turn, %o: still Day 1, no day passes and the world does not move", async (args, part) => {
    const out = await executeGMTools(
      [START(), call("increment_scene", { same_scene: true, ...args })],
      ready(),
    );
    const story = out.modifiedStoryData;
    expect(time(story)).toEqual({ day: 1, part });
    expect(story.sceneState!.timeMovedAtPart).toBeUndefined();
    expect(story.worldState?.signs ?? []).toEqual([]);
    expect(out.turnTime?.daysCrossed ?? 0).toBe(0);
    expect(out.results[1].contextForStory).toContain(`[Time: Day 1, ${part}]`);
  });

  it("holds over several calls, a new scene and a rest in the start turn, across rounds", async () => {
    const first = await executeGMTools(
      [START(), call("increment_scene", { until: "evening", place: "The back table" })],
      ready(),
    );
    const second = await executeGMTools(
      [
        call("increment_scene", { same_scene: true, until: "morning" }),
        call("take_rest", { who: ["Ash"] }),
        call("end_session", {}),
        call("increment_scene", { days: 1 }),
      ],
      first.modifiedStoryData,
      {},
      {},
      { turnTime: first.turnTime ?? newTurnTime() },
    );
    expect(time(second.modifiedStoryData)).toEqual({ day: 1, part: "morning" });
    expect(second.modifiedStoryData.worldState?.signs ?? []).toEqual([]);
    expect(dayCounts(second.modifiedStoryData)).toEqual(dayCounts(first.modifiedStoryData));
  });

  it("works through the setup card too, for a table of two", async () => {
    const story = ready({
      multiplayer: {
        enabled: true,
        couchPlayers: [
          { id: "p1", name: "Ash", color: "#fff" },
          { id: "p2", name: "Bo", color: "#000" },
        ],
      },
    });
    story.lore.push({ ...story.lore[story.lore.length - 1], title: "Character: Bo", content: "Name: Bo. A porter." });
    story.scene.parts.push({ content: ">Bo: Ready.", imageUrl: "", user: true, role: "user" });
    const handlers: GMInteractionHandlers = { requestSetupConfirmation: async () => ({ approved: true }) };
    const out = await executeGMTools(
      [
        call("confirm_setup", { character_summary: "Ash and Bo", campaign_hook: "The envelope" }),
        call("increment_scene", { same_scene: true, until: "morning" }),
      ],
      story,
      {},
      handlers,
    );
    expect(out.results[0].success, out.results[0].contextForStory).toBe(true);
    expect(time(out.modifiedStoryData)).toEqual({ day: 1, part: "morning" });
    // The opening-scene line is the GM's alone.
    expect(out.results[0].gmOnlyContext).toContain("The opening scene is recorded");
    expect(out.results[0].gmOnlyContext).toContain("Here: the café owner");
    expect(out.results[0].contextForStory).not.toContain("The opening scene is recorded");
    expect(JSON.stringify(out.results[0].result)).not.toContain("opening scene is recorded");
    expect(JSON.stringify(out.results[0].result)).not.toContain("café owner");
  });

  it("passes time from the next turn: we wait until morning", async () => {
    const start = await executeGMTools([START()], ready());
    const out = await nextTurn(start.modifiedStoryData, [call("increment_scene", { until: "morning" })]);
    expect(time(out.modifiedStoryData)).toEqual({ day: 2, part: "morning" });
    expect(out.modifiedStoryData.sceneState!.openingTurn).toBeUndefined();
  });

  it("sets the clock in session zero, before the game starts", async () => {
    const story = ready();
    const early = await executeGMTools([call("increment_scene", { same_scene: true, until: "morning" })], story);
    expect(time(early.modifiedStoryData)).toEqual({ day: 1, part: "morning" });
  });

  it("leaves a story with no opening scene as it was", async () => {
    const out = await executeGMTools(
      [
        START(),
        call("increment_scene", { same_scene: true, until: "night", place: "The yard" }),
        call("increment_scene", { same_scene: true, until: "morning" }),
      ],
      ready({ sceneState: undefined }),
    );
    expect(out.modifiedStoryData.sceneState!.openingTurn).toBeUndefined();
    expect(time(out.modifiedStoryData)).toEqual({ day: 2, part: "morning" });
  });
});

describe("generation closes the opening", () => {
  const options: GenerationOptions = {
    storyModel: "test-model",
    toolsModel: "test-model",
    choicesModel: "test-model",
    enableTools: true,
    skipChoices: true,
  };

  it("a turn after the start passes time", async () => {
    const start = await executeGMTools([START()], ready());
    const story = start.modifiedStoryData;
    story.scene.parts.push({ content: "The café.", imageUrl: "", user: false, role: "assistant" });
    const { fetchMock } = createMockGMFetch([
      { toolCalls: [{ name: "increment_scene", arguments: { until: "morning" } }] },
      { content: "Grey light comes up over the station, and the café owner turns the sign." },
    ]);
    global.fetch = fetchMock as unknown as typeof fetch;
    const result = await generateStoryTurn(story, "We wait until morning.", options, {});
    expect(result.success).toBe(true);
    expect(time(story)).toEqual({ day: 2, part: "morning" });
  });
});
