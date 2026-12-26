import { isPortraitBeingPainted, schedulePortraits, withPortraitLock } from "@/app/misc/portraitQueue";
import { snapshotFaces, visibleTurns } from "@/app/misc/recentFaces";
import { executeGMTools } from "@/app/misc/gmExecutor";

/**
 * The picture queue (imageJobs.ts): first in first out and one at a time; a
 * finished picture lands on the CURRENT StoryData, not the copy it was queued
 * against; the cost is recorded at the catalog price on the turn that asked;
 * Stop cancels by turn; one retry on busy and none on declined; and every
 * terminal state writes a Debug Logs line. No network: the provider calls and
 * the store are injected.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

const logSpy = vi.hoisted(() => ({
  action: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/app/misc/logger", () => ({ logger: logSpy }));

import {
  BUSY_RETRY_DELAY_MS,
  buildImagePrompt,
  cancelImageJobsForTurn,
  characterLine,
  enqueueImageJob,
  getImageJobState,
  resetImageJobsForTests,
  subscribeImageJobs,
  type ImageJobDeps,
  type ImageJobIO,
  type ImageJobRequest,
  type ImageJobState,
} from "@/app/misc/imageJobs";
import { DEFAULT_IMAGE_SETTINGS } from "@/app/misc/imageSettings";
import { beginTurnCost, getTurnCostReport } from "@/app/misc/turnCost";
import type { StoryData } from "@/app/misc/structs";
import type { StoredImage } from "@/app/misc/imageStore";

const PNG_URI = "data:image/png;base64,iVBORw0KGgo=";

function story(): StoryData {
  return {
    story_name: "S",
    player_name: "Hero",
    premise: "",
    scene: {
      parts: [
        { id: "p1", content: "The harbour wakes.", user: false, role: "assistant", imageUrl: "" },
      ],
    },
    npcs: [
      {
        id: "n1",
        name: "Kessa",
        description: "A tall smuggler with a scarred chin.",
        role: "",
        status: "alive",
        relationship: "",
        attitude: "neutral",
        createdAt: 0,
      },
    ],
    lore: [
      { title: "Hero sheet", type: "character_sheet", content: "A weathered sailor." },
      { title: "Harbour", content: "x" },
    ],
  } as unknown as StoryData;
}

type FalResult = Awaited<ReturnType<ImageJobIO["generateFal"]>>;

interface Harness {
  deps: ImageJobDeps;
  current: { sd: StoryData };
  saved: StoredImage[];
  falCalls: { model: string; prompt: string; signal?: AbortSignal }[];
  sleeps: number[];
  settled: { id: string; state: ImageJobState }[];
  setFal: (fn: ImageJobIO["generateFal"]) => void;
  setOther: (fn: ImageJobIO["generateOther"]) => void;
  otherCalls: { signal?: AbortSignal }[];
}

function harness(): Harness {
  const current = { sd: story() };
  const saved: StoredImage[] = [];
  const falCalls: Harness["falCalls"] = [];
  const sleeps: number[] = [];
  const settled: Harness["settled"] = [];
  let fal: ImageJobIO["generateFal"] = async () => ({
    ok: true,
    dataUri: PNG_URI,
    width: 1024,
    height: 768,
  });
  let other: ImageJobIO["generateOther"] = async () => ({ ok: true, dataUri: PNG_URI });
  const otherCalls: Harness["otherCalls"] = [];
  let n = 0;
  const deps: ImageJobDeps = {
    keys: { falKey: "k" },
    getSettings: () => DEFAULT_IMAGE_SETTINGS,
    getStoryData: () => current.sd,
    patchStoryData: (fn) => {
      current.sd = fn(current.sd);
    },
    onSettled: (id, state) => settled.push({ id, state }),
    io: {
      generateFal: (req) => {
        falCalls.push({ model: req.model, prompt: req.prompt, signal: req.signal });
        return fal(req);
      },
      generateOther: (req) => {
        otherCalls.push({ signal: req.signal });
        return other(req);
      },
      saveImage: async (img) => {
        saved.push(img);
      },
      getImage: async () => null,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      newId: () => `job-${++n}`,
    },
  };
  return {
    deps,
    current,
    saved,
    falCalls,
    sleeps,
    settled,
    setFal: (f) => (fal = f),
    setOther: (f) => (other = f),
    otherCalls,
  };
}

function request(overrides: Partial<ImageJobRequest> = {}): ImageJobRequest {
  return {
    storyId: "story-1",
    subject: "scene",
    description: "Dawn light on the harbour",
    featuring: [],
    target: { kind: "scenePart", partId: "p1" },
    requestedBy: "gm",
    ...overrides,
  };
}

/** Waits until a job reaches a terminal state. */
function untilSettled(jobId: string): Promise<ImageJobState> {
  return new Promise((resolve) => {
    const check = () => {
      const s = getImageJobState(jobId);
      if (s && s.status !== "pending") return resolve(s);
    };
    check();
    const off = subscribeImageJobs((id) => {
      if (id === jobId) {
        const s = getImageJobState(jobId);
        if (s && s.status !== "pending") {
          off();
          resolve(s);
        }
      }
    });
  });
}

