/**
 * The campaign record (docs/campaign-format-design.md section 3, decisions
 * 222-225). `StoryData.campaign` is optional: its absence means a story that
 * runs exactly as it did before the format existed.
 *
 * Every part has a stable id made with `crypto.randomUUID()` inside an
 * executor or a migration (never during render), with a prefix: `clk_`,
 * `fac_`, `frt_`, `sec_`, `clu_`, `loc_`, `end_`, plus `bt_` for beats and
 * `saf_` for lines and veils.
 */

export type CampaignStyle =
  | "sandbox"
  | "adventure_path"
  | "mystery"
  | "horror"
  | "episodic"
  | "slice_of_life"
  | "solo";

export const CAMPAIGN_STYLES: readonly CampaignStyle[] = [
  "sandbox",
  "adventure_path",
  "mystery",
  "horror",
  "episodic",
  "slice_of_life",
  "solo",
];

export type ClockTrigger = "miss" | "scene" | "rest" | "session" | "manual" | "day" | "world";

export const CLOCK_TRIGGERS: readonly ClockTrigger[] = [
  "miss",
  "scene",
  "rest",
  "session",
  "manual",
  "day",
  "world",
];

/** A grim portent: reported once, when the clock's fill reaches `at`. */
export interface Portent {
  at: number;
  text: string;
}

/** A line (never appears) or a veil (happens off screen). */
export interface SafetyItem {
  id: string;
  text: string;
  keywords: string[];
}

export interface Faction {
  id: string;
  name: string;
  goal: string;
  methods?: string;
  clockId?: string;
}

export interface FrontDanger {
  name: string;
  impulse: string;
}

export type FrontStatus = "active" | "resolved" | "doomed";

export interface Front {
  id: string;
  name: string;
  dangers: FrontDanger[];
  portents: Portent[];
  doom: string;
  stakes: string[];
  clockId?: string;
  status: FrontStatus;
}

export type ClockLinkKind = "front" | "faction" | "thread";

export interface Clock {
  id: string;
  name: string;
  segments: number;
  filled: number;
  triggers: ClockTrigger[];
  link?: { kind: ClockLinkKind; id: string };
  /** What happens when it fills. The engine never writes the prose. */
  onFill?: string;
  visible: boolean;
  paused: boolean;
  /** The `at` of every portent already reported, so none is reported twice. */
  crossed: number[];
  migratedFromTimerId?: string;
  cancelled?: boolean;
  /** With the `day` trigger: one tick every this many days (living world W4). */
  everyDays?: number;
  /** Days counted since the last `day` tick. */
  dayCount?: number;
  /**
   * The GM turn (`WorldState.turn`) a warning of this clock was shown in. From
   * the next turn it may fill off screen. Cleared when it fills or is unticked.
   */
  announcedTurn?: number;
}

/** Extra text for a person; joins `StoryData.npcs` by `npcId`. */
export interface PersonExtra {
  npcId: string;
  want?: string;
  secret?: string;
  voice?: string;
}

export interface Clue {
  id: string;
  text: string;
  where?: string;
  found: boolean;
}

export interface Secret {
  id: string;
  title: string;
  truth: string;
  keyPhrases: string[];
  revealed: boolean;
  clues: Clue[];
}

export interface CampaignLocation {
  id: string;
  name: string;
  features: string[];
  noteId?: string;
  npcIds: string[];
}

export type BeatStatus = "pending" | "current" | "done" | "suspended";

export interface Beat {
  id: string;
  title: string;
  summary: string;
  status: BeatStatus;
}

export interface EndState {
  id: string;
  text: string;
}

export interface CampaignRecord {
  version: 1;
  /** "migrated" on a record the timer migration made and nothing else has; "starter" on one a built-in starter shipped (session zero reviews it). */
  origin?: "migrated" | "starter";
  style?: CampaignStyle;
  pitch?: { premise: string; tone: string[] };
  safety?: { lines: SafetyItem[]; veils: SafetyItem[] };
  factions: Faction[];
  fronts: Front[];
  clocks: Clock[];
  people: PersonExtra[];
  secrets: Secret[];
  locations: CampaignLocation[];
  beats?: { list: Beat[]; currentId?: string; suspendedId?: string };
  endStates: EndState[];
}

/** An empty record, the shape every executor and migration starts from. */
export function emptyCampaign(): CampaignRecord {
  return {
    version: 1,
    factions: [],
    fronts: [],
    clocks: [],
    people: [],
    secrets: [],
    locations: [],
    endStates: [],
  };
}

// ---------------------------------------------------------------------------
// The world turn (living world slice W4, campaign/worldTurn.ts)
// ---------------------------------------------------------------------------

/** How news of an off-screen move reaches the player (design 6.2). */
export type SignRoute = "rumour" | "visitor" | "changed" | "behaving" | "missing" | "approach";

export interface WorldSign {
  /** `mv_…`; the GM passes it to resolve_random_event. */
  id: string;
  /** A move made, a clock one step from full, or a clock that filled. */
  kind: "move" | "warning" | "doom";
  owner?: { kind: "front" | "faction"; id: string };
  clockId?: string;
  result?: "setback" | "progress" | "strong";
  arrives: SignRoute;
  /** The portent this tick reached; without one, `words` inspire. */
  portent?: string;
  words?: [string, string];
  /** What a doom sign lands: the clock's `onFill` or the front's doom. */
  fate?: string;
  day: number;
  /** The GM turn (`WorldState.turn`) the sign was added in. */
  turn: number;
}

/**
 * `StoryData.worldState`: the signs waiting to be shown (the GM's alone) and
 * who has moved when. Signs have their own list, not the pending random
 * events, which drop their oldest past five.
 */
export interface WorldState {
  /** GM turns counted since there has been a world state. */
  turn: number;
  /** Turns in which the world has moved. */
  jumps: number;
  /** Owner id to the jump of its last move. */
  lastMove: Record<string, number>;
  signs: WorldSign[];
}
