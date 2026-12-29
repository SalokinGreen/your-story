/**
 * The narration context (campaign design 14.1, status report 6.16 and 6.22).
 *
 * The separate narration call used to continue the GM's whole conversation:
 * its system prompt, the pinned notes, the GM's reasoning, every tool call
 * with its arguments, and every note it read, hidden ones included. A secret
 * could reach the player by paraphrase, not only as marked text. This builds
 * the narrator's request from an ALLOWLIST instead, and the same context is
 * what a rewrite of the prose (the Observer's, or the one before a pause) is
 * given:
 *
 *  - the player's line;
 *  - the GM's visible prose this turn, with <thinking> and [[HIDDEN_LORE]]
 *    stripped;
 *  - each tool result's public summary (turnTimeline.ts publicSummary), never
 *    its full result;
 *  - the tone, the lines and veils, and the story_instructions notes;
 *  - the player character sheet(s) and a short roster of the NPCs the player
 *    knows (name, role, the description the NPCs page shows; never GM notes),
 *    with how the ones in this scene talk (the campaign record's `voice`);
 *  - a visible timer or clock that fired this turn (a hidden one never);
 *  - the scene's place, time and visible people (publicScene; a person the
 *    record holds as hidden stays out of the roster unless the GM's own prose
 *    this turn names them);
 *  - the last turns' visible prose.
 *
 * It never holds the GM's reasoning, a tool call's arguments, a note the GM
 * read, a secret, an NPC secret, an unfound clue, or the running summary (the
 * summariser reads tool results, so it can carry any of those). A new field
 * joins this context by being added here on purpose.
 *
 * It returns the messages up to, not including, the final instruction, which
 * the story stage (the continuation prompt) and a rewrite (its flagged-prose
 * block) add INTO the last user message, so both start from byte-identical
 * context and roles alternate.
 */

import type { ChatMessage } from "../chatMessage";
import type { StoryData } from "../structs";
import { stripHiddenLoreContent } from "../ai_staged";
import { estimateTokens } from "../tokenCounter";
import { isHiddenFromPlayerNote } from "../noteVisibility";
import { cleanString } from "../textUtils";
import { npcsNamedIn } from "./present";
import { publicScene } from "../scene/state";
import {
  extractVisibleText,
  publicSummary,
  type PublicSummarySource,
} from "../turnTimeline";

/** What the narration context needs to know about the turn. */
export interface NarrationTurn {
  /** The player's line this turn ("" on an opening scene). */
  playerLine: string;
  /**
   * The GM's own prose this turn, as written (it may carry <thinking> and
   * [[HIDDEN_LORE]] spans; both are stripped). Empty on the separate
   * narration path, where the GM wrote none.
   */
  gmProse?: string;
  /** The turn's executed tool results, in order. Only their public summaries are used. */
  results: readonly PublicSummarySource[];
  /** This turn's own part, left out of the recent prose when the page already pushed it. */
  scenePartId?: string;
}

/** Recent prose is kept to this many tokens, newest first. */
export const NARRATION_RECENT_PROSE_TOKENS = 2500;
/** ...and to this many parts. */
export const NARRATION_RECENT_PARTS = 6;
/** One style note is cut at this many characters. */
const STYLE_NOTE_MAX_CHARS = 12000;
/** One character sheet is cut at this many characters. */
const SHEET_MAX_CHARS = 12000;
/** The roster lists this many NPCs at most, each description cut short. */
const ROSTER_MAX = 15;
const ROSTER_DESC_CHARS = 240;
const VOICE_MAX_CHARS = 160;