beforeEach(() => {
  resetImageJobsForTests();
  logSpy.action.mockClear();
  logSpy.warn.mockClear();
  logSpy.error.mockClear();
});

describe("queue order", () => {
  it("runs one job at a time, first in first out", async () => {
    const h = harness();
    const releases: Array<(r: FalResult) => void> = [];
    h.setFal(
      () =>
        new Promise<FalResult>((resolve) => {
          releases.push(resolve);
        }),
    );
    const a = enqueueImageJob(request({ description: "first" }), h.deps);
    const b = enqueueImageJob(request({ description: "second" }), h.deps);
    await vi.waitFor(() => expect(h.falCalls).toHaveLength(1));
    // The second has not started while the first is still painting.
    expect(h.falCalls[0].prompt).toContain("first");
    expect(getImageJobState(b)).toEqual({ status: "pending" });

    releases[0]({ ok: true, dataUri: PNG_URI, width: 1024, height: 768 });
    await untilSettled(a);
    await vi.waitFor(() => expect(h.falCalls).toHaveLength(2));
    expect(h.falCalls[1].prompt).toContain("second");
    releases[1]({ ok: true, dataUri: PNG_URI, width: 1024, height: 768 });
    expect(await untilSettled(b)).toEqual({ status: "done", imageId: b });
    expect(h.saved.map((s) => s.id)).toEqual([a, b]);
  });
});

describe("attaching to the current StoryData", () => {
  it("adds the card at once and keeps whatever the turn did meanwhile", async () => {
    const h = harness();
    let release!: (r: FalResult) => void;
    h.setFal(() => new Promise<FalResult>((r) => (release = r)));
    const id = enqueueImageJob(request({ requestedBy: "player" }), h.deps);

    // The card exists as soon as the job is queued, so it survives a reload.
    expect(h.current.sd.scene.parts[0].images).toEqual([
      { imageId: id, requestedBy: "player", description: "Dawn light on the harbour" },
    ]);

    // The turn moves on while the picture paints: a new part, an edited NPC.
    h.current.sd = {
      ...h.current.sd,
      scene: {
        parts: [
          ...h.current.sd.scene.parts,
          { id: "p2", content: "Next turn", user: false, role: "assistant", imageUrl: "" },
        ],
      },
      npcs: h.current.sd.npcs.map((n) => ({ ...n, description: "edited since" })),
    } as StoryData;

    await vi.waitFor(() => expect(h.falCalls).toHaveLength(1));
    release({ ok: true, dataUri: PNG_URI, width: 1024, height: 768 });
    await untilSettled(id);

    // Nothing the turn did was undone, and the ref was not added twice.
    expect(h.current.sd.scene.parts).toHaveLength(2);
    expect(h.current.sd.npcs[0].description).toBe("edited since");
    expect(h.current.sd.scene.parts[0].images).toHaveLength(1);
  });

  it("puts a finished portrait on the NPC, the player and a note", async () => {
    const h = harness();
    const npc = enqueueImageJob(
      request({ subject: "npc", target: { kind: "npc", npcId: "n1" }, skipInitialAttach: true }),
      h.deps,
    );
    await untilSettled(npc);
    const player = enqueueImageJob(
      request({ subject: "player", target: { kind: "player" }, skipInitialAttach: true }),
      h.deps,
    );
    await untilSettled(player);
    const lore = enqueueImageJob(
      request({ subject: "location", target: { kind: "lore", loreTitle: "Harbour" }, skipInitialAttach: true }),
      h.deps,
    );
    await untilSettled(lore);
    expect(h.current.sd.npcs[0].portraitImageId).toBe(npc);
    expect(h.current.sd.playerPortraitImageId).toBe(player);
    expect(h.current.sd.lore.find((l) => l.title === "Harbour")?.imageId).toBe(lore);
  });

  it("does not patch StoryData when queued with skipInitialAttach (the GM executor's clone)", () => {
    const h = harness();
    h.setFal(() => new Promise<FalResult>(() => {}));
    enqueueImageJob(request({ skipInitialAttach: true }), h.deps);
    expect(h.current.sd.scene.parts[0].images).toBeUndefined();
  });

  it("takes a pending portrait id back off the NPC when the picture does not come", async () => {
    const h = harness();
    h.setFal(async () => ({ ok: false, kind: "failed", message: "boom" }));
    const id = enqueueImageJob(
      request({ subject: "npc", target: { kind: "npc", npcId: "n1" } }),
      h.deps,
    );
    // Pending id was attached at once...
    expect(h.current.sd.npcs[0].portraitImageId).toBe(id);
    await untilSettled(id);
    // ...and removed when the job failed, so the GM may try again.
    expect(h.current.sd.npcs[0].portraitImageId).toBeUndefined();
  });
});

