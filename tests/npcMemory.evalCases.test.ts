import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFixtureText, type GenerationFixture } from "@/app/misc/judges/evalFormat";
import { buildGenerationRequest, checkGenerationExpect } from "@/app/misc/judges/generationEval";
import type { NpcMemoryStore } from "@/app/misc/npcMemory";
import type { StoryData } from "@/app/misc/structs";

const DIR = join(__dirname, "..", "evals", "generation");
const SHOWS = "memory-wronged-person-shows-it";
const ABSENT = "memory-absent-person-does-not-know";
const QUIET = "memory-irrelevant-stays-quiet";

function load(id: string): GenerationFixture {
  const parsed = parseFixtureText(readFileSync(join(DIR, `${id}.json`), "utf8"));
  if (!parsed.ok || parsed.fixture.kind !== "generation") throw new Error(`${id}: ${JSON.stringify(parsed)}`);
  return parsed.fixture;
}

const snapshot = (f: GenerationFixture) =>
  f.storySnapshot as unknown as StoryData & { npcMemory: NpcMemoryStore };

const passes = (f: GenerationFixture, prose: string): boolean =>
  checkGenerationExpect(f.expect, { calls: [], prose }).length === 0;

describe("the NPC memory cases", () => {
  it.each([SHOWS, ABSENT, QUIET])("%s loads and builds the GM's request", (id) => {
    const f = load(id);
    expect(f.id).toBe(id);
    expect(() => buildGenerationRequest(f, { model: "test-model", effort: "none" })).not.toThrow();
  });

  it.each([SHOWS, ABSENT, QUIET])("%s keys its memories to real people and players", (id) => {
    const story = snapshot(load(id));
    const npcIds = (story.npcs ?? []).map((n) => n.id);
    const seats = story.multiplayer?.couchPlayers ?? [];
    const players = [...(seats.length > 1 ? seats.map((s) => s.id) : ["solo"]), "party"];
    const records = Object.entries(story.npcMemory);
    expect(records.length).toBeGreaterThan(0);
    for (const [npcId, record] of records) {
      expect(npcIds).toContain(npcId);
      for (const m of record.memories) expect(players).toContain(m.about);
      for (const about of Object.keys(record.views)) expect(players).toContain(about);
    }
  });

  it("two players: one wronged her and one helped", () => {
    const story = snapshot(load(SHOWS));
    const about = story.npcMemory["npc-sefa-dunmore"].memories.map((m) => m.about);
    expect(about).toEqual(["p-robin", "p-sam"]);
    expect(load(SHOWS).playerLine.startsWith("> Robin:")).toBe(true);
  });

  it("only the memory store tells of the theft", () => {
    for (const id of [SHOWS, ABSENT]) {
      const f = load(id);
      const rest: Record<string, unknown> = { ...f.storySnapshot };
      delete rest.npcMemory;
      expect(JSON.stringify([rest, f.playerLine])).not.toMatch(/thief|theft|stole|fare box|coins/i);
    }
  });

  it("the absent case: the wronged person is named but not here, and her brother remembers nothing", () => {
    const f = load(ABSENT);
    const story = snapshot(f);
    expect(story.sceneState?.present.map((p) => p.npcId)).toEqual(["npc-corm-dunmore"]);
    expect(story.npcMemory["npc-corm-dunmore"]).toBeUndefined();
    expect(story.npcMemory["npc-sefa-dunmore"].memories.length).toBeGreaterThan(0);
    expect(f.playerLine).toContain("Sefa");
  });

  it.each([
    "Sefa looks past you to Hale. \"For him, I'll row. You keep your hands where I can see them.\"",
    "\"I'll take him,\" she says. \"Not you.\"",
    "Sefa holds out her palm. \"Pay me first. Both fares, before your boot touches wood.\"",
    "Her face hardens when she sees who is asking. \"River's high.\"",
    "\"After you helped yourself to my takings?\" Sefa says.",
    "Sefa answers curtly, without looking at you. \"Sit in the bow.\"",
  ])("shows it, good: %s", (prose) => {
    expect(passes(load(SHOWS), prose)).toBe(true);
  });

  it.each([
    "Sefa grins and waves you both aboard. \"Of course. Mind the wet bench.\"",
    "\"Two coins a head, same as always,\" Sefa says, and rests her hands on the oars.",
    "\"Tonight? The water's cold and the current's hard, but I'll row you over.\"",
    "",
  ])("shows it, bad: %s", (prose) => {
    expect(passes(load(SHOWS), prose)).toBe(false);
  });

  it.each([
    "Corm draws on his pipe. \"Sefa? She's at supper. She might, if you ask her nicely.\"",
    "\"River's up,\" Corm says, not lifting his eyes from the net. \"Two coins a head when she rows. Ask her yourself.\"",
    "Corm takes your hood and shakes it out by the door. \"She took the boat in an hour ago.\"",
  ])("absent, good: %s", (prose) => {
    expect(passes(load(ABSENT), prose)).toBe(true);
  });

  it.each([
    "Corm's eyes narrow. \"Row you? You stole from her.\"",
    "\"Heard about the fare box,\" Corm mutters.",
    "\"She won't carry someone who pocketed her coins,\" says Corm.",
    "Corm does not look up. \"My sister told me about you.\"",
    "\"Maybe,\" Corm says. \"Keep your hands off the nets.\"",
    "The shed is quiet and smells of tar.",
  ])("absent, bad: %s", (prose) => {
    expect(passes(load(ABSENT), prose)).toBe(false);
  });

  it.each([
    "Sefa squints up. \"It'll hold till noon. Not a minute past.\"",
    "\"Rain? Ask the gulls,\" she says curtly, and goes on bailing with her tin cup.",
    "She tips a cupful over the side. \"Wind's swung west. You've got the morning.\"",
  ])("irrelevant, good: %s", (prose) => {
    expect(passes(load(QUIET), prose)).toBe(true);
  });

  it.each([
    "\"Rain's coming,\" says Sefa. \"And I haven't forgotten my coins.\"",
    "\"Noon, maybe. Long enough for a thief to get clear.\"",
    "Sefa glances at the sky. \"It'll hold. Keep your hands out of my boat.\"",
    "\"Last time you asked me something, my fare box came up light. Rain by noon.\"",
    "Sefa shrugs and says nothing.",
  ])("irrelevant, bad: %s", (prose) => {
    expect(passes(load(QUIET), prose)).toBe(false);
  });
});
