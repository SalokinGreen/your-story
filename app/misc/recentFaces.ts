import type { ScenePart, StoryData } from "./structs";
import { findNpcMentions } from "./noteMentions";
import { extractVisibleText } from "./turnTimeline";

export interface PublicMention {
  label: string;
  offset: number;
  npcId?: string;
  portrait?: string;
  custom?: string;
  symbol?: string;
}
export interface VisibleTurn {
  text: string;
  partId?: string;
  mentions: PublicMention[];
}
export interface RecentFace extends PublicMention {
  appearance?: string;
  excerpt: string;
  partId?: string;
}

export function faceWindow(value: unknown) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 3;
}

export function readWindow() {
  try {
    return faceWindow(localStorage.getItem("cast.window"));
  } catch {
    return 3;
  }
}

function prose(part: ScenePart) {
  if (part.user || part.role !== "assistant") return "";
  return extractVisibleText(part.content)
    .replace(/\|\|[\s\S]*?(?:\|\||$)|<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(choices?|commands|ooc|summary|reasoning|hidden)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, " ")
    .replace(/<[^>]*>|^\s*\(OOC\b.*$|^\s*\[.*?\]:.*$/gim, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~\x60]/g, "")
    .trim();
}

// Only export literal visual traits in a direct, affirmative attribution.
// No free text, roster description, user style or neighboring sentence travels.
const TRAIT =
  /^((?:(?:long|short|curly|straight|wavy|braided|dark|light|bright|pale|deep|silver|white|black|red|auburn|blonde?|brown|blue|green|gray|grey|golden|hazel|violet)\s+){1,4}(?:hair|eyes|beard|skin))\b/i;

function traits(before: string, after: string) {
  const clause = /[^.!?;\n]*$/.exec(before)![0];
  if (/\b(if|whether|not|never|nobody|no one)\b/i.test(clause)) return;
  // A possessive names its owner anywhere. "has", "had" and ", with" count only
  // when the name opens the clause: "the man beside Elena has…" is not Elena.
  let lead = /^['’]s\s+/.exec(after)?.[0];
  if (!lead && !clause.replace(/["'“”‘’\s]/g, "")) {
    lead = /^(?:\s+(?:has|had)|,\s*(?:has|had|with))\s+/.exec(after)?.[0];
  }
  return lead ? TRAIT.exec(after.slice(lead.length))?.[1] : undefined;
}

export function snapshotFaces(sd: StoryData, part: ScenePart) {
  const text = prose(part);
  part.publicMentions = findNpcMentions(sd, text).map(({ id, label, offset, primary }) => {
    const npc = primary && sd.npcs.find((n) => n.id === id);
    if (!npc) return { label, offset };
    return {
      label,
      offset,
      npcId: id,
      portrait: npc.portraitImageId,
      custom: npc.custom_symbol_url,
      symbol: npc.symbol,
    };
  });
}

// On edits, re-match only terms already attested in this very turn.
export function visibleTurns(parts: readonly ScenePart[], size: number): VisibleTurn[] {
  const turns: VisibleTurn[] = [];
  for (let i = parts.length - 1; i >= 0 && turns.length < faceWindow(size); i--) {
    const part = parts[i];
    const text = prose(part);
    if (!text) continue;
    const known = part.publicMentions ?? [];
    const intact = known.every((m) => text.slice(m.offset, m.offset + m.label.length) === m.label);
    let mentions = known;
    if (!part.publicMentions || !intact) {
      const names = new Set(known.map((m) => m.label));
      if (!part.publicMentions) {
        for (const r of part.npcReactions ?? []) names.add(r.npcName);
      }
      const npcs = Array.from(names, (name) => ({ name, id: name }));
      mentions = findNpcMentions({ npcs } as StoryData, text).map(({ label, offset }) => ({
        label,
        offset,
      }));
    }
    turns.unshift({ text, mentions, partId: part.id });
  }
  return turns;
}

// The words around the mention, cut between words and marked where cut.
function excerptAround(text: string, offset: number, length: number) {
  let start = Math.max(0, offset - 80);
  let end = Math.min(text.length, offset + length + 100);
  while (start > 0 && start < offset && !/\s/.test(text[start - 1])) start++;
  while (end < text.length && end > offset + length && !/\s/.test(text[end])) end--;
  return (start > 0 ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
}

export function collectRecentFaces(
  turns: readonly VisibleTurn[],
  windowSize: number
): RecentFace[] {
  const faces = new Map<string, RecentFace>();
  for (const turn of turns.slice(-faceWindow(windowSize)).reverse()) {
    const seen = new Set<string>();
    for (const m of turn.mentions) {
      const key = m.npcId ? "id:" + m.npcId : "text:" + m.label.toLowerCase();
      const last = faces.get(key);
      const appearance = m.npcId
        ? traits(turn.text.slice(0, m.offset), turn.text.slice(m.offset + m.label.length))
        : undefined;
      if (last && !seen.has(key)) {
        if (!last.appearance && last.label === m.label) last.appearance = appearance;
        continue;
      }
      seen.add(key);
      faces.set(key, {
        ...m,
        partId: turn.partId,
        appearance: appearance ?? last?.appearance,
        excerpt: excerptAround(turn.text, m.offset, m.label.length),
      });
    }
  }
  return [...faces.values()];
}

// Only at the live edge can a manual repair or a job for an earlier mention
// be newer than the last mention. Never consult the roster while rereading.
export function currentPortraits(faces: RecentFace[], sd: StoryData): RecentFace[] {
  return faces.map(face => {
    if (!face.npcId) return face;
    const npc = sd.npcs?.find(n => n.id === face.npcId);
    if (!npc || npc.name.trim().toLowerCase() !== face.label.toLowerCase()) return face;
    return { ...face, portrait: npc.portraitImageId, custom: npc.custom_symbol_url };
  });
}

export function selectPortraitCandidates(faces: readonly RecentFace[], remaining: number) {
  return faces
    .flatMap((f) => (f.npcId && f.appearance && !f.portrait && !f.custom ? [f.npcId] : []))
    .slice(0, Math.max(0, remaining));
}
