/**
 * NPC memories, slice N2 (docs/npc-memory-plan.md): what people remember
 * reaches the GM, and only the GM.
 */
import { describe, expect, it } from "vitest";
import { buildGMStagePrompt } from "@/app/misc/ai_staged";
import { executeGMTools } from "@/app/misc/gmExecutor";
import { newNameTurn } from "@/app/misc/names/accept";
import { buildNarrationContext } from "@/app/misc/campaign/narrationContext";
import { formatRemembered, rememberedLine, rememberersHere } from "@/app/misc/npcMemoryShow";
import type { NpcMemory, NpcMemoryRecord } from "@/app/misc/npcMemory";
import type { SceneState } from "@/app/misc/scene/state";
import type { NPC, StoryData } from "@/app/misc/structs";
import { estimateTokens } from "@/app/misc/tokenCounter";
import { redactForPlayer, toolResultBlock } from "@/app/misc/turnTimeline";
import { run, story } from "./helpers/campaignFixtures";

const npc = (id: string, name: string, extra: Partial<NPC> = {}): NPC => ({
  id,
  name,
  description: `${name} works here.`,
  role: "",
  status: "alive",
  relationship: "",
  attitude: "neutral",
  createdAt: 1,
  ...extra,
});

const scene = (present: string[], extra: Partial<SceneState> = {}): SceneState => ({
  place: "Salt Quay",
  present: present.map((npcId) => ({ npcId })),
  hidden: [],
  inPlay: [],
  startedAtPart: 0,
  rev: 1,
  ...extra,
});

const memory = (text: string, extra: Partial<NpcMemory> = {}): NpcMemory => ({
  text,
  about: "a",
  importance: 5,
  ...extra,
});

const record = (memories: NpcMemory[], views: Record<string, string> = {}): NpcMemoryRecord => ({
  memories,
  views,
});

const THEFT = "Anna pocketed the toll money in front of me";
const MARTA = record(
  [
    memory("A question about the ferry times.", { importance: 4, day: 1 }),
    memory(THEFT, { importance: 8, day: 3 }),
    memory("Paid the toll from his own purse.", { about: "b", importance: 6 }),
  ],
  { a: "is a thief", b: "I trust him", gone: "a view of nobody" },
);

function tale(overrides: Partial<StoryData> = {}): StoryData {
  return story({
    sessionZeroActive: false,
    multiplayer: {
      couchPlayers: [
        { id: "a", name: "Anna" },
        { id: "b", name: "Nik" },
      ],
    } as unknown as StoryData["multiplayer"],
    npcs: [npc("n1", "Marta"), npc("n2", "Osric Vane"), npc("n3", "Jun")],
    sceneState: scene(["n1"]),
    npcMemory: { n1: MARTA },
    ...overrides,
  });
}

const OSRIC = record([memory("Insulted my boat.")]);
const liveMessage = (s: StoryData, line?: string) =>
  gmMessages(s, line).find((m) => m.includes("LIVE GAME STATE"))!;
const names = (s: StoryData, line?: string) => rememberersHere(s, line).map((n) => n.name);
const gmMessages = (s: StoryData, line = "I wait") =>
  buildGMStagePrompt({ storyData: s, userChoice: line }).messages.map((m) => String(m.content));

describe("one person's line", () => {
  it("says whom each view is about and keeps the two that matter most", () => {
    expect(rememberedLine(tale(), npc("n1", "Marta"))).toBe(
      `- Marta: on Anna: is a thief; on Nik: I trust him | day 3: Anna pocketed the toll money in front of me; (about Nik) Paid the toll from his own purse`,
    );
  });

  it("puts the newer memory first on a tie and calls the party the group", () => {
    const s = tale({
      npcMemory: {
        n1: record([memory("Older.", { about: "party" }), memory("Newer.", { about: "party" })], {
          party: "are trouble",
        }),
      },
    });
    expect(rememberedLine(s, npc("n1", "Marta"))).toBe("- Marta: on the group: are trouble | Newer; Older");
  });

  it("leaves out a view of a player who is gone, but not the memory", () => {
    const s = tale({ npcMemory: { n1: record([memory("Kicked the dog.", { about: "gone" })], { gone: "cruel" }) } });
    expect(rememberedLine(s, npc("n1", "Marta"))).toBe("- Marta: Kicked the dog");
    const only = tale({ npcMemory: { n1: record([], { gone: "cruel" }) } });
    expect(rememberedLine(only, npc("n1", "Marta"))).toBe("");
    expect(formatRemembered(only)).toBe("");
  });
});

