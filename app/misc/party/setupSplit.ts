// Session zero's setup form split between the phones and the PC
// (docs/session-zero-fast-design.md 3.2). Pure: PartyRuntime holds the state
// and talks to the phones. Items are kept by the question's index in the
// request, so the GM gets the answers in the order it asked.

import type { AskQuestionAnswer, AskQuestionAnswerItem, AskQuestionRequest } from "../gmExecutor";
import { getCreationSteps } from "../setupSteps";
import type { StoryData } from "../structs";

export interface SetupPart {
  requestId: string;
  playerId: string;
  /** Question indexes, in request order. */
  indexes: number[];
  /** "phone": waiting on that player; "done": answered; "pc": moved to the PC. */
  state: "phone" | "done" | "pc";
}

export interface SetupSplit {
  id: string;
  request: AskQuestionRequest;
  /** Same length as request.questions; undefined while open. */
  items: (AskQuestionAnswerItem | undefined)[];
  parts: SetupPart[];
  finish?: true;
}

/** What the PC's form shows of a split. */
export interface PartySetupForm {
  id: string;
  request: AskQuestionRequest;
  /** Indexes already answered, wherever they were answered. */
  answered: number[];
  /** Indexes waiting on a phone. */
  onPhone: number[];
  phones: {
    requestId: string;
    name: string;
    color: string;
    count: number;
    status: "answering" | "offline" | "done";
  }[];
}

/**
 * Which questions go to which phone: those naming a connected player. With one
 * character in the story, that character's own steps are theirs too.
 * Everything else (the shared questions) stays on the PC.
 */
export function phoneQuestions(
  request: AskQuestionRequest,
  connected: { id: string; name: string }[],
  story: StoryData | null,
): { playerId: string; indexes: number[] }[] {
  const couch = story?.multiplayer?.couchPlayers ?? [];
  const solo =
    story && couch.length === 1 ? connected.find((p) => p.id === couch[0].id) : undefined;
  const ownSteps = new Set(
    solo && story
      ? getCreationSteps(story, couch)
          .filter((s) => s.scope === "player")
          .map((s) => s.id)
      : [],
  );
  const byPlayer = new Map<string, number[]>();
  request.questions.forEach((q, i) => {
    const wanted = q.target_player_name?.trim().toLowerCase();
    // A lone character's own step is theirs whatever name it carries: the GM
    // may call them by the character's name rather than the seat's.
    const player = ownSteps.has(q.setup_step?.trim() ?? "")
      ? solo
      : connected.find((p) => p.name.trim().toLowerCase() === wanted);
    if (!player) return;
    byPlayer.set(player.id, [...(byPlayer.get(player.id) ?? []), i]);
  });
  return [...byPlayer].map(([playerId, indexes]) => ({ playerId, indexes }));
}

/** One phone's questions, as a request of their own. */
export function partRequest(split: SetupSplit, part: SetupPart): AskQuestionRequest {
  return { setup: true, questions: part.indexes.map((i) => split.request.questions[i]) };
}

/** Leaves every open question that may be delegated to the GM. */
export function delegate(split: SetupSplit, indexes: number[]): void {
  for (const i of indexes) {
    if (split.items[i] || split.request.questions[i].no_delegate) continue;
    split.items[i] = { delegated: true, skipped: false };
  }
}

/** The whole answer once every question has one, else null. */
export function mergedAnswer(split: SetupSplit): AskQuestionAnswer | null {
  const answers = split.items.filter((a): a is AskQuestionAnswerItem => !!a);
  if (answers.length !== split.request.questions.length) return null;
  return { answers, ...(split.finish ? { finish: true as const } : {}) };
}
