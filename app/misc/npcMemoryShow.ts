/**
 * How what people remember reaches the GM (docs/npc-memory-plan.md, slice N2):
 * a short section in the live block for the people who are here, and one line
 * for someone who comes in mid-turn. Everything here is GM only: it must never
 * go into a message, a command or anything else the player or narrator reads.
 * Memories are not filtered for secrets for that reason. Pure.
 */
import { hasWholeWord, npcsNamedIn, sceneText } from "./campaign/present";
import { memoryPlayers, npcMemoryOf, PARTY, type MemoryPlayer, type NpcMemory } from "./npcMemory";
import { isGone } from "./scene/state";
import type { NPC, StoryData } from "./structs";
import { estimateTokens } from "./tokenCounter";

const PEOPLE_MAX = 4;
const MEMORIES_SHOWN = 2;
const LINE_TOKENS = 120;
const SECTION_TOKENS = 400;

const HEADING = "## WHAT PEOPLE HERE REMEMBER (GM only)";
// Here and not in the system prompt, so a story with no memories keeps its
// prompt byte-identical and the cached part never moves.
const RULE =
  "Show it in how they act or speak when it matters; never recite it, and leave it out when it does not fit.";

// "[[" would let a stored sentence close the hidden-lore block read_notes puts it in.
const oneLine = (text: string): string => text.replace(/\[\[/g, "[").replace(/\s+/g, " ").trim();

/** A view of a player who is no longer at the table is left out. */
function viewsOf(story: StoryData, npc: NPC, players: readonly MemoryPlayer[]): [string, string][] {
  const views = npcMemoryOf(story, npc.id)?.views ?? {};
  return [...players.map((p) => [p.id, p.label]), [PARTY, "the group"]].flatMap(([id, label]) => {
    const view = oneLine(views[id] ?? "");
    return view ? [[label, view] as [string, string]] : [];
  });
}

/** Whom a memory is about, when it is one player and the text does not say. */
function unnamedPlayer(memory: NpcMemory, players: readonly MemoryPlayer[]): string | undefined {
  const player = players.find((p) => p.id === memory.about);
  if (!player || player.names.some((n) => hasWholeWord(memory.text, n, "i"))) return undefined;
  return player.label;
}

function memoryText(memory: NpcMemory, players: readonly MemoryPlayer[]): string {
  const who = unnamedPlayer(memory, players);
  const about = who ? `(about ${who})` : "";
  const text = oneLine(memory.text);
  if (memory.day === undefined) return about ? `${about} ${text}` : text;
  return `day ${memory.day}${about ? ` ${about}` : ""}: ${text}`;
}

function clipLine(line: string): string {
  if (estimateTokens(line) <= LINE_TOKENS) return line;
  let cut = line;
  while (cut && estimateTokens(`${cut}…`) > LINE_TOKENS) cut = cut.slice(0, Math.floor(cut.length * 0.9));
  return `${cut.trimEnd()}…`;
}

/**
 * One person's line; empty when they remember nothing. Someone only talked
 * about is marked, or the GM could take "here" in the heading at its word.
 */
export function rememberedLine(story: StoryData, npc: NPC, here = true): string {
  const record = npcMemoryOf(story, npc.id);
  if (!record) return "";
  const players = memoryPlayers(story);
  const views = viewsOf(story, npc, players)
    .map(([label, view]) => `on ${label}: ${view.replace(/\.+$/, "")}`)
    .join("; ");
  // Stored oldest first, so reversing before the stable sort puts the newest first on a tie.
  const memories = [...(record.memories ?? [])]
    .reverse()
    .sort((a, b) => b.importance - a.importance)
    .slice(0, MEMORIES_SHOWN)
    .map((m) => memoryText(m, players).replace(/\.+$/, ""))
    .join("; ");
  const body = [views, memories].filter(Boolean).join(" | ");
  return body ? clipLine(`- ${npc.name}${here ? "" : " (mentioned, not recorded as here)"}: ${body}`) : "";
}

const section = (lines: readonly string[]): string => [HEADING, RULE, ...lines].join("\n");

function remembered(story: StoryData, playerLine: string): { npc: NPC; line: string }[] {
  const scene = story.sceneState;
  if (!scene) return [];
  const npcs = story.npcs ?? [];
  const hidden = new Set((scene.hidden ?? []).map((p) => p.npcId));
  const here = (scene.present ?? []).flatMap((p) => npcs.find((n) => n.id === p.npcId) ?? []);
  const named = npcsNamedIn(sceneText(story, playerLine), npcs);
  const out: { npc: NPC; line: string }[] = [];
  for (const npc of new Set([...here, ...named])) {
    if (isGone(npc) || hidden.has(npc.id)) continue;
    const line = rememberedLine(story, npc, here.includes(npc));
    if (line) out.push({ npc, line });
    if (out.length === PEOPLE_MAX) break;
  }
  while (out.length > 0 && estimateTokens(section(out.map((x) => x.line))) > SECTION_TOKENS) out.pop();
  return out;
}

/** The people whose memories the GM's live block shows this turn. */
export function rememberersHere(story: StoryData, playerLine = ""): NPC[] {
  return remembered(story, playerLine).map((x) => x.npc);
}

/** The live block section, or "". */
export function formatRemembered(story: StoryData, playerLine = ""): string {
  const lines = remembered(story, playerLine).map((x) => x.line);
  return lines.length > 0 ? section(lines) : "";
}

/**
 * The lines of those who are in the scene now and were not among `shown`, for
 * the result of the call that brought them in: the live block was built before.
 */
export function arrivalLines(story: StoryData, shown: readonly NPC[]): string[] {
  const seen = new Set(shown.map((n) => n.id));
  const lines = (story.sceneState?.present ?? []).flatMap((p) => {
    const npc = (story.npcs ?? []).find((n) => n.id === p.npcId);
    if (!npc || isGone(npc) || seen.has(npc.id)) return [];
    return rememberedLine(story, npc) || [];
  });
  return lines.slice(0, PEOPLE_MAX);
}

/** Every memory and view, as lines of the NPC's record; "" with none. */
export function rememberedRecord(story: StoryData, npc: NPC): string {
  const players = memoryPlayers(story);
  const views = viewsOf(story, npc, players).map(([label, view]) => `\nThinks of ${label}: ${view}`);
  const memories = (npcMemoryOf(story, npc.id)?.memories ?? []).map(
    (m) => `\nRemembers: ${memoryText(m, players)}`,
  );
  return [...views, ...memories].join("");
}
