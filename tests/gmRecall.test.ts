/**
 * The GM can look up what it recorded: NPC records through read_notes, wants
 * and voices in the scene, the newest memories, and freeform misses on clocks.
 */
import { describe, expect, it } from "vitest";
import { formatCampaignBrief } from "@/app/misc/campaign/brief";
import { buildNarrationContext } from "@/app/misc/campaign/narrationContext";
import { findNpcByName, npcsNamedIn } from "@/app/misc/campaign/present";
import { redactForPlayer } from "@/app/misc/turnTimeline";
import type { GMReadNotesResult } from "@/app/misc/gmExecutor";
import type { NPC, StoryData, StoryLore } from "@/app/misc/structs";
import { clock, record, run, story } from "./helpers/campaignFixtures";

const npc = (o: Partial<NPC>): NPC => ({
  id: "n1", name: "Marta the ferrywoman", description: "A weathered woman.", role: "Ferrywoman",
  status: "alive", relationship: "Owes you a crossing", attitude: "friendly", createdAt: 0, ...o,
});
const part = (content: string, user = false) =>
  ({ content, user, role: user ? "user" : "assistant", imageUrl: "" }) as StoryData["scene"]["parts"][number];
const note = (title: string, content: string) => ({ title, content, type: "lore", enabled: true }) as unknown as StoryLore;

function withMarta(o: Partial<StoryData> = {}): StoryData {
  return story({
    npcs: [npc({ notes: "PROMISED free passage", lastSeen: "Salt Quay" })],
    campaign: record({
      people: [{ npcId: "n1", want: "WANT her boat back", secret: "SECRET she sank it", voice: "VOICE clipped" }],
    }),
    ...o,
  });
}

describe("read_notes on an NPC's name", () => {
  const read = async (s: StoryData, titles: string[]) =>
    (await run(s, [{ name: "read_notes", args: { titles } }])).results[0];

  it.each(["Marta the ferrywoman", "marta"])("returns the full record for %s", async (name) => {
    const r = await read(withMarta(), [name]);
    expect(r.success).toBe(true);
    for (const t of ["A weathered woman.", "PROMISED", "Salt Quay", "WANT", "SECRET", "VOICE"]) {
      expect(r.contextForStory).toContain(t);
    }
    expect(r.result as GMReadNotesResult).toMatchObject({ titles: [], npcNames: ["Marta the ferrywoman"] });
  });

  it("keeps the GM's half off the player's view of the result", async () => {
    const seen = redactForPlayer((await read(withMarta(), ["Marta"])).contextForStory!, "read_notes");
    expect(seen).toContain("A weathered woman.");
    for (const t of ["PROMISED", "Salt Quay", "WANT", "SECRET", "VOICE"]) expect(seen).not.toContain(t);
  });

  it("returns a note of the same title beside the record", async () => {
    const r = await read(withMarta({ lore: [note("Marta", "Her stat block")] }), ["Marta"]);
    expect(r.contextForStory).toContain("Her stat block");
    expect(r.contextForStory).toContain("PROMISED");
  });

  it("does not count as reading the adventure's notes, and a real miss still reports one", async () => {
    const out = await run(withMarta(), [{ name: "read_notes", args: { titles: ["Marta"] } }]);
    expect(out.modifiedStoryData.notesReadThisTurn).not.toBe(true);
    const miss = await read(withMarta(), ["The ferrywoman's boat"]);
    expect(miss.success).toBe(false);
    expect(miss.contextForStory).toContain('closest: "Marta the ferrywoman"');
  });
});

describe("who a text names", () => {
  const npcs = [
    npc({ id: "a", name: "Rose Marlow" }), npc({ id: "b", name: "Old Tom Marlow" }),
    npc({ id: "c", name: "Captain Harwick", aliases: ["the Gull"] }), npc({ id: "d", name: "Émile" }),
    npc({ id: "e", name: "Dr. Imelda Quill", aliases: ["Tuck"] }),
  ];
  const ids = (t: string) => npcsNamedIn(t, npcs).map((n) => n.id);
  it("takes full names, aliases and unshared parts, not roles, shared names or common words", () => {
    expect(ids("Harwick's lamp swings.")).toEqual(["c"]);
    expect(ids("You ask after THE GULL.")).toEqual(["c"]);
    expect(ids("Émile waves.")).toEqual(["d"]);
    expect(ids("You tuck the key away.")).toEqual([]);
    expect(ids("Tuck nods.")).toEqual(["e"]);
    expect(ids("The rose garden. The Captain nods. The Marlow mill.")).toEqual([]);
    expect(findNpcByName("Marlow", npcs)).toBeUndefined();
    expect(findNpcByName("tom", npcs)?.id).toBe("b");
  });
});