describe("cost", () => {
  it("records the picture at the catalog price on the turn that asked", async () => {
    const h = harness();
    const turn = beginTurnCost();
    beginTurnCost(); // a later turn is now open; the picture must still bill to `turn`
    const id = enqueueImageJob(request({ costTurnId: turn }), h.deps);
    await untilSettled(id);
    const report = getTurnCostReport(turn)!;
    const image = report.byStage.find((s) => s.stage === "image")!;
    expect(image.calls).toBe(1);
    expect(image.costUsd).toBeCloseTo(0.03, 6);
    expect(report.entries[0].modelKey).toBe("FLUX.2 [pro]");
    expect(report.hasUnpricedCalls).toBe(false);
  });

  it("bills nothing for a declined picture", async () => {
    const h = harness();
    const turn = beginTurnCost();
    h.setFal(async () => ({ ok: false, kind: "declined", message: "no" }));
    await untilSettled(enqueueImageJob(request({ costTurnId: turn }), h.deps));
    expect(getTurnCostReport(turn)!.calls).toBe(0);
  });

  it("stores the picture with its prompt, model and price for Regenerate", async () => {
    const h = harness();
    const id = enqueueImageJob(request(), h.deps);
    await untilSettled(id);
    expect(h.saved[0]).toMatchObject({
      id,
      storyId: "story-1",
      subject: "scene",
      provider: "fal",
      model: "FLUX.2 [pro]",
      costUsd: 0.03,
    });
    expect(h.saved[0].prompt).toContain("Dawn light on the harbour");
    expect(h.saved[0].prompt).toContain("Style: painterly digital illustration");
  });
});

describe("cancel by turn", () => {
  it("drops queued pictures of that turn and aborts the one painting", async () => {
    const h = harness();
    h.setFal(
      (req) =>
        new Promise<FalResult>((resolve) => {
          req.signal?.addEventListener("abort", () =>
            resolve({ ok: false, kind: "cancelled", message: "Cancelled" }),
          );
        }),
    );
    const turnA = beginTurnCost();
    const first = enqueueImageJob(request({ costTurnId: turnA }), h.deps);
    const second = enqueueImageJob(request({ costTurnId: turnA }), h.deps);
    await vi.waitFor(() => expect(h.falCalls).toHaveLength(1));

    cancelImageJobsForTurn(turnA);

    expect(await untilSettled(first)).toEqual({ status: "failed", message: "Cancelled" });
    expect(await untilSettled(second)).toEqual({ status: "failed", message: "Cancelled" });
    // The queued one never reached the provider, and nothing was saved or billed.
    expect(h.falCalls).toHaveLength(1);
    expect(h.saved).toHaveLength(0);
  });

  it("leaves other turns' pictures alone", async () => {
    const h = harness();
    const turnA = beginTurnCost();
    const turnB = beginTurnCost();
    h.setFal(async () => ({ ok: true, dataUri: PNG_URI, width: 1024, height: 768 }));
    const id = enqueueImageJob(request({ costTurnId: turnB }), h.deps);
    cancelImageJobsForTurn(turnA);
    expect((await untilSettled(id)).status).toBe("done");
  });

  it("an aborted caller signal cancels the job", async () => {
    const h = harness();
    const controller = new AbortController();
    controller.abort();
    const id = enqueueImageJob(request({ signal: controller.signal }), h.deps);
    expect(await untilSettled(id)).toEqual({ status: "failed", message: "Cancelled" });
    expect(h.falCalls).toHaveLength(0);
  });
});

