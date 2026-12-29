/**
 * The world turn (living world slice W4, decisions 289 and 290): when the
 * calendar crosses a dawn, `day` clocks tick and the engine rolls which fronts
 * and factions moved off screen. It picks who and how far; the GM writes what
 * it looked like, from a sign that waits in the live block until
 * resolve_random_event takes it.
 *
 * `tickOffscreen` is the only path for `day` and `world` ticks: it never fills
 * a clock the player has had no warning of. Randomness is injected.
 *
 * Ages are in GM turns (`WorldState.turn`, counted by `advanceGMTurn`), not in
 * story parts: a turn may hold several player lines, and compaction moves parts.
 */

import { generateEventMeaning } from "../mythic";
import type { TurnTime, WorldCursor } from "../scene/time";
import { hasWholeWord } from "./present";
import { describeTick, frontForClock, tickClock, type ClockReport } from "./clocks";
import type { StoryData } from "../structs";
import type { CampaignRecord, Clock, SignRoute, WorldSign, WorldState } from "./types";

export const MAX_WAITING_MOVES = 2;
/** GM turns a `move` sign waits to be resolved before it is dropped. */
export const MOVE_SIGN_TURNS = 8;
/** GM turns after which a waiting warning is pressed: show it now. */
export const WARNING_URGE_TURNS = 5;
/** GM turns a `doom` sign waits, the first of them saying it lands. */
export const DOOM_SIGN_TURNS = 8;
const MAX_WEIGHT = 10;

const ROUTES: readonly SignRoute[] = ["rumour", "visitor", "changed", "behaving", "missing", "approach"];

const ROUTE_TEXT: Record<SignRoute, string> = {
  rumour: "a rumour from someone with no stake in it",
  visitor: "a messenger, a letter or a visitor",
  changed: "something visibly changed in a place they know",
  behaving: "a person behaving differently",
  missing: "something or someone missing",
  approach: "an approach: they want something from the player",
};

const RESULT_TEXT: Record<NonNullable<WorldSign["result"]>, string> = {
  setback: "it went wrong for them",
  progress: "progress",
  strong: "a strong step",
};

/** How many moves a turn that crossed `days` dawns earns. */
export function movesFor(days: number): 0 | 1 | 2 | 3 {
  if (days >= 28) return 3;
  if (days >= 7) return 2;
  return days >= 1 ? 1 : 0;
}

const trimStop = (s: string): string => s.replace(/[.\s]+$/, "");

const d6 = (rng: () => number): number => Math.min(6, Math.floor(rng() * 6) + 1);

interface Owner {
  kind: "front" | "faction";
  id: string;
  name: string;
  /** Names that put it on screen. */
  names: string[];
  clockId?: string;
  /** What it is after, for the GM's brief. */
  aim?: string;
}

/** Every front and faction, moving or not: signs are read from the same list. */
function allOwners(record: CampaignRecord): Owner[] {
  return [
    ...record.fronts.map((f): Owner => ({
      kind: "front",
      id: f.id,
      name: f.name,
      names: [f.name, ...f.dangers.map((d) => d.name)],
      clockId: f.clockId,
      aim: f.dangers[0] ? `${f.dangers[0].name}, ${f.dangers[0].impulse}` : undefined,
    })),
    ...record.factions.map((f): Owner => ({
      kind: "faction",
      id: f.id,
      name: f.name,
      names: [f.name],
      clockId: f.clockId,
      aim: f.goal,
    })),
  ];
}

/** Active fronts, and factions with a goal. */
function movers(record: CampaignRecord): Owner[] {
  return allOwners(record).filter((o) =>
    o.kind === "front"
      ? record.fronts.find((f) => f.id === o.id)?.status === "active"
      : Boolean(record.factions.find((f) => f.id === o.id)?.goal.trim()),
  );
}

function clocksOf(record: CampaignRecord, owner: Owner): Clock[] {
  return record.clocks.filter(
    (c) => c.id === owner.clockId || (c.link?.kind === owner.kind && c.link.id === owner.id),
  );
}

function ownerOfClock(record: CampaignRecord, clock: Clock): Owner | undefined {
  return allOwners(record).find((o) => clocksOf(record, o).some((c) => c.id === clock.id));
}

const isLive = (c: Clock): boolean => !c.cancelled && !c.paused && c.filled < c.segments;

const turnOf = (world: WorldState | undefined): number => world?.turn ?? 0;

/**
 * The signs still worth showing. A resolved front's are dropped. A warning is
 * moot once its clock is full, cancelled or gone, and otherwise waits as long
 * as it takes; a move or a doom goes when its owner (and clock) are gone, or
 * when it has waited too long.
 */
