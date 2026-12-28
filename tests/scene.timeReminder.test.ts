/**
 * The time reminder (living world W2): rung 1's `time_skip` check, and its one
 * re-ask inside generateStoryTurn's GM loop.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateStoryTurn, type GenerationOptions } from "@/app/misc/generation";
import { buildReask, runRung1, timeBoundaryOf } from "@/app/misc/judges/rung1";
import { renderHistoryPart } from "@/app/misc/historyStubs";
import { reconcileGmConversationAfterRewrite } from "@/app/misc/observer";
import { narrationCameFromGMStage } from "@/app/misc/turnTimeline";
import { NARRATION_MODEL_KEY } from "@/app/misc/reasoningTiers";
import type { SceneTime } from "@/app/misc/scene/time";
import type { Meter, ScenePart, StoryData, StoryLore } from "@/app/misc/structs";
import { createMockGMFetch, type ScriptedGMRound } from "./helpers/mockGMFetch";
import { clock, record, story } from "./helpers/campaignFixtures";

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

const MARK = "but the calendar still reads";
const DRAFT = "You bed down by the fire. The next morning the gulls wake you.";
const evening: SceneTime = { day: 3, part: "evening" };

const player = { user: true, role: "user", content: ">I wait" };
const reply = { user: false, role: "assistant", content: "So it goes." };

/** An opening, one full turn, and this turn's line. */
function played(moved?: number, extra: Partial<StoryData> = {}): StoryData {
  return story({
    player_name: "Nik",
    sessionZeroActive: false,
    campaign: record({ style: "sandbox", clocks: [clock({ triggers: ["scene"] })] }),
    agmtState: { chaosFactor: 5, sceneCount: 3, skillCheckHistory: [], currentStreak: 0, lastChaosAdjustment: -999, tension: 5 },
    scene: { parts: [reply, player, reply, player].map((p) => ({ ...p })) } as StoryData["scene"],
    sceneState: {
      place: "Salt Quay",
      time: evening,
      present: [],
      hidden: [],
      inPlay: [],
      startedAtPart: 0,
      rev: 1,
      ...(moved === undefined ? {} : { timeMovedAtPart: moved }),
    },
    lore: [{ title: "Sheet", content: "A thief.", type: "character_sheet", enabled: true }] as StoryData["lore"],
    ...extra,
  });
}

function hitsFor(s: StoryData, prose = DRAFT, after: StoryData = s) {
  return runRung1({
    storyBefore: s,
    storyAfter: after,
    results: [],
    prose,
    timeBoundary: timeBoundaryOf(s.scene.parts),
  }).filter((h) => h.check === "time_skip");
}