describe("retries", () => {
  it("retries once after 3 seconds when fal is busy", async () => {
    const h = harness();
    let calls = 0;
    h.setFal(async () => {
      calls++;
      return calls === 1
        ? { ok: false, kind: "busy", message: "busy" }
        : { ok: true, dataUri: PNG_URI, width: 1024, height: 768 };
    });
    const id = enqueueImageJob(request(), h.deps);
    expect((await untilSettled(id)).status).toBe("done");
    expect(calls).toBe(2);
    expect(h.sleeps).toEqual([BUSY_RETRY_DELAY_MS]);
  });

  it("gives up after a second busy", async () => {
    const h = harness();
    h.setFal(async () => ({ ok: false, kind: "busy", message: "busy" }));
    const id = enqueueImageJob(request(), h.deps);
    expect((await untilSettled(id)).status).toBe("failed");
    expect(h.falCalls).toHaveLength(2);
  });

  it("never retries a declined picture", async () => {
    const h = harness();
    h.setFal(async () => ({
      ok: false,
      kind: "declined",
      message: "declined",
      categories: ["gore"],
    }));
    const id = enqueueImageJob(request(), h.deps);
    expect(await untilSettled(id)).toEqual({
      status: "declined",
      message: "declined",
      categories: ["gore"],
    });
    expect(h.falCalls).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
    expect(h.saved).toHaveLength(0);
  });
});

describe("a job never fails silently", () => {
  it("logs a line for done, declined and failed, and notifies the page", async () => {
    const h = harness();
    await untilSettled(enqueueImageJob(request(), h.deps));
    expect(logSpy.action).toHaveBeenCalledWith(
      expect.stringContaining("done"),
      expect.anything(),
    );

    h.setFal(async () => ({ ok: false, kind: "declined", message: "no" }));
    await untilSettled(enqueueImageJob(request(), h.deps));
    expect(logSpy.warn).toHaveBeenCalledWith(
      expect.stringContaining("declined"),
      expect.anything(),
    );

    h.setFal(async () => ({ ok: false, kind: "key", message: "fal rejected the key." }));
    await untilSettled(enqueueImageJob(request(), h.deps));
    expect(logSpy.error).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.objectContaining({ message: "fal rejected the key." }),
    );

    expect(h.settled.map((s) => s.state.status)).toEqual(["done", "declined", "failed"]);
  });

  it("fails visibly when no provider key is set", async () => {
    const h = harness();
    const id = enqueueImageJob(request(), { ...h.deps, keys: {} });
    const state = await untilSettled(id);
    expect(state.status).toBe("failed");
    expect(logSpy.error).toHaveBeenCalled();
  });

  it("fails visibly when the picture cannot be saved", async () => {
    const h = harness();
    const id = enqueueImageJob(request(), {
      ...h.deps,
      io: {
        ...h.deps.io,
        saveImage: async () => {
          throw new Error("quota");
        },
      },
    });
    const state = await untilSettled(id);
    expect(state).toMatchObject({ status: "failed" });
    expect(h.saved).toHaveLength(0);
  });
});

describe("regenerate", () => {
  it("reuses the id and the saved prompt, skipping the builder", async () => {
    const h = harness();
    const id = enqueueImageJob(
      request({ reuseId: "old-picture", finalPrompt: "EXACT SAVED PROMPT" }),
      h.deps,
    );
    expect(id).toBe("old-picture");
    await untilSettled(id);
    expect(h.falCalls[0].prompt).toBe("EXACT SAVED PROMPT");
    expect(h.saved[0].id).toBe("old-picture");
  });
});

