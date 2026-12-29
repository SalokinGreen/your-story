/**
 * The PC's setup form (docs/session-zero-fast-design.md 2, 3.3, 3.4): a batch
 * of session-zero questions shown together, one tab per player. Everything
 * here is pure; SetupFormModal draws it.
 *
 * A draft is keyed by the question's index in the request, so the answers
 * keep the request's order and length.
 */
import type { AskQuestionAnswer, AskQuestionAnswerItem } from "./gmExecutor";
import type { AskQuestionItem } from "./gmTools";

export interface SetupDraftEntry {
  /** Ticked options: at most one on a single-choice question. */
  selected: string[];
  text: string;
  /** "You decide". */
  delegated: boolean;
}

export type SetupDraft = Readonly<Record<number, SetupDraftEntry>>;

const EMPTY: SetupDraftEntry = { selected: [], text: "", delegated: false };

export const NONE_ANSWER = "None";

export interface SetupTab {
  /** `shared`, or `player:<name in lower case>`. */
  key: string;
  label: string;
  /** The player the tab is for, absent on the shared tab. */
  player?: string;
  /** Question indexes, in request order. */
  indexes: number[];
}

const NONE_HIDDEN: ReadonlySet<number> = new Set();

/**
 * The shared questions first, then one tab per player in order of appearance.
 * `hidden` leaves out questions answered elsewhere (a party member's phone).
 */
export function groupSetupTabs(
  questions: AskQuestionItem[],
  hidden: ReadonlySet<number> = NONE_HIDDEN,
): SetupTab[] {
  const shared: number[] = [];
  const players = new Map<string, SetupTab>();
  questions.forEach((q, i) => {
    if (hidden.has(i)) return;
    const name = q.target_player_name?.trim();
    if (!name) {
      shared.push(i);
      return;
    }
    const key = `player:${name.toLowerCase()}`;
    const tab = players.get(key);
    if (tab) tab.indexes.push(i);
    else players.set(key, { key, label: name, player: name, indexes: [i] });
  });
  const head: SetupTab[] =
    shared.length > 0
      ? [{ key: "shared", label: players.size > 0 ? "Everyone" : "Questions", indexes: shared }]
      : [];
  return [...head, ...players.values()];
}

/** The intro to show above each question: once per setup step in a tab. */
export function setupIntros(
  questions: AskQuestionItem[],
  tab: SetupTab,
): Record<number, string> {
  const intros: Record<number, string> = {};
  const first = new Map<string, number>();
  for (const i of tab.indexes) {
    const intro = questions[i].intro?.trim();
    const step = questions[i].setup_step?.trim();
    if (!step) {
      if (intro) intros[i] = intro;
      continue;
    }
    const at = first.get(step) ?? i;
    first.set(step, at);
    if (intro && intros[at] === undefined) intros[at] = intro;
  }
  return intros;
}

export function draftEntry(draft: SetupDraft, index: number): SetupDraftEntry {
  return draft[index] ?? EMPTY;
}

export function chooseOption(
  draft: SetupDraft,
  index: number,
  question: AskQuestionItem,
  label: string,
): SetupDraft {
  const prev = draftEntry(draft, index);
  const had = prev.selected.includes(label);
  if (question.multi_select !== true) {
    return { ...draft, [index]: { selected: had ? [] : [label], text: "", delegated: false } };
  }
  const selected = had ? prev.selected.filter((l) => l !== label) : [...prev.selected, label];
  // A "None" given with the one-tap button cannot sit beside a pick.
  const text = question.no_delegate && prev.text === NONE_ANSWER ? "" : prev.text;
  return { ...draft, [index]: { selected, text, delegated: false } };
}

export function typeAnswer(
  draft: SetupDraft,
  index: number,
  question: AskQuestionItem,
  text: string,
): SetupDraft {
  const prev = draftEntry(draft, index);
  const keep = question.multi_select === true || !text.trim();
  return {
    ...draft,
    [index]: {
      selected: keep ? prev.selected : [],
      text,
      delegated: text.trim() ? false : prev.delegated,
    },
  };
}

export function toggleDelegated(
  draft: SetupDraft,
  index: number,
  question: AskQuestionItem,
): SetupDraft {
  if (question.no_delegate) return draft;
  const delegated = !draftEntry(draft, index).delegated;
  return { ...draft, [index]: { selected: [], text: "", delegated } };
}