describe("the time_skip check", () => {
  it("fires on a skip the calendar missed", () => {
    const [hit] = hitsFor(played());
    expect(hit).toMatchObject({ verified: true, replacesProse: false });
    expect(hit.reask).toContain("same_scene: true");
    expect(hit.reask).toContain("Day 3, evening");
  });

  it("is quiet for a move in this turn or the previous one", () => {
    // Parts: opening, line, reply, this line. The previous turn moved at 2 or 3.
    expect(timeBoundaryOf(played().scene.parts)).toBe(1);
    for (const at of [2, 3, 4, 5]) expect(hitsFor(played(at)), String(at)).toHaveLength(0);
    // A move in the turn before that (the opening) does not count.
    expect(hitsFor(played(1))).toHaveLength(1);
    // Several player parts are one turn; a summary that shifts the count keeps it.
    const couch = played();
    couch.scene.parts = [reply, player, player, reply, player, player] as StoryData["scene"]["parts"];
    couch.sceneState!.timeMovedAtPart = 2;
    expect(hitsFor(couch)).toHaveLength(0);
    expect(hitsFor(played(0))).toHaveLength(1);
  });

  it("is quiet without a calendar, without a boundary, or when the time changed", () => {
    const none = played();
    delete none.sceneState!.time;
    expect(hitsFor(none)).toHaveLength(0);
    expect(hitsFor(story({}))).toHaveLength(0);
    const moved = played();
    moved.sceneState = { ...moved.sceneState!, time: { day: 4, part: "morning" } };
    expect(hitsFor(played(), DRAFT, moved)).toHaveLength(0);
    expect(runRung1({ storyBefore: played(), storyAfter: played(), results: [], prose: DRAFT })).not.toContainEqual(
      expect.objectContaining({ check: "time_skip" }),
    );
  });

  const at = (part: SceneTime["part"]) =>
    played(undefined, {
      player_name: "Ayla Reed",
      sceneState: { time: { day: 3, part }, present: [], hidden: [], inPlay: [], startedAtPart: 0, rev: 1 },
    });
  const skip = (prose: string, part: SceneTime["part"] = "morning", previousProse?: string) =>
    runRung1({
      storyBefore: at(part),
      storyAfter: at(part),
      results: [],
      prose,
      previousProse,
      playerNames: ["Ayla Reed"],
      timeBoundary: 1,
    }).filter((h) => h.check === "time_skip");

  it.each([
    "\"By nightfall we will be gone,\" she says.",
    "“Hours later the tide turns,” he reads from the almanac.",
    "Days later? Hardly.",
    "By dawn you must be across the river.",
    "Hours later you might regret this.",
    "The next morning is when the ferry would sail.",
    "A week later than agreed, the letter lies on the table.",
    "Days later she had found the body, and that was that.",
    "By dawn's early light you see the walls, pale.",
    "She will see you later.",
    "He promises to pay later.",
    "You remember it well. Weeks later you still do, she told you.",
    "By evening the lamps are lit along the quay.",
    "An hour later, you are still at the table.",
    "By dusk the gates close, and the watch turns stragglers away.",
    "By evening the tavern usually fills with dockhands.",
    "By noon the heat here is merciless.",
    "By midday he's always drunk.",
    "The next morning's tide takes the Heron out at six.",
    "The next evening is the feast of lanterns.",
    "By nightfall you'll be over the pass.",
    "By dawn they'd be halfway to Prague.",
    "By midday bring the ledger to the mill.",
    "Weeks later, people still talk about that night in 1987.",
    "A few minutes later you find the key.",
    "By dawn you’ll see the towers.",
    "She sleeps until noon and you sit by her.",
  ])("does not fire on %s", (prose) => {
    expect(skip(prose)).toHaveLength(0);
  });

  it.each([
    "Hours later, the rain stops.",
    "Several hours pass.",
    "Several hours later the fire is ash.",
    "Three days later the ship is in.",
    "*12 weeks later* the thaw comes.",
    "Two months later, the road opens.",
    "A week later the letter arrives.",
    "The following morning you wake to gulls.",
    "The following day the market opens.",
    "The next morning the gulls wake you.",
    "You bed down by the fire, and the next morning the gulls wake you.",
    "You sleep until dawn.",
    "You sleep until morning.",
    "By nightfall you reach the pass.",
    "By dawn we are on the river.",
    "By noon Ayla Reed is at the mill.",
    "You spend the week on the road.",
    "At dawn the next day the drums start.",
  ])("fires on %s", (prose) => {
    expect(skip(prose)).toHaveLength(1);
  });

  it.each([
    ["nightfall", "evening"],
    ["nightfall", "night"],
    ["dusk", "evening"],
    ["evening", "evening"],
    ["noon", "afternoon"],
    ["midday", "afternoon"],
    ["dawn", "dawn"],
  ] as const)("is quiet on 'by %s' when the calendar reads %s", (word, part) => {
    expect(skip(`By ${word} you are done.`, part)).toHaveLength(0);
    expect(skip(`By ${word} you are done.`, "small hours")).toHaveLength(1);
  });

  it("does not repeat itself on the turn after a skip the calendar never took", () => {
    expect(skip("Hours later, the rain stops.", "morning", "The next morning you wake.")).toHaveLength(0);
    expect(skip("Hours later, the rain stops.", "morning", "An hour later you eat.")).toHaveLength(1);
  });

  it("gives way to a graver hit", () => {
    const line = { check: "line" as const, verified: true, evidence: "", factIds: [], reask: "Line.", replacesProse: true };
    expect(buildReask([...hitsFor(played()), line])).toMatchObject({ message: "Line.", hits: [line] });
    expect(buildReask(hitsFor(played()))!.replacesProse).toBe(false);
  });
});