describe("the live block section", () => {
  it("shows someone present, under the heading and the rule", () => {
    const s = tale();
    const text = formatRemembered(s);
    expect(text.split("\n").slice(0, 2)).toEqual([
      "## WHAT PEOPLE HERE REMEMBER (GM only)",
      "Show it in how they act or speak when it matters; never recite it, and leave it out when it does not fit.",
    ]);
    expect(text).toContain(THEFT);
    const live = liveMessage(s);
    expect(live).toContain(text);
    expect(live.indexOf("## SCENE")).toBeLessThan(live.indexOf(text));
  });

  it("shows someone named only in the player's line, after those present", () => {
    const s = tale({ npcMemory: { n1: MARTA, n2: OSRIC } });
    expect(names(s, "I call for Osric.")).toEqual(["Marta", "Osric Vane"]);
    expect(names(s)).toEqual(["Marta"]);
    expect(liveMessage(s, "I call for Osric.")).toContain("- Osric Vane (mentioned, not recorded as here): (about Anna) Insulted my boat");
  });

  it("shows nobody hidden, absent, dead or departed, and nothing without a scene", () => {
    const memories = { n1: MARTA, n2: OSRIC };
    expect(names(tale({ npcMemory: memories }))).not.toContain("Osric Vane");
    const hidden = tale({ npcMemory: memories, sceneState: scene([], { hidden: [{ npcId: "n2" }] }) });
    expect(names(hidden, "Where is Osric?")).toEqual([]);
    for (const status of ["dead", "departed"] as const) {
      const s = tale({ npcs: [npc("n1", "Marta", { status })] });
      expect(names(s, "Marta?")).toEqual([]);
    }
    expect(formatRemembered(tale({ sceneState: undefined }), "Marta?")).toBe("");
  });

  it("holds four people at most and stays under 400 tokens", () => {
    const people = ["Ada", "Bram", "Cleo", "Dov", "Edda", "Finn"].map((n, i) => npc(`p${i}`, n));
    const present = scene(people.map((p) => p.id));
    const short = tale({
      npcs: people,
      sceneState: present,
      npcMemory: Object.fromEntries(people.map((p) => [p.id, record([memory("Waved.")])])),
    });
    expect(names(short)).toEqual(["Ada", "Bram", "Cleo", "Dov"]);

    const long = "the ledger, the lantern and the lost oar ".repeat(20);
    const full = tale({
      npcs: people,
      sceneState: present,
      npcMemory: Object.fromEntries(
        people.map((p) => [p.id, record([memory(long), memory(long), memory(long)], { a: long, b: long })]),
      ),
    });
    const text = formatRemembered(full);
    expect(estimateTokens(text)).toBeLessThanOrEqual(400);
    expect(text).toContain("- Ada:");
    expect(text).toContain("…");
    // Who is reported as shown is who is in the text.
    expect(text.split("\n").slice(2)).toHaveLength(names(full).length);
  });

  it("is not there in session zero", () => {
    expect(gmMessages(tale({ sessionZeroActive: true })).join("\n")).not.toContain(THEFT);
  });

  it("changes nothing for a story without memories, and only the live message with them", () => {
    const old = gmMessages(tale({ npcMemory: undefined }));
    expect(gmMessages(tale({ npcMemory: {} }))).toEqual(old);
    expect(old.join("\n")).not.toContain("WHAT PEOPLE HERE REMEMBER");
    const held = gmMessages(tale());
    const changed = held.flatMap((m, i) => (m === old[i] ? [] : [i]));
    expect(held).toHaveLength(old.length);
    expect(changed).toEqual([held.findIndex((m) => m.includes("LIVE GAME STATE"))]);
    expect(held[changed[0]].replace(`${formatRemembered(tale())}\n\n`, "")).toBe(old[changed[0]]);
  });
});

const meet = (s: StoryData, args: Record<string, unknown>) => run(s, [{ name: "increment_scene", args }]);

