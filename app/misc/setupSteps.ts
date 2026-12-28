/**
 * Creation steps: what a full "step by step" session zero must cover before the
 * setup card can open (docs/session-zero-detail-design.md 3.1-3.3).
 *
 * A step is asked and answered through ask_question's `setup_step` tag and
 * recorded in `StoryData.setup.covered` by the executor. The engine knows a
 * step was asked and answered under its tag, not that the question was good.
 *
 * (`SetupStep` in campaignPlan.ts is the coarse workflow step; this is the
 * finer list inside its "interview".)
 */
import type { SetupState, StoryData } from "./structs";
import { STYLE_SPECS } from "./campaign/styles";
import { resolveSystem } from "./systems/resolve";

export interface CreationStep {
  id: string; // "kind", "connections"...
  label: string; // "Kind", "Connections"
  group: "table" | "world" | "character" | "self";
  /** Asked once for the table, or once per player. */
  scope: "table" | "player";
  /** One line: what to ask and what it needs. Original words. */
  hint: string;
  /**
   * "creative": the answer is the player's own words, so the engine always
   * allows a custom answer (executeAskQuestion sets allow_custom). "choice":
   * a pick from the system's own lists. Optional; absent reads as "choice"
   * (gm-prompt-plan slice 3).
   */
  kind?: "choice" | "creative";
  /**
   * Which form asks it (docs/session-zero-fast-design.md 3.1): steps in one
   * form don't depend on each other's answers, a later form may use an earlier
   * one. Optional; absent reads as 1.
   */
  form?: number;
}

/** The step's form, with the default for a step that names none. */
export function stepForm(step: Pick<CreationStep, "form">): number {
  return step.form ?? 1;
}

/** The step's kind, with the default for a step that names none. */
export function stepKind(step: Pick<CreationStep, "kind">): "choice" | "creative" {
  return step.kind ?? "choice";
}

/** The player id used for solo play in `setup.covered.players`. */
export const SOLO_PLAYER_ID = "solo";

/** In quick mode only these steps are required. */
export const QUICK_REQUIRED_STEPS = ["setting", "tone", "tone_safety"];

type Roster = ReadonlyArray<{ id: string; name: string }>;

const COHORT_STEP: CreationStep = {
  id: "cohort",
  label: "Why you are together",
  group: "table",
  scope: "table",
  kind: "creative",
  hint: "Ask the whole table why these characters stay together: a shared threat, an organisation, found family, paid work, or their own idea.",
};

const WORLD_STEPS: CreationStep[] = [
  {
    id: "setting",
    label: "Setting",
    group: "world",
    scope: "table",
    kind: "creative",
    hint: "Where and when it is set: the city or region, the era, the feel of the place.",
  },
  {
    id: "tone",
    label: "Tone",
    group: "world",
    scope: "table",
    kind: "creative",
    hint: "The mood they want (horror, intrigue, action, romance, tragedy...). Multi-select; their own words welcome.",
  },
  {
    id: "style",
    form: 2,
    label: "Style",
    group: "world",
    scope: "table",
    // A choice: the record takes one of seven fixed styles.
    kind: "choice",
    hint: 'The shape of the campaign, which decides what you build: sandbox, adventure path, mystery, horror, episodic, slice of life or solo/oracle. Offer the ones that fit the setting with a line each on how they play, then record the pick with the campaign tool (part "style").',
  },
  {
    id: "tone_safety",
    form: 2,
    label: "Tone, lines and veils",
    group: "world",
    scope: "table",
    kind: "creative",
    hint: 'Tone words (2-4), then lines (never shown in the story) and veils (may happen, but off screen). Ask plainly, with examples; "none" is a real answer. Record with the campaign tool: part "pitch" (tone), part "safety" (lines and veils, empty lists for none).',
  },
  {
    id: "campaign",
    form: 2,
    label: "Campaign",
    group: "world",
    scope: "table",
    kind: "creative",
    hint: "The kind of campaign: what they want to face, and roughly how long it should run.",
  },
];

const SELF_STEPS: CreationStep[] = [
  {
    id: "name_look",
    label: "Name and look",
    group: "self",
    scope: "player",
    kind: "creative",
    hint: "Their name, how they look and how they carry themselves. Offer suggestions.",
  },
  {
    id: "history",
    form: 2,
    label: "History",
    group: "self",
    scope: "player",
    kind: "creative",
    hint: "Three questions under this one tag: what they were before, the moment things changed, who knows and how that went.",
  },
  {
    id: "drives",
    form: 2,
    label: "Drives",
    group: "self",
    scope: "player",
    kind: "creative",
    hint: "What they want, and what they fear. Offer suggestions.",
  },
];

/**
 * Starters only (design section 8): a story whose record a built-in starter
 * shipped (`origin: "starter"`) reviews the campaign instead of building it.
 */
