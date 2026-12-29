/**
 * Keeping the scene record true (living world W2): the Memory Keeper's request
 * and reply, the checks on what it reports, the late patch, and the in-world
 * day on a memory.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyBackgroundLayersDelta,
  isEmptyLayersDelta,
  type BackgroundLayersDelta,
} from "@/app/misc/backgroundPatch";
import { runMemoryAgent } from "@/app/misc/memoryAgent";
import { applyUpkeep, resolveUpkeep, upkeepContext } from "@/app/misc/scene/upkeep";
import { logger } from "@/app/misc/logger";
import { deduplicateMemories, type MemoryEntry, type NPC, type StoryData } from "@/app/misc/structs";
import { record, run, story } from "./helpers/campaignFixtures";
import { publicScene, sceneSecretLines } from "@/app/misc/scene/state";
import { withGuestScene } from "@/app/misc/scene/guestView";

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

const npc = (id: string, name: string, status: NPC["status"] = "alive"): NPC =>
  ({ id, name, status, description: "", role: "", relationship: "", attitude: "neutral", createdAt: 0 }) as NPC;

function quay(): StoryData {
  return story({
    player_name: "Nik",
    npcs: [npc("m", "Marta"), npc("p", "Pell"), npc("d", "Dorn", "dead"), npc("o", "Osk")],
    campaign: record({
      secrets: [{ id: "s", title: "The drowned bell", truth: "x", keyPhrases: ["smugglers' tunnel"], revealed: false, clues: [] }],
    }),
    scene: { parts: [{ id: "part-1", content: "The quay.", user: false, role: "assistant" }] } as StoryData["scene"],
    sceneState: {
      place: "Salt Quay",
      time: { day: 3, part: "evening" },
      present: [{ npcId: "m" }, { label: "two customs men" }],
      hidden: [{ npcId: "p" }, { label: "a watcher" }],
      inPlay: ["the lamp is out"],
      question: "Will she take them?",
      startedAtPart: 0,
      rev: 4,
    },
  });
}

/** Answers every side call with `content` and records the request bodies. */
function keeper(content: string) {
  const bodies: { messages: { role: string; content: string }[]; maxTokens: number }[] = [];
  global.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return { ok: true, json: async () => ({ content }) } as unknown as Response;
  }) as unknown as typeof fetch;
  return bodies;
}

const api = { model: "test-model", token: "tok" };
const memory = { content: "Owes Marta a crown", importance: 6 };

describe("the Keeper's request", () => {
  it("is the plain one without a scene record", async () => {
    const bodies = keeper("[]");
    await runMemoryAgent(story({}), "  Rain falls. ", "I wait", api);
    expect(bodies[0].maxTokens).toBe(300);
    expect(bodies[0].messages[0].content.endsWith(
      'Return an empty array if nothing is worth remembering:\n[{"content": "...", "importance": 7}, ...]',
    )).toBe(true);
    expect(bodies[0].messages[0].content).not.toContain("scene record");
    expect(bodies[0].messages[1].content).toBe(
      `Player's action:\n"""\nI wait\n"""\n\nGM's narration:\n"""\nRain falls.\n"""`,
    );
  });

  it("shows the public scene and no hidden name, time, fact or question", async () => {
    const bodies = keeper('{"memories": [], "scene": {}}');
    await runMemoryAgent(quay(), "Rain falls.", "I wait", api);
    expect(bodies[0].maxTokens).toBe(400);
    const sent = bodies[0].messages.map((m) => m.content).join("\n");
    expect(sent).toContain("Place: Salt Quay");
    expect(sent).toContain("Present: Marta; two customs men");
    expect(sent).toContain("Known people: Marta; Osk");
    for (const hidden of ["Pell", "a watcher", "lamp is out", "Will she", "Day 3", "evening", "Dorn"]) {
      expect(upkeepContext(quay()), hidden).not.toContain(hidden);
      expect(sent, hidden).not.toContain(hidden);
    }
  });
});

