// The portraits shipped with the built-in starters (decisions 266-267): static
// files in public/portraits/, so they work offline in the native apps. Only the
// path is ever stored on a story.
import type { BuiltinAdventure } from "./types";

const DIR = "/portraits/";

// The character ids that have a file. tests/systems.portraits.test.ts holds
// this list, the files and the starters' casts together.
export const PORTRAIT_IDS: ReadonlySet<string> = new Set(
  `
    gw-bram-gale gw-cass-moreno gw-dee-harjo gw-emmett-roake
    gw-hobb-sill gw-lise-varga gw-mirabel-oyelaran gw-odell-prewitt
    lr-dara-alder lr-gideon-marsh lr-otto-alder lr-winnie-alder
    lr-wren-alder npc-ambrose-pell npc-amos-fenn npc-anselm-rooke
    npc-arlo-brandt npc-barnaby-strand npc-bea-lindqvist npc-bernie-kowalczyk
    npc-callum-reyes npc-celeste-marchetti npc-cora-pruitt npc-delphine-corvin
    npc-desmond-hale npc-dev-raman npc-eli-sandoval npc-fiona-gale
    npc-granny-eskel npc-gus-brandt npc-hal-brewer npc-hank-delgado
    npc-hester-quill npc-hettie-marlow npc-imani-price npc-imelda-tuck
    npc-ingrid-moss npc-june-abernathy npc-lowell-quist npc-lucille-grandison
    npc-lyle-greaves npc-maeve-oakhallow npc-mags-haskell npc-margot-severin
    npc-marisol-ochoa npc-nell-fairweather npc-odessa-brill npc-odile-marrow
    npc-orrin-fash npc-owen-lister npc-pearl-whitlock npc-pip-dunmore
    npc-rocco-tanaka npc-rue-thistledown npc-runa-sandhu npc-ruth-okafor
    npc-sister-agnes npc-teddy-vance npc-thaddeus-orme npc-tobin-sparrowgate
    npc-tommy-reyes npc-walt-pruitt npc-wendell-boone npc-wynn-alderby
    wc-ilsabet-thorn wc-jory-wick wc-maro-quillfeather
  `.trim().split(/\s+/),
);

export function builtinPortrait(id: string): string | undefined {
  return PORTRAIT_IDS.has(id) ? `${DIR}${id}.webp` : undefined;
}

export function isBuiltinPortrait(src: string | undefined): boolean {
  return !!src?.startsWith(DIR);
}

/** The starter with its NPCs' and pre-made heroes' portraits filled in. */
export function withPortraits(starter: BuiltinAdventure): BuiltinAdventure {
  const { adventure } = starter;
  const template = adventure.storyTemplate;
  const presets = <T extends { id: string }>(list: T[]) =>
    list.map((p) => {
      const portrait = builtinPortrait(p.id);
      return portrait ? { ...p, portrait } : p;
    });
  return {
    ...starter,
    adventure: {
      ...adventure,
      ...(adventure.presets ? { presets: presets(adventure.presets) } : {}),
      ...(template
        ? {
            storyTemplate: {
              ...template,
              ...(template.presets ? { presets: presets(template.presets) } : {}),
              ...(template.npcs
                ? {
                    npcs: template.npcs.map((n) => {
                      const custom_symbol_url = builtinPortrait(n.id);
                      return custom_symbol_url ? { ...n, custom_symbol_url } : n;
                    }),
                  }
                : {}),
            },
          }
        : {}),
    },
  };
}