export const NARRATOR_SYSTEM_PROMPT = `You are the narrator of an interactive story. A separate game master has already decided what happens this turn and run the dice; you write the prose the player reads.

- Person: write in the second person ("You step onto the quay"), addressing the player's character as "you" and every other character by name. Keep the person and tense of "Earlier in the story"; the player's own style notes and any style note that name another person or tense override this default, as they override your other style defaults.
- Perception: write only what the player's character perceives (sees, hears, smells, feels, and what they can work out from that). Another character's thoughts, motives and secrets stay unwritten unless the character speaks or shows them. Do not invent hidden causes or things behind the scenes.
- Hidden text is never narrated. Anything marked hidden or secret, and anything not given to you below, does not exist for you. If a line says "The ferryman is the cult's informer (hidden)", the player meets a ferryman who looks away when asked about the lantern; the word "informer" and its meaning do not appear, directly or by hint.
- Rolls, checks and changes listed under "This turn" are settled. Narrate them as they came out; never change a result, re-roll, or hint at numbers unless asked to.
- Follow the tone, the lines and veils, and the style notes you are given.
- Stay in the story. No notes to yourself, no meta-commentary.`;

/** The prose of one stored scene part, as the player read it. */
function visibleProse(raw: string): string {
  return stripHiddenLoreContent(extractVisibleText(raw)).trim();
}

/** Keeps the tail of `text` (the end is what the next turn follows). */
function tailOf(text: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  return text.length > maxChars ? `…${text.slice(text.length - maxChars)}` : text;
}

/**
 * The last turns' visible prose, oldest first, ending before the current
 * turn: this turn's own part (by id) and the player lines after the last
 * narration are left out, because the turn block says them.
 */
export function recentProse(
  story: Pick<StoryData, "scene">,
  excludePartId?: string,
): string {
  const parts = (story.scene?.parts ?? []).filter(
    (p) => !excludePartId || p.id !== excludePartId,
  );
  let end = parts.length;
  while (end > 0 && parts[end - 1].user) end--;
  const lines: string[] = [];
  let used = 0;
  for (let i = end - 1; i >= 0 && lines.length < NARRATION_RECENT_PARTS; i--) {
    const p = parts[i];
    const body = p.user
      ? p.content.replace(/^>\s*/, "").trim()
      : visibleProse(p.content || "");
    if (!body) continue;
    const label = p.user ? "Player" : "Narration";
    const tokens = estimateTokens(body);
    if (lines.length > 0 && used + tokens > NARRATION_RECENT_PROSE_TOKENS) break;
    const text =
      lines.length === 0 ? tailOf(body, NARRATION_RECENT_PROSE_TOKENS) : body;
    lines.unshift(`${label}: ${text}`);
    used += tokens;
  }
  return lines.join("\n\n");
}

