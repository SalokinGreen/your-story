/**
 * Living world W3: while a turn runs, every player surface shows the scene as
 * it stood when the turn began, and asides never reach the visible entries.
 */
import { describe, expect, it, vi } from "vitest";
import { PartyRuntime } from "@/app/misc/party/partyRuntime";
import type { PartyBridge, PartyServerEvent } from "@/app/misc/party/partyBridge";
import {
  applySceneArgs,
  ASIDE_NOTE,
  holdScene,
  runHeldTurn,
  shownScene,
  withHeldScene,
  type HeldScene,
  type SceneHold,
  type SceneState,
} from "@/app/misc/scene/state";
import { applyUpkeep, resolveUpkeep } from "@/app/misc/scene/upkeep";
import { executeGMTools } from "@/app/misc/gmExecutor";
import type { NPC, StoryData } from "@/app/misc/structs";

const OLD = { place: "Salt Quay", time: "Day 3, evening", present: ["Marta"] };
const NEW = { place: "The Drowned Bell", time: "Day 4, night", present: ["two guards"] };

function story(): StoryData {
  return {
    story_name: "T",
    npcs: [{ id: "n1", name: "Marta", description: "" }] as NPC[],
    lore: [],
    scene: { parts: [] },
    sceneState: {
      place: OLD.place,
      time: { day: 3, part: "evening" },
      present: [{ npcId: "n1" }],
      hidden: [{ label: "HIDDEN" }],
      inPlay: ["FACT"],
      question: "QUESTION",
      startedAtPart: 0,
      rev: 1,
    },
  } as unknown as StoryData;
}

// What a tool round does: the record changes on the object the screens read.
function mergeToolRound(s: StoryData): void {
  s.sceneState = {
    place: NEW.place,
    time: { day: 4, part: "night" },
    present: [{ label: "two guards" }],
    hidden: [],
    inPlay: [],
    startedAtPart: 2,
    rev: 2,
  } as SceneState;
}

function holder(): SceneHold {
  let held: HeldScene | null = null;
  return { get: () => held, set: (h) => void (held = h) };
}

const shown = (s: StoryData, hold: SceneHold) => shownScene(withHeldScene(s, hold.get()));

describe("the scene while a turn runs", () => {
  it("is the start of the turn's until its text is shown", async () => {
    const s = story();
    const hold = holder();
    const onStoryComplete = vi.fn(() => expect(shown(s, hold)).toEqual(NEW));
    await runHeldTurn(hold, s, { onStoryComplete }, async (callbacks) => {
      mergeToolRound(s);
      expect(shown(s, hold)).toEqual(OLD);
      callbacks.onStoryComplete?.();
      return { success: true };
    });
    expect(onStoryComplete).toHaveBeenCalled();
    expect(shown(s, hold)).toEqual(NEW);
    expect(hold.get()).toBeNull();
    expect(s.sceneState?.place).toBe(NEW.place);
  });

  it("stays with the prose through a failed or stopped turn and the next one", async () => {
    const s = story();
    const hold = holder();
    await runHeldTurn(hold, s, {}, async () => {
      mergeToolRound(s);
      return { success: false };
    });
    expect(shown(s, hold)).toEqual(OLD);
    // The engine's record is left as the tools wrote it.
    expect(s.sceneState?.place).toBe(NEW.place);

    await expect(
      runHeldTurn(hold, s, {}, async () => {
        expect(shown(s, hold)).toEqual(OLD);
        throw new Error("Generation cancelled by user");
      }),
    ).rejects.toThrow();
    expect(shown(s, hold)).toEqual(OLD);

    await runHeldTurn(hold, s, {}, async () => ({ success: true }));
    expect(shown(s, hold)).toEqual(NEW);
  });

  it("holds public fields only, and nothing to show stays nothing", () => {
    const held = holdScene(story());
    expect(JSON.stringify(held)).not.toMatch(/HIDDEN|FACT|QUESTION|n1/);
    const bare = story();
    delete bare.sceneState;
    const none = holdScene(bare);
    mergeToolRound(bare);
    expect(shownScene(withHeldScene(bare, none))).toBeNull();
    const zero = { ...story(), sessionZeroActive: true };
    expect(holdScene(zero).sceneState).toBeUndefined();
  });

  it("lets a Keeper patch after the turn show", async () => {
    const s = story();
    const hold = holder();
    await runHeldTurn(hold, s, {}, async () => ({ success: true }));
    const patched = applyUpkeep(s, resolveUpkeep(s, { left: ["Marta"] })!);
    expect(shown(patched, hold)?.present).toEqual([]);
  });

  it("reaches a phone through the party runtime, during and after the turn", async () => {
    const s = story();
    const hold = holder();
    let emit: (e: PartyServerEvent) => void = () => {};
    const sent: { view?: { scene?: unknown } }[] = [];
    const bridge = {
      start: async (_o: unknown, on: (e: PartyServerEvent) => void) => {
        emit = on;
        return { token: "t", url: "", port: 1, addresses: [] };
      },
      stop: async () => {},
      send: async (_t: unknown, json: string) => void sent.push(JSON.parse(json)),
      kick: async () => {},
    } as unknown as PartyBridge;
    const runtime = new PartyRuntime({
      bridge,
      getStory: () => s,
      getHeldScene: hold.get,
      applyRoster: () => {},
      submitTurn: async () => {},
      transcribe: async () => "",
      onTable: () => {},
      cooldownMs: 0,
    });
    await runtime.start({}, []);
    const phone = (msg: object) =>
      emit({ kind: "message", clientId: "c1", json: JSON.stringify(msg) });
    emit({ kind: "connected", clientId: "c1" } as PartyServerEvent);
    phone({ type: "hello", token: "t" });
    phone({ type: "join", name: "Ana", color: "#22c55e" });
    const last = () => [...sent].reverse().find((m) => m.view)!.view!.scene;
    expect(last()).toEqual(OLD);

    await runHeldTurn(hold, s, {}, async () => {
      runtime.setTurnBusy(true);
      mergeToolRound(s);
      sent.length = 0;
      phone({ type: "spotlight_take" });
      expect(last()).toEqual(OLD);
      return { success: true };
    });
    runtime.setTurnBusy(false);
    runtime.refreshViews();
    expect(last()).toEqual(NEW);
    await runtime.stop();
  });
});