export function liveSigns(story: Pick<StoryData, "worldState" | "campaign">): WorldSign[] {
  const signs = story.worldState?.signs ?? [];
  const record = story.campaign;
  if (!record || signs.length === 0) return [];
  const owners = new Set(allOwners(record).map((o) => o.id));
  const turn = turnOf(story.worldState);
  return signs.filter((s) => {
    if (record.fronts.some((f) => f.id === s.owner?.id && f.status === "resolved")) return false;
    const clock = record.clocks.find((c) => c.id === s.clockId);
    if (s.kind === "warning") return !!clock && !clock.cancelled && clock.filled < clock.segments;
    if (turn - s.turn > (s.kind === "doom" ? DOOM_SIGN_TURNS : MOVE_SIGN_TURNS)) return false;
    const hasOwner = !!s.owner && owners.has(s.owner.id);
    return s.kind === "doom" ? hasOwner || !!clock : hasOwner;
  });
}

interface OffscreenTick {
  /** The GM's line for the tick. */
  report?: ClockReport;
  /** The player's line: the fill alone, with no portent, fate or cause text. */
  publicReport?: ClockReport;
  /** Set when this tick owes a sign of its own. */
  alarm?: "warning" | "doom";
  portent?: string;
  fate?: string;
}

/**
 * Whether the clock may not be filled by time passing: a warning of it still
 * waits, or it is neither visible nor warned of in an earlier turn.
 */
export function heldShort(clock: Clock, world: WorldState | undefined): boolean {
  if (world?.signs.some((s) => s.kind === "warning" && s.clockId === clock.id)) return true;
  if (clock.visible) return false;
  return clock.announcedTurn === undefined || clock.announcedTurn >= turnOf(world);
}

/**
 * The only path for `day` and `world` ticks. A clock `heldShort` stops one
 * segment short of full; unless a warning of it waits or was shown this turn,
 * that owes one. Mutates `record`.
 */
export function tickOffscreen(
  record: CampaignRecord,
  clock: Clock,
  by: number,
  cause: "day" | "world",
  world: WorldState | undefined,
): OffscreenTick {
  if (!isLive(clock) || by < 1) return {};
  let step = by;
  let alarm: OffscreenTick["alarm"];
  if (heldShort(clock, world) && clock.filled + by >= clock.segments) {
    step = Math.max(0, clock.segments - 1 - clock.filled);
    const warned = world?.signs.some((s) => s.kind === "warning" && s.clockId === clock.id);
    if (!warned && clock.announcedTurn !== turnOf(world)) alarm = "warning";
  }
  const before = clock.filled;
  const result = tickClock(clock, step, cause, record);
  const at = record.clocks.findIndex((c) => c.id === clock.id);
  if (at >= 0) record.clocks[at] = result.clock;
  const out: OffscreenTick = {};
  if (result.filled) {
    alarm = "doom";
    const fate = clock.onFill || frontForClock(record, clock)?.doom;
    if (fate) out.fate = fate;
  }
  if (alarm) out.alarm = alarm;
  if (result.crossed.length > 0) out.portent = result.crossed.map((p) => p.text).join("; ");
  if (result.applied > 0) {
    const c = result.clock;
    out.report = {
      clockId: c.id,
      name: c.name,
      filled: c.filled,
      segments: c.segments,
      kind: cause,
      visible: c.visible,
      portents: result.crossed.map((p) => p.text),
      full: result.filled,
      line: describeTick(c, before, result, record, cause),
    };
    if (c.visible) {
      out.publicReport = {
        ...out.report,
        portents: [],
        line: `[Clock "${c.name}" ${before}/${c.segments} → ${c.filled}/${c.segments} (${cause})${result.filled ? ". FULL" : ""}]`,
      };
    }
  }
  return out;
}

export interface WorldReports {
  /** The GM's tick lines, hidden clocks included. */
  reports: ClockReport[];
  /** The lines the player may see: visible `day` clocks only. */
  publicReports: ClockReport[];
  /** The signs this call added. */
  signs: WorldSign[];
}

const emptyWorld = (): WorldState => ({ turn: 0, jumps: 0, lastMove: {}, signs: [] });

/**
 * Opens a GM turn: counts it and lets old signs go. A story with no world state
 * has nothing to count. Mutates `story`.
 */
export function advanceGMTurn(story: Pick<StoryData, "worldState" | "campaign">): void {
  if (!story.worldState) return;
  story.worldState = { ...story.worldState, turn: turnOf(story.worldState) + 1 };
  story.worldState = { ...story.worldState, signs: liveSigns(story) };
}

