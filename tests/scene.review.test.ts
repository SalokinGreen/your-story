/** Engine-review faults in the scene record and calendar (living world W1). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applySceneArgs } from "@/app/misc/scene/state";
import { applyTime, newTurnTime, type SceneTime, type TimeRequest, type TurnTime } from "@/app/misc/scene/time";
import { formatCampaignBrief } from "@/app/misc/campaign/brief";
import { summarizeOldNarrative } from "@/app/misc/storyCompaction";
import { repairInterruptedStory } from "@/app/misc/interruptedTurn";
import { executeGMTools } from "@/app/misc/gmExecutor";
import { executeTools } from "@/app/misc/toolExecutor";
import { collectTurnFacts } from "@/app/misc/judges/facts";
import { currentSetupHashes } from "@/app/misc/campaignPlan";
import type { NPC, StoryData } from "@/app/misc/structs";
import { record, run, story, stubUuids } from "./helpers/campaignFixtures";
import { QUICK_COVERED } from "./helpers/setupCovered";

vi.mock("@/app/misc/compaction", async (load) => ({
  ...(await load<typeof import("@/app/misc/compaction")>()),
  planManualCompaction: () => ({ cutoffIndex: 4, textToSummarize: "x", proseToSummarize: "x" }),
  runCompactionPlan: async () => ({ ran: true, summary: "Summary." }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  stubUuids();
});

const npc = (id: string, name: string, extra: Partial<NPC> = {}): NPC => ({
  id,
  name,
  description: "",
  role: "",
  status: "alive",
  relationship: "",
  attitude: "neutral",
  createdAt: 1,
  ...extra,
});

const quay = () =>
  story({
    npcs: [npc("m", "Marta"), npc("p", "Tomas Pell"), npc("g", "Gerrit", { status: "dead" })],
  });

function present(entries: string[]) {
  const s = quay();
  const out = applySceneArgs(s, { present: entries });
  return { present: s.sceneState!.present, notes: out.notes };
}

describe("names", () => {
  it("keeps a possessive as a label, not the person named", () => {
    for (const entry of ["Marta's sister", "Pell's driver", "Gerrit's widow"]) {
      expect(present([entry]).present).toEqual([{ label: entry }]);
    }
  });

  it("accepts ordinary title-cased groups", () => {
    const groups = [
      "Goblins", "Two Guards", "Town Guards", "Villagers", "Wolves", "The Crowd", "Three Men",
      "Bouncer", "Cult Leader", "Two Harkers", "The Harkers",
    ];
    for (const entry of groups) expect(present([entry]).present).toEqual([{ label: entry }]);
  });

  it("drops entries that mean nobody, and still refuses an invented name", () => {
    expect(present(["none", "Nobody", "no one", "n/a", "empty."])).toEqual({ present: [], notes: [] });
    for (const entry of ["Voss", "Voss the smuggler", "The smuggler Hodges"]) expect(present([entry]).present).toEqual([]);
  });

  it("accepts a name the player said this turn, and ignores a note made this turn", async () => {
    const s = quay();
    const said = await executeGMTools(
      [{ id: "a", function: { name: "increment_scene", arguments: '{"present":["Voss"]}' } }],
      s,
      {},
      {},
      { nameTurn: { playerTextThisTurn: ["I call for Voss"] } },
    );
    expect(said.modifiedStoryData.sceneState!.present).toEqual([{ label: "Voss" }]);

    const noted = await executeGMTools(
      [
        { id: "b", function: { name: "create_note", arguments: '{"title":"Extra","content":"Voss waits."}' } },
        { id: "c", function: { name: "increment_scene", arguments: '{"present":["Voss"]}' } },
      ],
      quay(),
    );
    expect(noted.results[0].success).toBe(true);
    expect(noted.modifiedStoryData.sceneState!.present).toEqual([]);
  });
});

describe("rests in one turn", () => {
  const d3 = (part: SceneTime["part"]): SceneTime => ({ day: 3, part });
  function play(from: SceneTime, calls: ["scene" | "rest", TimeRequest, string[]?][]) {
    let now = from;
    let turn: TurnTime = newTurnTime();
    for (const [source, req, heroes] of calls) {
      const moved = applyTime(now, req, source, turn, heroes)!;
      now = moved.time;
      turn = moved.turn;
    }
    return now;
  }

  it.each([
    ["Gloamreach", { days: 21 }, { day: 24, part: "evening" }, { day: 45, part: "evening" }],
    ["Emberhold", { days: 1 }, { day: 4, part: "evening" }, { day: 5, part: "evening" }],
    ["Aurelane", { parts: 1 }, { day: 3, part: "night" }, { day: 3, part: "small hours" }],
  ] as const)("counts parallel %s rests once, and a hero's second one again", (_r, req, once, twice) => {
    const each: ["rest", TimeRequest, string[]][] = ["a", "b", "c"].map((h) => ["rest", req, [h]]);
    expect(play(d3("evening"), each)).toEqual(once);
    expect(play(d3("evening"), [...each, ["rest", req, ["a"]]])).toEqual(twice);
    expect(play(d3("evening"), [["rest", req, ["a", "b"]], ["rest", req, ["a", "b"]]])).toEqual(twice);
  });

  it("does it through take_rest, one call per hero and then the party", async () => {
    const s = story({
      sceneState: { time: d3("evening"), present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 0 },
      lore: [],
      systemState: {
        systemId: "fantastic-realms",
        sessionCount: 0,
        dedupKeys: [],
        fantasticRealms: { heroes: { nik: { feats: [], rewards: [] }, bryn: { feats: [], rewards: [] } } },
      },
    });
    const rest = (heroes?: string[]) => ({ name: "take_rest", args: { realm: "gloamreach", ...(heroes ? { heroes } : {}) } });
    const out = await run(s, [rest(["nik"]), rest(["bryn"])]);
    expect(out.modifiedStoryData.sceneState!.time).toEqual({ day: 24, part: "evening" });
    const again = await run(s, [rest(), rest()]);
    expect(again.modifiedStoryData.sceneState!.time).toEqual({ day: 45, part: "evening" });
  });

  const end: TimeRequest = { until: "dawn", onlyFrom: ["evening", "night", "small hours"] };

  it("is not lost after a scene change", () => {
    expect(play(d3("afternoon"), [["scene", { until: "night" }], ["rest", end]])).toEqual({ day: 4, part: "dawn" });
    expect(play(d3("evening"), [["scene", { days: 1 }], ["rest", end]])).toEqual({ day: 5, part: "dawn" });
    expect(play(d3("afternoon"), [["scene", { days: 1 }], ["rest", { until: "morning" }, ["a"]]])).toEqual({ day: 5, part: "morning" });
  });
});

describe("the brief's people", () => {
  it("does not bring back someone who left, once the record says who is here", () => {
    const s = story({
      npcs: [npc("m", "Marta", { lastSeen: "Salt Quay (day 3, evening)" }), npc("p", "Pell")],
      campaign: record({
        locations: [{ id: "l", name: "Salt Quay", features: [], npcIds: ["p"] }],
        people: [
          { npcId: "m", want: "her ferry back" },
          { npcId: "p", want: "a quiet night" },
        ] as NonNullable<StoryData["campaign"]>["people"],
      }),
      scene: { parts: [{ content: "You are back at the Salt Quay.", user: false }] } as StoryData["scene"],
    });
    const before = formatCampaignBrief(s);
    expect(before).toContain("her ferry back");
    expect(before).toContain("a quiet night");
    s.sceneState = { place: "Salt Quay", present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 1 };
    const after = formatCampaignBrief(s);
    expect(after).not.toContain("her ferry back");
    expect(after).not.toContain("a quiet night");
  });
});

const parts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ content: `${i}`, user: i % 2 === 0 })) as StoryData["scene"]["parts"];
const recordAt = (startedAtPart: number, timeMovedAtPart?: number) => ({
  present: [],
  hidden: [],
  inPlay: [],
  startedAtPart,
  ...(timeMovedAtPart === undefined ? {} : { timeMovedAtPart }),
  rev: 1,
});

describe("cut parts", () => {
  it("shifts the record's part counts when old narrative is folded away", async () => {
    const s = story({ scene: { parts: parts(8) }, sceneState: recordAt(6, 2) });
    const out = await summarizeOldNarrative(s, {} as never);
    expect(out.ran).toBe(true);
    expect(s.sceneState).toMatchObject({ startedAtPart: 2, timeMovedAtPart: 0 });
  });

  it("clamps them when an interrupted turn is cut away", () => {
    const s = story({ scene: { parts: parts(8) }, sceneState: recordAt(8, 7) });
    repairInterruptedStory(s, { storyId: "s", turnId: "t", mode: "new", text: "x", partsBefore: 4, startedAt: 0 });
    expect(s.sceneState).toMatchObject({ startedAtPart: 4, timeMovedAtPart: 4 });
  });
});

describe("start_game and the calendar", () => {
  it("counts a shipped scene's turns from the start of play", async () => {
    const s = story({
      story_name: "New Story",
      sessionZeroActive: true,
      scene: { parts: parts(6) },
      sceneState: { ...recordAt(0), place: "The quay" },
      lore: [
        { title: "Character: Hero", content: "Hero.", type: "character_sheet" },
        { title: "Campaign Plan", content: "# Plan\nOpening", type: "gm_plan" },
      ] as StoryData["lore"],
      setup: { mode: "quick", conceptDone: true, covered: QUICK_COVERED },
    });
    s.setup!.approval = currentSetupHashes(s);
    const out = await run(s, [{ name: "start_game", args: { story_name: "Go" } }]);
    expect(out.results[0].success).toBe(true);
    expect(out.modifiedStoryData.sceneState).toMatchObject({ startedAtPart: 6, place: "The quay" });
  });

  it("tells the GM which day a new calendar starts on", async () => {
    const out = await run(story(), [{ name: "increment_scene", args: { until: "night" } }]);
    expect(out.results[0].gmOnlyContext).toContain("The calendar starts at Day 1.");
    const next = await run(out.modifiedStoryData, [{ name: "increment_scene", args: { days: 1 } }]);
    expect(next.results[0].gmOnlyContext ?? "").not.toContain("calendar starts");
  });
});

describe("what is echoed and what is said", () => {
  it("never echoes increment_scene's unreadable arguments", () => {
    const out = executeTools(
      [{ id: "x", type: "function", function: { name: "increment_scene", arguments: '{"hidden":["Zebulon' } }],
      story(),
    );
    expect(out.responses[0].success).toBe(false);
    expect(out.responses[0].message).not.toContain("Zebulon");
  });

  it("words the scene fact as the end of the turn", () => {
    const s = story({ sceneState: { ...recordAt(0), place: "Salt Quay" } });
    const fact = collectTurnFacts(s, s, []).find((f) => f.source.ref === "scene")!;
    expect(fact.text).toBe("At the end of this turn the scene is: Salt Quay");
  });
});
