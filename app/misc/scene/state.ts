/**
 * The scene record (living world slice W1, design section 4): where the story
 * is, when, and who is there. The GM writes it through `increment_scene`; the
 * engine checks names and secrets. Hidden people, the facts in play and the
 * question are the GM's alone: every player-facing reader goes through
 * `publicScene`, which has no field for them. Pure; `applySceneArgs` mutates
 * the story it is given and never touches the time (time.ts does, at the tool
 * boundary).
 */
import { ADDRESS_WORDS, findNpcByName, hasWholeWord, npcsNamedIn } from "../campaign/present";
import { createNameChecker, type NameCheckContext } from "../names/accept";
import { ROLE_WORDS } from "../names/roleWords";
import type { NPC, StoryData } from "../structs";
import { formatSceneLine } from "./line";
import { DAY_PARTS, formatTime, type DayPart, type SceneTime, type TimeRequest } from "./time";

export interface ScenePerson {
  /** A known NPC, or else `label` for unnamed people ("two customs men"). */
  npcId?: string;
  label?: string;
}

export interface SceneState {
  place?: string;
  /** Set when `place` matches a campaign location. */
  locationId?: string;
  time?: SceneTime;
  present: ScenePerson[];
  /** GM only. */
  hidden: ScenePerson[];
  /** GM only, at most 5. */
  inPlay: string[];
  /** GM only. */
  question?: string;
  /** The part count when the scene began, for "6 turns so far". */
  startedAtPart: number;
  /** The part count when time last moved (the time reminder, slice W2). */
  timeMovedAtPart?: number;
  /**
   * GM only: the Memory Keeper moved the place after the hidden people and facts
   * were set. Cleared by the GM's next scene write.
   */
  placeMovedSinceWrite?: boolean;
  /**
   * The game started in this turn: nothing is played in the scene yet, so a
   * time request states the clock instead of moving it. Set by start_game,
   * gone when the next turn opens (`closeOpening`).
   */
  openingTurn?: boolean;
  /** Goes up on every GM write, so a late patch can see it is stale. */
  rev: number;
}

/** `increment_scene`'s arguments. Everything is unchecked model output. */
export interface SceneArgs {
  same_scene?: unknown;
  place?: unknown;
  until?: unknown;
  days?: unknown;
  present?: unknown;
  hidden?: unknown;
  in_play?: unknown;
  question?: unknown;
}

const PLACE_CHARS = 80;
const LABEL_CHARS = 80;
const FACT_CHARS = 100;
const QUESTION_CHARS = 160;
const IN_PLAY_MAX = 5;
const HIDDEN_MAX = 8;

export function emptyScene(startedAtPart: number): SceneState {
  return { present: [], hidden: [], inPlay: [], startedAtPart, rev: 0 };
}

export function isSameScene(args: SceneArgs): boolean {
  const v = args.same_scene;
  return v === true || (typeof v === "string" && v.trim().toLowerCase() === "true");
}

const oneLine = (s: string, max: number): string => s.replace(/\s+/g, " ").trim().slice(0, max).trim();

/** A list argument, tolerating a bare string and `{name}` entries. */
function stringList(value: unknown, split: RegExp): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const items = typeof value === "string" ? value.split(split) : Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of items) {
    const rec = item as { name?: unknown; label?: unknown } | null;
    const text = typeof item === "string" ? item : (rec?.name ?? rec?.label);
    if (typeof text === "string" && text.trim()) out.push(text.trim());
  }
  return out;
}

