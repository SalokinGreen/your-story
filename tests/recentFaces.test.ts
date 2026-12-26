import { expect, it } from "vitest";
import {
  collectRecentFaces,
  currentPortraits,
  faceWindow,
  snapshotFaces,
  visibleTurns,
} from "@/app/misc/recentFaces";
import type { ScenePart, StoryData } from "@/app/misc/structs";

function setup() {
  const sd = {
    npcs: ["Elena", "Marcus", "Theo"].map((name) => ({ name, id: name + "-id" })),
    scene: { parts: [] },
  } as unknown as StoryData;
  function add(content: string) {
    const part: ScenePart = { content, role: "assistant", user: false, imageUrl: "" };
    sd.scene.parts.push(part);
    snapshotFaces(sd, part);
    return part;
  }
  const faces = (end = sd.scene.parts.length) =>
    collectRecentFaces(visibleTurns(sd.scene.parts.slice(0, end), 3), 3);
  return { sd, add, faces };
}

it("rolls through completed narration including quiet turns and rewinds", () => {
  const { add, faces } = setup();
  add("Elena and Marcus.");
  add("Theo.");
  add("Elena reads about Elena again.");
  expect(faces().map((f) => f.label)).toEqual(["Elena", "Theo", "Marcus"]);
  expect(faces()[0].offset).toBe(18);
  add("");
  add("Quiet.");
  expect(faces().map((f) => f.label)).toEqual(["Elena", "Theo"]);
  expect(faces(1).map((f) => f.label)).toEqual(["Elena", "Marcus"]);
  expect([0, 1, 10, 11, 1.5].map(faceWindow)).toEqual([3, 1, 10, 3, 3]);
});

it("preserves old wording and images without connecting aliases, private text or duplicate names", () => {
  const { sd, add, faces } = setup();
  Object.assign(sd.npcs[0], { aliases: ["Shade"], portraitImageId: "old" });
  sd.npcs.push({ ...sd.npcs[1], id: "another" });
  add("Shade meets Elena. Marcus. ||Theo|| <thinking>Theo</thinking>");
  Object.assign(sd.npcs[0], { name: "Ella", portraitImageId: "new" });
  add("Ella arrives.");
  expect(faces(1).map((f) => [f.label, f.portrait, f.npcId])).toEqual([
    ["Shade", undefined, undefined],
    ["Elena", "old", "Elena-id"],
  ]);
  expect(faces()[0].portrait).toBe("new");
  expect(faces(1)[0].excerpt).not.toContain("Theo");
});

it("shows a repair at the live edge without changing the historical image", () => {
  const { sd, add, faces } = setup();
  sd.npcs[0].portraitImageId = "old";
  add("Elena.");
  sd.npcs[0].portraitImageId = "replacement";
  expect(currentPortraits(faces(), sd)[0].portrait).toBe("replacement");
  expect(faces()[0].portrait).toBe("old");
});

it("uses turn-local evidence for legacy text and removes edited references", () => {
  const { add, faces } = setup();
  const part = add("Theo sees Elena");
  part.content = "Elena goes";
  expect(faces().map((f) => f.label)).toEqual(["Elena"]);
  delete part.publicMentions;
  expect(faces()).toEqual([]);
  part.npcReactions = [{ npcName: "Elena" }] as ScenePart["npcReactions"];
  expect(faces()[0].npcId).toBeUndefined();
});

it("cuts the excerpt between words", () => {
  const { add, faces } = setup();
  add("lighthouse ".repeat(20) + "Elena " + "harbour ".repeat(30));
  expect(faces()[0].excerpt).toMatch(/^…(lighthouse )+Elena( harbour)+…$/);
});

it.each([
  ["Elena has red hair.", "red hair"],
  ["Elena, with red hair, waits.", "red hair"],
  ["You stare at Elena's red hair.", "red hair"],
  ["The man beside Elena has red hair.", undefined],
  ["Nobody remembers whether Elena had red hair.", undefined],
  ["You leave Elena with dark eyes following you.", undefined],
])("reads only the person's own trait: %s", (text, trait) => {
  const { add, faces } = setup();
  add(text);
  expect(faces()[0].appearance).toBe(trait);
});

