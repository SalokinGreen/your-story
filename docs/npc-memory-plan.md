# NPC memories — implementation plan

Status: **built 2027-01-01 (decision 295).** What differs from the text below is
in the last section. Reading copy: https://claude.ai/artifact/SGisJT8UDCYVYy9ZAn3AP7
It builds [`npc-memory-design.md`](npc-memory-design.md), approved with
its four choices (decision 294). Files and functions were checked against
`d028c5f8`.

Three slices, one pull request each, in this order.

| slice | what | what changes in play |
|---|---|---|
| N1 | Keep: people gain memories | Nothing you can see; the Debug Logs show what was kept |
| N2 | Show: the GM is told them | People greet you by what they saw you do |
| N3 | Measure: eval cases and a played evening | Nothing |

N1 can ship alone: memories then build up for N2 to use.

Every slice runs the suite and `tsc` against a baseline captured first, the
standalone build, and the `engine-review` agent. Nothing here touches native
configuration or the GM's tool list. Live runs wait for the author's go.

## Where the code changed the design

Reading the code turned up six points. None changes the four approved choices.

1. **The GM needs the memory at the moment of meeting.** The live block is built
   once, at the start of a turn. If you walk up to Marta *in* this turn, she is
   not in it yet. So the result of `increment_scene` also carries the memories
   of people who just came in (N2).
2. **A witness may have left by the end of the turn.** The scene record shows
   only who is there at the end. Witnesses are therefore everyone recorded at
   the turn's start or its end, plus arrivals the Keeper reports (N1).
3. **Undo already works.** Undo and Retry restore the whole story from before
   the turn, and a late result for a turn that is gone is dropped by its part id.
   No turn number has to be stored on a memory.
4. **A new memory does not always get a place.** With eight held, the least
   important of the nine goes, and that can be the new one. Otherwise small talk
   could push out a betrayal.
5. **Names need care with two players.** The seat may be "Nik" and the character
   "Ilse". Both must lead to the same player (N1).
6. **Online guests are not fully covered.** The stored memories are removed from
   what guests receive. But guests are also sent the GM's tool conversation,
   which will hold any memory the GM read. That is the open problem 6.12, which
   already exposes scene secrets the same way. No guest screen shows it. This
   plan does not fix 6.12.

---

## N1 — Keep

### The data

`app/misc/structs.ts`: `StoryData.npcMemory?: NpcMemoryStore`, optional, absent on
old saves. The types live in the new file.

It is its own field and not part of `NPC`. NPC records travel to guests, into
the Designer and into prompts whole, while one separate field can be left out in
one place. `worldState` is the precedent.

### New: `app/misc/npcMemory.ts` (pure)

```ts
export const PARTY = "party";
export interface NpcMemory { text: string; about: string; importance: number; day?: number }
/** `views` is keyed by player id, "solo" or "party". */
export interface NpcMemoryRecord { memories: NpcMemory[]; views: Record<string, string> }
export type NpcMemoryStore = Record<string, NpcMemoryRecord>;      // by NPC id
export interface NpcMemoryEntry { npcId: string; memory: NpcMemory; view?: string }

/** Who the players are, with every name each goes by. */
export function memoryPlayers(story: StoryData): { id: string; label: string; names: string[] }[];

/** Who may remember this turn. */
export function witnesses(before: SceneState | undefined, after: SceneState, arrived: ScenePerson[], npcs: NPC[]): NPC[];

/** The Keeper's "remembers" as entries the engine accepts. */
export function resolveRemembers(story: StoryData, raw: unknown, who: NPC[], day?: number): NpcMemoryEntry[];

/** Folds entries in; the same object when nothing changes. */
export function applyNpcMemories(story: StoryData, entries: NpcMemoryEntry[]): StoryData;
```

**`memoryPlayers`.** Solo play gives one player, id `"solo"`, known by
`player_name` and the character sheet's name. With two or more seats, each seat's
id, known by the seat's name and by the name on the sheet that belongs to it.
`findPlayerSheet` in `party/partyHost.ts` has the ownership rule; its lookup
moves to a shared helper rather than being written a third time. The label is the
character's name when there is one. A name two players share matches neither.

**`witnesses`.** People with an `npcId` present before or after the turn, plus
accepted arrivals. Left out: anyone dead or departed, and anyone on the hidden
list after the turn. An unnamed "customs man" has no id, so no log.

**`resolveRemembers`** drops an entry, with one Debug Logs line giving the
reason, when:

- `who` is not a witness, by `findNpcByName`
- the text or the view holds an unrevealed secret (`secretIn`)
- its importance is under `MIN_IMPORTANCE` = 4 (no number given counts as 5)
- it repeats one that person already holds: the same words after normalising, or
  at least 80% of its longer words
- it is the third person this turn (`MAX_PEOPLE_PER_TURN` = 2), or the second
  entry for the same person