/** The story-level, rarely changing block: premise, tone, safety, style notes. */
function stableBlock(story: StoryData): string {
  const sections: string[] = ["# The story"];
  if (story.story_name?.trim()) sections.push(`Title: ${story.story_name.trim()}`);
  if (story.premise?.trim()) {
    sections.push(`Premise: ${stripHiddenLoreContent(cleanString(story.premise))}`);
  }
  if (story.player_name?.trim()) {
    sections.push(`The player's character: ${story.player_name.trim()}`);
  }

  // The player character sheet(s), so the narrator keeps names, looks and
  // voice. Every enabled sheet: in couch and party play, every player's. A
  // sheet the story marks hidden is left out. Byte-stable while unchanged.
  const sheets = (story.lore ?? []).filter(
    (n) =>
      n.type === "character_sheet" &&
      n.enabled !== false &&
      n.content?.trim() &&
      !isHiddenFromPlayerNote(n),
  );
  if (sheets.length > 0) {
    sections.push(
      `## Character sheet${sheets.length > 1 ? "s" : ""}\n${sheets
        .map(
          (n) =>
            `### ${n.title}\n${stripHiddenLoreContent(cleanString(n.content)).slice(
              0,
              SHEET_MAX_CHARS,
            )}`,
        )
        .join("\n\n")}`,
    );
  }

  const campaign = story.campaign;
  const tone = campaign?.pitch?.tone?.filter((t) => t.trim()) ?? [];
  if (tone.length > 0) sections.push(`## Tone\n${tone.join(", ")}`);

  const lines = campaign?.safety?.lines ?? [];
  const veils = campaign?.safety?.veils ?? [];
  if (lines.length > 0) {
    sections.push(
      `## Lines (never appear in the story)\n${lines.map((l) => `- ${l.text}`).join("\n")}`,
    );
  }
  if (veils.length > 0) {
    sections.push(
      `## Veils (may happen, but off screen: do not describe them)\n${veils
        .map((v) => `- ${v.text}`)
        .join("\n")}`,
    );
  }

  const styleNotes = (story.lore ?? []).filter(
    (n) => n.type === "story_instructions" && n.enabled !== false && n.content?.trim(),
  );
  if (styleNotes.length > 0) {
    sections.push(
      `## Style notes (how to write)\n${styleNotes
        .map((n) => {
          const body = stripHiddenLoreContent(cleanString(n.content)).slice(
            0,
            STYLE_NOTE_MAX_CHARS,
          );
          return `### ${n.title}\n${body}`;
        })
        .join("\n\n")}`,
    );
  }

  // The player's own style instructions (Settings -> default notes, copied into
  // each story). Never author_notes: the Designer's private GM notes can hold
  // spoilers.
  const playerNotes = stripHiddenLoreContent(cleanString(story.player_notes ?? "")).trim();
  if (playerNotes) {
    sections.push(
      `## The player's own style notes (these override your defaults for person, tense and style)\n${playerNotes.slice(0, STYLE_NOTE_MAX_CHARS)}`,
    );
  }
  return sections.join("\n\n");
}

/**
 * How each person in this scene talks, by NPC id: the record's `voice`, for
 * those the player's line, this turn's prose or the recent prose names. It is
 * the one field of the record's people the narrator gets, because it writes
 * their lines. A voice that carries an unrevealed secret (its key phrase or
 * title), or repeats the person's own secret or want, is left out.
 */
function voicesHere(story: StoryData, sceneText: string): Map<string, string> {
  const out = new Map<string, string>();
  const record = story.campaign;
  if (!record?.people.some((p) => p.voice?.trim())) return out;
  const unrevealed = record.secrets
    .filter((s) => !s.revealed)
    .flatMap((s) => [s.title, ...s.keyPhrases]);
  for (const npc of npcsNamedIn(sceneText, story.npcs ?? [])) {
    const person = record.people.find((p) => p.npcId === npc.id);
    const voice = stripHiddenLoreContent(cleanString(person?.voice ?? "")).trim();
    if (!voice) continue;
    const lower = voice.toLowerCase();
    const leaks = [...unrevealed, person?.secret, person?.want].some(
      (x) => x?.trim() && lower.includes(x.trim().toLowerCase()),
    );
    if (!leaks) out.set(npc.id, voice.slice(0, VOICE_MAX_CHARS));
  }
  return out;
}