/** Whether the question needs a one-tap "None" of its own. */
export function offersNone(question: AskQuestionItem): boolean {
  return (
    question.no_delegate === true &&
    !question.options.some((o) => o.label.trim().replace(/[.!]+$/, "").toLowerCase() === "none")
  );
}

export function toggleNone(draft: SetupDraft, index: number): SetupDraft {
  const on = draftEntry(draft, index).text === NONE_ANSWER;
  return { ...draft, [index]: { selected: [], text: on ? "" : NONE_ANSWER, delegated: false } };
}

export function isAnswered(question: AskQuestionItem, entry: SetupDraftEntry): boolean {
  if (entry.delegated) return !question.no_delegate;
  return entry.selected.length > 0 || entry.text.trim().length > 0;
}

export function answeredCount(
  questions: AskQuestionItem[],
  draft: SetupDraft,
  hidden: ReadonlySet<number> = NONE_HIDDEN,
): number {
  return questions.filter((q, i) => !hidden.has(i) && isAnswered(q, draftEntry(draft, i))).length;
}

export function isTabDone(
  questions: AskQuestionItem[],
  draft: SetupDraft,
  tab: SetupTab,
): boolean {
  return tab.indexes.every((i) => isAnswered(questions[i], draftEntry(draft, i)));
}

/** "Decide the rest for me": delegates what is open among `indexes`. */
export function decideRest(
  questions: AskQuestionItem[],
  draft: SetupDraft,
  indexes: number[],
): SetupDraft {
  const next: Record<number, SetupDraftEntry> = { ...draft };
  for (const i of indexes) {
    const q = questions[i];
    if (q.no_delegate || isAnswered(q, draftEntry(draft, i))) continue;
    next[i] = { selected: [], text: "", delegated: true };
  }
  return next;
}

/** Where Continue goes: the next unfinished tab, or null when all are done. */
export function nextOpenTab(
  questions: AskQuestionItem[],
  draft: SetupDraft,
  tabs: SetupTab[],
  activeKey: string,
): SetupTab | null {
  const at = tabs.findIndex((t) => t.key === activeKey);
  for (let n = 1; n <= tabs.length; n++) {
    const tab = tabs[(at + n) % tabs.length];
    if (!isTabDone(questions, draft, tab)) return tab;
  }
  return null;
}

function answerItem(question: AskQuestionItem, entry: SetupDraftEntry): AskQuestionAnswerItem {
  if (!isAnswered(question, entry)) return { skipped: true };
  if (entry.delegated) return { delegated: true, skipped: false };
  const text = entry.text.trim();
  const picks = question.options.map((o) => o.label).filter((l) => entry.selected.includes(l));
  if (question.multi_select === true) {
    return {
      ...(picks.length > 0 ? { selectedLabels: picks } : {}),
      ...(text ? { customText: text } : {}),
      skipped: false,
    };
  }
  return text ? { customText: text, skipped: false } : { selectedLabel: picks[0], skipped: false };
}

export function draftToAnswer(
  questions: AskQuestionItem[],
  draft: SetupDraft,
): AskQuestionAnswer {
  return { answers: questions.map((q, i) => answerItem(q, draftEntry(draft, i))) };
}

export type FinishOutcome =
  /** A question only the player can answer is still open. */
  | { blocked: number }
  | { blocked: null; answer: AskQuestionAnswer };

/** "Finish it for me": delegates everything open and asks the GM to finish. */
export function finishForm(
  questions: AskQuestionItem[],
  draft: SetupDraft,
  hidden: ReadonlySet<number> = NONE_HIDDEN,
): FinishOutcome {
  const blocked = groupSetupTabs(questions, hidden)
    .flatMap((t) => t.indexes)
    .find((i) => questions[i].no_delegate && !isAnswered(questions[i], draftEntry(draft, i)));
  if (blocked !== undefined) return { blocked };
  const all = decideRest(
    questions,
    draft,
    questions.map((_, i) => i).filter((i) => !hidden.has(i)),
  );
  return { blocked: null, answer: { ...draftToAnswer(questions, all), finish: true } };
}
