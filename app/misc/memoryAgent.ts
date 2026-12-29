/**
 * Layer 4 hardening: a dedicated LLM pass that decides what's worth
 * persisting to storyData.memory after each turn, taking that judgment call
 * off the GM's own tool-calling loop entirely - the GM no longer has
 * add_memory in its live tool set (see ai_staged.ts's stateToolNames);
 * this agent is now the sole writer. Same rationale as observer.ts: a
 * focused, single-purpose pass instead of one more thing competing for the
 * GM's attention mid-generation.
 *
 * Runs once per accepted turn, from generation.ts's generateStoryTurn
 * wrapper, AFTER the observer has already settled on a final, non-reset
 * result - so memory is never written about narration that gets discarded.
 *
 * Complementary to, not overlapping with, reflection.ts: this pass decides
 * what raw facts from THIS turn are worth keeping; reflection.ts later
 * synthesizes higher-level insights from clusters of already-stored raw
 * memories. Same callSideModel() call as reflection.ts's
 * callReflectionApi - non-streaming, caller-supplied model, fails non-fatal
 * (an API failure just means no memory gets written this turn, never blocks
 * the turn itself).
 *
 * Retrieval is untouched by this change - the GM still calls search_memory
 * on demand, preserving this codebase's existing "agentic retrieval, not
 * automatic pre-fetch" decision (see generation.ts's Stage 0 comment).
 */

import { StoryData } from "./structs";
import { logger } from "./logger";
import { resolveUpkeep, upkeepContext, type SceneUpkeep } from "./scene/upkeep";
import { countNameMentions } from "./compaction";
import { SideCallCostContext } from "./turnCost";
import { callSideModel, ProviderKeys } from "./sideModelCall";

// Mirrors the guidance the GM's own add_memory tool used to carry
// (toolSchemas.ts) - kept in sync in spirit, not literally imported, since
// this is now a standalone prompt rather than a tool description.
const MEMORY_RULES = `You are the memory-curation layer for an interactive story's AI game master. Read one completed turn (the player's action and the GM's narration) and decide what, if anything, is worth persisting as a long-term memory fact.

Only extract SHORT, ACTIONABLE facts that might matter later:
- Promises/debts ("Owes the blacksmith 50 gold")
- Codes/passwords ("Vault password: MOONRISE")
- Deadlines ("Must reach the temple by dawn")
- Quick facts ("The mayor's daughter is kidnapped")
- Plot clues ("The killer has a limp")

NEVER extract atmosphere, physical descriptions, or story summaries - only facts that will matter mechanically or narratively later. Most turns produce ZERO memories - that is normal and expected, not a failure. Each entry must be 1-2 sentences MAX. Rate each entry's importance 0-10 - higher only for facts that will clearly matter later (a debt, a deadline, a betrayal); most facts are mid-importance.`;

const SYSTEM_PROMPT = `${MEMORY_RULES}

Respond with ONLY a JSON array, no other text. Return an empty array if nothing is worth remembering:
[{"content": "...", "importance": 7}, ...]`;

/** For a story with a scene record: the same call also reports who came and went. */
const SCENE_SYSTEM_PROMPT = `${MEMORY_RULES}

You also keep the scene record: who is here and where, as the player sees it. Report only changes this turn's narration states:
- "arrived": people now in the scene who are not in the record. Use a known name when it is that person, else a short description ("two customs men"). Never include the player's own character.
- "left": people in the record who are no longer there.
- "place": the new place's short name if the scene moved somewhere else, else null.
Someone only mentioned, remembered or talked about has not arrived. When unsure, report no change.

Respond with ONLY a JSON object, no other text. "memories" is empty if nothing is worth remembering:
{"memories": [{"content": "...", "importance": 7}], "scene": {"arrived": [], "left": [], "place": null}}`;

const MAX_ENTRIES_PER_TURN = 3;

export interface MemoryAgentApiOptions
  extends SideCallCostContext,
    ProviderKeys {
  model: string;
  token: string | null;
  abortSignal?: AbortSignal;
  /** Optional override from layerSettings.ts's memory keeper model/effort override - unset preserves prior behavior of never sending this field. */
  reasoningEffort?: string;
}

export interface MemoryAgentResult {
  ran: boolean;
  entriesAdded: number;
  /** Scene changes to patch onto the current story (never written here). */
  scene?: SceneUpkeep & { rev: number };
}

interface CandidateMemory {
  content: string;
  importance?: number;
}

function toCandidates(parsed: unknown): CandidateMemory[] {
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (e): e is CandidateMemory =>
        !!e && typeof e.content === "string" && e.content.trim().length > 0
    )
    .map((e) => ({
      content: e.content.trim(),
      importance:
        typeof e.importance === "number" && !isNaN(e.importance)
          ? Math.max(0, Math.min(10, e.importance))
          : undefined,
    }));
}

/** Strips a ```json ... ``` fence if present. */
function unfenced(content: string): string {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1] : content;
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Parses the first [...] array. */
function extractCandidates(content: string): CandidateMemory[] {
  const arrayMatch = unfenced(content).match(/\[[\s\S]*\]/);
  return arrayMatch ? toCandidates(tryParse(arrayMatch[0])) : [];
}

/** The balanced [...] that follows "memories", for an object that will not parse. */
function memoriesArrayIn(text: string): unknown {
  const head = /"memories"\s*:\s*\[/.exec(text);
  if (!head) return undefined;
  const start = head.index + head[0].length - 1;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return tryParse(text.slice(start, i + 1));
  }
  return undefined;
}