describe("wants and voices in the scene", () => {
  it("shows both to the GM when the narration names the person, though the player spoke last", () => {
    const s = withMarta({ scene: { parts: [part("Marta coils a rope."), part("> I wait", true)] } as unknown as StoryData["scene"] });
    const brief = formatCampaignBrief(s);
    expect(brief).toContain("- Marta the ferrywoman: wants WANT her boat back | voice: VOICE clipped");
    expect(brief).not.toContain("SECRET");
  });

  it("sees the player's own line, and drops the dead", () => {
    const s = withMarta();
    expect(formatCampaignBrief(s)).not.toContain("Marta");
    expect(formatCampaignBrief(s, undefined, "I look for Marta")).toContain("WANT");
    s.npcs[0].status = "dead";
    expect(formatCampaignBrief(s, undefined, "I look for Marta")).not.toContain("WANT");
  });

  it("is not pushed out by a long list of secrets", () => {
    const s = withMarta();
    s.campaign!.secrets = Array.from({ length: 60 }, (_, i) => ({
      id: `s${i}`, title: `Secret ${i} about the old chapel and its keeper`, truth: "t", keyPhrases: [], revealed: false, clues: [],
    }));
    expect(formatCampaignBrief(s, undefined, "Marta?")).toContain("WANT");
  });

  const wire = (s: StoryData, playerLine: string) =>
    buildNarrationContext({ playerLine, results: [] }, s).map((m) => m.content).join("\n");

  it("gives the narrator only the voice, and only for someone in the scene", () => {
    const text = wire(withMarta(), "I greet Marta");
    expect(text).toContain("VOICE clipped");
    for (const t of ["WANT", "SECRET", "PROMISED", "Salt Quay"]) expect(text).not.toContain(t);
    expect(wire(withMarta(), "I look at the sea")).not.toContain("VOICE");
  });

  it("withholds a voice that carries an unrevealed secret's key phrase", () => {
    const s = withMarta();
    s.campaign!.people[0].voice = "Flinches at the sunken bell";
    s.campaign!.secrets = [{ id: "s", title: "The wreck", truth: "t", keyPhrases: ["sunken bell"], revealed: false, clues: [] }];
    expect(wire(s, "I greet Marta")).not.toContain("sunken bell");
  });

  it("keeps someone in the scene on a roster that is cut", () => {
    const s = withMarta();
    s.npcs.push(...Array.from({ length: 20 }, (_, i) => npc({ id: `x${i}`, name: `Zed${i}` })));
    const text = wire(s, "I greet Marta");
    expect(text).toContain("- Marta the ferrywoman");
    expect(text.match(/^- .*\(Ferrywoman\)/gm)).toHaveLength(15);
  });
});

describe("search_memory", () => {
  const search = async (patterns: string[], max_results?: number) => {
    const memory = [
      ...Array.from({ length: 12 }, (_, i) => ({ content: `Marcus fact ${i}` })),
      { content: "Unrelated" }, { content: "Marcus promised the mill" }, { content: "Marcus left town" },
    ];
    const r = (await run(story({ memory }), [{ name: "search_memory", args: { patterns, max_results } }])).results[0];
    return [...r.contextForStory!.matchAll(/\*\*Memory \d+:\*\* (.*)/g)].map((m) => m[1]).concat(r.contextForStory!);
  };
  it("returns the newest matches first, and says how many there are", async () => {
    const out = await search(["marcus"]);
    expect(out.slice(0, 3)).toEqual(["Marcus left town", "Marcus promised the mill", "Marcus fact 11"]);
    expect(out.at(-1)).toContain("Found 10 matching memories of 14");
  });
  it("puts an entry that matches more patterns ahead of a newer one", async () => {
    expect((await search(["Marcus", "promise"], 1))[0]).toBe("Marcus promised the mill");
  });
});

describe("a miss in a freeform game", () => {
  const tick = async (args: Record<string, unknown>, more: { name: string; args: Record<string, unknown> }[] = []) => {
    const s = story({ campaign: record({ clocks: [clock({ triggers: ["miss"] })] }) });
    const out = await run(s, [{ name: "calculate", args: { reason: "r", ...args } }, ...more]);
    return out.modifiedStoryData.campaign!.clocks[0].filled;
  };
  it("ticks once when the player's check comes out FALSE", async () => {
    expect(await tick({ expression: "9 >= 15", player_check: true })).toBe(1);
    expect(await tick({ expression: "9 >= 15", player_check: true }, [
      { name: "calculate", args: { expression: "3 >= 15", reason: "r", player_check: true } },
    ])).toBe(1);
  });
  it("does not tick on a pass, an unmarked comparison, plain arithmetic or an error", async () => {
    expect(await tick({ expression: "19 >= 15", player_check: true })).toBe(0);
    expect(await tick({ expression: "9 >= 15" })).toBe(0);
    expect(await tick({ expression: "9 - 15", player_check: true })).toBe(0);
    expect(await tick({ expression: "nine >= ", player_check: true })).toBe(0);
  });
  it("tells the GM how, only when a live miss clock needs it", () => {
    const s = (c: Parameters<typeof clock>[0], o: Partial<StoryData> = {}) =>
      formatCampaignBrief(story({ campaign: record({ clocks: [clock(c)] }), ...o }));
    expect(s({ triggers: ["miss"] })).toContain("player_check: true");
    expect(s({ triggers: ["scene"] })).not.toContain("player_check");
    const system = { systemState: { usesSystemTools: true } } as unknown as Partial<StoryData>;
    expect(s({ triggers: ["miss"] }, system)).not.toContain("player_check");
    expect(s({ triggers: ["miss"] }, { ...system, diceMode: "manual" })).toContain("player_check");
  });
});
