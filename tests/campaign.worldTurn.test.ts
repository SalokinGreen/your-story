/**
 * The world turn (living world slice W4): day clocks, off-screen moves, the
 * signs that wait for the GM, and the rule that an unannounced clock never
 * fills off screen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advanceGMTurn,
  applyDays,
  formatSigns,
  DOOM_SIGN_TURNS,
  liveSigns,
  MOVE_SIGN_TURNS,
  WARNING_URGE_TURNS,
  movesFor,
  resolveSign,
  runWorldTurn,
  tickOffscreen,
} from "@/app/misc/campaign/worldTurn";
import { executeGMTools, type GMExecutionResult, type GMToolContext } from "@/app/misc/gmExecutor";
import { newTurnTime, type TurnTime } from "@/app/misc/scene/time";
import { validatePart, type ValidationContext } from "@/app/misc/campaign/validate";
import { formatCampaignBrief } from "@/app/misc/campaign/brief";
import { applyDesignerCampaignWrite, resetCampaignPlayState } from "@/app/misc/campaign/designer";
import { tickClock } from "@/app/misc/campaign/clocks";
import { buildCondensedStorySeed } from "@/app/misc/storyCompaction";
import { adventureToDraft, draftToAdventure } from "@/app/misc/designer_executor";
import { TOOL_MAP } from "@/app/misc/toolSchemas";
import { hashCampaignRecord } from "@/app/misc/campaignPlan";
import { withGuestScene } from "@/app/misc/scene/guestView";
import { withGuestCampaign } from "@/app/misc/campaign/guestView";
import { publicSummary, buildSavedTimeline } from "@/app/misc/turnTimeline";
import { evaluateTripwire } from "@/app/misc/tripwires";
import { runRung1 } from "@/app/misc/judges/rung1";
import { generateStoryTurn } from "@/app/misc/generation";
import { NARRATION_MODEL_KEY } from "@/app/misc/reasoningTiers";
import type { StoryData } from "@/app/misc/structs";
import type { Clock, Faction, WorldSign } from "@/app/misc/campaign/types";
import { createMockGMFetch } from "./helpers/mockGMFetch";
import { clock, front, record, story, stubUuids } from "./helpers/campaignFixtures";

/** A small seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An rng that returns the given values, then repeats the last. */
function scripted(...values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

const faction = (id: string, name: string, extra: Partial<Faction> = {}): Faction => ({
  id,
  name,
  goal: `${name} wants the waterfront.`,
  ...extra,
});

const worldClock = (id: string, owner: string, extra: Partial<Clock> = {}): Clock =>
  clock({
    id,
    name: `Plan ${id}`,
    segments: 4,
    triggers: ["world"],
    link: { kind: "faction", id: owner },
    visible: false,
    ...extra,
  });

function town(extra: Partial<StoryData> = {}, clocks: Clock[] = [worldClock("clk_h", "fac_h")]): StoryData {
  return story({
    campaign: record({
      style: "sandbox",
      factions: [faction("fac_h", "Ashcombe Holdings"), faction("fac_l", "Lantern Guild"), faction("fac_r", "River Court")],
      clocks,
    }),
    sceneState: { place: "Mill", time: { day: 3, part: "evening" }, present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 0 },
    ...extra,
  });
}

const after = (days: number): TurnTime => ({ daysCrossed: days });

const moveSigns = (s: StoryData) => (s.worldState?.signs ?? []).filter((x) => x.kind === "move");

let callId = 0;
async function call(
  s: StoryData,
  calls: { name: string; args: Record<string, unknown> }[],
  context: GMToolContext = {},
): Promise<GMExecutionResult> {
  return executeGMTools(
    calls.map((c) => ({ id: `w-${++callId}`, function: { name: c.name, arguments: JSON.stringify(c.args) } })),
    s,
    {},
    {},
    context,
  );
}

/** The next GM turn, as generateStoryTurnOnce opens one. */
const nextTurns = (s: StoryData, n = 1) => {
  for (let i = 0; i < n; i++) advanceGMTurn(s);
};

const skip = (days: number) => ({ name: "increment_scene", args: { same_scene: true, days } });

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("the rolls", () => {
  it("earns moves by days crossed", () => {
    expect([0, 1, 6, 7, 27, 28, 400].map(movesFor)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });

  it.each([
    [0.0, "setback", 0],
    [0.2, "setback", 0],
    [0.34, "progress", 1],
    [0.8, "progress", 1],
    [0.9, "strong", 2],
  ])("d6 %s is %s and ticks %s", (roll, result, filled) => {
    const s = town();
    // The pick, how far, then how it arrives and the meaning pair.
    runWorldTurn(s, 1, after(1), "", scripted(0, roll as number, 0.5));
    expect(s.worldState!.signs[0].result).toBe(result);
    expect(s.campaign!.clocks[0].filled).toBe(filled);
  });

  it.each([
    [0.0, "rumour"],
    [0.2, "visitor"],
    [0.4, "changed"],
    [0.55, "behaving"],
    [0.7, "missing"],
    [0.9, "approach"],
  ])("d6 %s arrives as %s, with inspiration words", (roll, arrives) => {
    const s = town();
    runWorldTurn(s, 1, after(1), "", scripted(0, 0, roll as number, 0.1));
    const sign = s.worldState!.signs[0];
    expect(sign.arrives).toBe(arrives);
    expect(sign.words).toHaveLength(2);
    expect(sign.day).toBe(3);
  });

  it("takes the portent the tick reached over words", () => {
    const s = town({}, [clock({ id: "clk_f", segments: 6, triggers: ["world"], link: { kind: "front", id: "frt_a" }, visible: true })]);
    s.campaign!.factions = [];
    s.campaign!.fronts = [front({ clockId: "clk_f", portents: [{ at: 1, text: "the river runs backwards" }] })];
    runWorldTurn(s, 1, after(1), "", scripted(0, 0.5));
    expect(s.worldState!.signs[0]).toMatchObject({ portent: "the river runs backwards" });
    expect(s.worldState!.signs[0].words).toBeUndefined();
  });

  it("favours the longest waiting", () => {
    let waited = 0;
    const rng = seeded(7);
    for (let i = 0; i < 600; i++) {
      const s = town({ worldState: { turn: 0, jumps: 8, lastMove: { fac_h: 8, fac_l: 8, fac_r: 1 }, signs: [] } });
      runWorldTurn(s, 1, after(1), "", rng);
      if (s.worldState!.signs[0].owner!.id === "fac_r") waited++;
    }
    // Weight 8 against 1 and 1.
    expect(waited).toBeGreaterThan(420);
    expect(waited).toBeLessThan(540);
  });

  it("never moves someone on screen, nor anyone twice in a jump", () => {
    const rng = seeded(3);
    for (let i = 0; i < 200; i++) {
      const s = town();
      runWorldTurn(s, 28, after(28), "The man from Ashcombe Holdings smiles at you.", rng);
      expect(moveSigns(s).map((m) => m.owner!.id).sort()).toEqual(["fac_l", "fac_r"]);
    }
    const named = town();
    named.campaign!.factions = [];
    named.campaign!.fronts = [front()];
    named.campaign!.clocks = [];
    runWorldTurn(named, 1, after(1), "Hollin Greycrown waits at the ford.", rng);
    expect(named.worldState).toBeUndefined();
  });

  it("leaves out a full, paused or cancelled clock's owner, and a resolved front", () => {
    for (const extra of [{ filled: 4 }, { paused: true }, { cancelled: true }]) {
      const s = town({}, [worldClock("clk_h", "fac_h", extra)]);
      runWorldTurn(s, 28, after(28), "", seeded(1));
      expect(moveSigns(s).map((m) => m.owner!.id).sort()).toEqual(["fac_l", "fac_r"]);
    }
    const s = town({}, []);
    s.campaign!.factions = [];
    s.campaign!.fronts = [front({ status: "resolved", clockId: undefined })];
    expect(runWorldTurn(s, 1, after(1), "", seeded(1)).signs).toEqual([]);
  });

  it("makes no move in combat, session zero, without a record, or past two waiting", () => {
    const fighting = town({ combatState: { active: true } as StoryData["combatState"] });
    expect(runWorldTurn(fighting, 7, after(7), "").signs).toEqual([]);
    expect(runWorldTurn(town({ sessionZeroActive: true }), 7, after(7), "").signs).toEqual([]);
    const bare = story();
    runWorldTurn(bare, 7, after(7), "");
    expect(bare.worldState).toBeUndefined();

    const s = town();
    runWorldTurn(s, 7, after(7), "", seeded(2));
    expect(moveSigns(s).length).toBeGreaterThanOrEqual(1);
    s.worldState!.signs = ["a", "b"].map(
      (id): WorldSign => ({ id, kind: "move", owner: { kind: "faction", id: "fac_l" }, arrives: "rumour", day: 3, turn: 0 }),
    );
    runWorldTurn(s, 28, after(28), "", seeded(2));
    expect(s.worldState!.signs).toHaveLength(2);
  });

  it("reads the cap once: a four-week skip makes three", () => {
    const s = town();
    runWorldTurn(s, 28, after(28), "", seeded(5));
    expect(s.worldState!.signs).toHaveLength(3);
    expect(s.worldState!.jumps).toBe(1);
  });
});

describe("one turn, one set of moves", () => {
  const signsAfter = async (batches: { name: string; args: Record<string, unknown> }[][]) => {
    let s = town();
    let turnTime = newTurnTime();
    for (const batch of batches) {
      const out = await call(s, batch, { turnTime });
      s = out.modifiedStoryData;
      turnTime = out.turnTime!;
    }
    return { s, moves: (s.worldState?.signs ?? []).length };
  };

  it("counts a skip split over calls and rounds as one", async () => {
    expect((await signsAfter([[skip(10)]])).moves).toBe(2);
    expect((await signsAfter([[skip(3), skip(7)]])).moves).toBe(2);
    expect((await signsAfter([[skip(3)], [skip(7)]])).moves).toBe(2);
    expect((await signsAfter([[skip(14)], [skip(28)]])).moves).toBe(3);
    const split = await signsAfter([[skip(1)], [skip(1)]]);
    expect(split.moves).toBe(1);
    expect(split.s.worldState!.jumps).toBe(1);
  });

  it("runs for a system's session end, and counts it once with the scene's skip", async () => {
    const s = town({
      systemState: { systemId: "blood-and-bone", usesSystemTools: true } as StoryData["systemState"],
    });
    const out = await call(s, [
      { name: "end_session", args: { reason: "dawn" } },
      { name: "increment_scene", args: { same_scene: true, until: "morning" } },
    ]);
    expect(out.modifiedStoryData.sceneState!.time).toEqual({ day: 4, part: "morning" });
    expect(out.modifiedStoryData.worldState!.signs).toHaveLength(1);
    expect(out.results[0].worldMoved).toBe(true);
  });
});

describe("warn before harm", () => {
  const dayClock = (extra: Partial<Clock> = {}) =>
    clock({ id: "clk_d", name: "The bank", segments: 4, triggers: ["day"], everyDays: 7, visible: false, ...extra });

  it("ticks once per everyDays owed, however the days arrive", () => {
    const one = town({}, [dayClock({ segments: 8 })]);
    applyDays(one, 17);
    const many = town({}, [dayClock({ segments: 8 })]);
    for (let i = 0; i < 17; i++) applyDays(many, 1);
    expect(one.campaign!.clocks[0]).toMatchObject({ filled: 2, dayCount: 3 });
    expect(many.campaign!.clocks[0]).toMatchObject({ filled: 2, dayCount: 3 });
  });

  it("stops one short, warns once, never fills while the warning waits, and fills after it", () => {
    const s = town({}, [dayClock({ onFill: "The bank takes the hotel." })]);
    const first = applyDays(s, 100);
    expect(s.campaign!.clocks[0].filled).toBe(3);
    expect(first.signs).toMatchObject([{ kind: "warning", clockId: "clk_d" }]);
    expect(first.signs[0].owner).toBeUndefined();
    expect(applyDays(s, 100).signs).toEqual([]);
    expect(s.campaign!.clocks[0].filled).toBe(3);
    // Announced by another road: still no fill under a waiting warning.
    s.campaign!.clocks[0].announcedTurn = -1;
    applyDays(s, 100);
    expect(s.campaign!.clocks[0].filled).toBe(3);

    delete s.campaign!.clocks[0].announcedTurn;
    expect(resolveSign(s, first.signs[0].id)).toBe(true);
    nextTurns(s);
    const then = applyDays(s, 7);
    expect(s.campaign!.clocks[0].filled).toBe(4);
    expect(then.signs).toMatchObject([{ kind: "doom", fate: "The bank takes the hotel." }]);
    expect(formatSigns(s, then.signs)).toContain("It lands now: The bank takes the hotel.");
    expect(formatSigns(s, then.signs)).not.toContain("no lasting harm");
  });

  it("warns again when the waiting warning is gone, so nothing sticks", () => {
    const s = town({}, [dayClock()]);
    applyDays(s, 100);
    delete s.worldState;
    expect(applyDays(s, 7).signs).toMatchObject([{ kind: "warning" }]);
  });

  it("fills a visible clock at once", () => {
    const s = town({}, [dayClock({ visible: true })]);
    expect(applyDays(s, 100).signs).toMatchObject([{ kind: "doom" }]);
    expect(s.campaign!.clocks[0].filled).toBe(4);
  });

  const bank = () => worldClock("clk_h", "fac_h", { segments: 8, filled: 1 });

  it("announces nothing when a move or setback sign is resolved", () => {
    const s = town({}, [bank(), dayClock({ link: { kind: "faction", id: "fac_h" } })]);
    const out = runWorldTurn(s, 1, after(1), "Lantern Guild and River Court are here.", scripted(0, 0));
    expect(out.signs).toMatchObject([{ kind: "move", result: "setback" }]);
    resolveSign(s, out.signs[0].id);
    nextTurns(s);
    applyDays(s, 100);
    expect(s.campaign!.clocks.map((c) => c.announcedTurn)).toEqual([undefined, undefined]);
    for (let i = 0; i < 20; i++) tickOffscreen(s.campaign!, s.campaign!.clocks[0], 2, "world", s.worldState);
    expect(s.campaign!.clocks[0].filled).toBe(7);
  });

  it("announces only the warned clock", () => {
    const s = town({}, [worldClock("clk_h", "fac_h", { filled: 3 }), dayClock({ link: { kind: "faction", id: "fac_h" } })]);
    const out = runWorldTurn(s, 1, after(1), "Lantern Guild and River Court are here.", scripted(0, 0.9, 0.1));
    expect(out.signs).toMatchObject([{ kind: "warning", clockId: "clk_h", result: "strong" }]);
    resolveSign(s, out.signs[0].id);
    expect(s.campaign!.clocks.map((c) => c.announcedTurn !== undefined)).toEqual([true, false]);
  });

  it("counts an announcement from the next turn only, with no second warning", async () => {
    const s = town({}, [dayClock()]);
    applyDays(s, 100);
    const id = s.worldState!.signs[0].id;
    const batch = await call(s, [{ name: "resolve_random_event", args: { id } }, skip(30)]);
    let now = batch.modifiedStoryData;
    expect(now.campaign!.clocks[0].filled).toBe(3);
    expect(now.worldState!.signs.filter((x) => x.kind !== "move")).toEqual([]);
    now = (await call(now, [skip(30)], { turnTime: batch.turnTime })).modifiedStoryData;
    expect(now.campaign!.clocks[0].filled).toBe(3);
    nextTurns(now);
    now = (await call(now, [skip(7)])).modifiedStoryData;
    expect(now.campaign!.clocks[0].filled).toBe(4);
    expect(now.campaign!.clocks[0].announcedTurn).toBeUndefined();
  });

  it("clears the announcement on a fill, an untick and a reset", () => {
    const rec = town().campaign!;
    const shown = dayClock({ filled: 2, announcedTurn: 3 });
    expect(tickClock(shown, 1, "x", rec).clock.announcedTurn).toBe(3);
    expect(tickClock(shown, 2, "x", rec).clock.announcedTurn).toBeUndefined();
    expect(tickClock(shown, -1, "x", rec).clock.announcedTurn).toBeUndefined();
    rec.clocks = [shown];
    expect(resetCampaignPlayState(rec).clocks[0].announcedTurn).toBeUndefined();
  });

  it("forgets announcements in a condensed copy and an adventure", async () => {
    const s = town({ scene: { parts: [] } }, [dayClock({ announcedTurn: 3 })]);
    const seed = await buildCondensedStorySeed(s, "Copy", {} as Parameters<typeof buildCondensedStorySeed>[2]);
    expect(seed.campaign!.clocks[0].announcedTurn).toBeUndefined();
    const adventure = draftToAdventure(adventureToDraft({ storyTemplate: s as never }));
    expect(adventure.storyTemplate!.campaign!.clocks[0].announcedTurn).toBeUndefined();
  });

  it("never fills off screen without a warning resolved in an earlier turn, over 5,000 skips", () => {
    const rng = seeded(11);
    const fresh = () => town({}, [worldClock("clk_h", "fac_h"), dayClock({ everyDays: 2 })]);
    let s = fresh();
    let turn = 0;
    let fills = 0;
    let shown = new Map<string, number>();
    for (let i = 0; i < 5000; i++) {
      if (i % 100 === 0) {
        s = fresh();
        shown = new Map();
        turn = 0;
      }
      nextTurns(s);
      turn++;
      const skipOnce = () => {
        const before = s.campaign!.clocks.map((c) => c.filled);
        const days = Math.floor(rng() * 40);
        runWorldTurn(s, days, after(days), "", rng);
        s.campaign!.clocks.forEach((c, n) => {
          if (c.filled < c.segments || before[n] >= c.segments) return;
          fills++;
          expect(shown.get(c.id)).toBeDefined();
          expect(shown.get(c.id)!).toBeLessThan(turn);
        });
      };
      skipOnce();
      for (const sign of [...(s.worldState?.signs ?? [])]) {
        if (rng() < 0.3 && resolveSign(s, sign.id) && sign.kind === "warning") shown.set(sign.clockId!, turn);
      }
      // A second skip in the same turn must not cash in a warning just shown.
      skipOnce();
    }
    expect(fills).toBeGreaterThan(20);
  });

  it("keeps a warning on a clock the tick cannot move", () => {
    const s = town({}, [dayClock({ filled: 3 })]);
    const tick = tickOffscreen(s.campaign!, s.campaign!.clocks[0], 1, "day", undefined);
    expect(tick).toMatchObject({ alarm: "warning" });
    expect(tick.report).toBeUndefined();
  });

  it("drops a warning from the brief once its clock is full or cancelled", () => {
    const s = town({}, [dayClock()]);
    applyDays(s, 100);
    expect(liveSigns(s)).toHaveLength(1);
    s.campaign!.clocks[0].cancelled = true;
    expect(liveSigns(s)).toEqual([]);
    expect(formatSigns(s)).toBe("");
  });
});

describe("signs nobody resolves", () => {
  const lineFor = (s: StoryData, id: string) => formatSigns(s).split("\n- ").find((l) => l.includes(id)) ?? "";
  const bankClock = () =>
    clock({ id: "clk_d", name: "The bank", segments: 4, triggers: ["day"], everyDays: 7, visible: false, onFill: "The bank takes it." });

  it("drops an old move sign, announcing nothing", () => {
    const s = town();
    runWorldTurn(s, 1, after(1), "", scripted(0, 0.5));
    const [sign] = s.worldState!.signs;
    nextTurns(s, MOVE_SIGN_TURNS);
    expect(liveSigns(s)).toHaveLength(1);
    nextTurns(s);
    expect(s.worldState!.signs).toEqual([]);
    expect(s.campaign!.clocks[0].announcedTurn).toBeUndefined();
    expect(resolveSign(s, sign.id)).toBe(false);
  });

  it("keeps a warning and presses for it", () => {
    const s = town({}, [bankClock()]);
    applyDays(s, 100);
    const { id } = s.worldState!.signs[0];
    nextTurns(s, WARNING_URGE_TURNS);
    expect(lineFor(s, id)).not.toContain("show this now");
    nextTurns(s);
    expect(lineFor(s, id)).toContain("show this now, then resolve it");
    nextTurns(s, 50);
    expect(liveSigns(s)).toHaveLength(1);
    expect(s.campaign!.clocks[0].announcedTurn).toBeUndefined();
  });

  it("lands a doom once, then asks to have it resolved, then lets it go", () => {
    const s = town({}, [{ ...bankClock(), visible: true }]);
    applyDays(s, 100);
    const { id } = s.worldState!.signs[0];
    nextTurns(s);
    expect(lineFor(s, id)).toContain("It lands now");
    nextTurns(s);
    expect(lineFor(s, id)).not.toContain("It lands now");
    expect(lineFor(s, id)).toContain("If this has already landed, resolve it");
    nextTurns(s, DOOM_SIGN_TURNS);
    expect(s.worldState!.signs).toEqual([]);
  });

  it("puts the exact call on each line and names mv_ ids in the tool", () => {
    const s = town();
    runWorldTurn(s, 28, after(28), "", seeded(5));
    for (const sign of s.worldState!.signs) {
      expect(lineFor(s, sign.id)).toContain(`resolve_random_event(id: "${sign.id}")`);
    }
    expect(TOOL_MAP.get("resolve_random_event")!.function.description).toContain("mv_");
  });

  it("keeps the world moving for 200 skips and fills no hidden clock", async () => {
    let s = town({}, [worldClock("clk_h", "fac_h"), bankClock()]);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      nextTurns(s);
      s = (await call(s, [skip(7)])).modifiedStoryData;
      for (const sign of s.worldState?.signs ?? []) seen.add(sign.id);
      for (const c of s.campaign!.clocks) expect(c.filled).toBeLessThan(c.segments);
    }
    expect(seen.size).toBeGreaterThan(30);
  });
});

describe("fronts, counts and on-screen ticks", () => {
  const withFront = (status: "resolved" | "doomed" | "active") => {
    const s = town({}, [
      clock({ id: "clk_f", segments: 4, triggers: ["day"], everyDays: 1, link: { kind: "front", id: "frt_a" }, visible: true }),
    ]);
    s.campaign!.fronts = [front({ clockId: "clk_f", status })];
    return s;
  };

  it("does not tick a resolved front's day clock, and drops its signs", () => {
    for (const status of ["resolved", "doomed"] as const) {
      const s = withFront(status);
      expect(applyDays(s, 10).signs).toEqual([]);
      expect(s.campaign!.clocks[0].filled).toBe(0);
    }
    const s = withFront("active");
    applyDays(s, 10);
    expect(liveSigns(s).map((x) => x.kind)).toEqual(["doom"]);
    s.campaign!.fronts[0].status = "doomed";
    expect(liveSigns(s)).toHaveLength(1);
    s.campaign!.fronts[0].status = "resolved";
    expect(liveSigns(s)).toEqual([]);
  });

  it("drops the day count when everyDays changes, in play and in the Designer", async () => {
    const s = town({}, [bankClockWithCount()]);
    const out = await call(s, [{ name: "campaign", args: { action: "edit", part: "clock", id: "clk_d", data: { everyDays: 2 } } }]);
    expect(out.modifiedStoryData.campaign!.clocks[0].dayCount).toBeUndefined();
    const same = await call(s, [{ name: "campaign", args: { action: "edit", part: "clock", id: "clk_d", data: { name: "Bank" } } }]);
    expect(same.modifiedStoryData.campaign!.clocks[0].dayCount).toBe(60);
    const designer = applyDesignerCampaignWrite(
      s.campaign,
      { action: "edit", part: "clock", id: "clk_d", data: { everyDays: 2 } },
      { npcs: [], lore: [] } as unknown as Parameters<typeof applyDesignerCampaignWrite>[2],
    );
    expect(designer.ok && designer.campaign.clocks[0].dayCount).toBeUndefined();
  });

  function bankClockWithCount(): Clock {
    return clock({ id: "clk_d", name: "The bank", segments: 8, triggers: ["day"], everyDays: 90, dayCount: 60 });
  }

  const moveOn = { name: "increment_scene", args: { place: "The dock", days: 1 } };
  const oneShort = (triggers: Clock["triggers"], extra: Partial<Clock> = {}) =>
    town({ campaign: record({ style: "sandbox", clocks: [clock({ segments: 4, filled: 3, triggers, everyDays: 90, visible: false, ...extra })] }) });

  it("does not let a scene tick fill a warned or unannounced day clock across a dawn", async () => {
    const held = await call(oneShort(["day", "scene"]), [moveOn]);
    expect(held.modifiedStoryData.campaign!.clocks[0].filled).toBe(3);
    // In play, with no dawn crossed, the scene tick is as it was.
    const played = await call(oneShort(["day", "scene"]), [{ name: "increment_scene", args: { place: "The dock" } }]);
    expect(played.modifiedStoryData.campaign!.clocks[0].filled).toBe(4);
    const shown = await call(oneShort(["day", "scene"], { visible: true }), [moveOn]);
    expect(shown.modifiedStoryData.campaign!.clocks[0].filled).toBe(4);
    const warned = oneShort(["day", "scene"], { visible: true });
    warned.worldState = { turn: 0, jumps: 0, lastMove: {}, signs: [{ id: "mv_w", kind: "warning", clockId: "clk_a", arrives: "rumour", day: 3, turn: 0 }] };
    expect((await call(warned, [moveOn])).modifiedStoryData.campaign!.clocks[0].filled).toBe(3);
  });

  it("ticks an old campaign's clocks exactly as before, time or no time", async () => {
    for (const triggers of [["scene"], ["scene", "miss"]] as Clock["triggers"][]) {
      const out = await call(oneShort(triggers), [moveOn]);
      expect(out.modifiedStoryData.campaign!.clocks[0].filled).toBe(4);
    }
  });
});

describe("what the player never sees", () => {
  const hidden = () =>
    town({ scene: { parts: [] } }, [
      worldClock("clk_h", "fac_h", { filled: 3, onFill: "SECRETFATE" }),
      clock({ id: "clk_v", name: "Market day", segments: 6, triggers: ["day"], everyDays: 1, visible: true, onFill: "SECRETFATE" }),
    ]);
  const secrets = ["Ashcombe", "Lantern Guild", "River Court", "Plan clk_h", "SECRETFATE", "WHILE YOU WERE AWAY", "mv_"];

  it("puts signs only in the GM's context", async () => {
    stubUuids();
    const out = await call(hidden(), [skip(28)]);
    const r = out.results[0];
    expect(r.gmOnlyContext).toContain("WHILE YOU WERE AWAY");
    expect(r.gmOnlyContext).toContain("mv_");
    const open = [r.contextForStory, publicSummary(r), JSON.stringify(r.clockReports), out.storyContext].join("\n");
    for (const word of secrets) expect(open).not.toContain(word);
    expect(r.contextForStory).toContain('[Clock "Market day" 0/6 → 6/6 (day). FULL]');
    expect(publicSummary(r)).toContain('"Market day"');
  });

  it("resolves a sign with exactly the one line, whatever the GM says of it", async () => {
    const moved = await call(hidden(), [skip(1)]);
    const id = moved.modifiedStoryData.worldState!.signs[0].id;
    const out = await call(moved.modifiedStoryData, [
      { name: "resolve_random_event", args: { id, how_incorporated: "Ashcombe Holdings sent a man" } },
    ]);
    const r = out.results[0];
    expect((r.result as { message: string }).message).toBe("✓ Sign shown");
    expect(r.contextForStory).toBe("[State: ✓ Sign shown]");
    expect(publicSummary(r)).toBe("[State: ✓ Sign shown]");
    expect(out.storyContext).not.toContain("Ashcombe");
    expect(out.modifiedStoryData.worldState!.signs.some((s) => s.id === id)).toBe(false);
    const blocks = buildSavedTimeline(
      [{ role: "assistant", content: "", tool_calls: [{ id: r.toolCallId, function: { name: r.toolName, arguments: JSON.stringify({ id, how_incorporated: "Ashcombe Holdings sent a man" }) } }] }],
      new Map([[r.toolCallId, { ...r, contextForStory: r.contextForStory! }]]),
      true,
    );
    expect(JSON.stringify(blocks)).not.toContain("Ashcombe");
  });

  it("sends a guest no signs, clock counters or hidden clocks", async () => {
    const out = await call(hidden(), [skip(28)]);
    const s = out.modifiedStoryData;
    const guest = withGuestScene(withGuestCampaign(s));
    expect(guest.worldState).toBeUndefined();
    expect(JSON.stringify(guest.campaign)).not.toMatch(/announcedTurn|dayCount|everyDays|SECRETFATE|Plan clk_h/);
    expect(withGuestScene({ ...s, sceneState: undefined }).worldState).toBeUndefined();
    expect(s.worldState).toBeDefined();
  });

  it("leaves the story it was given alone, so Undo's snapshot holds", async () => {
    const before = hidden();
    const copy = structuredClone(before);
    await call(before, [skip(28)]);
    expect(before).toEqual(copy);
  });
});

describe("the neighbours", () => {
  it("rolls no tripwire in a turn the world moved", () => {
    const s = town({ agmtState: { chaosFactor: 5, sceneCount: 1, lastOracleTurn: 0 } as StoryData["agmtState"] });
    const input = {
      story: s,
      results: [{ toolName: "take_rest", success: true, worldMoved: true }],
      gmProse: "",
      playerLines: [],
      eventsBefore: [],
      resolvedThisTurn: false,
      sessionZero: false,
    };
    expect(evaluateTripwire(input, () => 0)).toMatchObject({ rolled: false, why: "the world moved" });
    expect(evaluateTripwire({ ...input, results: [{ toolName: "take_rest", success: true }] }, () => 0).rolled).toBe(true);
  });

  it("does not nag over clocks that move only with the calendar", () => {
    const hits = (triggers: Clock["triggers"]) => {
      const s = town({}, [worldClock("clk_h", "fac_h", { triggers })]);
      return runRung1({
        storyBefore: s,
        storyAfter: s,
        results: [],
        prose: "Quiet.",
        priorParts: Array.from({ length: 9 }, () => ({ content: "x", user: false })),
      } as unknown as Parameters<typeof runRung1>[0]).filter((h) => h.check === "pacing_clock");
    };
    expect(hits(["scene"])).toHaveLength(1);
    expect(hits(["day", "world", "manual"])).toEqual([]);
  });

  it("validates the two triggers", () => {
    const rec = town().campaign!;
    const ctx: ValidationContext = { isNew: true, record: rec, npcs: [], threads: [], beatsAllowed: false };
    const check = (data: Record<string, unknown>) => validatePart("clock", { name: "n", segments: 4, ...data }, ctx);
    expect(check({ triggers: ["day"] })).toMatchObject({ ok: false, error: expect.stringContaining("everyDays") });
    expect(check({ triggers: ["day"], everyDays: 366 }).ok).toBe(false);
    expect(check({ triggers: ["day"], everyDays: 7 })).toMatchObject({ ok: true, value: { everyDays: 7 } });
    expect(check({ triggers: ["scene"], everyDays: 7 })).not.toHaveProperty("value.everyDays");
    expect(check({ triggers: ["world"] })).toMatchObject({ ok: false, error: expect.stringContaining("link") });
    expect(check({ triggers: ["world"], link: { kind: "faction", id: "fac_h" } }).ok).toBe(true);
  });

  it("adds a day clock through the campaign tool and shows it in the brief", async () => {
    const out = await call(town({}, []), [
      { name: "campaign", args: { action: "add", part: "clock", data: { name: "The bank", segments: 8, triggers: ["day"], everyDays: 7 } } },
    ]);
    expect(out.results[0].success).toBe(true);
    expect(out.modifiedStoryData.campaign!.clocks[0].everyDays).toBe(7);
    expect(formatCampaignBrief(out.modifiedStoryData)).toContain("[every 7 days]");
  });

  it("leaves the approval hash alone as clocks count, and Restart clears both", () => {
    const rec = town().campaign!;
    const played = structuredClone(rec);
    played.clocks[0].announcedTurn = 4;
    played.clocks[0].dayCount = 4;
    expect(hashCampaignRecord(played)).toBe(hashCampaignRecord(rec));
    const fresh = resetCampaignPlayState(played).clocks[0];
    expect(fresh.announcedTurn).toBeUndefined();
    expect(fresh.dayCount).toBeUndefined();
  });
});

describe("a turn through the generation loop", () => {
  it("earns one set of moves across two rounds, and briefs the GM next turn", async () => {
    const play = async (s: StoryData, rounds: Parameters<typeof createMockGMFetch>[0]) => {
      const gm = createMockGMFetch(rounds);
      global.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
        if (String(url) === "/api/generate") {
          return { ok: true, json: async () => ({ content: "[]" }) } as unknown as Response;
        }
        return (gm.fetchMock as unknown as typeof fetch)(url as RequestInfo, init);
      }) as unknown as typeof fetch;
      const result = await generateStoryTurn(
        s,
        "We wait it out.",
        {
          storyModel: NARRATION_MODEL_KEY,
          toolsModel: NARRATION_MODEL_KEY,
          choicesModel: NARRATION_MODEL_KEY,
          enableTools: true,
          skipChoices: true,
          openRouterKey: "k",
        },
        {},
      );
      return { result, calls: gm.gmStageCalls() };
    };
    const s = town({
      sessionZeroActive: false,
      player_name: "Nik",
      lore: [{ title: "Sheet", content: "A thief.", type: "character_sheet", enabled: true }] as StoryData["lore"],
    });
    const first = await play(s, [
      { toolCalls: [{ name: "increment_scene", arguments: { same_scene: true, days: 3 } }] },
      { toolCalls: [{ name: "increment_scene", arguments: { same_scene: true, days: 10 } }] },
      { content: "Thirteen days pass at the mill." },
    ]);
    expect(s.sceneState!.time!.day).toBe(16);
    expect(s.worldState!.signs).toHaveLength(2);
    expect(s.worldState!.jumps).toBe(1);
    expect(JSON.stringify(first.result.gmResults?.map((r) => r.contextForStory))).not.toContain("WHILE YOU WERE AWAY");

    const second = await play(s, [{ content: "Rain on the mill roof." }]);
    const messages = second.calls[0].body.messages as { role: string; content: string }[];
    expect(messages[messages.length - 1].content).toContain("## WHILE YOU WERE AWAY");
    expect(messages[messages.length - 1].content).toContain(s.worldState!.signs[0].id);
    expect(messages[0].content).not.toContain("WHILE YOU WERE AWAY");
    // Each GM turn is counted, however many player lines it took.
    expect(s.worldState!.turn).toBe(1);
    // A turn with no GM action leaves the signs waiting.
    expect(s.worldState!.signs).toHaveLength(2);
  });
});