describe("the Keeper's reply", () => {
  const replies: [string, string, boolean][] = [
    ["an object", JSON.stringify({ memories: [memory], scene: { arrived: ["Osk"], left: [] } }), true],
    ["a fenced object", '```json\n{"memories": [' + JSON.stringify(memory) + '], "scene": {"arrived": "Osk"}}\n```', true],
    ["a bare array", JSON.stringify([memory]), false],
    ["no scene", JSON.stringify({ memories: [memory] }), false],
    ["a scene of the wrong type", JSON.stringify({ memories: [memory], scene: "Osk arrived" }), false],
    ["wrong types inside", JSON.stringify({ memories: [memory], scene: { arrived: 3, left: {}, place: 7 } }), false],
    ["a broken scene", '{"memories": [' + JSON.stringify(memory) + '], "scene": {"arrived": [Osk],}}', false],
    ["a reply cut off", '{"memories": [' + JSON.stringify(memory) + '], "scene": {"arr', false],
  ];
  it.each(replies)("keeps the memories from %s", async (_name, content, hasScene) => {
    keeper(content);
    const s = quay();
    const out = await runMemoryAgent(s, "Osk walks up.", "I wait", api);
    expect(s.memory).toMatchObject([{ content: memory.content, day: 3 }]);
    expect(out.scene).toEqual(hasScene ? { arrived: [{ npcId: "o" }], left: [], rev: 4 } : undefined);
    // Never written here: the page patches it.
    expect(s.sceneState!.present).toHaveLength(2);
  });

  it("stamps no day without a calendar, and keeps it through dedupe", async () => {
    keeper(JSON.stringify([memory]));
    const s = story({});
    await runMemoryAgent(s, "Rain.", "I wait", api);
    expect(s.memory[0]).not.toHaveProperty("day");
    const dated = { ...(s.memory[0] as MemoryEntry), day: 2 };
    expect(deduplicateMemories([dated, "Owes Marta a crown"])).toEqual([dated]);
  });
});

describe("resolving the upkeep", () => {
  it("drops invented names, the dead, secrets and the hidden", () => {
    const log = vi.spyOn(logger, "action");
    const out = resolveUpkeep(quay(), {
      arrived: ["Voss", "Dorn", "Pell", "a watcher", "A man from the smugglers' tunnel", "Marta", "Nik", "a porter"],
      left: ["Pell"],
      place: "The smugglers' tunnel",
    });
    expect(out).toEqual({ arrived: [{ label: "a porter" }], left: [] });
    const dropped = JSON.stringify(log.mock.calls);
    for (const why of ["Voss", "Dorn", "hidden list", "holds a secret"]) expect(dropped).toContain(why);
  });

  it("is null when nothing is left", () => {
    expect(resolveUpkeep(quay(), { arrived: ["Voss"], left: ["a stranger"], place: "salt quay" })).toBeNull();
    expect(resolveUpkeep(quay(), { place: "null" })).toBeNull();
    expect(resolveUpkeep(quay(), null)).toBeNull();
    expect(resolveUpkeep(story({}), { arrived: ["a porter"] })).toBeNull();
  });
});

describe("the late patch", () => {
  const upkeep = () => ({
    ...resolveUpkeep(quay(), { arrived: ["Osk"], left: ["Marta", "the customs men", "two customs men"], place: "The ferry" })!,
    rev: 4,
  });
  const delta = (over: Partial<BackgroundLayersDelta> = {}): BackgroundLayersDelta => ({
    partId: "part-1",
    newMemory: [],
    scene: upkeep(),
    ...over,
  });

  it("counts as something to apply", () => {
    expect(isEmptyLayersDelta(delta())).toBe(false);
  });

  it("moves people and the place, stamps who left, and is idempotent", () => {
    const before = quay();
    const once = applyBackgroundLayersDelta(before, delta());
    expect(once.sceneState).toMatchObject({ place: "The ferry", present: [{ npcId: "o" }], rev: 4 });
    expect(once.sceneState!.hidden).toEqual(before.sceneState!.hidden);
    expect(once.npcs.find((n) => n.id === "m")!.lastSeen).toBe("Salt Quay (day 3, evening)");
    expect(once.npcs.find((n) => n.id === "p")!.lastSeen).toBeUndefined();
    expect(before.sceneState!.present).toHaveLength(2);
    expect(applyBackgroundLayersDelta(once, delta())).toBe(once);
  });

  it("is dropped after an undo or a retry", () => {
    const undone = { ...quay(), scene: { parts: [{ id: "part-2", content: "", user: false }] } } as StoryData;
    expect(applyBackgroundLayersDelta(undone, delta())).toBe(undone);
  });

  it("is dropped after a newer GM write, a time move included", async () => {
    for (const call of [
      { name: "increment_scene", args: { same_scene: true, place: "The back room" } },
      { name: "increment_scene", args: { same_scene: true, until: "night" } },
    ]) {
      const later = (await run(quay(), [call])).modifiedStoryData;
      expect(later.sceneState!.rev).toBeGreaterThan(4);
      expect(applyBackgroundLayersDelta(later, delta())).toBe(later);
    }
  });

  it("does not bring in someone who has since died", () => {
    const s = quay();
    s.npcs[3] = npc("o", "Osk", "dead");
    expect(applyUpkeep(s, { arrived: [{ npcId: "o" }], left: [] })).toBe(s);
  });
});