/** The per-turn block: recent prose, then this turn's line, prose and results. */
function liveBlock(turn: NarrationTurn, story: StoryData): string {
  const sections: string[] = [];
  const recent = recentProse(story, turn.scenePartId);
  if (recent) sections.push(`# Earlier in the story\n${recent}`);

  // The people the player has met: name, role and the description the NPCs
  // page shows them. Never `notes` (GM notes), and from the campaign record's
  // people only how they talk (voicesHere), never their wants and secrets.
  const scene = publicScene(story);
  if (scene) {
    const where = [scene.place, scene.time].filter(Boolean).join(" · ");
    const who = scene.present.length ? `Here: ${scene.present.join("; ")}` : "";
    sections.push(`# The scene\n${[where, who].filter(Boolean).join("\n")}`);
  }

  const gmWords = turn.gmProse ? visibleProse(turn.gmProse) : "";
  const here = [recent, turn.playerLine, gmWords, scene?.present.join("; ") ?? ""].join("\n");
  const voices = voicesHere(story, here);
  const unnoticed = new Set((story.sceneState?.hidden ?? []).map((h) => h.npcId));
  for (const n of npcsNamedIn(gmWords, story.npcs ?? [])) unnoticed.delete(n.id);
  const living = (story.npcs ?? []).filter(
    (n) => n.name?.trim() && n.status !== "dead" && !unnoticed.has(n.id),
  );
  // The newest names, and anyone in this scene keeps their place in the cut.
  const present = new Set(npcsNamedIn(here, living).slice(-ROSTER_MAX));
  const others = living.filter((n) => !present.has(n));
  const kept = new Set(others.slice(Math.max(0, others.length - (ROSTER_MAX - present.size))));
  const roster = living
    .filter((n) => present.has(n) || kept.has(n))
    .map((n) => {
      const desc = stripHiddenLoreContent(cleanString(n.description || "")).slice(
        0,
        ROSTER_DESC_CHARS,
      );
      const role = n.role?.trim() ? ` (${n.role.trim()})` : "";
      const voice = voices.get(n.id);
      return `- ${n.name.trim()}${role}${desc ? `: ${desc}` : ""}${voice ? ` (how they talk: ${voice})` : ""}`;
    });
  if (roster.length > 0) sections.push(`# People the player knows\n${roster.join("\n")}`);

  const timerVisible = (name: string): boolean => {
    const lower = name.toLowerCase();
    const clock = story.campaign?.clocks.find((c) => c.name.toLowerCase() === lower);
    if (clock) return clock.visible;
    const timer = (story.timers ?? []).find((t) => t.name.toLowerCase() === lower);
    return timer?.visibility === "visible";
  };

  const thisTurn: string[] = [
    `Player's action: ${turn.playerLine.trim() || "(none: this is the opening scene)"}`,
  ];
  const prose = turn.gmProse ? visibleProse(turn.gmProse) : "";
  if (prose) thisTurn.push(`The game master's text so far this turn:\n${prose}`);
  const summaries = turn.results
    .map((r) => publicSummary(r, { timerVisible }))
    .filter((s): s is string => Boolean(s));
  if (summaries.length > 0) {
    thisTurn.push(
      `What the game master's tools settled, in order:\n${summaries
        .map((s) => `- ${s.replace(/\n/g, "\n  ")}`)
        .join("\n")}`,
    );
  }
  sections.push(`# This turn\n${thisTurn.join("\n\n")}`);
  return sections.join("\n\n");
}

/**
 * The message list for the narration call and for rewrites: a fixed system
 * message; a stable user message (marked as the cache prefix, so it is the
 * start of the Claude CLI's system file and is byte-identical from turn to
 * turn while the premise, tone, sheets and style notes are unchanged); a short
 * assistant acknowledgement, as the GM prompt has, so roles alternate for the
 * models that reject two user messages in a row; and a live user message with
 * everything that changes each turn. It ends on that user message: the caller
 * adds its instruction INTO it (appendToLastUser), never as a second one.
 */
export function buildNarrationContext(
  turn: NarrationTurn,
  story: StoryData,
): ChatMessage[] {
  return [
    { role: "system", content: NARRATOR_SYSTEM_PROMPT },
    { role: "user", content: stableBlock(story), cacheBreakpoint: "prefix" },
    { role: "assistant", content: NARRATOR_ACK },
    { role: "user", content: liveBlock(turn, story), cacheBreakpoint: "turn" },
  ];
}

/** The assistant's short acknowledgement after the stable block. */
export const NARRATOR_ACK = "Understood. I have the story so far. What happens this turn?";

/**
 * `text` appended to the last message when it is a user message (so two user
 * messages never sit side by side), else added as a new user message. Returns
 * a copy; the stored context is shared.
 */
export function appendToLastUser(
  messages: readonly ChatMessage[],
  text: string,
): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last && last.role === "user") {
    return [
      ...messages.slice(0, -1),
      { ...last, content: `${last.content}\n\n${text}` },
    ];
  }
  return [...messages, { role: "user", content: text }];
}
