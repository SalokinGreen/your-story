/** An answer to the GM's question counts as that player being heard. */
import { describe, expect, it } from "vitest";
import { executeGMTools } from "@/app/misc/gmExecutor";
import { selectDirectorMove } from "@/app/misc/mythic";
import type { StoryData } from "@/app/misc/structs";

function story(overrides: Partial<StoryData> = {}): StoryData {
  return {
    story_name: "T",
    player_name: "",
    premise: "",
    scene: { parts: [] },
    lore: [],
    memory: [],
    npcs: [],
    multiplayer: {
      enabled: true,
      couchPlayers: [
        { id: "p1", name: "Alex", color: "#22c55e" },
        { id: "p2", name: "Sam", color: "#3b82f6" },
      ],
      couchPlayerFocus: { p1: 0, p2: 4 },
    },
    ...overrides,
  } as StoryData;
}

async function ask(
  storyData: StoryData,
  target: string | undefined,
  item: { customText?: string; skipped?: boolean; delegated?: boolean },
) {
  const out = await executeGMTools(
    [
      {
        id: "q",
        function: {
          name: "ask_question",
          arguments: JSON.stringify({
            questions: [{ question: "What do you do?", target_player_name: target }],
          }),
        },
      },
    ],
    storyData,
    { requestPlayerAnswer: async () => ({ answers: [{ skipped: false, ...item }] }) },
  );
  return out.modifiedStoryData;
}

describe("answers and the spotlight", () => {
  it("puts the player who answered back to 0, and no one else", async () => {
    const before = story({
      multiplayer: { ...story().multiplayer!, couchPlayerFocus: { p1: 2, p2: 4 } },
    });
    expect(selectDirectorMove(before, "Normal")?.targetCouchPlayerId).toBe("p2");
    const after = await ask(before, " sam ", { customText: "I attack the guard" });
    expect(after.multiplayer?.couchPlayerFocus).toEqual({ p1: 2, p2: 0 });
    expect(after.multiplayer?.playerStyleCounts?.p2.action).toBe(1);
    expect(selectDirectorMove(after, "Normal")?.move).not.toBe("spotlight_couch_player");
  });

  it.each([
    ["a skipped question", "Sam", { skipped: true }],
    ["a question handed to the GM", "Sam", { delegated: true }],
    ["a question naming nobody", undefined, { customText: "We wait" }],
    ["a name no seat has", "Marta", { customText: "We wait" }],
  ])("ignores %s", async (_label, target, item) => {
    const after = await ask(story(), target, item);
    expect(after.multiplayer?.couchPlayerFocus).toEqual({ p1: 0, p2: 4 });
  });

  it("counts a setup answer as heard, but not towards a play style", async () => {
    const after = await ask(story({ sessionZeroActive: true }), "Sam", {
      customText: "I attack first",
    });
    expect(after.multiplayer?.couchPlayerFocus?.p2).toBe(0);
    expect(after.multiplayer?.playerStyleCounts?.p2).toBeUndefined();
  });

  it("leaves a story with one player alone", async () => {
    const solo = story({
      multiplayer: {
        enabled: false,
        couchPlayers: [{ id: "p1", name: "Alex", color: "#22c55e" }],
      },
    });
    const after = await ask(solo, "Alex", { customText: "I attack" });
    expect(after.multiplayer).toEqual(solo.multiplayer);
  });
});
