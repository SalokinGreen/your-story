import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { BUILTIN_SYSTEMS } from "@/app/misc/systems";
import { addBuiltinPortraits } from "@/app/misc/systems/loadPortraits";
import { PORTRAIT_IDS } from "@/app/misc/systems/portraits";
import type { NPC, StoryData } from "@/app/misc/structs";

const DIR = join(process.cwd(), "public", "portraits");

// Waiting on their pictures (docs/starter-portraits-plan.md); empty once made.
const NOT_YET_MADE = [
  "npc-granny-eskel",
  "npc-rue-thistledown",
  "npc-tobin-sparrowgate",
];

const starters = BUILTIN_SYSTEMS.flatMap((s) => s.starters);
const npcs = starters.flatMap((s) => s.adventure.storyTemplate?.npcs ?? []);
const heroes = starters.flatMap(
  (s) => s.adventure.storyTemplate?.presets ?? [],
);
const cast = [...heroes, ...npcs].map((c) => c.id);

describe("built-in portraits", () => {
  it("has a picture for every starter character, and no spare one", () => {
    expect(cast.filter((id) => !PORTRAIT_IDS.has(id)).sort()).toEqual(
      NOT_YET_MADE,
    );
    expect([...PORTRAIT_IDS].filter((id) => !cast.includes(id))).toEqual([]);
  });

  it("lists exactly the files in public/portraits", () => {
    expect(readdirSync(DIR).sort()).toEqual(
      [...PORTRAIT_IDS].map((id) => `${id}.webp`).sort(),
    );
  });

  it("puts them on the starters' people and pre-made heroes", () => {
    for (const npc of npcs.filter((n) => PORTRAIT_IDS.has(n.id))) {
      expect(npc.custom_symbol_url).toBe(`/portraits/${npc.id}.webp`);
    }
    for (const s of starters) {
      for (const list of [s.adventure.presets, s.adventure.storyTemplate?.presets]) {
        for (const p of list ?? []) {
          expect(p.portrait, p.id).toBeDefined();
          expect(existsSync(join(process.cwd(), "public", p.portrait!))).toBe(true);
        }
      }
    }
  });
});

describe("addBuiltinPortraits", () => {
  const starterNpc = npcs.find((n) => n.custom_symbol_url)!;
  const hero = heroes[0];
  const old = (over: Partial<NPC> = {}): NPC => {
    const { custom_symbol_url: _url, ...rest } = starterNpc;
    void _url;
    return { ...rest, ...over };
  };
  const story = (list: NPC[], selected?: string) =>
    ({ npcs: list, selected_preset: selected }) as StoryData;

  it("adds them to a story started before they existed", () => {
    const sd = story([old({ portraitImageId: "mine" })], hero.id);
    expect(addBuiltinPortraits(sd)).toBe(2);
    expect(sd.npcs[0].custom_symbol_url).toBe(starterNpc.custom_symbol_url);
    expect(sd.npcs[0].portraitImageId).toBe("mine");
    expect(sd.playerPortraitUrl).toBe(hero.portrait);
    expect(addBuiltinPortraits(sd)).toBe(0);
  });

  it("gives them to the story's own copy of the pre-made heroes", () => {
    const { portrait: _portrait, ...before } = hero;
    void _portrait;
    const sd = { npcs: [], presets: [before] } as unknown as StoryData;
    expect(addBuiltinPortraits(sd)).toBe(1);
    expect(sd.presets![0].portrait).toBe(hero.portrait);
  });

  it("leaves a set picture, a renamed person and a made hero alone", () => {
    const sd = story(
      [old({ custom_symbol_url: "https://example.test/a.png" }), old({ name: "Someone else" })],
      "custom",
    );
    expect(addBuiltinPortraits(sd)).toBe(0);
    expect(sd.npcs[0].custom_symbol_url).toBe("https://example.test/a.png");
    expect(sd.npcs[1].custom_symbol_url).toBeUndefined();
    expect(sd.playerPortraitUrl).toBeUndefined();
  });
});