describe("the reminder inside a turn", () => {
  const options: GenerationOptions = {
    storyModel: NARRATION_MODEL_KEY,
    toolsModel: NARRATION_MODEL_KEY,
    choicesModel: NARRATION_MODEL_KEY,
    enableTools: true,
    skipChoices: true,
    openRouterKey: "k",
  };

  async function play(s: StoryData, rounds: ScriptedGMRound[], extra: Partial<GenerationOptions> = {}) {
    const gm = createMockGMFetch(rounds);
    let director = 0;
    const live: string[] = [];
    global.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url) === "/api/generate") {
        if (String(init?.body).includes("spotlight-tracking layer")) director++;
        return { ok: true, json: async () => ({ content: "[]" }) } as unknown as Response;
      }
      return (gm.fetchMock as unknown as typeof fetch)(url as RequestInfo, init);
    }) as unknown as typeof fetch;
    const result = await generateStoryTurn(s, "I wait", { ...options, ...extra }, {
      onLiveNarrationUpdate: (text) => live.push(text),
    });
    await new Promise((r) => setTimeout(r, 20));
    return { result, calls: gm.gmStageCalls(), director, live };
  }

  const asked = (body: { messages: { role: string; content: string }[] }) =>
    body.messages.filter((m) => m.role === "user" && m.content?.includes(MARK)).length;

  it.each([
    ["as asked", { same_scene: true, until: "morning" }],
    ["without same_scene", { until: "morning" }],
  ])("moves the calendar %s, with no new scene, and shows the draft once", async (_name, args) => {
    const s = played();
    const { result, calls, director, live } = await play(s, [
      { content: DRAFT },
      { content: "Recording that.", toolCalls: [{ name: "increment_scene", arguments: args }] },
      { content: "ok" },
    ]);
    expect(calls).toHaveLength(3);
    expect(asked(calls[1].body)).toBe(1);
    expect(calls[1].body.toolChoice).toBe("auto");
    expect(s.sceneState!.time).toEqual({ day: 4, part: "morning" });
    expect(s.agmtState).toMatchObject({ sceneCount: 3, chaosFactor: 5, tension: 5 });
    expect(s.campaign!.clocks[0].filled).toBe(0);
    expect(director).toBe(0);
    expect(result.content).toBe(DRAFT);
    const saved = (result.scenePart.gmConversation ?? []) as { role: string; content: string }[];
    const prose = saved.filter((m) => m.role === "assistant").map((m) => m.content ?? "").join("\n");
    expect(prose.split("gulls wake you").length - 1).toBe(1);
    expect(prose).not.toContain("Recording that.");
    expect(narrationCameFromGMStage(result.scenePart.gmConversation, result.content)).toBe(true);
    expect(live.join("|")).not.toMatch(/Recording that|\|ok/);
  });

  it("is sent once, can be declined, and rolls no dice", async () => {
    const s = played();
    const { result, calls } = await play(s, [
      { content: DRAFT },
      { toolCalls: [{ id: "die", name: "formula_roll", arguments: { formulas: ["1d6"], reason: "x" } }] },
      { content: "ok" },
    ]);
    expect(calls).toHaveLength(3);
    expect(asked(calls[2].body)).toBe(1);
    expect((result.gmResults ?? []).some((r) => r.toolName === "formula_roll")).toBe(false);
    expect(s.sceneState!.time).toEqual(evening);
    expect(result.content).toBe(DRAFT);
  });

  it("is not sent after a move last turn, in session zero, or without two rounds left", async () => {
    expect((await play(played(3), [{ content: DRAFT }])).calls).toHaveLength(1);
    expect((await play(played(), [{ content: DRAFT }], { maxToolLoops: 1 })).calls).toHaveLength(1);
    const zero = await play(played(undefined, { sessionZeroActive: true }), [
      { content: DRAFT },
      { content: "Still setup." },
      { content: "More setup." },
    ]);
    for (const c of zero.calls) expect(asked(c.body)).toBe(0);
  });
});

