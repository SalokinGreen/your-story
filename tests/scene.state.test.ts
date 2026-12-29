/** Writing the scene record: names, labels, the dead, secrets, last seen, bad arguments. */
import { describe, expect, it } from "vitest";
import {
  applySceneArgs,
  formatScene,
  publicScene,
  restartScene,
  sceneTimeRequest,
  type SceneArgs,
} from "@/app/misc/scene/state";
import { buildCondensedStorySeed } from "@/app/misc/storyCompaction";
import { adventureToDraft, draftToAdventure } from "@/app/misc/designer_executor";
import type { NPC, StoryData } from "@/app/misc/structs";
import { record, run, story } from "./helpers/campaignFixtures";
import { formatCampaignBrief } from "@/app/misc/campaign/brief";

function npc(name: string, extra: Partial<NPC> = {}): NPC {
  return {
    id: `npc_${name.split(" ")[0].toLowerCase()}`,
    name,
    description: "",
    role: "",
    status: "alive",
    relationship: "",
    attitude: "neutral",
    createdAt: 1,
    ...extra,
  };
}

function quay(extra: Partial<StoryData> = {}): StoryData {
  return story({
    player_name: "Nik",
    npcs: [npc("Marta the ferrywoman"), npc("Tomas Pell"), npc("Old Gerrit", { status: "dead" })],
    campaign: record({
      locations: [{ id: "loc_q", name: "The Salt Quay", features: [], npcIds: [] }],
      secrets: [{ id: "sec_a", title: "The drowned bell", truth: "x", keyPhrases: ["smugglers' tunnel"], revealed: false, clues: [] }],
    }),
    ...extra,
  });
}

const apply = (s: StoryData, args: SceneArgs) => applySceneArgs(s, args);

describe("people", () => {
  it("links known NPCs, however they are written, and keeps unnamed people as text", () => {
    const s = quay();
    const out = apply(s, { place: "Salt Quay", present: ["Marta", "Sergeant Pell, watching", "two customs men", "you", "Nik"] });
    expect(s.sceneState!.present).toEqual([{ npcId: "npc_marta" }, { npcId: "npc_tomas" }, { label: "two customs men" }]);
    expect(out.notes).toEqual([]);
    expect(s.sceneState!.locationId).toBe("loc_q");
  });

  it("leaves out one bad entry and keeps the rest", () => {
    const s = quay();
    const out = apply(s, { present: ["Marta", "Voss", "Voss the smuggler", "Gerrit"] });
    expect(s.sceneState!.present).toEqual([{ npcId: "npc_marta" }]);
    expect(out.notes[0]).toContain("Voss (no such NPC; add_npc first)");
    expect(out.notes[0]).toContain("Old Gerrit (is dead)");
  });

  it("is not fooled by a known name beside an invented one", () => {
    const s = quay();
    const out = apply(s, { present: ["Voss, Marta's friend"] });
    expect(s.sceneState!.present).toEqual([]);
    expect(out.notes[0]).toContain("Voss");
  });

  it("puts hidden refusals in the GM's notes only", () => {
    const out = apply(quay(), { hidden: ["Voss", "Gerrit"] });
    expect(out.notes).toEqual([]);
    expect(out.gmNotes.join(" ")).toContain("Voss");
    expect(out.gmNotes.join(" ")).toContain("Gerrit");
  });

  it("moves a revealed person out of hidden, and hidden wins when in both", () => {
    const s = quay();
    apply(s, { hidden: ["Pell"] });
    apply(s, { same_scene: true, present: ["Pell"] });
    expect(s.sceneState!.present).toEqual([{ npcId: "npc_tomas" }]);
    expect(s.sceneState!.hidden).toEqual([]);
    apply(s, { present: ["Pell"], hidden: ["Pell"] });
    expect(s.sceneState!.present).toEqual([]);
    expect(s.sceneState!.hidden).toEqual([{ npcId: "npc_tomas" }]);
  });
});

describe("secrets", () => {
  it("records neither a place nor a label that holds one, and tells only the GM", () => {
    const s = quay();
    apply(s, { place: "Salt Quay" });
    const out = apply(s, { place: "The smugglers' tunnel", present: ["keeper of the drowned bell"] });
    expect(s.sceneState!.place).toBeUndefined();
    expect(s.sceneState!.present).toEqual([]);
    expect(out.notes).toEqual([]);
    expect(out.gmNotes.join(" ")).toContain("unrevealed secret");
  });
  it("keeps the old place on a same-scene correction", () => {
    const s = quay();
    apply(s, { place: "Salt Quay" });
    apply(s, { same_scene: true, place: "smugglers' tunnel" });
    expect(s.sceneState!.place).toBe("Salt Quay");
  });
});

describe("new scene and same scene", () => {
  it("keeps the place, clears the rest, and counts each write", () => {
    const s = quay();
    apply(s, { place: "Salt Quay", present: ["Marta"], in_play: ["fog"], question: "Will she take them?" });
    apply(s, { same_scene: true, in_play: ["fog", "the lamp is out"] });
    expect(s.sceneState).toMatchObject({ question: "Will she take them?", rev: 2 });
    expect(s.sceneState!.present).toHaveLength(1);
    apply(s, {});
    expect(s.sceneState).toMatchObject({ place: "Salt Quay", present: [], inPlay: [], rev: 3 });
    expect(s.sceneState!.question).toBeUndefined();
  });

  it("stamps last seen on the visibly present, with the old place, never on the hidden", () => {
    const s = quay();
    apply(s, { place: "Salt Quay", present: ["Marta"], hidden: ["Pell"] });
    s.sceneState!.time = { day: 3, part: "evening" };
    apply(s, { same_scene: true, question: "?" });
    expect(s.npcs![0].lastSeen).toBeUndefined();
    apply(s, { place: "The ferry" });
    expect(s.npcs![0].lastSeen).toBe("Salt Quay (day 3, evening)");
    expect(s.npcs![1].lastSeen).toBeUndefined();
  });

  it("keeps at most five facts", () => {
    const s = quay();
    const out = apply(s, { in_play: ["1", "2", "3", "4", "5", "6"] });
    expect(s.sceneState!.inPlay).toHaveLength(5);
    expect(out.gmNotes).toHaveLength(1);
  });
});

