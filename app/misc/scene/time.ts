/**
 * The story's calendar (living world slice W1, decision 287): a day number and
 * a part of the day. The day number changes at dawn, so a night belongs to the
 * day it began on. Time only ever moves forward, and only through these
 * functions. Pure.
 */

export const DAY_PARTS = ["dawn", "morning", "afternoon", "evening", "night", "small hours"] as const;
export type DayPart = (typeof DAY_PARTS)[number];

export interface SceneTime {
  day: number;
  part: DayPart;
}

/** What a tool asks of the calendar. `days` then `until`; `parts` is for short rests. */
export interface TimeRequest {
  until?: DayPart;
  days?: number;
  parts?: number;
  /** The request does nothing unless it starts from one of these parts. */
  onlyFrom?: readonly DayPart[];
}

/**
 * One per turn, carried across the GM's rounds with the clock ledger. `scene`
 * and `rest` are each source's own cursor from the turn's start, so a rest and
 * a scene change that pass the same days count once. `rested` is each rested
 * hero's own cursor and `restFrom` where the turn's first rest began, so
 * heroes resting one call at a time count once too.
 */
export interface TurnTime {
  start?: SceneTime;
  scene?: SceneTime;
  rest?: SceneTime;
  rested?: Record<string, SceneTime>;
  restFrom?: SceneTime;
  daysCrossed: number;
  /** The world turn's cursor (campaign/worldTurn.ts): the moves made this turn. */
  world?: WorldCursor;
}

/** What the off-screen moves of one turn have used up. */
export interface WorldCursor {
  moves: number;
  /** Owner ids that moved this turn: nobody moves twice in one jump. */
  moved: string[];
  /** Set once, before the turn's first move: two earlier signs were waiting. */
  blocked?: boolean;
}

export type TimeSource = "scene" | "rest";

/** The longest skip one call may ask for, in days. */
export const MAX_SKIP_DAYS = 3650;

export function newTurnTime(): TurnTime {
  return { daysCrossed: 0 };
}

export function stepsOf(t: SceneTime): number {
  return t.day * DAY_PARTS.length + DAY_PARTS.indexOf(t.part);
}

function fromSteps(steps: number): SceneTime {
  return {
    day: Math.floor(steps / DAY_PARTS.length),
    part: DAY_PARTS[steps % DAY_PARTS.length],
  };
}

function count(n: number | undefined, max: number): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : 0;
}

const later = (a: SceneTime, b: SceneTime): SceneTime => (stepsOf(a) >= stepsOf(b) ? a : b);

/**
 * `from` moved by a request; never earlier than `from`. `until` alone goes
 * forward to the next such part (already there: no time passes); with `days`
 * it names the part of the day that many days on.
 */
export function advance(from: SceneTime, req: TimeRequest): SceneTime {
  if (req.onlyFrom && !req.onlyFrom.includes(from.part)) return from;
  const days = count(req.days, MAX_SKIP_DAYS);
  let to: SceneTime = { day: from.day + days, part: from.part };
  if (req.until) {
    to = { day: to.day, part: req.until };
    if (days === 0 && stepsOf(to) < stepsOf(from)) to = { day: to.day + 1, part: req.until };
  }
  const parts = count(req.parts, MAX_SKIP_DAYS * DAY_PARTS.length);
  return parts > 0 ? fromSteps(stepsOf(to) + parts) : to;
}

/**
 * The clock as a request states it while nothing has been played in the scene
 * (session zero and the start turn): a correction of the opening, not time
 * passing. `days` is the day's number, as for a story with no calendar;
 * what the request does not say stays.
 */
export function setClock(now: SceneTime, req: TimeRequest): SceneTime {
  const day = count(req.days, MAX_SKIP_DAYS);
  return { day: day > 0 ? day : now.day, part: req.until ?? now.part };
}

/**
 * Applies one call's request to the calendar. The story's time is the later of
 * what was and what this call reaches. A bare `until` (no days or parts) is
 * measured from the current time, for a scene and a rest alike. Days and parts
 * are measured from the source's cursor: the scene's, or the resting heroes'
 * own, heroes who have not rested this turn starting where its first rest
 * began. With no calendar yet, a scene's request sets it (today's number from
 * `days`, the part from `until`) and no time passes; a rest does nothing
 * (null). `dawns` is how many day numbers this call crossed.
 */
export function applyTime(
  now: SceneTime | undefined,
  req: TimeRequest,
  source: TimeSource,
  turn: TurnTime,
  heroes?: readonly string[],
): { time: SceneTime; turn: TurnTime; dawns: number } | null {
  if (!now) {
    if (source !== "scene") return null;
    const time: SceneTime = {
      day: Math.max(1, count(req.days, MAX_SKIP_DAYS)),
      part: req.until ?? "morning",
    };
    return { time, turn: { ...turn, start: time, scene: time }, dawns: 0 };
  }
  const start = turn.start ?? now;
  const untilOnly =
    req.until !== undefined && count(req.days, MAX_SKIP_DAYS) === 0 && count(req.parts, MAX_SKIP_DAYS) === 0;
  let from = now;
  if (!untilOnly && source === "scene") from = turn.scene ?? start;
  if (!untilOnly && source === "rest") {
    if (!heroes) from = turn.rest ?? start;
    else {
      const own = heroes.flatMap((h) =>
        turn.rested && Object.prototype.hasOwnProperty.call(turn.rested, h) ? [turn.rested[h]] : [],
      );
      from = own.length > 0 ? own.reduce(later) : (turn.restFrom ?? start);
    }
  }
  const next = advance(from, req);
  const time = later(now, next);
  const dawns = time.day - now.day;
  const carried: TurnTime = { ...turn, start, daysCrossed: turn.daysCrossed + dawns };
  if (source === "scene") carried.scene = next;
  else {
    carried.rest = turn.rest ? later(turn.rest, next) : next;
    carried.restFrom = turn.restFrom ?? from;
    if (heroes) carried.rested = { ...turn.rested, ...Object.fromEntries(heroes.map((h) => [h, next])) };
  }
  return { time, turn: carried, dawns };
}

/** "Day 3, evening". */
export function formatTime(t: SceneTime): string {
  return `Day ${t.day}, ${t.part}`;
}