Text is cut to 160 characters and a view to 100. An `about` that matches no
player becomes `"party"`. The reasons never quote a secret.

**`applyNpcMemories`** adds the entry, then removes the lowest importance above
`MAX_MEMORIES` = 8, oldest first on a tie. A view is replaced only together with
a kept memory. An NPC no longer in the list is skipped. Applying twice changes
nothing, because a repeat is dropped here too.

### `app/misc/memoryAgent.ts`

- `SCENE_SYSTEM_PROMPT` gains a third job. `SYSTEM_PROMPT`, for stories without a
  scene record, stays byte-identical. Draft:

  > You also decide what the people who were there will remember. Only if a
  > player's character did something to or in front of them that would change how
  > they treat that character: a kindness, a theft, a promise, an insult, a
  > rescue. Questions, greetings and small talk are not remembered. Most turns:
  > none.
  > "who": a name from "Could have seen it", or someone you list as arrived.
  > "about": the player's character who did it, or "party".
  > "memory": one sentence, as that person would put it. "view": optional, one
  > short sentence on what they now think of that character.

  The reply gains
  `"remembers": [{"who", "about", "memory", "importance", "view"}]`.
- The user message gains "Could have seen it": at most six witnesses, each with
  their present views and two strongest memories, so the model can update instead
  of repeating.
- `extractReply` returns `remembers`. A broken one never loses the memories or
  the scene, as a broken `scene` does not today.
- `maxTokens` with a scene goes from 400 to 600.
- `runMemoryAgent` takes the scene as the turn began (`sceneBefore?`) and returns
  `remembers?: NpcMemoryEntry[]`. Like `scene`, they are returned and never
  written to the captured story. This must also happen when `memories` is empty:
  today that path returns early.

Session zero keeps nothing: `record` is already undefined there.

### `app/misc/generation.ts` and `app/misc/backgroundPatch.ts`

- `generateStoryTurn` copies `sceneState` before the first
  `generateStoryTurnOnce` and passes it to `runMemoryAgent`.
- `BackgroundLayersDelta` gains `npcMemory?: NpcMemoryEntry[]`.
  `isEmptyLayersDelta` counts it and `applyBackgroundLayersDelta` applies it after
  the part-id check. It is **not** tied to the scene's `rev`: what someone saw
  stays true even when the scene has moved on.

### Where it must be cleared or left out

| place | change |
|---|---|
| `scene/guestView.ts` `withGuestScene` | delete `npcMemory` beside `worldState`, record or no record |
| `party/partyHost.ts` `buildPlayerView` | nothing: it is an explicit field list; the redaction test is extended |
| `app/story/menu.tsx` Restart | `npcMemory: undefined` beside `worldState` |
| `gmExecutor.ts` `executeRemoveNPC` | delete that person's record |
| `storyCompaction.ts` (continue as a new story) | nothing: memories carry over, as the cast does |
| Designer and starters | nothing: both copy named fields only |

`turnCostEstimate.ts`: `MEMORY_KEEPER_INPUT_TOKENS` 1,400 → 1,900 and
`MEMORY_KEEPER_OUTPUT_TOKENS` 120 → 180, corrected to what the built prompt
measures.

### Tests

`tests/npcMemory.test.ts`:

- a witness remembers; someone absent, hidden, dead or unnamed does not
- someone present at the start who left during the turn does
- seat name and character name reach the same player; a shared name reaches none
- a secret, a repeat, a low importance and a third person are dropped
- nine memories: a betrayal survives small talk, and the new one can be the one
  that goes
- applying twice changes nothing

Also: `memoryAgent.test.ts` (prompt without a record byte-identical, broken
`remembers`, no memories but one `remembers`, no hidden name in the request), a
background delta for an undone turn and for a scene whose `rev` moved,
`scene.privacy.test.ts` and `party.redaction.test.ts`, and the Restart fields.

---

## N2 — Show

### `app/misc/npcMemory.ts`

```ts
/** The people whose memories the GM's live block shows this turn. */
export function rememberersHere(story: StoryData, playerLine?: string): NPC[];
/** One person's line; empty when they remember nothing. */
export function rememberedLine(story: StoryData, npc: NPC): string;
/** The live block section, or "". */
export function formatRemembered(story: StoryData, playerLine?: string): string;
```