/** The time the call asks for, if any, and what was wrong with it. */
export function sceneTimeRequest(args: SceneArgs): { request?: TimeRequest; gmNotes: string[] } {
  const gmNotes: string[] = [];
  const request: TimeRequest = {};
  if (args.until !== undefined && args.until !== null && args.until !== "") {
    const word = typeof args.until === "string" ? args.until.toLowerCase().replace(/[_\s-]+/g, " ").trim() : "";
    if ((DAY_PARTS as readonly string[]).includes(word)) request.until = word as DayPart;
    else gmNotes.push(`Time: until must be one of ${DAY_PARTS.join(", ")}; got ${JSON.stringify(args.until)}.`);
  }
  if (args.days !== undefined && args.days !== null && args.days !== "") {
    const n = typeof args.days === "number" ? args.days : typeof args.days === "string" ? Number(args.days.trim()) : NaN;
    if (Number.isFinite(n)) request.days = n;
    else gmNotes.push(`Time: days must be a number; got ${JSON.stringify(args.days)}.`);
  }
  const asked = request.until !== undefined || request.days !== undefined;
  return { ...(asked ? { request } : {}), gmNotes };
}

/** The unrevealed secret's title or key phrase that `text` holds, if any. */
export function secretIn(story: StoryData, text: string): boolean {
  return (story.campaign?.secrets ?? [])
    .filter((s) => !s.revealed)
    .flatMap((s) => [s.title, ...(s.keyPhrases ?? [])])
    .some((x) => x?.trim() && hasWholeWord(text, x.trim(), "i"));
}

export const isGone = (npc: NPC): boolean => npc.status === "dead" || npc.status === "departed";

