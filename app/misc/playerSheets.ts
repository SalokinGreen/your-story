/** Which character sheet belongs to which player. Shared by party mode and NPC memories. */
import type { StoryData, StoryLore } from "./structs";

// A note a player may see: on, not marked secret, and set to always_reveal
// (the default when unset). Anything hidden, to-be-revealed or
// check-per-turn is the GM's until it flips the note.
export function isPlayerVisible(note: StoryLore): boolean {
  return (
    note.enabled !== false &&
    note.secrtet !== true &&
    (note.visibility === undefined || note.visibility === "always_reveal")
  );
}

// The player's own character sheet: the character_sheet note they own, or
// else the one titled "Character: <name>" that the co-op setup note asks the
// GM to write. Only character_sheet notes are ever considered.
export function findPlayerSheet(story: Pick<StoryData, "lore">, player: { id: string; name: string }): StoryLore | null {
  const sheets = (story.lore ?? []).filter(
    (n) => n.type === "character_sheet" && isPlayerVisible(n),
  );
  const owned = sheets.find((n) => n.ownerCouchPlayerId === player.id);
  if (owned) return owned;
  const title = `character: ${player.name}`.toLowerCase().replace(/\s+/g, " ");
  return (
    sheets.find(
      (n) =>
        !n.ownerCouchPlayerId &&
        n.title.trim().toLowerCase().replace(/\s+/g, " ") === title,
    ) ?? null
  );
}