describe("malformed arguments", () => {
  it("tolerates strings for lists, numbers in quotes and an unknown until", () => {
    const s = quay();
    apply(s, { present: "Marta; two guards", place: 12, in_play: "fog", question: 3, hidden: null });
    expect(s.sceneState!.present).toEqual([{ npcId: "npc_marta" }, { label: "two guards" }]);
    expect(s.sceneState!.place).toBeUndefined();
    expect(s.sceneState!.inPlay).toEqual(["fog"]);
    expect(sceneTimeRequest({ days: "2", until: "Small_Hours" }).request).toEqual({ days: 2, until: "small hours" });
    const bad = sceneTimeRequest({ until: "noon", days: "soon" });
    expect(bad.request).toBeUndefined();
    expect(bad.gmNotes).toHaveLength(2);
  });

  it("never throws out of the tool, and never echoes hidden people back", async () => {
    const out = await run(quay(), [
      { name: "increment_scene", args: { same_scene: "true", present: "Marta", days: "2", until: "noon", hidden: { name: "Pell" } } },
      { name: "increment_scene", args: { hidden: ["Pell"], present: 5 } },
    ]);
    for (const r of out.results) {
      expect(r.success).toBe(true);
      expect(r.contextForStory).not.toContain("Pell");
    }
  });
});

describe("readers", () => {
  it("shows the GM the whole record and the player only the public part", () => {
    const s = quay({ agmtState: { chaosFactor: 5, sceneCount: 7 } as StoryData["agmtState"] });
    apply(s, { place: "Salt Quay", present: ["Marta"], hidden: ["Pell"], in_play: ["fog"], question: "Across tonight?" });
    s.sceneState!.time = { day: 3, part: "evening" };
    s.scene.parts = [{ content: "a", user: true }, { content: "b", user: false }] as StoryData["scene"]["parts"];
    expect(formatScene(s)).toBe(
      [
        "## SCENE 7 (1 turn so far)",
        "Salt Quay · Day 3, evening",
        "Here: Marta the ferrywoman",
        "Hidden from the player: Tomas Pell",
        "In play: fog",
        "Question: Across tonight?",
      ].join("\n"),
    );
    expect(publicScene(s)).toEqual({ place: "Salt Quay", time: "Day 3, evening", present: ["Marta the ferrywoman"] });
    expect(publicScene(quay())).toBeNull();
  });

  it("lists the record's people first in the brief", () => {
    const s = quay();
    s.campaign!.people = [{ npcId: "npc_marta", want: "her ferry back" }] as NonNullable<StoryData["campaign"]>["people"];
    expect(formatCampaignBrief(s)).not.toContain("her ferry back");
    apply(s, { present: ["Marta"] });
    expect(formatCampaignBrief(s)).toContain("her ferry back");
  });

  it("is reported by get_game_state, the GM's part apart", async () => {
    const s = quay();
    apply(s, { place: "Salt Quay", hidden: ["Pell"] });
    const out = await run(s, [{ name: "get_game_state", args: {} }]);
    expect(out.results[0].contextForStory).toContain("Salt Quay");
    expect(out.results[0].contextForStory).not.toContain("Pell");
    expect(out.results[0].gmOnlyContext).toContain("Tomas Pell");
  });
});

describe("travel and reset", () => {
  const shipped = () => {
    const s = quay();
    apply(s, { place: "Salt Quay", present: ["Marta"] });
    return s.sceneState!;
  };

  it("restarts with the template's scene and last-seen, else neither", () => {
    const s = quay();
    apply(s, { present: ["Marta"] });
    s.npcs![0].lastSeen = "the run that is gone";
    const bare = restartScene(s, null);
    expect(bare.sceneState).toBeUndefined();
    expect(bare.npcs[0].lastSeen).toBeUndefined();
    const template = { sceneState: shipped(), npcs: [npc("Marta the ferrywoman", { lastSeen: "The quay" })] };
    const fresh = restartScene(s, template);
    expect(fresh.sceneState).toEqual(template.sceneState);
    expect(fresh.sceneState).not.toBe(template.sceneState);
    expect(fresh.npcs[0].lastSeen).toBe("The quay");
  });

  it("is deep-copied through the Designer's draft", () => {
    const sceneState = shipped();
    const draft = adventureToDraft({ storyTemplate: quay({ sceneState }) });
    expect(draft.sceneState).toEqual(sceneState);
    expect(draft.sceneState).not.toBe(sceneState);
    const adventure = draftToAdventure(draft);
    expect(adventure.storyTemplate!.sceneState).toEqual(sceneState);
    expect(adventure.storyTemplate!.sceneState).not.toBe(draft.sceneState);
  });

  it("is kept by a condensed copy, with its part counts reset", async () => {
    const sceneState = { ...shipped(), startedAtPart: 9, timeMovedAtPart: 9 };
    const seed = await buildCondensedStorySeed(quay({ sceneState }), "Copy", {} as never);
    expect(seed.sceneState).toMatchObject({ place: "Salt Quay", startedAtPart: 0 });
    expect(seed.sceneState!.timeMovedAtPart).toBeUndefined();
    expect(sceneState.startedAtPart).toBe(9);
  });
});
