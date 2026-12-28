/**
 * Everything that listens for `increment_scene` ignores a `same_scene`
 * correction (living world plan, W1's listener table), one test a row; and
 * where time moves, at the tool boundary.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { executeGMTools } from "@/app/misc/gmExecutor";
import { turnEventsFrom } from "@/app/misc/campaign/events";
import { isNewScene } from "@/app/misc/scene/state";
import { publicSummary } from "@/app/misc/turnTimeline";
import { sceneIncrementFlag } from "@/app/misc/judges/combined";
import { stubToolResult } from "@/app/misc/historyStubs";
import { generateStoryTurn } from "@/app/misc/generation";
import { NARRATION_MODEL_KEY } from "@/app/misc/reasoningTiers";
import type { StoryData } from "@/app/misc/structs";
import { createMockGMFetch } from "./helpers/mockGMFetch";
import { clock, record, run, story } from "./helpers/campaignFixtures";

const same = { name: "increment_scene", args: { same_scene: true, place: "The back room" } };
const fresh = { name: "increment_scene", args: { place: "The back room" } };

function played(): StoryData {
  return story({
    campaign: record({ style: "sandbox", clocks: [clock({ triggers: ["scene"] })] }),
    agmtState: { chaosFactor: 5, sceneCount: 3, skillCheckHistory: [], currentStreak: 0, lastChaosAdjustment: -999, tension: 5 },
    scene: { parts: [{ content: "x", user: false }], lastSceneBoundaryIndex: 0 } as StoryData["scene"],
    combatState: { active: true } as StoryData["combatState"],
  });
}

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

describe("a same_scene call", () => {
  it("is no scene clock event", async () => {
    const out = await run(played(), [same]);
    expect(isNewScene(out.results[0])).toBe(false);
    expect(turnEventsFrom(out.results[0])).toEqual([]);
    expect(out.modifiedStoryData.campaign!.clocks[0].filled).toBe(0);
    const moved = await run(played(), [fresh]);
    expect(isNewScene(moved.results[0])).toBe(true);
    expect(moved.modifiedStoryData.campaign!.clocks[0].filled).toBe(1);
  });

  it("does not run the Director Assistant", async () => {
    async function directorCalls(args: Record<string, unknown>): Promise<number> {
      const gm = createMockGMFetch([
        { toolCalls: [{ name: "increment_scene", arguments: args }] },
        { content: "The room is quiet." },
      ]);
      let calls = 0;
      global.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
        if (String(url) === "/api/generate") {
          if (String(init?.body).includes("spotlight-tracking layer")) calls++;
          return { ok: true, json: async () => ({ content: "[]" }) } as unknown as Response;
        }
        return (gm.fetchMock as unknown as typeof fetch)(url as RequestInfo, init);
      }) as unknown as typeof fetch;
      const s = story({
        sessionZeroActive: false,
        player_name: "Nik",
        lore: [{ title: "Sheet", content: "A thief.", type: "character_sheet", enabled: true }] as StoryData["lore"],
        threads: [{ id: "t1", title: "The ruins", description: "?", status: "active", createdAt: 0 }] as StoryData["threads"],
      });
      await generateStoryTurn(
        s,
        "I look around",
        {
          storyModel: NARRATION_MODEL_KEY,
          toolsModel: NARRATION_MODEL_KEY,
          choicesModel: NARRATION_MODEL_KEY,
          enableTools: true,
          skipChoices: true,
          replyLength: "medium",
          openRouterKey: "k",
        },
        {},
      );
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      return calls;
    }
    expect(await directorCalls({ same_scene: true })).toBe(0);
    expect(await directorCalls({})).toBeGreaterThan(0);
  });

  it("returns before the counter, check, chaos, tension, move, advice and boundary", async () => {
    const before = played();
    const after = (await run(before, [same])).modifiedStoryData;
    expect(after.agmtState).toEqual(before.agmtState);
    expect(after.pendingDirectorMoves).toBeUndefined();
    expect(after.pendingRandomEvents).toBeUndefined();
    expect(after.shownGMAdviceIds).toBeUndefined();
    expect(after.scene.lastSceneBoundaryIndex).toBe(0);
    expect(after.sceneState!.place).toBe("The back room");
  });

  it("leaves the narrator nothing but visible clock lines", async () => {
    const out = await run(played(), [same]);
    expect(publicSummary(out.results[0])).toBeNull();
    expect(publicSummary({ ...out.results[0], clockReports: [{ visible: true, line: "Clock 1/6" }] })).toBe("Clock 1/6");
    const moved = await run(played(), [{ name: "increment_scene", args: { present: ["Voss"] } }]);
    const told = publicSummary(moved.results[0])!;
    expect(told).toContain("Scene count");
    expect(told).not.toContain("Voss");
  });

  it("satisfies the missing-scene flag", () => {
    const on = { enabled: true, sensitivity: 2, triggersReset: false };
    expect(sceneIncrementFlag("The next morning, rain.", ["increment_scene"], on)).toBeNull();
  });

  it("is kept whole in the history", () => {
    const long = "word ".repeat(600);
    expect(stubToolResult("increment_scene", { same_scene: true }, long)).toBe(long);
  });
});

describe("time at the tool boundary", () => {
  const at = (part: "evening" | "morning", extra: Partial<StoryData> = {}) =>
    story({
      sceneState: { time: { day: 3, part }, present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 0 },
      ...extra,
    });

  it("moves with increment_scene, says so, and keeps its cursor across rounds", async () => {
    const first = await run(at("evening"), [{ name: "increment_scene", args: { days: 2 } }]);
    expect(first.results[0].contextForStory).toContain("[Time: Day 3, evening → Day 5, evening]");
    const next = await executeGMTools(
      [{ id: "c2", function: { name: "increment_scene", arguments: '{"same_scene":true,"days":2}' } }],
      first.modifiedStoryData,
      {},
      {},
      { turnTime: first.turnTime },
    );
    expect(next.modifiedStoryData.sceneState!.time).toEqual({ day: 7, part: "evening" });
  });

  it("starts the calendar without passing time, and leaves a story alone when nothing is asked", async () => {
    const out = await run(story(), [{ name: "increment_scene", args: { until: "night" } }]);
    expect(out.results[0].contextForStory).toContain("[Time: Day 1, night]");
    const plain = await run(story(), [{ name: "increment_scene", args: {} }]);
    expect(plain.modifiedStoryData.sceneState!.time).toBeUndefined();
  });

  const realms = (part: "evening" | "morning" | null) => {
    const s = part ? at(part) : story();
    s.systemState = {
      systemId: "fantastic-realms",
      sessionCount: 0,
      dedupKeys: [],
      fantasticRealms: { heroes: { nik: { feats: [], rewards: [] } } },
    };
    s.player_name = "Nik";
    s.lore = [];
    return s;
  };

  it("passes a realm's rest, and nothing with no calendar", async () => {
    const rest = { name: "take_rest", args: { realm: "Gloamreach" } };
    const out = await run(realms("evening"), [rest]);
    expect(out.modifiedStoryData.sceneState!.time).toEqual({ day: 24, part: "evening" });
    const none = await run(realms(null), [rest]);
    expect(none.results[0].success).toBe(true);
    expect(none.modifiedStoryData.sceneState).toBeUndefined();
  });

  it("ends a Blood & Bone night at dawn, but not from the morning", async () => {
    const bb = (part: "evening" | "morning") =>
      at(part, { systemState: { systemId: "blood-and-bone", sessionCount: 0, dedupKeys: [] } });
    const call = { name: "end_session", args: { reason: "the night is over" } };
    expect((await run(bb("evening"), [call])).modifiedStoryData.sceneState!.time).toEqual({ day: 4, part: "dawn" });
    expect((await run(bb("morning"), [call])).modifiedStoryData.sceneState!.time).toEqual({ day: 3, part: "morning" });
  });

  it("commits nothing from an aborted batch", async () => {
    const stop = new AbortController();
    stop.abort();
    const s = at("evening");
    const out = await executeGMTools(
      [{ id: "c", function: { name: "increment_scene", arguments: '{"days":2}' } }],
      s,
      {},
      {},
      { abortSignal: stop.signal },
    );
    expect(out.turnTime).toBeUndefined();
    expect(out.modifiedStoryData.sceneState!.time).toEqual({ day: 3, part: "evening" });
  });
});
