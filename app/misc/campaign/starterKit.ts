/**
 * Small constructors for the campaign records the built-in starters ship
 * (docs/campaign-format-design.md section 9, decision 224). A starter's record
 * is written out as data with fixed ids (a starter is built in memory, never
 * stored, so a fixed id is safe and keeps the records diffable), and
 * `tests/campaign.starters.test.ts` runs every part through `validatePart`.
 *
 * `origin: "starter"` marks a record the author shipped: session zero then
 * reviews it (the `campaign_review` step) instead of building one.
 */

import type { SceneState } from "../scene/state";
import type { SceneTime } from "../scene/time";
import { emptyCampaign } from "./types";
import type {
  Beat,
  CampaignLocation,
  CampaignRecord,
  CampaignStyle,
  Clock,
  ClockLinkKind,
  ClockTrigger,
  Faction,
  Front,
  FrontDanger,
  PersonExtra,
  Secret,
} from "./types";

export function starterClock(c: {
  id: string;
  name: string;
  /**
   * The GM and the Designer may only make a clock of 4, 6 or 8; a shipped one
   * may be longer (edits accept any count).
   */
  segments: 4 | 6 | 8 | 10 | 12;
  triggers: ClockTrigger[];
  link?: { kind: ClockLinkKind; id: string };
  onFill: string;
  visible: boolean;
  /** With the `day` trigger. */
  everyDays?: number;
}): Clock {
  return { ...c, filled: 0, paused: false, crossed: [] };
}

/**
 * The scene a starter opens on (living world W5): what the player's authored
 * opening shows. `present` holds ids from the starter's own cast.
 */
export function starterScene(s: {
  place: string;
  locationId?: string;
  time: SceneTime;
  present: string[];
  /** People the opening shows who are not in the cast ("the lawyer"). */
  labels?: string[];
}): SceneState {
  return {
    place: s.place,
    ...(s.locationId ? { locationId: s.locationId } : {}),
    time: s.time,
    present: [...s.present.map((npcId) => ({ npcId })), ...(s.labels ?? []).map((label) => ({ label }))],
    hidden: [],
    inPlay: [],
    startedAtPart: 0,
    rev: 0,
  };
}

/** `portents` are `[at, text]` pairs, `at` being the segment that reports it. */
export function starterFront(f: {
  id: string;
  name: string;
  doom: string;
  dangers: FrontDanger[];
  portents: [number, string][];
  stakes: string[];
  clockId: string;
}): Front {
  return {
    id: f.id,
    name: f.name,
    dangers: f.dangers,
    portents: f.portents.map(([at, text]) => ({ at, text })),
    doom: f.doom,
    stakes: f.stakes,
    clockId: f.clockId,
    status: "active",
  };
}

export function starterFaction(f: Faction): Faction {
  return f;
}

/** `clues` are `[id, text, where]` triples; every clue starts unfound. */
export function starterSecret(s: {
  id: string;
  title: string;
  truth: string;
  keyPhrases: string[];
  clues: [string, string, string][];
}): Secret {
  return {
    id: s.id,
    title: s.title,
    truth: s.truth,
    keyPhrases: s.keyPhrases,
    revealed: false,
    clues: s.clues.map(([id, text, where]) => ({ id, text, where, found: false })),
  };
}

export function starterLocation(l: CampaignLocation): CampaignLocation {
  return l;
}

export function starterPerson(p: PersonExtra): PersonExtra {
  return p;
}

export function starterBeats(
  list: [string, string, string][],
): { list: Beat[]; currentId: string } {
  return {
    list: list.map(([id, title, summary], i) => ({
      id,
      title,
      summary,
      status: i === 0 ? ("current" as const) : ("pending" as const),
    })),
    currentId: list[0][0],
  };
}

/** A shipped record: marked `origin: "starter"`, play state untouched. */
export function starterRecord(
  style: CampaignStyle,
  parts: Partial<Omit<CampaignRecord, "version" | "origin" | "style">>,
): CampaignRecord {
  return { ...emptyCampaign(), ...parts, style, origin: "starter" };
}