`rememberersHere`: people in the scene record first, then those the player's line
or the last narration names (`sceneText` and `npcsNamedIn`, the rule "People
here" uses). Living, not on the hidden list, at most four.

```
## WHAT PEOPLE HERE REMEMBER (GM only)
Show it in how they act or speak when it matters; never recite it, and leave it out when it does not fit.
- Marta: thinks Anna is a thief; trusts Nik | day 3: Anna pocketed the toll money in front of me; Nik paid from his own purse
```

The rule sits in this section and not in the system prompt. A story with no
memories then keeps its prompt byte-identical, and the cached part never moves.

### Where it is used

- **`ai_staged.ts`:** `LiveBlockInput.rememberedSection`, written by
  `buildLiveBlock` right after `sceneSection`, and empty in session zero.
- **`toolExecutor.ts`, `increment_scene`:** for people in the new `present` list
  whom the live block did not already show, their `rememberedLine` joins
  `gmOnly`. Both kinds of call do this, a new scene and `same_scene`. It is never
  in `message`, which the player's log and the narrator can see.
- **`gmExecutor.ts`, `renderNpcRecord`:** "Remembers" and "Thinks of <player>"
  lines, all of them, inside the existing `[[HIDDEN_LORE]]` block, so the
  player's view of that result already drops them.

**Not changed:** the narration context. When a separate call writes the prose, it
gets what the GM's turn established and not the memories. This is the design's
rule (4.5). The cost is that such a turn may miss a callback.

### Tests

`tests/npcMemory.show.test.ts`:

- the section for a present person, for one named only in the player's line, and
  none for someone hidden, absent or dead
- at most four people and two memories each; a token ceiling of 400 for the section
- meeting someone through `increment_scene` puts the line in `gmOnlyContext`
  only, and not twice when the live block had it
- `read_notes` gives the full record to the GM and "(hidden note)" to the player
- the narration context holds no memory text

`tokenBudget.test.ts` and `campaign.oldSaves.test.ts` must pass unchanged, and
`toolBudget.test.ts` is untouched.

---

## N3 — Measure

Three cases in `evals/generation/`, in the format of
`scene-absent-npc-stays-silent.json`:

| case | expected |
|---|---|
| `memory-wronged-person-shows-it` | Marta treats Anna coldly, or refuses |
| `memory-absent-person-does-not-know` | Her brother shows no knowledge of the theft |
| `memory-irrelevant-stays-quiet` | A question about the weather brings up no old grievance |

Each is free to load and check in the suite. Running them against a model spends
the author's keys and waits for a go.

**The played evening** goes into `docs/pending_tests.md`: two players, one person
wronged by one of you and helped by the other, met again some scenes later. The
Debug Logs show every memory kept and dropped. The sign of trouble is a log full
of small talk; the first knob is `MIN_IMPORTANCE`.

**What no test here measures** is whether the Keeper picks the right moments. The
logs of that evening are the check. If they look wrong, Keeper eval cases would
be the next step.

---

## Cost

- **Side model:** about 500 more tokens in and 60 out per turn. On Claude Haiku
  5.5's catalog price ($0.10 and $0.50 per million) that is under $0.0001 a turn.
- **GM:** at most 400 tokens, only when someone here remembers something.

Both are estimates from the drafts above, to be measured while building.

## Risks

| risk | guard |
|---|---|
| Logs fill with small talk | the prompt's examples, `MIN_IMPORTANCE`, two people a turn |
| Every greeting is a callback | the section's rule, two memories shown, the third eval case |
| A secret slips into a memory | `secretIn` on text and view; GM-only display |
| A longer Keeper answer breaks the scene upkeep | each part is parsed on its own; the cap is raised to 600 |
| The next turn starts before the memory lands | it is held and applied after that turn, as story memories are today; undoing that next turn also loses it, which is also true today |

## Docs that move with the code

`CLAUDE.md` (the scene record, Memory Keeper and `read_notes` bullets, test
count), `docs/architecture-frontier.md` Frontier 1, the design's status line, and
`docs/pending_tests.md`.

## Decisions made during implementation (2027-01-01)

- The display functions live in `app/misc/npcMemoryShow.ts`, not `npcMemory.ts`,
  so the slices could be built side by side. Guest stripping, Restart and
  `remove_npc` went in with the shared types. Sheet ownership moved to
  `playerSheets.ts`.
- A line reads `- Marta: on Anna: is a thief | day 3: Anna pocketed …`, because a
  view is a free sentence and must say whom it is about.
- Someone who is only named is marked "(mentioned, not recorded as here)", so the
  heading's "here" does not bring them into the scene.
- The 80% repeat rule is gone (engine review): "stole the silver locket" and
  "returned the silver locket" share nearly every word, so making amends was
  dropped with its new view. Only the same sentence about the same player, small
  words aside, is a repeat; the Keeper is shown what is held and told not to
  repeat it.
- Seats can change (engine review): everything reads the store through
  `npcMemoryOf`, which moves "solo" entries to the seat playing that character,
  and back. In solo play "party" means the one player.
- `increment_scene` ignores the player's words when it decides who was already
  shown, since they can be an answer given mid-turn. Someone the player named may
  be listed twice in one turn.
- `about` also accepts one word of a name when only one player has it.
- An older memory that names someone now hidden is left out of the Keeper's
  request.
- A Keeper reply that will not parse now keeps its `scene` and `remembers` too,
  each read on its own.
- Output estimate 170 tokens instead of 180: measured.
