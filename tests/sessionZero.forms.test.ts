/**
 * Faster setup (docs/session-zero-fast-implementation-plan.md, slices 1 and 2):
 * the forms and their order, the one refusal, "you decide", "finish it for
 * me", the question limits, and the answers that survive a Stop or a crash.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeGMTools,
  type AskQuestionAnswer,
  type AskQuestionRequest,
  type GMInteractionHandlers,
} from "@/app/misc/gmExecutor";
import { buildSessionZeroBlock } from "@/app/misc/ai_staged";
import {
  applyKeptSetup,
  currentSetupForm,
  getCreationProgress,
  pickKeptSetup,
  type KeptSetup,
} from "@/app/misc/setupSteps";
import {
  markTurnStarted,
  readInterruptedTurn,
  recordTurnSetup,
  repairInterruptedStory,
  resetLiveTurnIdsForTests,
} from "@/app/misc/interruptedTurn";
import { IDBFactory } from "fake-indexeddb";
import { getLocalStory, saveLocalStory, saveSetupAnswers } from "@/app/misc/localStoryManager";
import { BLOOD_AND_BONE } from "@/app/misc/systems/blood-and-bone";
import { FANTASTIC_REALMS } from "@/app/misc/systems/fantastic-realms";
import type { BuiltinAdventure } from "@/app/misc/systems/types";
import type { SetupState, StoryData, StoryLore } from "@/app/misc/structs";

const PLAYERS = [
  { id: "a", name: "Ann", color: "red" },
  { id: "b", name: "Bo", color: "blue" },
  { id: "c", name: "Cy", color: "green" },
];

const couch = (n: number) =>
  n > 1
    ? ({ multiplayer: { enabled: true, couchPlayers: PLAYERS.slice(0, n) } } as Partial<StoryData>)
    : {};

function story(setup: SetupState, extra: Partial<StoryData> = {}): StoryData {
  return {
    story_name: "New Story",
    premise: "",
    player_name: "Nik",
    sessionZeroActive: true,
    scene: { parts: [] },
    lore: [],
    memory: [],
    npcs: [],
    setup,
    ...extra,
  } as unknown as StoryData;
}

/** The story a player would start from a real starter, stepping through setup. */
function starterStory(starter: BuiltinAdventure, players: number, setup: SetupState = { mode: "full" }): StoryData {
  const tpl = structuredClone(starter.adventure.storyTemplate!);
  return {
    ...tpl,
    story_name: "New Story",
    player_name: "Nik",
    sessionZeroActive: true,
    scene: { parts: [] },
    threads: [],
    lore: tpl.lore ?? [],
    npcs: tpl.npcs ?? [],
    memory: [],
    setup,
    ...couch(players),
  } as unknown as StoryData;
}

const systemStory = (system: "bb" | "fr", players: number): StoryData => {
  const note = (system === "bb" ? BLOOD_AND_BONE : FANTASTIC_REALMS).packs[0].notes[0];
  return story(
    { mode: "full" },
    {
      lore: [
        { title: note.title, type: note.type, content: note.content, libraryNoteId: note.id, enabled: true } as StoryLore,
      ],
      ...couch(players),
    },
  );
};

let n = 0;
const call = (name: string, args: Record<string, unknown>) => ({
  id: `c${++n}`,
  function: { name, arguments: JSON.stringify(args) },
});
const OPTS = [{ label: "A" }, { label: "B" }];

/** One question per (step, player) of the current form. */
function formQuestions(s: StoryData) {
  return currentSetupForm(s)!.items.map((m) => ({
    question: `${m.step.id}?`,
    intro: "Why it matters.",
    options: OPTS,
    setup_step: m.step.id,
    ...(m.player ? { target_player_name: m.player } : {}),
  }));
}

const answerAll = (r: AskQuestionRequest): AskQuestionAnswer => ({
  answers: r.questions.map(() => ({ selectedLabel: "A", skipped: false })),
});
const handlers = (
  answer: (r: AskQuestionRequest) => AskQuestionAnswer = answerAll,
  extra: GMInteractionHandlers = {},
): GMInteractionHandlers => ({ requestPlayerAnswer: async (r) => answer(r), ...extra });

const ask = (s: StoryData, questions: unknown[], h = handlers()) =>
  executeGMTools([call("ask_question", { questions })], s, {}, h);

/** Answers form after form until nothing is left; returns the keys and sizes. */
async function walk(start: StoryData) {
  let s = start;
  const keys: string[] = [];
  const sizes: number[] = [];
  for (let i = 0; i < 20 && currentSetupForm(s); i++) {
    keys.push(currentSetupForm(s)!.key);
    const questions = formQuestions(s);
    sizes.push(questions.length);
    const out = await ask(s, questions);
    expect(out.results[0].contextForStory).not.toContain("[ERROR");
    s = out.modifiedStoryData;
  }
  return { keys, sizes, story: s };
}