describe("search_memory", () => {
  it("shows the day where an entry has one, and matches as before", async () => {
    const s = story({
      memory: ["Marta keeps a key", { content: "Marta owes a crown", day: 3 }],
    });
    const out = await run(s, [{ name: "search_memory", args: { patterns: ["marta"] } }]);
    expect(out.results[0].contextForStory).toContain("**Memory 1:** Marta owes a crown (day 3)");
    expect(out.results[0].contextForStory).toMatch(/\*\*Memory 2:\*\* Marta keeps a key$/);
  });
});

describe("the players' characters", () => {
  const party = (): StoryData => ({
    ...quay(),
    multiplayer: { enabled: true, couchPlayers: [{ id: "c", name: "Sam", color: "#000000" }] },
    lore: [
      { title: "Character: Ayla Reed", content: "A thief.", type: "character_sheet" },
      { title: "Character: Osk", content: "A companion.", type: "character_sheet" },
    ] as StoryData["lore"],
  });

  it("are named to the Keeper, without any NPC", () => {
    expect(upkeepContext(party())).toContain("The player's characters (never list): Nik; Sam; Ayla Reed");
    expect(upkeepContext(party())).not.toMatch(/never list\):.*Osk/);
  });

  it("are never listed, by name or by a word for them", async () => {
    const entries = ["Ayla Reed", "Ayla", "Sam", "Nik", "the player", "Player", "players", "your character", "the party"];
    expect(resolveUpkeep(party(), { arrived: entries })).toBeNull();
    const out = await run(party(), [
      { name: "increment_scene", args: { same_scene: true, present: [...entries, "Osk"] } },
    ]);
    expect(out.modifiedStoryData.sceneState!.present).toEqual([{ npcId: "o" }]);
  });
});

describe("a departure while the arrival is still pending", () => {
  it("is kept and applies after it", () => {
    const before = quay();
    const arrive = { ...resolveUpkeep(before, { arrived: ["Osk"] })!, rev: 4 };
    const leave = { ...resolveUpkeep(before, { left: ["Osk"] })!, rev: 4 };
    let s = applyBackgroundLayersDelta(before, { partId: "part-1", newMemory: [], scene: arrive });
    s = applyBackgroundLayersDelta(s, { partId: "part-1", newMemory: [], scene: leave });
    expect(s.sceneState!.present).toEqual(before.sceneState!.present);
    expect(applyUpkeep(before, leave)).toBe(before);
    expect(resolveUpkeep(before, { left: ["Pell"] })).toBeNull();
  });
});

describe("a place the Keeper changed", () => {
  const moved = () => applyUpkeep(quay(), { arrived: [], left: [], place: "The ferry" });

  it("keeps what was hidden, and tells the GM it is from before", () => {
    const s = moved();
    expect(s.sceneState!.hidden).toHaveLength(2);
    expect(s.sceneState!.inPlay).toEqual(["the lamp is out"]);
    expect(sceneSecretLines(s).join("\n")).toContain("before the place changed; update with same_scene");
    for (const view of [publicScene(s), withGuestScene(s).sceneState]) {
      expect(JSON.stringify(view)).not.toMatch(/placeMoved|before the place/);
    }
  });

  it("drops the note at the GM's next scene write", async () => {
    const out = await run(moved(), [{ name: "increment_scene", args: { same_scene: true, question: "Now what?" } }]);
    expect(sceneSecretLines(out.modifiedStoryData).join("\n")).not.toContain("before the place changed");
  });
});

describe("session zero (living world W5)", () => {
  it("shows the Keeper no scene and takes no upkeep from it, though a starter's record holds one", async () => {
    const bodies = keeper('{"memories": [], "scene": {"arrived": ["Osk"], "place": "The tunnels"}}');
    const s = { ...quay(), sessionZeroActive: true };
    const out = await runMemoryAgent(s, "We could begin in the tunnels.", "Start me somewhere else", api);
    expect(bodies[0].messages[0].content).not.toContain("scene record");
    expect(bodies[0].messages[1].content).not.toContain("Place: Salt Quay");
    expect(out.scene).toBeUndefined();
  });
});
