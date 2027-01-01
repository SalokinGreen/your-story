/**
 * Hidden people, the facts in play and the question reach the GM alone: never
 * the narrator, the judges, the player's tool log or an online guest.
 */
import { describe, expect, it } from "vitest";
import { buildNarrationContext } from "@/app/misc/campaign/narrationContext";
import { collectTurnFacts, snapshotJudgeView } from "@/app/misc/judges/facts";
import { toolResultBlock } from "@/app/misc/turnTimeline";
import { withGuestScene } from "@/app/misc/scene/guestView";
import { buildGMStagePrompt } from "@/app/misc/ai_staged";
import type { NPC, StoryData } from "@/app/misc/structs";
import { run, story } from "./helpers/campaignFixtures";

const npc = (id: string, name: string): NPC => ({
  id,
  name,
  description: `${name} works here.`,
  role: "",
  status: "alive",
  relationship: "",
  attitude: "neutral",
  createdAt: 1,
});

const SECRETS = ["Zebulon", "quartz-lamp", "will-she-betray"];

async function turn() {
  const s = story({
    sessionZeroActive: false,
    npcs: [npc("n1", "Marta"), npc("n2", "Zebulon Crane")],
  });
  return run(s, [
    {
      name: "increment_scene",
      args: {
        place: "Salt Quay",
        until: "evening",
        present: ["Marta"],
        hidden: ["Zebulon Crane"],
        in_play: ["the quartz-lamp is out"],
        question: "will-she-betray them?",
      },
    },
  ]);
}

const clean = (text: string) => {
  for (const secret of SECRETS) expect(text).not.toContain(secret);
};

describe("what stays behind the screen", () => {
  it("is in the GM's tool message only", async () => {
    const out = await turn();
    const r = out.results[0];
    for (const secret of SECRETS) expect(r.gmOnlyContext).toContain(secret);
    clean(r.contextForStory);
    clean(out.storyContext);
    clean(JSON.stringify(r.result));
    clean(JSON.stringify(toolResultBlock(r)));
    expect(out.modifiedStoryData.npcs![1].lastSeen).toBeUndefined();
  });

  it("is in the GM's live block, and the narrator sees only the public scene", async () => {
    const after = (await turn()).modifiedStoryData;
    const gm = JSON.stringify(buildGMStagePrompt({ storyData: after, userChoice: "I wait" }).messages);
    for (const secret of SECRETS) expect(gm).toContain(secret);
    const narrator = JSON.stringify(buildNarrationContext({ playerLine: "I wait", results: [] }, after));
    clean(narrator);
    expect(narrator).toContain("# The scene");
    expect(narrator).toContain("Salt Quay");
    expect(narrator).toContain("Marta works here.");
  });

  it("puts a hidden person back in the roster once the GM's prose names them", async () => {
    const after = (await turn()).modifiedStoryData;
    const narrator = JSON.stringify(
      buildNarrationContext({ playerLine: "", results: [], gmProse: "Zebulon Crane steps out." }, after),
    );
    expect(narrator).toContain("Zebulon Crane works here.");
  });

  it("never becomes a judge's fact", async () => {
    const after = (await turn()).modifiedStoryData;
    const facts = collectTurnFacts(snapshotJudgeView(after), after, []);
    clean(JSON.stringify(facts));
    expect(facts.find((f) => f.source.ref === "scene")).toMatchObject({
      topic: "location",
      names: ["Salt Quay", "Marta"],
    });
  });

  it("is not in a guest's record", async () => {
    const after = (await turn()).modifiedStoryData;
    const guest = withGuestScene(after);
    clean(JSON.stringify(guest.sceneState));
    expect(guest.sceneState).toMatchObject({
      place: "Salt Quay",
      time: { day: 1, part: "evening" },
      present: [{ label: "Marta" }],
      hidden: [],
      inPlay: [],
    });
    expect(after.sceneState!.hidden).toHaveLength(1);
    expect(withGuestScene(story() as StoryData)).not.toHaveProperty("sceneState");
  });

  it("gives a guest nothing of what people remember, record or not", () => {
    const npcMemory = {
      n1: { memories: [{ text: "MEMORY_MARK", about: "solo", importance: 7 }], views: { solo: "VIEW_MARK" } },
    };
    const withRecord = story({
      npcMemory,
      sceneState: { present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 1 },
    });
    for (const s of [story({ npcMemory }), withRecord]) {
      expect(JSON.stringify(withGuestScene(s))).not.toMatch(/MEMORY_MARK|VIEW_MARK/);
      expect(s.npcMemory).toBe(npcMemory);
    }
  });
});
