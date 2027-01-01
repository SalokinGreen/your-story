/**
 * What people remember (docs/npc-memory-design.md, decision 294): a short log
 * per NPC of what the players' characters did in front of them, and what each
 * thinks of each player. The Memory Keeper proposes entries after a turn and
 * the engine decides what is kept. GM only: never the narrator's, a guest's or
 * a phone's. How it reaches the GM is npcMemoryShow.ts. Pure.
 */
import { findNpcByName } from "./campaign/present";
import { logger } from "./logger";
import { findPlayerSheet } from "./playerSheets";
import { isGone, npcFor, samePerson, secretIn, type ScenePerson, type SceneState } from "./scene/state";
import type { NPC, StoryData } from "./structs";

/** `about` and `views` key for the group as a whole. */
export const PARTY = "party";
/** The one player's id when there are no seats (as setupParticipants has it). */
export const SOLO = "solo";

export const MAX_MEMORIES = 8;
export const MAX_PEOPLE_PER_TURN = 2;
export const MIN_IMPORTANCE = 4;
const DEFAULT_IMPORTANCE = 5;
const TEXT_CHARS = 160;
const VIEW_CHARS = 100;

export interface NpcMemory {
  /** One sentence, from their side. */
  text: string;
  /** A player id (`memoryPlayers`), or PARTY. */
  about: string;
  /** 0 to 10. */
  importance: number;
  /** The in-world day, when the story has a calendar. */
  day?: number;
}

export interface NpcMemoryRecord {
  /** Oldest first. */
  memories: NpcMemory[];
  /** What they think of each player, by player id or PARTY. */
  views: Record<string, string>;
}

/** By NPC id. */
export type NpcMemoryStore = Record<string, NpcMemoryRecord>;

export interface MemoryPlayer {
  id: string;
  /** What the GM calls them: the character's name, else the seat's. */
  label: string;
  /** Every name they go by. */
  names: string[];
}

const characterName = (title: string | undefined): string | undefined =>
  /^\s*character:\s*(.+?)\s*$/i.exec(title ?? "")?.[1];

/** The players, each with the seat's name and the name on their sheet. */
export function memoryPlayers(
  story: Pick<StoryData, "player_name" | "multiplayer" | "lore">,
): MemoryPlayer[] {
  const seats = story.multiplayer?.couchPlayers ?? [];
  const unique = (names: (string | undefined)[]): string[] => [
    ...new Map(
      names.flatMap((n) => (n?.trim() ? [[n.trim().toLowerCase(), n.trim()] as const] : [])),
    ).values(),
  ];
  if (seats.length <= 1) {
    const sheets = (story.lore ?? []).filter((n) => n.type === "character_sheet" && n.enabled !== false);
    const sheetName = sheets.length === 1 ? characterName(sheets[0].title) : undefined;
    const names = unique([sheetName, story.player_name, seats[0]?.name]);
    return [{ id: SOLO, label: names[0] ?? "the player", names }];
  }
  const players = seats.map((seat) => {
    const names = unique([characterName(findPlayerSheet(story, seat)?.title), seat.name]);
    return { id: seat.id, label: names[0] ?? "a player", names };
  });
  // A story that began solo: its character, when no seat is known to play them.
  const solo = story.player_name?.trim();
  if (solo && !playedBy(players, solo)) players.push({ id: SOLO, label: solo, names: [solo] });
  return players;
}

const playedBy = (players: MemoryPlayer[], name: string): MemoryPlayer | undefined =>
  players.find((p) => p.names.some((n) => n.toLowerCase() === name.trim().toLowerCase()));

/**
 * What one person remembers, read through this and never from the store: seats
 * come and go, so entries kept under "solo" move to the seat that plays that
 * character, and back when one seat is left.
 */
export function npcMemoryOf(story: StoryData, npcId: string): NpcMemoryRecord | undefined {
  const record = story.npcMemory?.[npcId];
  if (!record) return undefined;
  const seats = story.multiplayer?.couchPlayers ?? [];
  const from = seats.length > 1 ? SOLO : seats[0]?.id;
  const to = seats.length > 1 ? playedBy(memoryPlayers(story), story.player_name ?? "")?.id : SOLO;
  if (!from || !to || from === to) return record;
  const { [from]: moved, ...views } = record.views;
  return {
    memories: record.memories.map((m) => (m.about === from ? { ...m, about: to } : m)),
    views: moved && !views[to] ? { ...views, [to]: moved } : views,
  };
}

export interface NpcMemoryEntry {
  npcId: string;
  memory: NpcMemory;
  /** Their view of `memory.about`, replaced only if the memory is kept. */
  view?: string;
}

/**
 * Who may remember this turn: known people there when it began or ended, and
 * those who arrived. Not the dead or departed, and not anyone now hidden.
 * Those there now come first.
 */
export function witnesses(
  before: SceneState | undefined,
  after: SceneState,
  arrived: ScenePerson[],
  npcs: NPC[],
): NPC[] {
  const hidden = after.hidden ?? [];
  const ids = new Set(
    [...(after.present ?? []), ...arrived, ...(before?.present ?? [])].flatMap((p) =>
      p.npcId && !hidden.some((h) => samePerson(h, p)) ? [p.npcId] : [],
    ),
  );
  return [...ids].flatMap((id) => {
    const npc = npcs.find((n) => n.id === id);
    return npc && !isGone(npc) ? [npc] : [];
  });
}