function makeSign(
  sign: Omit<WorldSign, "id" | "arrives" | "words" | "turn">,
  rng: () => number,
): Omit<WorldSign, "turn"> {
  const out: Omit<WorldSign, "turn"> = {
    id: `mv_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`,
    ...sign,
    arrives: ROUTES[d6(rng) - 1],
  };
  if (!out.portent) {
    const meaning = generateEventMeaning(rng);
    out.words = [meaning.action, meaning.subject];
  }
  return out;
}

function addSign(story: StoryData, sign: Omit<WorldSign, "turn">, into: WorldSign[]): void {
  const world = story.worldState ?? emptyWorld();
  const stamped = { ...sign, turn: world.turn };
  story.worldState = { ...world, signs: [...world.signs, stamped] };
  into.push(stamped);
}

/** `day` clocks count the dawns and tick once per `everyDays` owed. Mutates `story`. */
export function applyDays(story: StoryData, dawns: number, rng: () => number = Math.random): WorldReports {
  const out: WorldReports = { reports: [], publicReports: [], signs: [] };
  const record = story.campaign;
  if (!record || dawns < 1) return out;
  for (const id of record.clocks.map((c) => c.id)) {
    const clock = record.clocks.find((c) => c.id === id)!;
    const every = clock.everyDays;
    if (!clock.triggers.includes("day") || !every || every < 1 || !isLive(clock)) continue;
    const behind = frontForClock(record, clock);
    if (behind && behind.status !== "active") continue;
    const days = (clock.dayCount ?? 0) + dawns;
    clock.dayCount = days % every;
    const ticks = Math.floor(days / every);
    if (ticks === 0) continue;
    const tick = tickOffscreen(record, clock, ticks, "day", story.worldState);
    if (tick.report) out.reports.push(tick.report);
    if (tick.publicReport) out.publicReports.push(tick.publicReport);
    if (!tick.alarm) continue;
    const owner = ownerOfClock(record, clock);
    addSign(
      story,
      makeSign(
        {
          kind: tick.alarm,
          ...(owner ? { owner: { kind: owner.kind, id: owner.id } } : {}),
          clockId: clock.id,
          ...(tick.portent ? { portent: tick.portent } : {}),
          ...(tick.fate ? { fate: tick.fate } : {}),
          day: story.sceneState?.time?.day ?? 1,
        },
        rng,
      ),
      out.signs,
    );
  }
  return out;
}

/** Someone the party is dealing with right now: their moves belong on screen. */
function onScreen(owner: Owner, text: string): boolean {
  return owner.names.some((n) => {
    const bare = n.replace(/^the\s+/i, "").trim();
    return bare !== "" && hasWholeWord(text, bare, "i");
  });
}

/** One off-screen move by `owner`. Mutates `story`. */
function move(story: StoryData, owner: Owner, jump: number, rng: () => number, out: WorldReports): void {
  const record = story.campaign!;
  const die = d6(rng);
  const result = die <= 2 ? "setback" : die <= 5 ? "progress" : "strong";
  const clocks = clocksOf(record, owner);
  const clock = clocks.find((c) => c.triggers.includes("world") && isLive(c));
  const shown = clock ?? clocks.find(isLive);
  const tick =
    clock && result !== "setback"
      ? tickOffscreen(record, clock, result === "strong" ? 2 : 1, "world", story.worldState)
      : {};
  if (tick.report) out.reports.push(tick.report);
  const world = story.worldState ?? emptyWorld();
  story.worldState = { ...world, jumps: jump, lastMove: { ...world.lastMove, [owner.id]: jump } };
  addSign(
    story,
    makeSign(
      {
        kind: tick.alarm ?? "move",
        owner: { kind: owner.kind, id: owner.id },
        ...(shown ? { clockId: shown.id } : {}),
        result,
        ...(tick.portent ? { portent: tick.portent } : {}),
        ...(tick.fate ? { fate: tick.fate } : {}),
        day: story.sceneState?.time?.day ?? 1,
      },
      rng,
    ),
    out.signs,
  );
}

/**
 * Runs after a call moved the calendar across `dawns` day numbers. `turn` holds
 * the days crossed in the whole turn so far and the moves already made in it
 * (its `world` cursor is replaced), so a skip made in two calls earns what one
 * call would. `onScreenText` is the last narration and the player's words.
 * Mutates `story`.
 */