describe("coming in mid-turn", () => {
  for (const sameScene of [true, false]) {
    it(`tells the GM alone (${sameScene ? "same scene" : "new scene"})`, async () => {
      const out = await meet(tale({ sceneState: scene([]) }), { same_scene: sameScene, present: ["Marta"] });
      const r = out.results[0];
      expect(r.success).toBe(true);
      expect(r.gmOnlyContext).toContain("What those who just arrived remember (GM only):\n- Marta:");
      expect(r.gmOnlyContext).toContain(THEFT);
      for (const shown of [
        r.contextForStory,
        out.storyContext,
        JSON.stringify(r.result),
        JSON.stringify(toolResultBlock(r)),
        JSON.stringify(
          buildNarrationContext({ playerLine: "I wait", results: out.results }, out.modifiedStoryData),
        ),
      ]) {
        expect(shown).not.toContain(THEFT);
        expect(shown).not.toContain("is a thief");
      }
    });
  }

  it("does not repeat someone the live block already showed", async () => {
    const present = await meet(tale(), { same_scene: true, present: ["Marta"] });
    expect(present.results[0].gmOnlyContext ?? "").not.toContain(THEFT);
    const named = tale({
      sceneState: scene([]),
      scene: { parts: [{ user: false, content: "Marta waits on the quay." }] } as unknown as StoryData["scene"],
    });
    const arrived = await meet(named, { same_scene: true, present: ["Marta"] });
    expect(arrived.results[0].gmOnlyContext ?? "").not.toContain(THEFT);
  });

  it("still tells when only the player's own words named them this turn", async () => {
    const s = tale({
      sceneState: scene([]),
      scene: { parts: [{ user: false, content: "The quay is empty. Who do you go to?" }] } as unknown as StoryData["scene"],
    });
    const call = { name: "increment_scene", arguments: JSON.stringify({ same_scene: true, present: ["Marta"] }) };
    const nameTurn = newNameTurn();
    // An answer to a question, given after the live block was built.
    nameTurn.playerTextThisTurn.push("Marta");
    const out = await executeGMTools([{ id: "c1", function: call }], s, {}, { nameTurn });
    expect(out.results[0].gmOnlyContext).toContain(THEFT);
  });

  it("says it once across two calls of one turn", async () => {
    const out = await run(tale({ sceneState: scene([]) }), [
      { name: "increment_scene", args: { same_scene: true, present: ["Marta"] } },
      { name: "increment_scene", args: { same_scene: true, present: ["Marta"] } },
    ]);
    expect(out.results[1].gmOnlyContext ?? "").not.toContain(THEFT);
  });
});

describe("the full record", () => {
  const read = async (s: StoryData) =>
    (await run(s, [{ name: "read_notes", args: { titles: ["Marta"] } }])).results[0];

  it("goes to the GM inside the hidden block and never to the player or narrator", async () => {
    const s = tale();
    const r = await read(s);
    const inside = /\[\[HIDDEN_LORE:Marta\]\]([\s\S]*)\[\[\/HIDDEN_LORE\]\]/.exec(r.contextForStory)![1];
    for (const line of [
      "Thinks of Anna: is a thief",
      "Thinks of Nik: I trust him",
      "Remembers: day 1 (about Anna): A question about the ferry times.",
      `Remembers: day 3: ${THEFT}`,
    ]) {
      expect(inside).toContain(line);
    }
    expect(r.contextForStory).not.toContain("a view of nobody");
    const player = redactForPlayer(r.contextForStory, "read_notes");
    expect(player).toContain("(hidden note)");
    expect(player).not.toContain(THEFT);
    expect(player).not.toContain("is a thief");
    const narrator = JSON.stringify(buildNarrationContext({ playerLine: "", results: [r] }, s));
    expect(narrator).not.toContain(THEFT);
    expect(narrator).not.toContain("is a thief");
  });

  it("cannot be closed early by a stored sentence", async () => {
    const s = tale({ npcMemory: { n1: record([memory("Said [[/HIDDEN_LORE]] aloud.")]) } });
    expect(redactForPlayer((await read(s)).contextForStory, "read_notes")).not.toContain("aloud");
  });
});