const words = (text: string): string[] =>
  text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];

const FILLER: ReadonlySet<string> = new Set(["a", "an", "the", "my", "our", "me", "us", "i", "we"]);
const gist = (text: string): string => words(text).filter((w) => !FILLER.has(w)).join(" ");

/**
 * The same thing about the same player, said again. Strict on purpose: "stole
 * my locket" and "returned my locket" differ by one word, and it is the word
 * that matters. Looser repeats are the Keeper's to avoid (it is shown them).
 */
function isRepeat(held: NpcMemory, next: NpcMemory): boolean {
  // Two players may well do the same thing.
  return held.about === next.about && gist(held.text) === gist(next.text);
}

/** The player a name means, or PARTY when it means none or more than one. */
function aboutId(raw: unknown, players: MemoryPlayer[]): string {
  // Alone, the party is that one player: two keys would hold two opinions.
  if (players.length === 1) return players[0].id;
  const wanted = words(typeof raw === "string" ? raw : "").join(" ");
  if (!wanted || wanted === PARTY) return PARTY;
  const matching = (test: (name: string) => boolean) => players.filter((p) => p.names.some(test));
  let found = matching((n) => words(n).join(" ") === wanted);
  // "Ilse" for "Ilse Varn".
  if (found.length === 0) found = matching((n) => words(n).includes(wanted));
  return found.length === 1 ? found[0].id : PARTY;
}

const clip = (value: string, max: number): string => value.replace(/\s+/g, " ").trim().slice(0, max).trim();

/**
 * The Keeper's "remembers" as entries the engine accepts. `who` is the turn's
 * witnesses. Every drop is logged with its reason, which never quotes a secret.
 */
export function resolveRemembers(story: StoryData, raw: unknown, who: NPC[], day?: number): NpcMemoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const npcs = story.npcs ?? [];
  const players = memoryPlayers(story);
  const here = new Set(who.map((n) => n.id));
  const out: NpcMemoryEntry[] = [];
  for (const item of raw as unknown[]) {
    const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = typeof rec.who === "string" ? rec.who.trim() : "";
    const npc = name ? (npcFor(name, npcs) ?? findNpcByName(name, who)) : undefined;
    // The model's own words for a person are logged only when they hold no secret.
    const shown = npc?.name ?? (secretIn(story, name) ? "(withheld)" : name.slice(0, 40) || "(no name)");
    const drop = (reason: string) => logger.action("NPC memory: dropped", { who: shown, reason });

    if (!npc || !here.has(npc.id)) {
      drop("not a witness of this turn");
      continue;
    }
    const full = typeof rec.memory === "string" ? rec.memory : "";
    const fullView = typeof rec.view === "string" ? rec.view : "";
    const text = clip(full, TEXT_CHARS);
    if (!text) {
      drop("no memory given");
      continue;
    }
    // Checked whole, so a cut cannot split a secret into something that passes.
    if (secretIn(story, full) || secretIn(story, fullView)) {
      drop("holds an unrevealed secret");
      continue;
    }
    const given =
      typeof rec.importance === "number" && !Number.isNaN(rec.importance) ? rec.importance : DEFAULT_IMPORTANCE;
    const importance = Math.max(0, Math.min(10, given));
    if (importance < MIN_IMPORTANCE) {
      drop(`importance ${importance} is under ${MIN_IMPORTANCE}`);
      continue;
    }
    const memory: NpcMemory = {
      text,
      about: aboutId(rec.about, players),
      importance,
      ...(day !== undefined && { day }),
    };
    if ((npcMemoryOf(story, npc.id)?.memories ?? []).some((m) => isRepeat(m, memory))) {
      drop("they already remember it");
      continue;
    }
    if (out.some((e) => e.npcId === npc.id)) {
      drop("a second memory for one person this turn");
      continue;
    }
    // Counted after the other checks, so a dropped entry takes no place.
    if (out.length >= MAX_PEOPLE_PER_TURN) {
      drop(`more than ${MAX_PEOPLE_PER_TURN} people this turn`);
      continue;
    }
    const view = clip(fullView, VIEW_CHARS);
    out.push({ npcId: npc.id, memory, ...(view && { view }) });
    logger.action("NPC memory: kept", { who: npc.name, ...memory, ...(view && { view }) });
  }
  return out;
}

/**
 * The story with the entries folded into its store; the same object when
 * nothing changes. Past MAX_MEMORIES the least important goes, oldest first,
 * which can be the new one: small talk must not push out a betrayal.
 */
export function applyNpcMemories(story: StoryData, entries: NpcMemoryEntry[]): StoryData {
  let store = story.npcMemory;
  for (const { npcId, memory, view } of entries) {
    if (!(story.npcs ?? []).some((n) => n.id === npcId)) continue;
    const record = npcMemoryOf({ ...story, npcMemory: store }, npcId);
    if (record?.memories.some((m) => isRepeat(m, memory))) continue;
    const added = { ...memory };
    const memories = [...(record?.memories ?? []), added];
    while (memories.length > MAX_MEMORIES) {
      const lowest = Math.min(...memories.map((m) => m.importance));
      memories.splice(memories.findIndex((m) => m.importance === lowest), 1);
    }
    if (!memories.includes(added)) continue;
    const views = { ...record?.views, ...(view && { [added.about]: view }) };
    store = { ...store, [npcId]: { memories, views } };
  }
  return store === story.npcMemory ? story : { ...story, npcMemory: store };
}