export function runWorldTurn(
  story: StoryData,
  dawns: number,
  turn: TurnTime,
  onScreenText: string,
  rng: () => number = Math.random,
): WorldReports {
  const record = story.campaign;
  if (!record || dawns < 1 || story.sessionZeroActive) return { reports: [], publicReports: [], signs: [] };
  if (story.worldState) story.worldState = { ...story.worldState, signs: liveSigns(story) };

  const out = applyDays(story, dawns, rng);
  if (story.combatState?.active) return out;

  const cursor: WorldCursor = { moves: 0, moved: [], ...turn.world };
  let owed = movesFor(turn.daysCrossed) - cursor.moves;
  if (owed <= 0) return out;
  // Read once per jump, before its first move: a four-week skip still makes three.
  if (cursor.moves === 0 && cursor.blocked === undefined) {
    cursor.blocked = liveSigns(story).filter((s) => s.kind === "move").length >= MAX_WAITING_MOVES;
  }
  turn.world = cursor;
  if (cursor.blocked) return out;

  const jump = (story.worldState?.jumps ?? 0) + (cursor.moves === 0 ? 1 : 0);
  for (; owed > 0; owed--) {
    const pool = movers(record).filter((o) => {
      if (cursor.moved.includes(o.id) || onScreen(o, onScreenText)) return false;
      const clocks = clocksOf(record, o);
      const world = clocks.filter((c) => c.triggers.includes("world"));
      const mine = world.length > 0 ? world : clocks;
      return mine.length === 0 || mine.some(isLive);
    });
    if (pool.length === 0) break;
    // The longer since its last move, the likelier.
    const weights = pool.map((o) =>
      Math.min(MAX_WEIGHT, Math.max(1, jump - (story.worldState?.lastMove[o.id] ?? 0))),
    );
    let pick = rng() * weights.reduce((a, b) => a + b, 0);
    let at = 0;
    while (at < pool.length - 1 && pick >= weights[at]) pick -= weights[at++];
    move(story, pool[at], jump, rng, out);
    cursor.moves++;
    cursor.moved = [...cursor.moved, pool[at].id];
  }
  return out;
}

/**
 * The sign is shown: it leaves the list. A warning also announces its own
 * clock, from the next turn (decision 290): no other sign gives leave to fill.
 * False when no sign has the id. Mutates `story`.
 */
export function resolveSign(story: StoryData, id: string): boolean {
  const sign = story.worldState?.signs.find((s) => s.id === id);
  if (!sign) return false;
  story.worldState = { ...story.worldState!, signs: story.worldState!.signs.filter((s) => s !== sign) };
  const warned = sign.kind === "warning" && story.campaign?.clocks.find((c) => c.id === sign.clockId);
  if (warned) warned.announcedTurn = turnOf(story.worldState);
  return true;
}

function signLines(record: CampaignRecord, sign: WorldSign, turn: number): string[] {
  const owner = allOwners(record).find((o) => o.id === sign.owner?.id);
  const clock = record.clocks.find((c) => c.id === sign.clockId);
  const name = owner?.name ?? (clock ? `"${clock.name}"` : "Something");
  const fill = clock ? ` (clock ${clock.filled}/${clock.segments})` : "";
  const what =
    sign.kind === "warning"
      ? "one step from done: show a warning now"
      : sign.kind === "doom"
        ? "DOOM"
        : sign.result
          ? RESULT_TEXT[sign.result]
          : "movement";
  const aim = owner?.aim ? ` ${owner.kind === "faction" ? "Goal" : "Wants"}: ${trimStop(owner.aim)}.` : "";
  const hint = sign.portent ? `Portent: ${trimStop(sign.portent)}` : sign.words ? `Inspiration: "${sign.words.join(" / ")}"` : "";
  const age = turn - sign.turn;
  const fate = sign.fate ? trimStop(sign.fate) : "";
  const harm =
    sign.kind === "doom"
      ? age <= 1
        ? `It lands now${fate ? `: ${fate}` : ""}.`
        : `If this has already landed, resolve it${fate ? ` (${fate})` : ""}.`
      : "A sign only, no lasting harm: no deaths, no lost places, no broken friendships.";
  const urge = sign.kind === "warning" && age > WARNING_URGE_TURNS ? " You must show this now, then resolve it." : "";
  return [
    `- [${sign.id}] ${name}, ${what}${fill}.${aim}`,
    `  Arrives as: ${ROUTE_TEXT[sign.arrives]}.${hint ? ` ${hint}.` : ""} ${harm}${urge} Then: resolve_random_event(id: "${sign.id}")`,
  ];
}

/** The GM's brief of the waiting signs, or "" when none wait. */
export function formatSigns(
  story: Pick<StoryData, "worldState" | "campaign">,
  signs: WorldSign[] = liveSigns(story),
): string {
  const record = story.campaign;
  if (!record || signs.length === 0) return "";
  return [
    "## WHILE YOU WERE AWAY (show a sign of each when it fits, then resolve it)",
    ...signs.flatMap((s) => signLines(record, s, turnOf(story.worldState))),
  ].join("\n");
}