const byId = (list: BuiltinAdventure[], id: string) => list.find((x) => x.id === id)!;
const HOLLOW_HOUR = byId(BLOOD_AND_BONE.starters, "builtin:blood-and-bone:hollow-hour");
const WOLFWILLOW = byId(FANTASTIC_REALMS.starters, "builtin:fantastic-realms:wolfwillow-crossing");

describe("the forms of the real starters", () => {
  it("Blood & Bone, two players: four forms (one shared, three personal)", async () => {
    const { keys, sizes, story: end } = await walk(starterStory(HOLLOW_HOUR, 2));
    expect(keys).toEqual(["table:1", "player:1:a,b", "player:2:a,b", "player:3:a,b"]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(12);
    expect(getCreationProgress(end).missing).toEqual([]);
  });

  it("the other Blood & Bone starters are four forms too", async () => {
    for (const starter of BLOOD_AND_BONE.starters) {
      expect((await walk(starterStory(starter, 2))).keys).toHaveLength(4);
    }
  });

  it("Wolfwillow Crossing, two players: three forms", async () => {
    const { keys, sizes, story: end } = await walk(starterStory(WOLFWILLOW, 2));
    expect(keys).toEqual(["table:1", "player:1:a,b", "player:2:a,b"]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(12);
    expect(getCreationProgress(end).missing).toEqual([]);
  });

  it("the steps of each Blood & Bone form", async () => {
    let s = starterStory(HOLLOW_HOUR, 1);
    const forms: string[][] = [];
    while (currentSetupForm(s)) {
      forms.push(currentSetupForm(s)!.items.map((m) => m.step.id));
      s = (await ask(s, formQuestions(s))).modifiedStoryData;
    }
    expect(forms).toEqual([
      ["setting", "tone", "style", "tone_safety", "campaign_review"],
      ["kind", "path", "name_look", "drives"],
      ["archetype", "stats", "burden", "power", "gear"],
      ["vow", "connections", "history"],
    ]);
  });
});

describe("the form sequence", () => {
  it("an own campaign has two shared forms", async () => {
    const { keys } = await walk(story({ mode: "full" }));
    expect(keys).toEqual(["table:1", "table:2", "player:1:solo", "player:2:solo"]);
  });

  it("three players are asked in pairs", async () => {
    const { keys } = await walk(systemStory("fr", 3));
    expect(keys).toEqual([
      "table:1",
      "table:2",
      "player:1:a,b",
      "player:1:c",
      "player:2:a,b",
      "player:2:c",
    ]);
  });

  it("a player with a pre-made sheet is left out of the pairs", () => {
    const s = story(
      {
        mode: "full",
        premadeFor: ["a"],
        covered: { table: ["cohort", "setting", "tone", "style", "tone_safety", "campaign"], players: {} },
      },
      couch(3),
    );
    expect(currentSetupForm(s)!.key).toBe("player:1:b,c");
  });

  it("quick mode is one form of everything, and no mode has none", () => {
    expect(currentSetupForm(story({ mode: "quick" }))!.items.map((m) => m.step.id)).toEqual([
      "setting",
      "tone",
      "tone_safety",
    ]);
    expect(currentSetupForm(story({}))).toBeNull();
  });

  it("an old save mid-setup continues with the form holding its next step", () => {
    const s = systemStory("bb", 1);
    s.setup = {
      mode: "full",
      covered: {
        table: ["setting", "tone", "style", "tone_safety", "campaign"],
        players: { solo: ["kind", "archetype", "name_look", "path", "drives"] },
      },
    };
    expect(currentSetupForm(s)).toMatchObject({ key: "player:2:solo" });
    expect(currentSetupForm(s)!.items.map((m) => m.step.id)).toEqual(["stats", "burden", "power", "gear"]);
  });
});

describe("one call holds the form, refused once", () => {
  const one = [{ question: "Where?", intro: "Why.", options: OPTS, setup_step: "setting" }];

  it("refuses with what is missing, stores the key, then lets the same call through", async () => {
    const asked = vi.fn(answerAll);
    const first = await ask(story({ mode: "full" }), one, handlers(asked));
    expect(asked).not.toHaveBeenCalled();
    expect(first.results[0].success).toBe(false);
    expect(first.results[0].contextForStory).toContain("Left out: tone.");
    // The failed call's working copy carries the key into the next round.
    expect(first.modifiedStoryData.setup?.refusedForm).toBe("table:1");

    const second = await ask(first.modifiedStoryData, one, handlers(asked));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(second.modifiedStoryData.setup?.covered?.table).toEqual(["setting"]);
  });

  it("names a player left out and a player step outside the form", async () => {
    const s = systemStory("bb", 2);
    s.setup = { mode: "full", covered: { table: ["cohort", "setting", "tone", "style", "tone_safety", "campaign"], players: {} } };
    const questions = formQuestions(s).filter((q) => q.target_player_name === "Ann");
    const out = await ask(s, [...questions, { ...questions[0], setup_step: "vow" }]);
    const text = out.results[0].contextForStory;
    expect(text).toContain("Left out: kind (Bo), path (Bo), name_look (Bo), drives (Bo).");
    expect(text).toContain("Not part of this form: vow (Ann).");
    expect(text).toContain("target_player_name");
  });

  it("reports a missing intro in the same refusal", async () => {
    const out = await ask(story({ mode: "full" }), [{ question: "Where?", options: OPTS, setup_step: "setting" }]);
    expect(out.results[0].contextForStory).toContain("Left out: tone.");
    expect(out.results[0].contextForStory).toContain("Missing for: setting");
  });

  it("does not check an untagged call, quick mode or a finishing setup", async () => {
    for (const s of [story({ mode: "quick" }), story({ mode: "full", finish: true })]) {
      expect((await ask(s, one)).results[0].success).toBe(true);
    }
    const untagged = await ask(story({ mode: "full" }), [{ question: "Sure?", options: OPTS }]);
    expect(untagged.results[0].success).toBe(true);
  });
});

describe("you decide", () => {
  it("counts a delegated step, keeps the typed ones, and never delegates lines and veils", async () => {
    const s = story({ mode: "quick" });
    let seen: AskQuestionRequest | undefined;
    const out = await ask(
      s,
      formQuestions(s),
      handlers((r) => {
        seen = r;
        return {
          answers: [
            { skipped: false, delegated: true },
            { skipped: false, customText: "Grim" },
            { skipped: false, delegated: true },
          ],
        };
      }),
    );
    expect(seen?.setup).toBe(true);
    expect(seen?.questions.map((q) => !!q.no_delegate)).toEqual([false, false, true]);
    const setup = out.modifiedStoryData.setup!;
    expect(setup.covered?.table).toEqual(["setting", "tone"]);
    expect(setup.answers).toEqual([
      { step: "setting", items: [{ question: expect.any(String), answer: "You decide" }], delegated: true },
      { step: "tone", items: [{ question: expect.any(String), answer: "Grim" }] },
    ]);
    const context = out.results[0].contextForStory;
    expect(context).toContain('→ you decide: choose something that fits, and mark it "(chosen for you)" on the sheet');
    expect(context).toContain("tone_safety not recorded");
    const block = buildSessionZeroBlock(out.modifiedStoryData);
    expect(block).toContain("ANSWERS SO FAR:\n- Setting: You decide\n- Tone: Grim");
    expect(block).toContain('"(chosen for you)"');
  });

  it("a model cannot set no_delegate itself", async () => {
    let seen: AskQuestionRequest | undefined;
    await ask(
      story({ mode: "quick" }),
      [{ question: "Where?", options: OPTS, setup_step: "setting", no_delegate: true }],
      handlers((r) => ((seen = r), answerAll(r))),
    );
    expect(seen?.questions[0].no_delegate).toBeUndefined();
  });

  it("keeps each player's answers from one call, and adds a later question's", async () => {
    const s = systemStory("fr", 2);
    s.setup = { mode: "full", covered: { table: ["cohort", "setting", "tone", "style", "tone_safety", "campaign"], players: {} } };
    const out = await ask(s, formQuestions(s));
    expect(out.modifiedStoryData.setup?.answers?.filter((a) => a.step === "concept")).toEqual([
      { step: "concept", playerId: "a", player: "Ann", items: [{ question: expect.any(String), answer: "A" }] },
      { step: "concept", playerId: "b", player: "Bo", items: [{ question: expect.any(String), answer: "A" }] },
    ]);
    const again = await executeGMTools(
      [call("ask_question", { questions: [{ question: "Again?", intro: "x", options: OPTS, setup_step: "concept", target_player_name: "Bo" }] })],
      { ...out.modifiedStoryData, setup: { ...out.modifiedStoryData.setup, refusedForm: currentSetupForm(out.modifiedStoryData)!.key } },
      {},
      handlers(() => ({ answers: [{ skipped: false, customText: "A smith" }] })),
    );
    const concepts = again.modifiedStoryData.setup?.answers?.filter((a) => a.step === "concept");
    expect(concepts?.map((a) => a.items.map((i) => i.answer))).toEqual([["A"], ["A", "A smith"]]);
  });

  it("keeps what was answered of a step that is not covered yet", async () => {
    const s = story({ mode: "quick" });
    const q = { question: "Past?", options: OPTS, setup_step: "history" };
    const out = await ask(s, [q, { ...q, question: "Then?" }], handlers(() => ({
      answers: [{ skipped: false, customText: "A clerk" }, { skipped: true }],
    })));
    expect(out.modifiedStoryData.setup?.covered).toBeUndefined();
    expect(out.modifiedStoryData.setup?.answers).toEqual([
      { step: "history", playerId: "solo", player: "Nik", items: [{ question: "Past?", answer: "A clerk" }] },
    ]);
  });
});

describe("a step asked over two calls", () => {
  const q = (question: string) => ({ question, options: OPTS, setup_step: "tone_safety" });
  const say = (...answers: AskQuestionAnswer["answers"]) => handlers(() => ({ answers }));

  it("never loses a line when only the veils are asked again", async () => {
    const first = await ask(story({ mode: "quick" }), [q("Lines?"), q("Veils?")],
      say({ skipped: false, customText: "no spiders" }, { skipped: true }));
    const second = await ask(first.modifiedStoryData, [q("Veils?")], say({ skipped: false, customText: "none" }));
    expect(second.modifiedStoryData.setup?.answers?.[0].items).toEqual([
      { question: "Lines?", answer: "no spiders" },
      { question: "Veils?", answer: "none" },
    ]);
    expect(buildSessionZeroBlock(second.modifiedStoryData)).toContain("Lines? → no spiders; Veils? → none");
  });

  it("replaces the answer when the same question is asked again", async () => {
    const first = await ask(story({ mode: "quick" }), [q("Lines?")], say({ skipped: false, customText: "none" }));
    const second = await ask(first.modifiedStoryData, [q("lines? ")], say({ skipped: false, customText: "no gore" }));
    expect(second.modifiedStoryData.setup?.answers?.[0].items).toEqual([{ question: "lines? ", answer: "no gore" }]);
  });
});

it("the result carries the next form's hints, which the turn's prompt does not", async () => {
  const s = systemStory("fr", 2);
  s.setup = { mode: "full" };
  const out = await ask(s, formQuestions(s));
  for (const m of currentSetupForm(out.modifiedStoryData)!.items) {
    expect(out.results[0].contextForStory).toContain(m.step.hint);
  }
});

describe("finish it for me", () => {
  const finishing = (r: AskQuestionRequest): AskQuestionAnswer => ({
    finish: true,
    answers: r.questions.map((q) =>
      q.no_delegate ? { skipped: false, customText: "none" } : { skipped: false, delegated: true },
    ),
  });

  it("from every point of a setup, leaves nothing required once lines and veils are answered", async () => {
    let s = starterStory(HOLLOW_HOUR, 2);
    while (currentSetupForm(s)) {
      const done = await ask(s, formQuestions(s), handlers(finishing));
      expect(done.modifiedStoryData.setup?.finish).toBe(true);
      expect(done.results[0].contextForStory).toContain("The player asked you to finish the setup");
      const left = getCreationProgress(done.modifiedStoryData).missing.map((m) => m.step.id);
      const veils = done.modifiedStoryData.setup?.covered?.table.includes("tone_safety");
      expect(left).toEqual(veils ? [] : ["tone_safety"]);
      s = (await ask(s, formQuestions(s))).modifiedStoryData;
    }
  });

  it("requires only lines and veils, and tells the GM so", () => {
    const s = systemStory("bb", 2);
    s.setup = { mode: "full", finish: true };
    expect(currentSetupForm(s)!.items.map((m) => m.step.id)).toEqual(["tone_safety"]);
    const block = buildSessionZeroBlock(s);
    expect(block).toContain("MODE: finish it for me");
    expect(block).not.toContain("MODE: step by step");
    s.setup = { mode: "full", finish: true, covered: { table: ["tone_safety"], players: {} } };
    expect(currentSetupForm(s)).toBeNull();
  });
});

describe("how many questions a call may hold", () => {
  const many = (k: number) => Array.from({ length: k }, () => ({ question: "?", options: OPTS }));

  it("3 in play, 12 in setup", async () => {
    const asked = vi.fn(answerAll);
    const h = handlers(asked);
    const play = story({}, { sessionZeroActive: false });
    expect((await ask(play, many(3), h)).results[0].success).toBe(true);
    expect((await ask(play, many(4), h)).results[0].success).toBe(false);
    expect((await ask(story({ mode: "quick" }), many(12), h)).results[0].success).toBe(true);
    expect((await ask(story({ mode: "quick" }), many(13), h)).results[0].contextForStory).toContain("at most 12");
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

describe("onSetupAnswered", () => {
  it("fires with the answers before a later tool runs", async () => {
    const order: string[] = [];
    let kept: KeptSetup | undefined;
    const s = story({ mode: "quick" });
    await executeGMTools(
      [
        call("ask_question", { questions: formQuestions(s) }),
        call("ask_question", { questions: [{ question: "More?", options: OPTS }] }),
      ],
      s,
      {},
      {
        requestPlayerAnswer: async (r) => (order.push("ask"), answerAll(r)),
        onSetupAnswered: (k) => ((kept ??= k), order.push("kept")),
      },
    );
    expect(order).toEqual(["ask", "kept", "ask", "kept"]);
    expect(kept).toMatchObject({ mode: "quick", conceptDone: true, questionsAsked: 1 });
    expect(kept?.answers).toHaveLength(3);
    expect(kept && "approval" in kept).toBe(false);
  });

  it("does not fire when the turn was stopped during the pause", async () => {
    const stop = new AbortController();
    const onSetupAnswered = vi.fn();
    const s = story({ mode: "quick" });
    const out = await executeGMTools(
      [call("ask_question", { questions: formQuestions(s) })],
      s,
      {},
      { requestPlayerAnswer: async (r) => (stop.abort(), answerAll(r)), onSetupAnswered },
      { abortSignal: stop.signal },
    );
    expect(out.aborted).toBe(true);
    expect(onSetupAnswered).not.toHaveBeenCalled();
  });
});

describe("the answers survive", () => {
  const kept: KeptSetup = {
    mode: "full",
    covered: { table: ["setting"], players: {} },
    answers: [{ step: "setting", items: [{ question: "Where?", answer: "Vienna" }] }],
  };

  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    resetLiveTurnIdsForTests();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a killed turn's forms come back on load", () => {
    markTurnStarted({ storyId: "s", turnId: "t", mode: "new", text: "go", partsBefore: 0, startedAt: 1 });
    recordTurnSetup("s", "another-turn", { finish: true });
    recordTurnSetup("s", "t", kept);
    resetLiveTurnIdsForTests();
    const record = readInterruptedTurn("s", 2)!;
    expect(record.setup).toEqual(kept);
    const s = story({ mode: "full", referenceTitles: ["N"] }, { scene: { parts: [] } } as Partial<StoryData>);
    repairInterruptedStory(s, record);
    expect(s.setup).toEqual({ ...kept, referenceTitles: ["N"] });
  });

  it("are written into the saved story at once, and nothing else is", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const saved = story({ mode: "full", referenceTitles: ["N"] }, { scene: { parts: [] } } as Partial<StoryData>);
    await saveLocalStory("local_s", saved);
    await saveSetupAnswers("local_s", kept);
    const after = (await getLocalStory("local_s"))!.storyData;
    expect(after).toEqual({ ...saved, setup: { ...kept, referenceTitles: ["N"] } });
    await saveSetupAnswers("local_missing", kept);
    expect(await getLocalStory("local_missing")).toBeFalsy();
  });

  it("never reopen a story that has started", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const started = { ...story({}, { scene: { parts: [] } } as Partial<StoryData>), sessionZeroActive: false };
    await saveLocalStory("local_s", started);
    await saveSetupAnswers("local_s", kept);
    expect((await getLocalStory("local_s"))!.storyData).toEqual(started);
  });

  it("a restored pre-turn story takes them without changing the snapshot (Stop, Retry)", () => {
    const snapshot = story({ mode: "full", refusedForm: "table:1" });
    const restored = { ...snapshot };
    applyKeptSetup(restored, kept);
    expect(restored.setup).toEqual({ ...kept, refusedForm: "table:1" });
    expect(snapshot.setup).toEqual({ mode: "full", refusedForm: "table:1" });
    expect(currentSetupForm(restored)!.items.map((m) => m.step.id)).toEqual(["tone"]);
  });

  it("never carries the approval or the notes read, and leaves a started story alone", () => {
    const full = story({
      ...kept,
      approval: { sheetHash: "a", planHash: "b" },
      referenceTitles: ["N"],
      refusedForm: "table:1",
    });
    expect(pickKeptSetup(full)).toEqual(kept);
    const started = story({ mode: "full" }, { sessionZeroActive: false });
    applyKeptSetup(started, kept);
    expect(started.setup).toEqual({ mode: "full" });
  });
});
