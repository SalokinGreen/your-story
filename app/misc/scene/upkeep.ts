/**
 * Keeping the scene record true after a turn (living world slice W2, design
 * 4.1): the Memory Keeper reports who arrived, who left and whether the place
 * changed, on the same call as the memories. It is shown, and may change, only
 * the public scene: never the time, the hidden people, the facts in play or the
 * question. The answer lands after the turn, so it is resolved against the turn
 * (`resolveUpkeep`) and patched onto the current story (`applyUpkeep`). Pure but
 * for the Debug Logs lines.
 */
import { logger } from "../logger";
import { createNameChecker } from "../names/accept";
import type { StoryData } from "../structs";
import {
  isGone,
  lastSeenText,
  npcFor,
  placeKey,
  playerNames,
  PRESENT_MAX,
  publicScene,
  resolvePeople,
  samePerson,
  secretIn,
  withoutAside,
  withoutBrackets,
  type ScenePerson,
} from "./state";

export interface SceneUpkeep {
  arrived: ScenePerson[];
  left: ScenePerson[];
  place?: string;
  locationId?: string;
}

const KNOWN_NAMES_MAX = 40;
const PLACE_CHARS = 80;
/** What a model writes for "the place did not change". */
const NO_PLACE: ReadonlySet<string> = new Set(["null", "none", "unchanged", "same", "n/a"]);

const labelKey = (label: string): string =>
  label.toLowerCase().replace(/^(?:the|a|an)\s+/, "").replace(/[.!]+$/, "").replace(/\s+/g, " ").trim();

const isSame = (a: ScenePerson, b: ScenePerson): boolean =>
  a.npcId || b.npcId ? samePerson(a, b) : labelKey(a.label ?? "") === labelKey(b.label ?? "");

/**
 * The public scene and the names the Keeper may use. A hidden person is left
 * out of both, so no hidden name is ever sent.
 */
export function upkeepContext(story: StoryData): string {
  const view = publicScene(story);
  const hidden = new Set((story.sceneState?.hidden ?? []).map((p) => p.npcId));
  const known = (story.npcs ?? [])
    .filter((n) => n.name && !isGone(n) && !hidden.has(n.id))
    .slice(-KNOWN_NAMES_MAX)
    .map((n) => n.name);
  const players = playerNames(story);
  return [
    "The scene as recorded:",
    `Place: ${view?.place ?? "(not recorded)"}`,
    `Present: ${view?.present.join("; ") || "(nobody recorded)"}`,
    `Known people: ${known.join("; ") || "(none)"}`,
    ...(players.length ? [`The player's characters (never list): ${players.join("; ")}`] : []),
  ].join("\n");
}

/** A list the model sent, whatever shape it took. */
function names(value: unknown): string[] {
  const items = typeof value === "string" ? withoutBrackets(value).split(/[;,]/) : Array.isArray(value) ? value : [];
  return items.flatMap((item: unknown) => {
    const text = typeof item === "string" ? item : (item as { name?: unknown } | null)?.name;
    return typeof text === "string" && text.trim() ? [text.trim()] : [];
  });
}

/**
 * The Keeper's `scene` as changes the engine accepts, or null when nothing is
 * left. `story` is the turn's own, without its reply. A name nobody
 * established, someone dead or departed, a secret and anyone on the hidden list
 * are dropped with a Debug Logs line.
 */
export function resolveUpkeep(story: StoryData, raw: unknown): SceneUpkeep | null {
  const scene = story.sceneState;
  if (!scene || !raw || typeof raw !== "object") return null;
  const { arrived, left, place } = raw as { arrived?: unknown; left?: unknown; place?: unknown };
  const dropped: string[] = [];

  const checked = resolvePeople(story, names(arrived), true, createNameChecker(story));
  dropped.push(...checked.refused, ...checked.secret.map((s) => `${s} (holds a secret)`));
  const arrivals = checked.people.filter((p) => {
    const hidden = (scene.hidden ?? []).some((h) => isSame(h, p));
    if (hidden) dropped.push("someone on the hidden list");
    return !hidden && !(scene.present ?? []).some((q) => isSame(q, p));
  });

  const leavers = names(left).flatMap((raw) => {
    const entry = withoutAside(raw, story.npcs ?? []).text;
    if (!entry) return [];
    const npc = npcFor(entry, story.npcs ?? []);
    const person: ScenePerson = npc ? { npcId: npc.id } : { label: entry };
    const here = (scene.present ?? []).find((p) => isSame(p, person));
    if (here) return [here];
    // Their arrival may still be a patch on its way: applyUpkeep checks the
    // record as it then stands.
    const hidden = (scene.hidden ?? []).some((h) => isSame(h, person));
    return npc && !hidden ? [person] : [];
  });

  const upkeep: SceneUpkeep = { arrived: arrivals, left: leavers };
  let name = typeof place === "string" ? place.replace(/\s+/g, " ").trim() : "";
  if (!(story.campaign?.locations ?? []).some((l) => l.name && placeKey(l.name) === placeKey(name))) {
    name = withoutAside(name, story.npcs ?? []).text;
  }
  name = name.slice(0, PLACE_CHARS).trim();
  if (name && !NO_PLACE.has(name.toLowerCase()) && placeKey(name) !== placeKey(scene.place ?? "")) {
    if (secretIn(story, name)) dropped.push("the place (holds a secret)");
    else {
      upkeep.place = name;
      const location = (story.campaign?.locations ?? []).find((l) => l.name && placeKey(l.name) === placeKey(name));
      if (location) upkeep.locationId = location.id;
    }
  }

  if (dropped.length > 0) logger.action("Scene upkeep: not recorded", { dropped });
  return upkeep.arrived.length || upkeep.left.length || upkeep.place ? upkeep : null;
}

/**
 * The story with the upkeep in its scene record; the same object when nothing
 * changes, so applying it twice does nothing. It leaves `rev` alone: `rev`
 * counts the GM's writes, and a patch must not make the next one stale.
 */
export function applyUpkeep(story: StoryData, upkeep: SceneUpkeep): StoryData {
  const scene = story.sceneState;
  if (!scene) return story;
  const present = scene.present ?? [];
  const staying = present.filter((p) => !upkeep.left.some((l) => isSame(l, p)));
  const arrivals = upkeep.arrived.filter((p) => {
    if ((scene.hidden ?? []).some((h) => isSame(h, p))) return false;
    if (staying.some((q) => isSame(q, p))) return false;
    if (!p.npcId) return true;
    const npc = (story.npcs ?? []).find((n) => n.id === p.npcId);
    return Boolean(npc && !isGone(npc));
  });
  const room = Math.max(0, PRESENT_MAX - staying.length);
  const added = arrivals.slice(0, room);
  const moved = upkeep.place !== undefined && upkeep.place !== scene.place;
  if (staying.length === present.length && added.length === 0 && !moved) return story;

  const next = { ...scene, present: [...staying, ...added] };
  if (moved) {
    next.place = upkeep.place;
    if (upkeep.locationId) next.locationId = upkeep.locationId;
    else delete next.locationId;
    if (scene.hidden?.length || scene.inPlay?.length) next.placeMovedSinceWrite = true;
  }

  // "Last seen" where they were, before any change of place.
  const seen = lastSeenText(scene);
  const gone = new Set(present.filter((p) => !staying.includes(p)).flatMap((p) => (p.npcId ? [p.npcId] : [])));
  const npcs =
    seen && gone.size > 0
      ? (story.npcs ?? []).map((n) => (gone.has(n.id) ? { ...n, lastSeen: seen } : n))
      : story.npcs;
  return { ...story, sceneState: next, npcs };
}