const CAMPAIGN_REVIEW_STEP: CreationStep = {
  id: "campaign_review",
  label: "Review the campaign",
  group: "world",
  scope: "table",
  kind: "creative",
  hint: 'This adventure ships with a built campaign (read it with the campaign tool). Tell the player in a few lines only what their characters could know at the start: the pitch and tone, the places, the factions by name and any clock marked visible. Never read out or hint at secrets, dooms, portents, what a person hides, or what a front is really about. Ask what they would change, and apply it with the campaign tool (edit, add or remove); "nothing" is a real answer. Do not rebuild it.',
};

/** The world steps of a story whose campaign a starter shipped. */
function starterWorldSteps(story: StoryData, steps: CreationStep[]): CreationStep[] {
  const record = story.campaign;
  if (record?.origin !== "starter") return steps;
  const label = record.style ? STYLE_SPECS[record.style].label : "";
  const tone = (record.pitch?.tone ?? []).join(", ");
  return steps.map((step) => {
    // The record is already there, so nothing waits for the setting: the
    // review, the style and the lines and veils join the first form.
    const st =
      step.id === "style" || step.id === "tone_safety" || step.id === "campaign"
        ? { ...step, form: 1 }
        : step;
    if (st.id === "campaign") return { ...CAMPAIGN_REVIEW_STEP, form: 1 };
    if (st.id === "style" && label) {
      return {
        ...st,
        hint: `The adventure's style is already ${label}. Confirm it with the player in a line and offer to change it (campaign edit, part "style"); do not ask them to pick one from scratch.`,
      };
    }
    if (st.id === "tone_safety") {
      return {
        ...st,
        hint: `The adventure's tone words are ${tone || "in the record"}. Confirm or change them, then ask plainly for lines (never shown) and veils (off screen), with examples; "none" is a real answer. Record the lines and veils with the campaign tool, part "safety".`,
      };
    }
    return st;
  });
}

/** A story with no system but a mechanics note gets this one step. */
const ABILITIES_STEP: CreationStep = {
  id: "abilities",
  label: "Abilities",
  group: "character",
  scope: "player",
  kind: "choice",
  hint: "What they can do, drawn from the mechanics note: strengths, skills or powers it names.",
};

/** The people setup is for: the required players, else one solo player. */
export function setupParticipants(
  story: StoryData,
  players?: Roster,
): { id: string; name: string }[] {
  const required: Roster =
    players && players.length > 0
      ? players
      : (story.multiplayer?.couchPlayers?.length ?? 0) > 1
        ? (story.multiplayer?.couchPlayers ?? [])
        : [];
  if (required.length > 1) return required.map((p) => ({ id: p.id, name: p.name }));
  return [{ id: SOLO_PLAYER_ID, name: story.player_name?.trim() || "the player" }];
}

/** Every creation step this story has, in order (required or not). */
export function getCreationSteps(story: StoryData, players?: Roster): CreationStep[] {
  const steps: CreationStep[] = [];
  if (setupParticipants(story, players).length > 1) steps.push(COHORT_STEP);
  steps.push(...starterWorldSteps(story, WORLD_STEPS));
  const system = resolveSystem(story).system;
  if (system) {
    steps.push(...(system.creationSteps ?? []));
  } else if (
    (story.lore || []).some((l) => l.type === "mechanics" && l.enabled !== false)
  ) {
    steps.push(ABILITIES_STEP);
  }
  steps.push(...SELF_STEPS);
  const hints = system?.stepHints;
  const forms = system?.stepForms;
  if (hints || forms) {
    return steps.map((st) => {
      const hint = hints?.[st.id];
      const form = forms?.[st.id];
      return {
        ...st,
        ...(hint !== undefined ? { hint } : {}),
        ...(form !== undefined ? { form } : {}),
      };
    });
  }
  return steps;
}

/**
 * Whether a step must be covered before the card opens. Full mode: all of
 * them. Quick mode: setting, tone and tone_safety. No mode chosen yet (an old
 * save, a bare test story): none. Once the player asked the GM to finish the
 * setup (`setup.finish`), only the lines and veils are left to a person.
 */
export function isStepRequired(story: StoryData, step: CreationStep): boolean {
  if (story.setup?.finish) return step.id === "tone_safety";
  const mode = story.setup?.mode;
  if (mode === "full") return true;
  if (mode === "quick") return QUICK_REQUIRED_STEPS.includes(step.id);
  return false;
}

/** The required steps, in order. */
export function getRequiredSteps(story: StoryData, players?: Roster): CreationStep[] {
  return getCreationSteps(story, players).filter((s) => isStepRequired(story, s));
}

/** Whether a pre-made character sheet covers this player's own steps. */
export function isPremade(story: StoryData, playerId: string): boolean {
  return story.setup?.premadeFor?.includes(playerId) ?? false;
}