describe("engine review: DeepInfra and OpenRouter jobs can be cancelled", () => {
  it("hands the job's abort signal to the provider call", async () => {
    const h = harness();
    const id = enqueueImageJob(request(), { ...h.deps, keys: { deepInfraKey: "d" } });
    await untilSettled(id);
    expect(h.otherCalls[0].signal).toBeInstanceOf(AbortSignal);
  });

  it("drops a picture that arrives after the job was cancelled: not saved, billed or attached", async () => {
    const h = harness();
    const turn = beginTurnCost();
    let release!: (r: { ok: true; dataUri: string }) => void;
    h.setOther(() => new Promise((r) => (release = r)));
    const id = enqueueImageJob(request({ costTurnId: turn }), { ...h.deps, keys: { deepInfraKey: "d" } });
    await vi.waitFor(() => expect(h.otherCalls).toHaveLength(1));

    cancelImageJobsForTurn(turn, "gm");
    release({ ok: true, dataUri: PNG_URI }); // the provider answers anyway

    expect(await untilSettled(id)).toEqual({ status: "failed", message: "Cancelled" });
    expect(h.saved).toHaveLength(0);
    expect(getTurnCostReport(turn)!.calls).toBe(0);
  });

  it("an observer reset cancels only the GM's pictures, not one the player asked for", async () => {
    const h = harness();
    const turn = beginTurnCost();
    const releases: Array<(r: FalResult) => void> = [];
    h.setFal((req) => new Promise<FalResult>((resolve) => {
      releases.push(resolve);
      req.signal?.addEventListener("abort", () => resolve({ ok: false, kind: "cancelled", message: "Cancelled" }));
    }));
    const gm = enqueueImageJob(request({ costTurnId: turn, requestedBy: "gm" }), h.deps);
    const player = enqueueImageJob(request({ costTurnId: turn, requestedBy: "player" }), h.deps);
    await vi.waitFor(() => expect(h.falCalls).toHaveLength(1));

    cancelImageJobsForTurn(turn, "gm");

    expect(await untilSettled(gm)).toEqual({ status: "failed", message: "Cancelled" });
    // The player's job is still queued and runs next.
    await vi.waitFor(() => expect(h.falCalls).toHaveLength(2));
    releases[1]({ ok: true, dataUri: PNG_URI, width: 1024, height: 768 });
    expect((await untilSettled(player)).status).toBe("done");
  });
});

describe("engine review: done means a real image", () => {
  it("fails a result that is not a data: image instead of storing junk", async () => {
    const h = harness();
    h.setOther(async () => ({ ok: true, dataUri: "https://cdn.example/pic.png" }));
    const id = enqueueImageJob(request(), { ...h.deps, keys: { deepInfraKey: "d" } });
    const state = await untilSettled(id);
    expect(state.status).toBe("failed");
    expect(h.saved).toHaveLength(0);
  });
});

describe("engine review: a blocked picture is still billed", () => {
  it("records the cost when fal's safety checker withheld the picture", async () => {
    const h = harness();
    const turn = beginTurnCost();
    h.setFal(async () => ({ ok: false, kind: "declined", message: "no", billed: true }));
    const id = enqueueImageJob(request({ costTurnId: turn }), h.deps);
    expect((await untilSettled(id)).status).toBe("declined");
    const report = getTurnCostReport(turn)!;
    expect(report.byStage.find((s) => s.stage === "image")?.costUsd).toBeCloseTo(0.03, 6);
    expect(h.saved).toHaveLength(0);
  });
});

