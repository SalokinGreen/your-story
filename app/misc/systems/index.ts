/**
 * The built-in default systems. Kept in memory, never written to IndexedDB
 * (decision 81). Blood & Bone is the first.
 */
import type { LibraryNote } from "../localNotesLibraryManager";
import type { LocalAdventure } from "../localAdventureManager";
import type { StoryData } from "../structs";
import { BLOOD_AND_BONE } from "./blood-and-bone";
import { FANTASTIC_REALMS } from "./fantastic-realms";
import type {
  BuiltinAdventure,
  BuiltinNote,
  BuiltinPack,
  BuiltinSystem,
} from "./types";

export type {
  BuiltinNote,
  BuiltinPack,
  BuiltinAdventure,
  BuiltinSystem,
} from "./types";

// Blood & Bone first: with no recorded system, a story holding both cores
// resolves to it (docs/fantastic-realms-design.md 5.1).
export const BUILTIN_SYSTEMS: BuiltinSystem[] = [BLOOD_AND_BONE, FANTASTIC_REALMS];

export function isBuiltinId(id: string | undefined): boolean {
  return typeof id === "string" && id.startsWith("builtin:");
}

export function getBuiltinNote(
  id: string,
  systems: BuiltinSystem[] = BUILTIN_SYSTEMS,
): (BuiltinNote & { packId: string; systemId: string }) | undefined {
  for (const system of systems) {
    for (const pack of system.packs) {
      const note = pack.notes.find((n) => n.id === id);
      if (note) return { ...note, packId: pack.id, systemId: system.id };
    }
  }
  return undefined;
}

/** Fixed, so a built-in note looks the same on every render and every run. */
export const BUILTIN_TIMESTAMP = "2026-01-01T00:00:00.000Z";

/**
 * The pack's notes in the shape the library picker lists. Nothing here is
 * stored: `builtIn` marks them, and a note with that mark is never written to
 * IndexedDB (the library handlers refuse a built-in id).
 */
export function builtinPackToLibraryNotes(pack: BuiltinPack): LibraryNote[] {
  return pack.notes.map((n) => ({
    id: n.id,
    title: n.title,
    content: n.content,
    type: n.type,
    tags: n.tags ?? [],
    pinned: false,
    source: "manual" as const,
    relatedCharacters: [],
    relatedLocations: [],
    keys: n.keys ?? [],
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
    builtIn: { systemId: pack.systemId, packId: pack.id },
    ...(n.visibility ? { visibility: n.visibility } : {}),
  }));
}

/** One built-in note as a library note, for push/pull to read; undefined if the id is not built in. */
export function getBuiltinLibraryNote(
  id: string,
  systems: BuiltinSystem[] = BUILTIN_SYSTEMS,
): LibraryNote | undefined {
  for (const system of systems) {
    for (const pack of system.packs) {
      if (pack.notes.some((n) => n.id === id)) {
        return builtinPackToLibraryNotes(pack).find((n) => n.id === id);
      }
    }
  }
  return undefined;
}

/**
 * A starter as a LocalAdventure the Play flow can start. Never saved, so its
 * id stays `builtin:`-prefixed and no list or sync path ever sees it.
 */
export function builtinAdventureToLocal(a: BuiltinAdventure): LocalAdventure {
  return {
    id: a.id,
    title: a.adventure.title ?? "Adventure",
    description:
      a.adventure.shortDescription ?? a.adventure.description ?? "",
    updatedAt: new Date(BUILTIN_TIMESTAMP),
    adventureData: a.adventure,
    folder_id: null,
    syncStatus: "local-only",
  };
}

/**
 * The template of the built-in starter a story was begun from, or null. A
 * built-in starter is never stored, so Restart cannot look it up as an
 * adventure; its record's fixed clock ids name it. The story must also still
 * open as the starter does (its intro, or one of the starter's preset or
 * starting-choice openings): a rewritten copy keeps the ids but not the scene.
 */
export function builtinStarterTemplate(
  story: Pick<StoryData, "campaign" | "intro">,
): Partial<StoryData> | null {
  if (story.campaign?.origin !== "starter") return null;
  const ids = new Set(story.campaign.clocks.map((c) => c.id));
  const text = (s: string | undefined) => (s ?? "").replace(/\r\n/g, "\n").trim();
  const intro = text(story.intro);
  const starter = BUILTIN_SYSTEMS.flatMap((s) => s.starters).find((s) => {
    const tpl = s.adventure.storyTemplate;
    if (!tpl?.campaign?.clocks.some((c) => ids.has(c.id))) return false;
    const openings = [
      tpl.intro,
      ...(s.adventure.presets ?? []).map((p) => p.intro),
      ...(s.adventure.startingChoices ?? []).map((c) => c.intro_override),
    ];
    return intro !== "" && openings.some((o) => text(o) === intro);
  });
  return starter?.adventure.storyTemplate ?? null;
}