/** Required table steps once + required player steps per player without a pre-made sheet. */
export function creationTotal(story: StoryData, players?: Roster): number {
  const people = setupParticipants(story, players);
  const n = people.filter((p) => !isPremade(story, p.id)).length;
  return getRequiredSteps(story, players).reduce(
    (sum, s) => sum + (s.scope === "table" ? 1 : n),
    0,
  );
}

/** Whether a step is covered (for the table, or for one player). */
export function isStepCovered(
  story: StoryData,
  step: CreationStep,
  playerId?: string,
): boolean {
  const covered = story.setup?.covered;
  if (!covered) return false;
  if (step.scope === "table") return covered.table?.includes(step.id) ?? false;
  if (!playerId) return false;
  return covered.players?.[playerId]?.includes(step.id) ?? false;
}

export interface MissingCreationStep {
  step: CreationStep;
  /** The player's name, for a player-scope step. */
  player?: string;
  playerId?: string;
}

export interface CreationProgress {
  covered: number;
  total: number;
  /** In step order, then player order. */
  missing: MissingCreationStep[];
  /** The next form to ask (currentSetupForm), so holders of this have it. */
  form: SetupForm | null;
}

/** One `ask_question` call's worth of steps. */
export interface SetupForm {
  /** `table:<n>`, `player:<n>:<ids>` or `quick`; used to refuse a form once. */
  key: string;
  items: MissingCreationStep[];
}

/**
 * The next form from the missing steps: the table's first, lowest form number;
 * then, for the lowest form number anyone is missing, the first pair of
 * players (in order, pre-made players left out) with a step missing in it.
 * Quick mode has one form with everything.
 */
function nextForm(
  story: StoryData,
  players: Roster | undefined,
  missing: MissingCreationStep[],
): SetupForm | null {
  if (missing.length === 0) return null;
  if (story.setup?.mode === "quick") return { key: "quick", items: missing };
  const table = missing.filter((m) => m.step.scope === "table");
  if (table.length > 0) {
    const n = Math.min(...table.map((m) => stepForm(m.step)));
    return { key: `table:${n}`, items: table.filter((m) => stepForm(m.step) === n) };
  }
  const n = Math.min(...missing.map((m) => stepForm(m.step)));
  const people = setupParticipants(story, players).filter((p) => !isPremade(story, p.id));
  for (let i = 0; i < people.length; i += 2) {
    const ids = people.slice(i, i + 2).map((p) => p.id);
    const items = missing.filter(
      (m) => stepForm(m.step) === n && !!m.playerId && ids.includes(m.playerId),
    );
    if (items.length > 0) return { key: `player:${n}:${ids.join(",")}`, items };
  }
  return null;
}

/** The form to ask now, or null when nothing required is missing. */
export function currentSetupForm(story: StoryData, players?: Roster): SetupForm | null {
  return getCreationProgress(story, players).form;
}

/** How far the required steps have got. */
export function getCreationProgress(story: StoryData, players?: Roster): CreationProgress {
  const people = setupParticipants(story, players);
  const missing: MissingCreationStep[] = [];
  let covered = 0;
  let total = 0;
  for (const step of getRequiredSteps(story, players)) {
    if (step.scope === "table") {
      total++;
      if (isStepCovered(story, step)) covered++;
      else missing.push({ step });
    } else {
      for (const p of people) {
        if (isPremade(story, p.id)) continue;
        total++;
        if (isStepCovered(story, step, p.id)) covered++;
        else missing.push({ step, player: p.name, playerId: p.id });
      }
    }
  }
  return { covered, total, missing, form: nextForm(story, players, missing) };
}

/**
 * What a turn that was stopped or killed must not lose: the answers given and
 * what they covered (docs/session-zero-fast-design.md 3.7). Never the card's
 * approval, the notes read or the refused form.
 */
export type KeptSetup = Pick<
  SetupState,
  "covered" | "answers" | "conceptDone" | "questionsAsked" | "finish" | "mode" | "premadeFor"
>;

const KEPT_KEYS = [
  "covered",
  "answers",
  "conceptDone",
  "questionsAsked",
  "finish",
  "mode",
  "premadeFor",
] as const;

function keptFields(setup: KeptSetup): KeptSetup {
  return Object.fromEntries(
    KEPT_KEYS.filter((k) => setup[k] !== undefined).map((k) => [k, setup[k]]),
  ) as KeptSetup;
}

export function pickKeptSetup(story: Pick<StoryData, "setup">): KeptSetup {
  return keptFields(story.setup ?? {});
}

/**
 * Puts the kept fields back onto a story still in session zero. Assigns a new
 * `setup` object, so an undo snapshot sharing the old one is left alone.
 */
export function applyKeptSetup(story: StoryData, kept: KeptSetup): void {
  if (story.sessionZeroActive !== true) return;
  story.setup = { ...story.setup, ...keptFields(kept) };
}

/** "Kind (Nik)" or "Setting". */
export function describeMissing(m: MissingCreationStep): string {
  return m.player ? `${m.step.label} (${m.player})` : m.step.label;
}
