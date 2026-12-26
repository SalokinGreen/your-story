// Stories started before the starters had portraits gain them on load
// (decision 271). Apart from portraits.ts so the systems can import that one
// without a cycle.
import type { StoryData } from "../structs";
import { BUILTIN_SYSTEMS } from "./index";

/**
 * A starter's NPC (same id and name) with no `custom_symbol_url` gets the
 * built-in one, and a story begun as a pre-made hero gets the hero's. Nothing
 * a player or the GM set is replaced; a portrait made in play still wins on
 * screen. Returns how many were added.
 */
export function addBuiltinPortraits(story: StoryData): number {
  const templates = BUILTIN_SYSTEMS.flatMap((s) => s.starters).map(
    (s) => s.adventure.storyTemplate,
  );
  const cast = templates.flatMap((t) => t?.npcs ?? []);
  let added = 0;
  story.npcs = (story.npcs ?? []).map((npc) => {
    if (npc.custom_symbol_url) return npc;
    const src = cast.find((c) => c.id === npc.id && c.name === npc.name)
      ?.custom_symbol_url;
    if (!src) return npc;
    added++;
    return { ...npc, custom_symbol_url: src };
  });
  const heroes = templates.flatMap((t) => t?.presets ?? []);
  const heroPortrait = (id: string) =>
    heroes.find((p) => p.id === id)?.portrait;
  // The story keeps its own copy of the pre-made heroes, which the picker
  // reads (again, after a Restart).
  story.presets = story.presets?.map((preset) => {
    const portrait = !preset.portrait && heroPortrait(preset.id);
    if (!portrait) return preset;
    added++;
    return { ...preset, portrait };
  });
  const chosen = story.selected_preset;
  if (chosen && !story.playerPortraitUrl) {
    const portrait = heroPortrait(chosen);
    if (portrait) {
      story.playerPortraitUrl = portrait;
      added++;
    }
  }
  return added;
}