describe("the saved turn after a re-ask that made calls", () => {
  const options: GenerationOptions = {
    storyModel: NARRATION_MODEL_KEY,
    toolsModel: NARRATION_MODEL_KEY,
    choicesModel: NARRATION_MODEL_KEY,
    enableTools: true,
    skipChoices: true,
    openRouterKey: "k",
  };
  const move = { name: "increment_scene", arguments: { same_scene: true, until: "morning" } };

  async function play(
    s: StoryData,
    rounds: ScriptedGMRound[],
    extra: Partial<GenerationOptions> = {},
    callbacks: Parameters<typeof generateStoryTurn>[3] = {},
  ) {
    const gm = createMockGMFetch(rounds);
    global.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url) === "/api/generate") {
        return { ok: true, json: async () => ({ content: "[]" }) } as unknown as Response;
      }
      return (gm.fetchMock as unknown as typeof fetch)(url as RequestInfo, init);
    }) as unknown as typeof fetch;
    const result = await generateStoryTurn(s, "I wait", { ...options, ...extra }, callbacks);
    return { result, calls: gm.gmStageCalls() };
  }

  const replayed = (part: ScenePart) => renderHistoryPart(part, 0);
  const times = (part: ScenePart, text: string) =>
    replayed(part).map((m) => m.content).join("\n").split(text).length - 1;
  /** Ends on prose, and no assistant message is empty of both words and calls. */
  const wellFormed = (part: ScenePart) => {
    const messages = replayed(part);
    const last = messages[messages.length - 1];
    expect(last.role).toBe("assistant");
    expect(last.tool_calls).toBeUndefined();
    for (const m of messages) {
      if (m.role === "assistant") expect(Boolean(m.content.trim()) || Boolean(m.tool_calls?.length)).toBe(true);
    }
  };

  it("replays the draft once after the time reminder, and after a rewrite of it", async () => {
    const { result } = await play(played(), [{ content: DRAFT }, { toolCalls: [move] }, { content: "ok" }]);
    expect(times(result.scenePart, "gulls wake you")).toBe(1);
    wellFormed(result.scenePart);
    const rewritten: ScenePart = {
      ...result.scenePart,
      content: "Morning comes, grey.",
      gmConversation: reconcileGmConversationAfterRewrite(result.scenePart.gmConversation, "Morning comes, grey.", {
        type: "response_length",
        severity: "major",
        detail: "long",
      } as Parameters<typeof reconcileGmConversationAfterRewrite>[2]),
    };
    expect(times(rewritten, "Morning comes, grey.")).toBe(1);
    expect(times(rewritten, "gulls wake you")).toBe(0);
  });

  it("replays it once when the round limit cuts off the acknowledgement", async () => {
    const { result, calls } = await play(
      played(),
      [{ content: DRAFT }, { toolCalls: [move] }, { toolCalls: [{ name: "get_game_state", arguments: {} }] }],
      { maxToolLoops: 3 },
    );
    expect(calls).toHaveLength(3);
    expect(result.content).toBe(DRAFT);
    expect(times(result.scenePart, "gulls wake you")).toBe(1);
    wellFormed(result.scenePart);
  });

  it("replays it once after the damage contract", async () => {
    const hero = { name: "Ayla", rewards: [], feats: [{ id: "ft_1", wording: "Sword", burned: false }] };
    const s = played(3, {
      lore: [
        { title: "Fantastic Realms — Core", content: "Rules.", type: "dm_instructions", libraryNoteId: "builtin:fantastic-realms:core" },
      ] as StoryLore[],
      diceMode: "manual",
      meters: [{ id: "goblin::hearts", owner: "Goblin", name: "Hearts", min: 0, max: 5, cap: 5, floor: 0, value: 3 }] as Meter[],
      systemState: { sessionCount: 0, dedupKeys: [], systemId: "fantastic-realms", fantasticRealms: { heroes: { ayla: hero } } },
    });
    const { result, calls } = await play(s, [
      { toolCalls: [{ name: "feat_roll", arguments: { hero: "Ayla", feats: ["Sword"], dc: 2, reason: "x", target: "Goblin", dice: [5, 6] } }] },
      { content: "Your blade bites the goblin deep." },
      { toolCalls: [{ name: "manage_meter", arguments: { action: "adjust", owner: "Goblin", meter: "Hearts", by: -1, reason: "damage" } }] },
      { content: "Recorded." },
    ]);
    expect(calls).toHaveLength(4);
    expect(times(result.scenePart, "bites the goblin")).toBe(1);
    wellFormed(result.scenePart);
  });

  const pausing = {
    name: "ask_question",
    arguments: { questions: [{ header: "Way", question: "Which way?", options: [{ label: "North" }, { label: "South" }] }] },
  };
  const answer = {
    onAskQuestion: async () => [{ header: "Way", question: "Which way?", selectedLabel: "North" }],
  } as unknown as Parameters<typeof generateStoryTurn>[3];

  it("keeps a released first part, and replays each stretch once", async () => {
    const { result } = await play(
      played(),
      [{ content: "The gate opens.", toolCalls: [pausing] }, { content: DRAFT }, { toolCalls: [move] }, { content: "ok" }],
      {},
      answer,
    );
    expect(result.content).toContain("The gate opens.");
    expect(times(result.scenePart, "The gate opens.")).toBe(1);
    expect(times(result.scenePart, "gulls wake you")).toBe(1);
    wellFormed(result.scenePart);
  });

  it("sees a skip that a pause already released", async () => {
    const s = played();
    const { result, calls } = await play(
      s,
      [{ content: DRAFT, toolCalls: [pausing] }, { content: "Which is it to be?" }, { toolCalls: [move] }, { content: "ok" }],
      {},
      answer,
    );
    expect(calls).toHaveLength(4);
    expect(s.sceneState!.time).toEqual({ day: 4, part: "morning" });
    expect(times(result.scenePart, "gulls wake you")).toBe(1);
    expect(times(result.scenePart, "Which is it to be?")).toBe(1);
  });
});
