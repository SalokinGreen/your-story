# Built-in portraits for the four starters: plan

2026-12-26. Approved by the author (decisions 266, 267); built, waiting for the
pictures to be approved. Master `a3a48230`.

## What you get

Every one of the 67 characters in the four starters has a face, offline and
with no key: NPCs on the Lore/NPC screens, in "Recently mentioned" and on
reaction toasts; the playable heroes in the character picker and on their
character sheet. A portrait you make yourself replaces the built-in one.

| starter | heroes | others |
|---|---|---|
| The Hollow Hour | 0 | 3 |
| Grave Watcher | 8 | 25 |
| The Last Resort | 5 | 16 |
| Wolfwillow Crossing | 3 | 7 |

## The files

- `public/portraits/<character id>.webp`, 67 files, 512×620, cropped from the
  768×1024 originals to 768×930 (which removes the fake signatures).
- About 2 MB in all (measured on the 64 made so far: 32 KB each at WebP
  quality 82). They go into a public repository's history for good, so they
  are committed only once you have approved the set.
- The originals and the review page stay out of git.

The static export copies `public/`, so `/portraits/…` works in Tauri and
Capacitor with no network.

## Changes

1. **A lookup**, `app/misc/systems/portraits.ts`: the list of ids that have a
   picture, and `builtinPortrait(id)` giving its path.
2. **NPCs.** The four starters' NPC lists set `custom_symbol_url` to that
   path. Every screen already shows a portrait made in play
   (`portraitImageId`) first and falls back to this field. Automatic portraits
   already skip anyone who has it, so they never pay to repaint them.
3. **Heroes.** `Preset` gets an optional `portrait` path. The picker shows it
   instead of the icon. Choosing a hero copies it to a new optional
   `StoryData.playerPortraitUrl`, shown on the character sheet under the same
   rule: a portrait made in play wins.
4. **The GM's `generate_image`** refuses to paint a portrait for someone who
   has a built-in one, so it cannot spend money doing it. Your own "Make
   portrait" and "Replace portrait" buttons still work.
5. **Stories already started** get the pictures when loaded: a starter NPC
   (same id and name) with no picture of its own gets the built-in path, and a
   story started with a pre-made hero gets theirs. A picture you made or set
   is never touched. Nothing is saved until the story's next save.
6. **Cropping.** Round and square thumbnails crop from the top, not the
   centre, so hats and foreheads are not cut off.

Nothing sends a picture to a model: only the short path is stored, and
reference pictures are not built yet. Party phones show no NPC or player
portraits today, so nothing changes there.

## Order and checks

1. Baseline: Vitest, `tsc`, lint.
2. Images and lookup, with a test that every starter character has a file and
   every file has a character.
3. NPCs and heroes, then loading old stories and the GM refusal, with tests.
4. `engine-review`, the standalone build, screenshots at desktop and phone
   width, `docs/decisions.md` (from 266) and `CLAUDE.md`.
5. Not covered: a look in a built desktop or Android app unless you ask for it
   (it would go in `docs/pending_tests.md` otherwise).

## Your calls

- **Stories already started** (change 5): include them (recommended), or new
  stories only.
- **The GM and built-in faces** (change 4): the GM may not repaint them
  (recommended), or it may, for example after a character's looks change.

## Pictures still to do

- Three are missing: Tobin Sparrowgate, Granny Eskel, Captain Rue
  Thistledown. Already approved, about $0.09, waiting for the fal top-up.
- Suggested retakes, about $0.03 each: Barnaby Strand (clown-like red nose),
  Dev Raman (17, looks about 11), June Abernathy (two headsets), Jory Wick
  (fiddle drawn as a guitar). About $0.12 for all four.

## Decisions made during implementation

2026-12-26.

- The old-story loader is its own file, `systems/loadPortraits.ts`, so the
  systems can import `portraits.ts` without a cycle.
- The paths are filled in once per starter by `withPortraits` in each system's
  index, not in each cast list.
- An old-story NPC with a portrait made in play also gets the built-in path as
  its fallback (the player's picture still shows).
- The three pictures not made yet are listed in the test (`NOT_YET_MADE`);
  adding one means its file, its id in `portraits.ts` and removing it there.
- `public/portraits/` stays uncommitted until the pictures are approved, so the
  branch's tests pass only with those files present.
