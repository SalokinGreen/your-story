/**
 * What people remember (N1, docs/npc-memory-plan.md): who may remember a turn,
 * what the engine keeps of the Memory Keeper's proposal, and where it must not
 * go.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/app/misc/logger";
import {
  applyNpcMemories,
  MAX_MEMORIES,
  memoryPlayers,
  npcMemoryOf,
  PARTY,
  resolveRemembers,
  SOLO,
  witnesses,
  type NpcMemory,
  type NpcMemoryEntry,
} from "@/app/misc/npcMemory";
import type { SceneState } from "@/app/misc/scene/state";
import type { NPC, StoryData, StoryLore } from "@/app/misc/structs";
import { record, run, story } from "./helpers/campaignFixtures";

afterEach(() => vi.restoreAllMocks());

const npc = (id: string, name: string, status: NPC["status"] = "alive"): NPC =>
  ({ id, name, status, description: "", role: "", relationship: "", attitude: "neutral", createdAt: 0 }) as NPC;

const sheet = (name: string, extra: Partial<StoryLore> = {}): StoryLore =>
  ({ title: `Character: ${name}`, content: "x", type: "character_sheet", ...extra }) as StoryLore;

const scene = (present: SceneState["present"], hidden: SceneState["hidden"] = []): SceneState => ({
  present,
  hidden,
  inPlay: [],
  startedAtPart: 0,
  rev: 1,
});

const PEOPLE = [npc("m", "Marta"), npc("o", "Osk"), npc("p", "Pell"), npc("d", "Dorn", "dead"), npc("t", "Tilde")];

function quay(extra: Partial<StoryData> = {}): StoryData {
  return story({
    player_name: "Nik",
    npcs: PEOPLE,
    lore: [sheet("Ilse Varn")],
    campaign: record({
      secrets: [{ id: "s", title: "The drowned bell", truth: "x", keyPhrases: ["smugglers' tunnel"], revealed: false, clues: [] }],
    }),
    ...extra,
  });
}

const raw = (who: string, memory: string, extra: Record<string, unknown> = {}) => ({
  who,
  about: "Ilse Varn",
  memory,
  importance: 7,
  ...extra,
});

const ids = (list: NPC[]) => list.map((n) => n.id);

describe("witnesses", () => {
  const after = scene([{ npcId: "m" }, { label: "a customs man" }, { npcId: "d" }], [{ npcId: "p" }]);

  it("are those there at the start or the end, and arrivals", () => {
    const before = scene([{ npcId: "o" }, { npcId: "p" }]);
    expect(ids(witnesses(before, after, [{ npcId: "t" }], PEOPLE))).toEqual(["m", "t", "o"]);
  });

  it("are never the dead, the departed, the hidden, the absent or the unnamed", () => {
    expect(ids(witnesses(undefined, after, [], PEOPLE))).toEqual(["m"]);
    const gone = [npc("m", "Marta", "departed")];
    expect(witnesses(undefined, after, [], gone)).toEqual([]);
  });
});

describe("memoryPlayers", () => {
  const seats = (names: string[]) => ({
    enabled: true,
    couchPlayers: names.map((name, i) => ({ id: `s${i}`, name, color: "#000000" })),
  });

  it("knows the one player by the sheet's name and their own", () => {
    expect(memoryPlayers(quay())).toEqual([{ id: SOLO, label: "Ilse Varn", names: ["Ilse Varn", "Nik"] }]);
  });

  it("knows each seat by the seat's name and the sheet's", () => {
    const s = quay({
      multiplayer: seats(["Nik", "Tom"]),
      lore: [sheet("Ilse Varn", { ownerCouchPlayerId: "s0" }), sheet("Tom")],
    });
    const players = memoryPlayers(s);
    expect(players).toEqual([
      { id: "s0", label: "Ilse Varn", names: ["Ilse Varn", "Nik"] },
      { id: "s1", label: "Tom", names: ["Tom"] },
    ]);
    const about = (name: string) =>
      resolveRemembers(s, [raw("Marta", "They took my boat.", { about: name })], PEOPLE)[0].memory.about;
    expect(about("Nik")).toBe("s0");
    expect(about("ilse varn")).toBe("s0");
    expect(about("Ilse")).toBe("s0");
    expect(about("party")).toBe(PARTY);
    expect(about("A stranger")).toBe(PARTY);
  });

  it("gives a name two players share to neither", () => {
    const s = quay({ multiplayer: seats(["Sam", "Sam"]), lore: [] });
    expect(resolveRemembers(s, [raw("Marta", "They took my boat.", { about: "Sam" })], PEOPLE)[0].memory.about).toBe(PARTY);
  });
});

describe("resolveRemembers", () => {
  const who = [PEOPLE[0], PEOPLE[1], PEOPLE[4]];

  it("keeps what a witness saw, with the day and a view", () => {
    const out = resolveRemembers(quay(), [raw("Marta", "Ilse took the toll money.", { view: "A thief." })], who, 3);
    expect(out).toEqual([
      { npcId: "m", memory: { text: "Ilse took the toll money.", about: SOLO, importance: 7, day: 3 }, view: "A thief." },
    ]);
  });

  it("drops the absent, the unknown, secrets and the unimportant, and logs why", () => {
    const log = vi.spyOn(logger, "action");
    const out = resolveRemembers(
      quay(),
      [
        raw("Pell", "Ilse lied to me."),
        raw("Nobody at all", "Ilse lied to me."),
        raw("Marta", "Ilse asked about the smugglers' tunnel."),
        raw("Marta", "Ilse asked me something.", { view: "Knows of the drowned bell." }),
        raw("Marta", "Ilse asked the price.", { importance: 2 }),
        raw("Marta", "   "),
        null,
        "Marta",
      ],
      who,
    );
    expect(out).toEqual([]);
    const logged = JSON.stringify(log.mock.calls);
    for (const why of ["not a witness", "secret", "under 4", "no memory given"]) expect(logged).toContain(why);
    expect(logged).not.toMatch(/tunnel|drowned bell/i);
  });

  it("reads a missing or non-number importance as 5 and clamps the rest", () => {
    const importance = (value: unknown) =>
      resolveRemembers(quay(), [raw("Marta", "Ilse paid my toll.", { importance: value })], who)[0]?.memory.importance;
    expect(importance(undefined)).toBe(5);
    expect(importance("9")).toBe(5);
    expect(importance(40)).toBe(10);
    expect(importance(4)).toBe(4);
    expect(importance(-1)).toBeUndefined();
  });

  it("cuts long text and views", () => {
    const [entry] = resolveRemembers(quay(), [raw("Marta", "a".repeat(300), { view: "b".repeat(300) })], who);
    expect(entry.memory.text).toHaveLength(160);
    expect(entry.view).toHaveLength(100);
  });

  it("drops a repeat, but keeps the act that undoes or fulfils an earlier one", () => {
    const held = (text: string, about = SOLO) =>
      quay({ npcMemory: { m: { memories: [{ text, about, importance: 7 }], views: { [SOLO]: "Thinks Ilse is a thief." } } } });
    const offer = (s: StoryData, text: string) => resolveRemembers(s, [raw("Marta", text, { view: "Trusts Ilse." })], [PEOPLE[0]]);
    const stole = held("Ilse stole the silver locket from my house.");
    expect(offer(stole, "Ilse stole my silver locket from the house!")).toHaveLength(0);
    const back = offer(stole, "Ilse returned the silver locket to my house.");
    expect(applyNpcMemories(stole, back).npcMemory!.m.views[SOLO]).toBe("Trusts Ilse.");
    expect(
      offer(held("Ilse promised to bring my daughter home from the mine."), "Ilse brought my daughter home from the mine."),
    ).toHaveLength(1);
  });

  it("alone, the party is the one player", () => {
    const [entry] = resolveRemembers(quay(), [raw("Marta", "Ilse mended my net.", { about: "party" })], [PEOPLE[0]]);
    expect(entry.memory.about).toBe(SOLO);
  });

  it("takes two people and one entry each, counting only entries that pass", () => {
    const out = resolveRemembers(
      quay(),
      [
        raw("Marta", "Ilse asked the price.", { importance: 1 }),
        raw("Osk", "Ilse saved my life."),
        raw("Osk", "Ilse broke my lamp."),
        raw("Tilde", "Ilse insulted me."),
        raw("Marta", "Ilse paid my toll."),
      ],
      who,
    );
    expect(out.map((e) => [e.npcId, e.memory.text])).toEqual([
      ["o", "Ilse saved my life."],
      ["t", "Ilse insulted me."],
    ]);
  });

  it("takes nothing from a reply that is not a list", () => {
    for (const value of [undefined, null, "none", { who: "Marta" }]) {
      expect(resolveRemembers(quay(), value, who)).toEqual([]);
    }
  });
});

describe("applyNpcMemories", () => {
  const entry = (text: string, importance: number, view?: string): NpcMemoryEntry => ({
    npcId: "m",
    memory: { text, about: SOLO, importance },
    ...(view && { view }),
  });
  const holding = (memories: NpcMemory[]) => quay({ npcMemory: { m: { memories, views: { solo: "Old view." } } } });
  const full = (importance: number): NpcMemory[] =>
    Array.from({ length: MAX_MEMORIES }, (_, i) => ({ text: `n${i}`, about: SOLO, importance }));

  it("adds a memory and its view without touching the input", () => {
    const s = quay();
    const before = JSON.stringify(s);
    const next = applyNpcMemories(s, [entry("Ilse stole.", 7, "A thief.")]);
    expect(next.npcMemory?.m).toEqual({
      memories: [{ text: "Ilse stole.", about: SOLO, importance: 7 }],
      views: { solo: "A thief." },
    });
    expect(JSON.stringify(s)).toBe(before);
    expect(applyNpcMemories(next, [entry("Ilse stole.", 7, "A thief.")])).toBe(next);
  });

  it("lets a betrayal outlast small talk, the oldest going first", () => {
    const next = applyNpcMemories(holding(full(4)), [entry("Ilse betrayed me.", 9)]);
    const texts = next.npcMemory!.m.memories.map((m) => m.text);
    expect(texts).toHaveLength(MAX_MEMORIES);
    expect(texts).not.toContain("n0");
    expect(texts.at(-1)).toBe("Ilse betrayed me.");
  });

  it("can drop the new one, which then changes no view", () => {
    const s = holding(full(8));
    expect(applyNpcMemories(s, [entry("Ilse hummed.", 4, "Noisy.")])).toBe(s);
  });

  it("skips someone no longer in the story, and an empty list", () => {
    const s = quay();
    expect(applyNpcMemories(s, [{ ...entry("x", 7), npcId: "gone" }])).toBe(s);
    expect(applyNpcMemories(s, [])).toBe(s);
  });

  it("is cleared when the GM removes the person", async () => {
    const s = applyNpcMemories(quay(), [entry("Ilse stole.", 7)]);
    const out = await run(s, [{ name: "remove_npc", args: { npc: "Marta", reason: "gone" } }]);
    expect(out.modifiedStoryData.npcMemory?.m).toBeUndefined();
  });
});

describe("a story whose seats change", () => {
  const seat = (id: string, name: string) => ({ id, name, color: "#fff" });
  const store = { m: { memories: [{ text: "Took the toll in front of me.", about: SOLO, importance: 7 }], views: { [SOLO]: "A thief." } } };
  const two = (player_name: string) =>
    quay({
      player_name,
      npcMemory: store,
      lore: [sheet("Ilse Varn", { ownerCouchPlayerId: "a" })],
      multiplayer: { enabled: true, couchPlayers: [seat("a", "Nik"), seat("b", "Sam")] } as StoryData["multiplayer"],
    });

  it("moves what was kept solo to the seat that plays that character", () => {
    const s = two("Ilse Varn");
    expect(npcMemoryOf(s, "m")).toMatchObject({ memories: [{ about: "a" }], views: { a: "A thief." } });
    expect(s.npcMemory).toBe(store);
  });

  it("keeps the solo character's name when no seat plays them", () => {
    expect(memoryPlayers(two("Old Bren")).at(-1)).toMatchObject({ id: SOLO, label: "Old Bren" });
  });

  it("moves a seat's entries back when one seat is left", () => {
    const s = quay({
      npcMemory: { m: { memories: [], views: { a: "A thief." } } },
      multiplayer: { enabled: true, couchPlayers: [seat("a", "Nik")] } as StoryData["multiplayer"],
    });
    expect(npcMemoryOf(s, "m")!.views).toEqual({ [SOLO]: "A thief." });
  });
});
