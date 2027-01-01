/**
 * What people remember (docs/npc-memory-design.md, decision 294): a short log
 * per NPC of what the players' characters did in front of them, and what each
 * thinks of each player. The Memory Keeper proposes entries after a turn and
 * the engine decides what is kept. GM only: never the narrator's, a guest's or
 * a phone's. How it reaches the GM is npcMemoryShow.ts. Pure.
 */
import { findPlayerSheet } from "./playerSheets";
import type { StoryData } from "./structs";

/** `about` and `views` key for the group as a whole. */
export const PARTY = "party";
/** The one player's id when there are no seats (as setupParticipants has it). */
export const SOLO = "solo";

export interface NpcMemory {
  /** One sentence, from their side. */
  text: string;
  /** A player id (`memoryPlayers`), or PARTY. */
  about: string;
  /** 0 to 10. */
  importance: number;
  /** The in-world day, when the story has a calendar. */
  day?: number;
}

export interface NpcMemoryRecord {
  /** Oldest first. */
  memories: NpcMemory[];
  /** What they think of each player, by player id or PARTY. */
  views: Record<string, string>;
}

/** By NPC id. */
export type NpcMemoryStore = Record<string, NpcMemoryRecord>;

export interface MemoryPlayer {
  id: string;
  /** What the GM calls them: the character's name, else the seat's. */
  label: string;
  /** Every name they go by. */
  names: string[];
}

const characterName = (title: string | undefined): string | undefined =>
  /^\s*character:\s*(.+?)\s*$/i.exec(title ?? "")?.[1];

/** The players, each with the seat's name and the name on their sheet. */
export function memoryPlayers(
  story: Pick<StoryData, "player_name" | "multiplayer" | "lore">,
): MemoryPlayer[] {
  const seats = story.multiplayer?.couchPlayers ?? [];
  const unique = (names: (string | undefined)[]): string[] => [
    ...new Map(
      names.flatMap((n) => (n?.trim() ? [[n.trim().toLowerCase(), n.trim()] as const] : [])),
    ).values(),
  ];
  if (seats.length <= 1) {
    const sheets = (story.lore ?? []).filter((n) => n.type === "character_sheet" && n.enabled !== false);
    const sheetName = sheets.length === 1 ? characterName(sheets[0].title) : undefined;
    const names = unique([sheetName, story.player_name, seats[0]?.name]);
    return [{ id: SOLO, label: names[0] ?? "the player", names }];
  }
  return seats.map((seat) => {
    const names = unique([characterName(findPlayerSheet(story, seat)?.title), seat.name]);
    return { id: seat.id, label: names[0] ?? "a player", names };
  });
}