// ---------------------------------------------------------------- asides

const cast = (): StoryData => ({
  ...story(),
  npcs: [
    { id: "n1", name: "Marta", description: "" },
    { id: "n2", name: "Callum Voss", description: "" },
    { id: "n3", name: "Tom", description: "" },
  ] as NPC[],
  sceneState: undefined,
});

const names = (s: StoryData) => shownScene(s)?.present ?? [];

describe("asides in the visible entries", () => {
  it.each([
    ["a hooded stranger (Callum in disguise)", "a hooded stranger"],
    ["a hooded stranger, really Callum", "a hooded stranger"],
    ["a hooded stranger - Callum", "a hooded stranger"],
    ["a hooded stranger — Callum", "a hooded stranger"],
    ["a hooded stranger; actually Callum Voss", "a hooded stranger"],
    ["a hooded stranger (really [Callum])", "a hooded stranger"],
    ["a hooded stranger (Callum", "a hooded stranger"],
    ["two men (hidden: Marta)", "two men"],
    ["a cloaked woman (secretly a spy)", "a cloaked woman"],
    ["a cloaked woman, secretly a spy", "a cloaked woman"],
  ])("cuts %s", (entry, expected) => {
    const s = cast();
    const { notes, gmNotes } = applySceneArgs(s, { present: [entry] });
    expect(names(s)).toEqual([expected]);
    expect(s.sceneState!.present[0].npcId).toBeUndefined();
    expect(gmNotes).toContain(ASIDE_NOTE);
    expect([...notes, ...gmNotes].join(" ")).not.toMatch(/Callum|Marta|spy/);
  });

  it("cuts the aside from a list sent as one string", () => {
    const s = cast();
    applySceneArgs(s, { present: "a hooded stranger, really Callum" });
    expect(names(s)).toEqual(["a hooded stranger"]);
  });

  it("drops a bracket that holds a comma before splitting a one-string list", () => {
    const s = cast();
    applySceneArgs(s, { present: "two men (hidden: Marta, Tom); a porter" });
    expect(names(s)).toEqual(["two men", "a porter"]);
  });

  it.each([
    ["Marta, the innkeeper", "Marta"],
    ["Marta (the innkeeper)", "Marta"],
    ["Marta - the innkeeper", "Marta"],
    ["Callum's brother", "Callum's brother"],
    ["two men from the Vigil", "two men from the Vigil"],
  ])("keeps %s", (entry, expected) => {
    const s = cast();
    s.premise = "The Vigil hunts.";
    applySceneArgs(s, { present: [entry] });
    expect(names(s)).toEqual([expected]);
  });

  it("leaves hidden entries as written", () => {
    const s = cast();
    applySceneArgs(s, { hidden: ["a hooded stranger (Callum in disguise)"] });
    expect(s.sceneState!.hidden).toEqual([{ label: "a hooded stranger (Callum in disguise)" }]);
  });

  it.each([
    ["Cellar (Marta hides here)", "Cellar"],
    ["Cellar - Marta hides here", "Cellar"],
    ["The Half-Moon Inn", "The Half-Moon Inn"],
    ["Marta's house", "Marta's house"],
    ["(Marta hides here)", undefined],
  ])("records the place %s", (place, expected) => {
    const s = cast();
    applySceneArgs(s, { place: "Salt Quay" });
    const { notes } = applySceneArgs(s, { place });
    expect(s.sceneState!.place).toBe(expected);
    expect(notes.join(" ")).not.toContain("hides");
  });

  it("cuts the Keeper's arrivals, leavers and place the same way", () => {
    const s = cast();
    applySceneArgs(s, { place: "Salt Quay", present: ["a hooded stranger"] });
    const upkeep = resolveUpkeep(s, {
      arrived: ["two men (hidden: Marta)"],
      left: ["a hooded stranger - Callum"],
      place: "Cellar (Marta hides here)",
    })!;
    expect(upkeep.arrived).toEqual([{ label: "two men" }]);
    expect(upkeep.left).toEqual([{ label: "a hooded stranger" }]);
    expect(upkeep.place).toBe("Cellar");
  });

  it("keeps the aside out of what the player and narrator get", async () => {
    const s = cast();
    const run = await executeGMTools(
      [
        {
          id: "c1",
          function: {
            name: "increment_scene",
            arguments: JSON.stringify({
              place: "Cellar (SECRETPLACE Marta)",
              present: ["a hooded stranger (Callum SECRETASIDE)"],
            }),
          },
        },
      ],
      s,
      {},
    );
    const result = run.results[0];
    expect(result.gmOnlyContext).toContain(ASIDE_NOTE);
    const visible = JSON.stringify([result.contextForStory, result.result, run.modifiedStoryData.sceneState]);
    expect(visible).not.toMatch(/SECRET/);
  });
});