describe("the prompt (design §3.3)", () => {
  it("is the description, then the characters, then the story's style", () => {
    const sd = story();
    sd.imageStyle = "ink wash, muted";
    const prompt = buildImagePrompt("  Dawn   light  ", sd, ["n1", "player"], "ignored");
    const lines = prompt.split("\n\n");
    expect(lines[0]).toBe("Dawn light");
    expect(lines[1]).toContain("Kessa: A tall smuggler with a scarred chin.");
    expect(lines[1]).toContain("Hero: A weathered sailor.");
    expect(lines[2]).toContain("Style: ink wash, muted.");
    expect(lines[2]).toContain("No text");
  });

  it("falls back to the default style, and skips characters shown as references", () => {
    const sd = story();
    const prompt = buildImagePrompt("A hall", sd, ["n1"], "painterly", new Set(["n1"]));
    expect(prompt).not.toContain("Kessa");
    expect(prompt).toContain("Style: painterly.");
  });

  it("skips unknown characters", () => {
    expect(characterLine(story(), "ghost")).toBeNull();
  });
});

describe("automatic portraits", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key),
      setItem: (key: string, value: string) => data.set(key, value),
    });
    vi.stubGlobal("navigator", { locks: {
      request: (_: string, __: object, callback: (lock: object) => unknown) => callback({}),
    } });
  });
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const h = harness();
    h.deps.getSettings = () => ({ ...DEFAULT_IMAGE_SETTINGS, automaticPortraits: true, defaultStyle: "private" });
    const save = vi.fn(async () => true);
    async function commit() {
      const sd = h.current.sd;
      const p = sd.scene.parts.at(-1)!;
      snapshotFaces(sd, p);
      const jobs = await schedulePortraits("story", sd, p, "turn", h.deps, save);
      await jobs?.done;
    }
    h.current.sd.scene.parts[0].content = "Kessa has silver hair. ||Secret||";
    return { ...h, commit, save };
  }

  it("reserves before sending only the attributed trait, attaches to its turn and skips replay", async () => {
    const h = setup();
    h.setFal(async req => {
      expect(h.save).toHaveBeenCalledOnce();
      expect(req).toEqual({ falKey: "k", model: expect.any(String), signal: expect.any(AbortSignal),
        imageSize: expect.any(Object), referenceDataUris: undefined,
        prompt: "Head and shoulders portrait of a person with silver hair." });
      return { ok: true, dataUri: PNG_URI, width: 512, height: 512 };
    });
    await h.commit();
    expect(h.current.sd.scene.parts[0].publicMentions?.[0].portrait).toBe("job-1");
    delete h.current.sd.npcs[0].portraitImageId;
    await h.commit();
    expect(h.falCalls).toHaveLength(1);
  });

  it("counts failures without retries, and a new scene never retries one", async () => {
    const h = setup();
    h.setFal(async () => ({ ok: false, kind: "busy", message: "busy" }));
    let sd = h.current.sd;
    for (const name of ["Theo", "Marcus"]) sd.npcs.push({ ...sd.npcs[0], id: name, name });
    sd.scene.parts[0].content += " Theo has blue eyes. Marcus has dark hair.";
    await h.commit();
    sd = h.current.sd;
    sd.scene.parts.push({ ...sd.scene.parts[0], id: "p2" });
    await h.commit();
    expect(h.falCalls).toHaveLength(2);
    expect(h.sleeps).toEqual([]);
    sd = h.current.sd;
    sd.combatState = { active: true } as StoryData["combatState"];
    sd.scene.parts.push({ ...sd.scene.parts[0], id: "p3" });
    await h.commit();
    // Only Marcus, who was never tried.
    expect(h.falCalls).toHaveLength(3);
    expect(h.current.sd.imageState?.portraits?.count).toBe(1);
  });

  it("keeps the scene cap after an undo takes the story copy away", async () => {
    const h = setup();
    h.deps.getSettings = () => ({ ...DEFAULT_IMAGE_SETTINGS, automaticPortraits: true, portraitCap: 1 });
    await h.commit();
    const sd = h.current.sd;
    delete sd.imageState;
    sd.npcs.push({ ...sd.npcs[0], id: "Theo", name: "Theo", portraitImageId: undefined });
    sd.scene.parts.push({ ...sd.scene.parts[0], id: "p2", content: "Theo has blue eyes." });
    await h.commit();
    expect(h.falCalls).toHaveLength(1);
  });

  it("puts the id and the reservation on the page's own copy before painting", async () => {
    const h = setup();
    const turn = h.current.sd;
    snapshotFaces(turn, turn.scene.parts.at(-1)!);
    h.current.sd = { ...turn };
    h.setFal(async () => {
      expect(h.current.sd.npcs[0].portraitImageId).toBeDefined();
      expect(h.current.sd.imageState?.portraits?.attempted).toEqual(["n1"]);
      return { ok: false, kind: "failed", message: "no" };
    });
    const jobs = await schedulePortraits("story", turn, turn.scene.parts.at(-1)!, "turn", h.deps, h.save);
    await jobs?.done;
    expect(h.falCalls).toHaveLength(1);
    // The failed picture's id is taken back.
    expect(h.current.sd.npcs[0].portraitImageId).toBeUndefined();
    expect(h.current.sd.scene.parts[0].publicMentions?.[0].portrait).toBeUndefined();
  });

  it("does nothing during session zero", async () => {
    const h = setup();
    h.current.sd.sessionZeroActive = true;
    await h.commit();
    expect(h.falCalls).toEqual([]);
  });

  it("refuses a second painter for the same person, manual or GM", async () => {
    const h = setup();
    await withPortraitLock("story", "n1", false, async () => {
      expect(isPortraitBeingPainted("n1")).toBe(true);
      expect(await withPortraitLock("story", "n1", false, async () => {})).toBe(false);
      const refused = await executeGMTools(
        [{ id: "c1", function: { name: "generate_image", arguments: JSON.stringify({ subject: "npc", npc_id: "n1", description: "x" }) } }],
        h.current.sd,
        {}, {},
        { imageJobs: { enabled: true, maxPerScene: 2, scenePartId: "p", enqueue: () => "never" } },
      );
      expect(JSON.stringify(refused.results[0].result)).toContain("already being painted");
    });
    expect(isPortraitBeingPainted("n1")).toBe(false);
  });

  it.each(["undo", "manual replacement", "cancel"])("discards results after %s", async action => {
    const h = setup();
    h.setFal(async () => {
      if (action === "undo") h.current.sd.scene.parts = [];
      if (action === "manual replacement") h.current.sd.npcs[0].portraitImageId = "new";
      if (action === "cancel") cancelImageJobsForTurn("turn", "gm");
      return { ok: true, dataUri: PNG_URI, width: 512, height: 512 };
    });
    await h.commit();
    expect(h.falCalls).toHaveLength(1);
    expect(h.current.sd.npcs[0].portraitImageId).toBe(action === "manual replacement" ? "new" : undefined);
  });

  it("does no paid work for navigation, no consent, missing keys, multiplayer, existing images or unclear traits", async () => {
    const h = setup();
    visibleTurns(h.current.sd.scene.parts, 10);
    const enabled = h.deps.getSettings;
    h.deps.getSettings = () => DEFAULT_IMAGE_SETTINGS;
    await h.commit();
    h.deps.getSettings = enabled;
    h.deps.keys = {};
    await h.commit();
    h.deps.keys = { falKey: "k" };
    h.current.sd.multiplayer = { enabled: true };
    await h.commit();
    delete h.current.sd.multiplayer;
    h.current.sd.npcs[0].custom_symbol_url = "missing";
    await h.commit();
    delete h.current.sd.npcs[0].custom_symbol_url;
    h.current.sd.scene.parts[0].id = "p2";
    h.current.sd.scene.parts[0].content = "Kessa sees a man with blue eyes.";
    await h.commit();
    expect(h.falCalls).toEqual([]);
  });

  it("respects a manual prompt lock", async () => {
    const h = setup();
    await withPortraitLock("story", "n1", false, h.commit);
    expect(h.falCalls).toEqual([]);
  });

  it("skips an unavailable browser lock and refuses a replay from a stale tab", async () => {
    const first = setup();
    const stale = setup();
    const request = navigator.locks.request;
    navigator.locks.request = vi.fn(async () => undefined) as unknown as typeof request;
    await first.commit();
    expect(first.falCalls).toEqual([]);
    navigator.locks.request = request;
    await first.commit();
    await stale.commit();
    expect(first.falCalls).toHaveLength(1);
    expect(stale.falCalls).toEqual([]);
  });

  it("skips an unconfirmed save", async () => {
    const h = setup();
    h.save.mockResolvedValue(false);
    await h.commit();
    expect(h.falCalls).toEqual([]);
  });
});