/**
 * The reply when a scene was asked for: the object, or still a bare array. A
 * broken or missing `scene` never loses the memories.
 */
function extractReply(content: string): { memories: CandidateMemory[]; scene?: unknown } {
  const text = unfenced(content);
  const open = text.indexOf("{");
  const bracket = text.indexOf("[");
  if (open < 0 || (bracket >= 0 && bracket < open)) {
    const memories = extractCandidates(content);
    if (memories.length > 0 || open < 0) return { memories };
  }
  const parsed = tryParse(text.slice(open, text.lastIndexOf("}") + 1)) as
    | { memories?: unknown; scene?: unknown }
    | undefined;
  if (parsed && typeof parsed === "object") {
    return { memories: toCandidates(parsed.memories), scene: parsed.scene };
  }
  return { memories: toCandidates(memoriesArrayIn(text)) };
}

async function callMemoryAgentApi(
  narration: string,
  playerChoice: string,
  apiOptions: MemoryAgentApiOptions,
  /** The public scene (upkeep.ts), or null for a story with no scene record. */
  scene: string | null
): Promise<{ memories: CandidateMemory[]; scene?: unknown } | null> {
  const turn = `Player's action:\n"""\n${
    playerChoice.trim() || "(none - opening scene)"
  }\n"""\n\nGM's narration:\n"""\n${narration.trim()}\n"""`;
  const user = scene === null ? turn : `${turn}\n\n${scene}`;

  try {
    const result = await callSideModel({
      stage: "memory_keeper",
      label: "Memory Keeper",
      model: apiOptions.model,
      messages: [
        { role: "system", content: scene === null ? SYSTEM_PROMPT : SCENE_SYSTEM_PROMPT },
        { role: "user", content: user },
      ],
      keys: apiOptions,
      maxTokens: scene === null ? 300 : 400,
      temperature: 0.3,
      reasoningEffort: apiOptions.reasoningEffort,
      abortSignal: apiOptions.abortSignal,
      costTurnId: apiOptions.costTurnId,
    });
    if (!result.ok) return null;

    const content = (result.data.content || "").trim();
    if (!content) return { memories: [] };

    return scene === null ? { memories: extractCandidates(content) } : extractReply(content);
  } catch {
    return null;
  }
}

/**
 * Same exact-name-matching approach compaction.ts's dropped-entity check
 * (and the old inline add_memory tool handler) already use - a lightweight
 * version of Generative Agents' entity-relevance scoring, not NLP-style
 * extraction.
 */
function computeEntityIds(
  storyData: StoryData,
  entry: string
): string[] | undefined {
  const entityIds: string[] = [];
  for (const npc of storyData.npcs || []) {
    if (npc.name && countNameMentions(entry, npc.name) > 0) {
      entityIds.push(npc.name);
    }
  }
  for (const thread of storyData.threads || []) {
    if (thread.title && countNameMentions(entry, thread.title) > 0) {
      entityIds.push(thread.title);
    }
  }
  return entityIds.length > 0 ? entityIds : undefined;
}

/**
 * Reviews the just-finished turn and appends any worthwhile facts to
 * storyData.memory in place. Safe to call every turn - fails non-fatal on
 * any API error (no memory written, never blocks the turn), and is itself a
 * no-op when the narration is empty.
 */
export async function runMemoryAgent(
  storyData: StoryData,
  narration: string,
  playerChoice: string,
  apiOptions: MemoryAgentApiOptions,
  /**
   * The story as this turn left it, without the turn's own reply (whose names
   * would otherwise prove themselves). Passed by a caller whose `storyData` a
   * later turn may change while this one waits.
   */
  turnView: StoryData = storyData
): Promise<MemoryAgentResult> {
  if (!narration.trim()) return { ran: false, entriesAdded: 0 };

  // Read before the call: the day and the scene of the turn this is about.
  // Nothing is upkept in session zero: its turns are talk about the story,
  // and a starter's record already holds the opening.
  const record = turnView.sessionZeroActive ? undefined : turnView.sceneState;
  const day = record?.time?.day;
  const reply = await callMemoryAgentApi(
    narration,
    playerChoice,
    apiOptions,
    record ? upkeepContext(turnView) : null
  );
  if (reply === null) return { ran: false, entriesAdded: 0 };

  let scene: MemoryAgentResult["scene"];
  if (record) {
    try {
      const upkeep = resolveUpkeep(turnView, reply.scene);
      if (upkeep) scene = { ...upkeep, rev: record.rev };
    } catch (error) {
      logger.action("Scene upkeep failed, skipping", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const candidates = reply.memories;
  if (candidates.length === 0) return { ran: true, entriesAdded: 0, ...(scene && { scene }) };

  if (!storyData.memory) storyData.memory = [];
  const sceneIndex = storyData.scene.parts.length;
  const now = Date.now();

  let entriesAdded = 0;
  for (const candidate of candidates.slice(0, MAX_ENTRIES_PER_TURN)) {
    storyData.memory.push({
      content: candidate.content,
      embedded: false,
      timestamp: now,
      sceneIndex,
      entityIds: computeEntityIds(storyData, candidate.content),
      importance: candidate.importance,
      ...(day !== undefined && { day }),
    });
    entriesAdded++;
  }

  return { ran: true, entriesAdded, ...(scene && { scene }) };
}
