/**
 * Who is in the scene, read from its text. Shared by the campaign brief (the
 * GM's "People here"), the narrator's roster and read_notes, so one rule
 * decides which words mean which NPC. Pure.
 */

import { ROLE_WORDS } from "../names/roleWords";
import type { NPC, StoryData } from "../structs";

const MIN_SHORT_NAME = 3;
/** Forms of address, which name nobody by themselves (ROLE_WORDS has the trades). */
export const ADDRESS_WORDS: ReadonlySet<string> = new Set([
  "mr", "mrs", "ms", "miss", "sir", "dame", "doc", "dr", "saint",
  "king", "queen", "prince", "princess", "duke", "duchess", "count", "countess", "baron", "baroness",
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `name` as a whole word in `text` (no lookbehind: iOS before 16.4). */
export function hasWholeWord(text: string, name: string, flags: string): boolean {
  const body = escapeRegExp(name).replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, `u${flags}`).test(text);
}

/** The capitalised words of a name that can stand for the person ("Marta" in "Marta the ferrywoman"). */
function shortNames(npc: Pick<NPC, "name">): string[] {
  return (npc.name ?? "")
    .split(/[^\p{L}\p{N}'’-]+/u)
    .filter(
      (w) =>
        w.length >= MIN_SHORT_NAME &&
        /^\p{Lu}/u.test(w) &&
        !ROLE_WORDS.has(w.toLowerCase()) &&
        !ADDRESS_WORDS.has(w.toLowerCase()),
    );
}

/** Each NPC's short names, without any that two of them share (a family name). */
function distinctShortNames(npcs: readonly NPC[]): Map<string, string[]> {
  const count = new Map<string, number>();
  const own = npcs.map((n) => [...new Set(shortNames(n))]);
  for (const words of own) {
    for (const w of words) count.set(w.toLowerCase(), (count.get(w.toLowerCase()) ?? 0) + 1);
  }
  return new Map(
    npcs.map((n, i) => [n.id, own[i].filter((w) => count.get(w.toLowerCase()) === 1)]),
  );
}

/**
 * The NPCs `text` names: by full name, alias, or a part of the name no other
 * NPC shares. A single word matches only as written ("Tuck" is not "tuck the
 * key away"); a name of several words matches in any case.
 */
export function npcsNamedIn(text: string, npcs: readonly NPC[]): NPC[] {
  if (!text.trim()) return [];
  const short = distinctShortNames(npcs);
  return npcs.filter((n) => {
    const full = [n.name, ...(n.aliases ?? [])].filter((x) => x?.trim());
    return (
      full.some((x) => hasWholeWord(text, x.trim(), /\s/.test(x.trim()) ? "i" : "")) ||
      (short.get(n.id) ?? []).some((x) => hasWholeWord(text, x, ""))
    );
  });
}

/** The one NPC a request means: the full name or an alias, else an unshared part of a name. */
export function findNpcByName(request: string, npcs: readonly NPC[]): NPC | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const wanted = norm(request);
  if (!wanted) return undefined;
  const exact = npcs.filter((n) => norm(n.name ?? "") === wanted);
  if (exact.length > 0) return exact[0];
  const alias = npcs.filter((n) => (n.aliases ?? []).some((a) => norm(a) === wanted));
  if (alias.length > 0) return alias.length === 1 ? alias[0] : undefined;
  const short = distinctShortNames(npcs);
  return npcs.find((n) => (short.get(n.id) ?? []).some((w) => norm(w) === wanted));
}

/**
 * The text that says who is here: the last narration and whatever the player
 * has said since. The part list usually ends on the player's own line, so the
 * last part alone would miss everyone the narration put in the room.
 */
export function sceneText(story: Pick<StoryData, "scene">, playerLine = ""): string {
  const parts = story.scene?.parts ?? [];
  const out: string[] = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (typeof p.content === "string" && p.content.trim()) out.unshift(p.content);
    if (!p.user && p.content?.trim()) break;
  }
  if (playerLine.trim()) out.push(playerLine);
  return out.join("\n");
}