const bare = (word: string): string => word.replace(/['’]s$/i, "").toLowerCase();

const isCommonWord = (word: string): boolean => {
  const w = bare(word);
  return w === "i" || ROLE_WORDS.has(w) || ADDRESS_WORDS.has(w) || w.split("-").every((p) => ROLE_WORDS.has(p));
};

const words = (text: string): string[] => text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];

/**
 * Groups, crowds and creatures a scene label may title-case. Kept here, apart
 * from ROLE_WORDS, so `add_npc`'s own name check does not change.
 */
const GROUP_WORDS: ReadonlySet<string> = new Set(
  `crowd group gang band pack mob crew patrol squad company party troupe family people folk household
  audience congregation escort retinue rabble horde swarm flock herd shadow figure silhouette
  villager townsfolk townsperson townspeople citizen local dweller settler worker labourer passenger
  crewman bouncer cultist cult leader boss henchman thug goon enforcer dancer singer drinker gambler
  player onlooker bystander mourner worshipper prisoner captive refugee survivor elf dwarf giant
  goblin orc troll ogre kobold wolf rat bat dog hound horse mule crow raven gull spider snake serpent
  bear boar stag deer fox cat ghost ghoul wraith vampire werewolf skeleton zombie demon imp spirit
  beast creature monster dragon drake
  town city village harbour harbor dock market night street road gate tavern temple church`.split(/\s+/),
);

const COUNT_WORDS: ReadonlySet<string> = new Set(
  "some several few many both two three four five six seven eight nine ten eleven twelve dozen twenty".split(" "),
);

/** Entries that mean the list is empty. */
const NOBODY: ReadonlySet<string> = new Set(["none", "nobody", "no one", "n/a", "empty"]);

const singulars = (w: string): string[] => [
  w,
  w.replace(/s$/, ""),
  w.replace(/es$/, ""),
  w.replace(/ies$/, "y"),
  w.replace(/men$/, "man"),
  w.replace(/ves$/, "f"),
  w.replace(/ves$/, "fe"),
];

const isGroupWord = (word: string): boolean =>
  isCommonWord(word) || singulars(bare(word)).some((w) => ROLE_WORDS.has(w) || GROUP_WORDS.has(w));

/** "Two Concord Agents", "The Harkers": counted or pointed at, and more than one. */
function isCountedGroup(all: readonly string[]): boolean {
  if (all.length < 2) return false;
  const first = all[0].toLowerCase();
  const last = all[all.length - 1].toLowerCase();
  // "The Harkers" is a family; "The smuggler Hodges" is one person with a name.
  const pointedAt = first === "the" && all.length === 2;
  return (COUNT_WORDS.has(first) || /^\d+$/.test(first) || pointedAt) && /(men|people|folk|children|[^siua]s)$/.test(last);
}

// Players read the visible entries and the place as written, so an aside the GM
// slipped in is cut: anything bracketed, and a comma, semicolon or dash tail
// that names an NPC the rest does not, or opens by giving the game away.
const BRACKETED = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g;
const UNCLOSED = /[([{].*$/;
const TAIL_BREAK = /(\s*[,;]\s*|\s*[–—]\s*|\s+-+\s+|\s*--\s*)/;
const TELLING = /^(?:(?:is\s+)?(?:really|actually|secretly|truly)|in (?:truth|fact|reality)|a\.?k\.?a\.?|who is|hidden)\b/i;

export function withoutBrackets(text: string): string {
  let bare = text;
  for (let before = ""; before !== bare; ) {
    before = bare;
    bare = bare.replace(BRACKETED, " ");
  }
  return bare;
}

export function withoutAside(text: string, npcs: readonly NPC[]): { text: string; stripped: boolean } {
  const bare = withoutBrackets(text).replace(UNCLOSED, " ");
  const pieces = bare.split(TAIL_BREAK);
  let kept = pieces[0];
  for (let i = 1; i < pieces.length; i += 2) {
    const tail = pieces[i + 1] ?? "";
    const known = new Set(npcsNamedIn(kept, npcs).map((n) => n.id));
    if (TELLING.test(tail.trim()) || npcsNamedIn(tail, npcs).some((n) => !known.has(n.id))) break;
    kept += pieces[i] + tail;
  }
  const out = kept.replace(/\s+/g, " ").replace(/\s+([,;.!?])/g, "$1").trim();
  // A list split on commas can leave an aside as an entry of its own.
  const clean = TELLING.test(out) ? "" : out;
  return { text: clean, stripped: clean !== text.replace(/\s+/g, " ").trim() };
}

export const ASIDE_NOTE =
  "Players see the words in place and present: an aside was left out. Write them as the player sees them, and put hidden people in `hidden`.";

/** The NPC an entry means: by name, or a name with only a title or role around it. */
export function npcFor(entry: string, npcs: readonly NPC[]): NPC | undefined {
  const head = entry.split(/[,(]/)[0].trim();
  const direct = findNpcByName(entry, npcs) ?? findNpcByName(head, npcs);
  if (direct) return direct;
  const named = npcsNamedIn(head, npcs);
  if (named.length !== 1) return undefined;
  const own = new Set(words([named[0].name, ...(named[0].aliases ?? [])].join(" ")).map(bare));
  // "Marta's sister" is someone else.
  if (words(head).some((w) => /['’]s$/i.test(w) && own.has(bare(w)))) return undefined;
  return words(head).every((w) => own.has(bare(w)) || isCommonWord(w)) ? named[0] : undefined;
}

/**
 * The capitalised words of a label that are names nobody has established. A
 * role, group or creature word is none, nor is anything in a counted plural,
 * nor the first word of a longer phrase ("Two customs men"), unless what follows reads as an epithet ("Voss the smuggler").
 */
function unknownNames(label: string, isKnown: (name: string) => boolean): string[] {
  // Word by word: the checker passes a whole text that merely holds a known
  // name ("Voss, Marta's friend").
  const all = words(label);
  if (isCountedGroup(all)) return [];
  const epithet = /^[^\s,(]+(?:,|\s*\(|\s+the\s)/u.test(label);
  return all
    .filter((w, i) => /^\p{Lu}/u.test(w) && !(i === 0 && all.length > 1 && !epithet) && !isGroupWord(w))
    .map((w) => w.replace(/['’]s$/i, ""))
    .filter((w) => !isKnown(w));
}

/** Words for the players themselves. */
const PLAYER_WORDS: ReadonlySet<string> = new Set([
  "you", "the player", "player", "players", "your character", "the party",
]);

/**
 * The players' characters by name: the story's player, couch and party seats and
 * "Character: <name>" sheets. An NPC's name is never one of them.
 */
export function playerNames(story: Pick<StoryData, "player_name" | "multiplayer" | "lore" | "npcs">): string[] {
  const sheets = (story.lore ?? [])
    .filter((n) => n.type === "character_sheet")
    .map((n) => /^\s*character:\s*(.+?)\s*$/i.exec(n.title ?? "")?.[1]);
  const all = [story.player_name, ...(story.multiplayer?.couchPlayers ?? []).map((c) => c.name), ...sheets];
  const out = new Map<string, string>();
  for (const raw of all) {
    const name = raw?.trim();
    if (name && !findNpcByName(name, story.npcs ?? [])) out.set(name.toLowerCase(), name);
  }
  return [...out.values()];
}

/** The player's own characters, who are always there and never listed. */
function isPlayerEntry(story: StoryData, entry: string): boolean {
  const wanted = entry.toLowerCase().replace(/[.!]+$/, "");
  if (PLAYER_WORDS.has(wanted)) return true;
  const names = playerNames(story);
  if (names.some((n) => n.toLowerCase() === wanted)) return true;
  // "Ayla" for Ayla Reed, unless an NPC goes by it.
  if (wanted.length < 3 || isCommonWord(wanted) || findNpcByName(entry, story.npcs ?? [])) return false;
  return names.some((n) => words(n).some((w) => w.toLowerCase() === wanted));
}

export function resolvePeople(
  story: StoryData,
  entries: readonly string[],
  visible: boolean,
  isKnown: (name: string) => boolean,
): { people: ScenePerson[]; refused: string[]; secret: string[]; stripped: boolean } {
  let stripped = false;
  const people: ScenePerson[] = [];
  const refused: string[] = [];
  const secret: string[] = [];
  const seen = new Set<string>();
  const add = (key: string, person: ScenePerson) => {
    if (!seen.has(key)) people.push(person);
    seen.add(key);
  };
  for (const raw of entries) {
    let entry = oneLine(raw, LABEL_CHARS);
    // Hidden entries are the GM's own and stay as written; so does an NPC's
    // exact name, brackets and all.
    if (visible && !findNpcByName(entry, story.npcs ?? [])) {
      // Cut before the length limit, so a long aside cannot be half kept.
      const aside = withoutAside(raw, story.npcs ?? []);
      stripped ||= aside.stripped;
      entry = oneLine(aside.text, LABEL_CHARS);
    }
    if (!entry || NOBODY.has(entry.toLowerCase().replace(/[.!]+$/, "")) || isPlayerEntry(story, entry)) continue;
    const npc = npcFor(entry, story.npcs ?? []);
    if (npc) {
      if (isGone(npc)) refused.push(`${npc.name} (${npc.status === "dead" ? "is dead" : "has departed"})`);
      else add(npc.id, { npcId: npc.id });
      continue;
    }
    if (visible && secretIn(story, entry)) {
      secret.push(entry);
      continue;
    }
    const unknown = unknownNames(entry, isKnown);
    if (unknown.length > 0) refused.push(`${unknown.join(" ")} (no such NPC; add_npc first)`);
    else add(entry.toLowerCase(), { label: entry });
  }
  return { people: people.slice(0, visible ? PRESENT_MAX : HIDDEN_MAX), refused, secret, stripped };
}

export const placeKey = (s: string): string => s.toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, " ").trim();

export const samePerson = (a: ScenePerson, b: ScenePerson): boolean =>
  a.npcId ? a.npcId === b.npcId : a.label?.toLowerCase() === b.label?.toLowerCase();

/** "Salt Quay (day 3, evening)", or "" with neither a place nor a time. */
export function lastSeenText(scene: Pick<SceneState, "place" | "time">): string {
  const when = scene.time ? formatTime(scene.time).replace(/^Day/, "day") : "";
  return scene.place ? (when ? `${scene.place} (${when})` : scene.place) : when;
}

export const PRESENT_MAX = 12;

/** "Salt Quay (day 3, evening)" on everyone who was visibly there. */
function stampLastSeen(story: StoryData, scene: SceneState): void {
  const seen = lastSeenText(scene);
  if (!seen) return;
  const ids = new Set(scene.present.map((p) => p.npcId));
  for (const npc of story.npcs ?? []) if (ids.has(npc.id)) npc.lastSeen = seen;
}

/**
 * Writes one call into the record, creating it if the story has none. A new
 * scene keeps the place unless one is given and clears the people, hidden
 * people, facts and question unless given; `same_scene` changes only what is
 * given. A bad entry is left out and named, never refusing the call. `notes`
 * may be shown to the player; `gmNotes` never may.
 */
export function applySceneArgs(
  story: StoryData,
  args: SceneArgs,
  names: NameCheckContext = {},
): { notes: string[]; gmNotes: string[] } {
  const notes: string[] = [];
  const gmNotes: string[] = [];
  const same = isSameScene(args);
  const parts = story.scene?.parts?.length ?? 0;
  const before = story.sceneState;
  if (before && !same) stampLastSeen(story, before);

  const scene: SceneState = { ...(before ?? emptyScene(parts)) };
  delete scene.placeMovedSinceWrite;
  scene.present = [...(scene.present ?? [])];
  scene.hidden = [...(scene.hidden ?? [])];
  scene.inPlay = [...(scene.inPlay ?? [])];
  if (!same) {
    scene.present = [];
    scene.hidden = [];
    scene.inPlay = [];
    delete scene.question;
    scene.startedAtPart = parts;
  }

  let aside = false;
  let place = typeof args.place === "string" ? oneLine(args.place, PLACE_CHARS) : "";
  const known = (name: string) =>
    (story.campaign?.locations ?? []).some((l) => l.name && placeKey(l.name) === placeKey(name));
  if (place && !known(place)) {
    const cut = withoutAside(args.place as string, story.npcs ?? []);
    aside = cut.stripped;
    place = oneLine(cut.text, PLACE_CHARS);
    if (!place) {
      gmNotes.push("Place not recorded: name it as the player sees it.");
      // A new scene: the old place would be wrong.
      if (!same) {
        delete scene.place;
        delete scene.locationId;
      }
    }
  }
  if (place) {
    const secret = secretIn(story, place);
    if (secret) gmNotes.push(`Place not recorded: "${place}" holds an unrevealed secret. Name it as the player sees it.`);
    else {
      scene.place = place;
      const location = (story.campaign?.locations ?? []).find((l) => l.name && placeKey(l.name) === placeKey(place));
      if (location) scene.locationId = location.id;
      else delete scene.locationId;
    }
    // A new scene somewhere else: the old place would be wrong.
    if (secret && !same) {
      delete scene.place;
      delete scene.locationId;
    }
  }

  // A list sent as one string loses its brackets before it is split, or
  // "two men (hidden: Marta, Tom)" would list Tom.
  let shownList = args.present;
  if (typeof shownList === "string") {
    const bare = withoutBrackets(shownList);
    aside ||= bare !== shownList;
    shownList = bare;
  }
  const presentIn = stringList(shownList, /[;,]/);
  const hiddenIn = stringList(args.hidden, /[;,]/);
  if (presentIn || hiddenIn) {
    const isKnown = createNameChecker(story, names);
    if (presentIn) {
      const r = resolvePeople(story, presentIn, true, isKnown);
      scene.present = r.people;
      aside ||= r.stripped;
      scene.hidden = scene.hidden.filter((h) => !r.people.some((p) => samePerson(p, h)));
      if (r.refused.length) notes.push(`Not recorded: ${r.refused.join(", ")}`);
      if (r.secret.length) {
        gmNotes.push(`Not recorded: "${r.secret.join('", "')}" holds an unrevealed secret. Name them as the player sees them.`);
      }
    }
    if (hiddenIn) {
      const r = resolvePeople(story, hiddenIn, false, isKnown);
      scene.hidden = r.people;
      // Someone in both lists is hidden: the safe reading.
      scene.present = scene.present.filter((p) => !r.people.some((h) => samePerson(h, p)));
      if (r.refused.length) gmNotes.push(`Not recorded (hidden): ${r.refused.join(", ")}`);
    }
  }

  if (aside) gmNotes.push(ASIDE_NOTE);

  const facts = stringList(args.in_play, /;/);
  if (facts) {
    scene.inPlay = facts.slice(0, IN_PLAY_MAX).map((f) => oneLine(f, FACT_CHARS));
    if (facts.length > IN_PLAY_MAX) gmNotes.push(`Only the first ${IN_PLAY_MAX} facts in play were kept.`);
  }
  if (typeof args.question === "string") {
    const question = oneLine(args.question, QUESTION_CHARS);
    if (question) scene.question = question;
    else delete scene.question;
  }

  scene.rev = (before?.rev ?? 0) + 1;
  story.sceneState = scene;
  return { notes, gmNotes };
}

/**
 * False only for a `same_scene` correction (or a failed call). Every listener
 * for a scene change goes through this; a result saved before the record
 * existed carries no `scene` and was a new one.
 */
export function isNewScene(r: { toolName: string; success: boolean; result?: unknown }): boolean {
  if (r.toolName !== "increment_scene" || !r.success) return false;
  return (r.result as { scene?: { newScene?: boolean } } | undefined)?.scene?.newScene !== false;
}

function personName(person: ScenePerson, npcs: readonly NPC[]): string | null {
  if (!person.npcId) return person.label ?? null;
  const npc = npcs.find((n) => n.id === person.npcId);
  return npc && !isGone(npc) ? npc.name : null;
}

function namesOf(people: readonly ScenePerson[] | undefined, npcs: readonly NPC[] | undefined): string[] {
  return (people ?? []).map((p) => personName(p, npcs ?? [])).filter((n): n is string => Boolean(n));
}

/** The slice of a story the scene's readers need. */
type SceneStory = { sceneState?: SceneState; npcs?: NPC[] };

export interface PublicScene {
  place?: string;
  time?: string;
  present: string[];
}

/** What a player may be told of the scene; null when there is nothing to tell. */
export function publicScene(story: SceneStory): PublicScene | null {
  const scene = story.sceneState;
  if (!scene) return null;
  const view: PublicScene = {
    ...(scene.place ? { place: scene.place } : {}),
    ...(scene.time ? { time: formatTime(scene.time) } : {}),
    present: namesOf(scene.present, story.npcs),
  };
  return view.place || view.time || view.present.length ? view : null;
}

/**
 * The scene as the player's screens show it: publicScene, and nothing in
 * session zero.
 */
export function shownScene(story: SceneStory & Pick<StoryData, "sessionZeroActive">): PublicScene | null {
  return story.sessionZeroActive ? null : publicScene(story);
}

// ---------------------------------------------------------------- while a turn runs
//
// A turn's tool rounds write the record into the very object the screens read,
// long before the narration is shown (and, on a failed turn, instead of it).
// So every player surface reads the story through a hold: the public scene as
// it stood when the turn began, let go once the turn's text is on screen. A
// turn that never shows its text (an error, a Stop) keeps the hold, so the
// line goes on agreeing with the prose; the record itself is left alone. A turn
// paused on a question or a roll keeps it too.

export interface HeldScene {
  /** Public fields only, names as labels; undefined shows no scene. */
  sceneState: SceneState | undefined;
}

export interface SceneHold {
  get: () => HeldScene | null;
  set: (held: HeldScene | null) => void;
}

export function holdScene(story: SceneStory & Pick<StoryData, "sessionZeroActive">): HeldScene {
  const record = story.sceneState;
  const view = shownScene(story);
  if (!record || !view) return { sceneState: undefined };
  return {
    sceneState: {
      ...(view.place ? { place: view.place } : {}),
      ...(record.time ? { time: { ...record.time } } : {}),
      present: view.present.map((label) => ({ label })),
      hidden: [],
      inPlay: [],
      startedAtPart: record.startedAtPart,
      rev: 0,
    },
  };
}

/** The story as a player's screen may read it; the same object with no hold. */
export function withHeldScene<T extends { sceneState?: SceneState }>(story: T, held: HeldScene | null): T {
  return held ? { ...story, sceneState: held.sceneState } : story;
}

/**
 * Runs a turn under the hold. It is let go when the turn's text is shown
 * (onStoryComplete, which a judged turn fires at release) or the turn
 * succeeds. A hold left by a turn that failed is kept, not retaken.
 */
export async function runHeldTurn<
  C extends { onStoryComplete?: (...args: never[]) => void },
  R extends { success: boolean },
>(
  hold: SceneHold,
  story: SceneStory & Pick<StoryData, "sessionZeroActive">,
  callbacks: C,
  run: (callbacks: C) => Promise<R>,
): Promise<R> {
  hold.set(hold.get() ?? holdScene(story));
  const result = await run({
    ...callbacks,
    onStoryComplete: (...args: never[]) => {
      hold.set(null);
      callbacks.onStoryComplete?.(...args);
    },
  });
  if (result.success) hold.set(null);
  return result;
}

/** The GM-only lines of the scene, for the live block and get_game_state. */
export function sceneSecretLines(story: SceneStory): string[] {
  const scene = story.sceneState;
  if (!scene) return [];
  const out: string[] = [];
  const hidden = namesOf(scene.hidden, story.npcs);
  if (hidden.length) out.push(`Hidden from the player: ${hidden.join("; ")}`);
  if (scene.inPlay?.length) out.push(`In play: ${scene.inPlay.join("; ")}`);
  if (scene.placeMovedSinceWrite && (hidden.length || scene.inPlay?.length)) {
    out.push("(Hidden and in play were set before the place changed; update with same_scene.)");
  }
  if (scene.question) out.push(`Question: ${scene.question}`);
  return out;
}

/** "Salt Quay · Day 3, evening" and "Here: …", the public part. */
export function publicSceneLines(story: SceneStory): string[] {
  const view = publicScene(story);
  if (!view) return [];
  return [formatSceneLine(view), view.present.length ? `Here: ${view.present.join("; ")}` : ""].filter(Boolean);
}

/** The GM's live-block section, or "" when the record holds nothing. */
export function formatScene(story: SceneStory & Pick<StoryData, "scene" | "agmtState">): string {
  const scene = story.sceneState;
  if (!scene) return "";
  const lines = [...publicSceneLines(story), ...sceneSecretLines(story)];
  if (lines.length === 0) return "";
  const turns = (story.scene?.parts ?? []).slice(scene.startedAtPart).filter((p) => !p.user).length;
  const so = turns > 0 ? ` (${turns} turn${turns === 1 ? "" : "s"} so far)` : "";
  return [`## SCENE ${story.agmtState?.sceneCount ?? 0}${so}`, ...lines].join("\n");
}

/** A new turn: whatever the story opened on has been played. Mutates `story`. */
export function closeOpening(story: Pick<StoryData, "sceneState">): void {
  if (!story.sceneState?.openingTurn) return;
  const scene = { ...story.sceneState };
  delete scene.openingTurn;
  story.sceneState = scene;
}

/**
 * The record and the NPCs as a restarted story begins: the adventure's own
 * scene, else none, and no "last seen" from the run that is gone. It is back in
 * session zero at once, so no screen or phone shows the opening before the
 * player has chosen who they are (the page sets it again when they have).
 */
export function restartScene(
  story: Pick<StoryData, "npcs">,
  template: Partial<Pick<StoryData, "sceneState" | "npcs">> | null,
): { sceneState: SceneState | undefined; npcs: NPC[]; sessionZeroActive: true } {
  return {
    sessionZeroActive: true,
    sceneState: template?.sceneState ? structuredClone(template.sceneState) : undefined,
    npcs: (story.npcs ?? []).map((npc) => {
      const from =
        template?.npcs?.find((t) => t.id === npc.id) ?? template?.npcs?.find((t) => t.name === npc.name);
      const next: NPC = { ...npc };
      if (from?.lastSeen) next.lastSeen = from.lastSeen;
      else delete next.lastSeen;
      return next;
    }),
  };
}
