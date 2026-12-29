# The living world — implementation plan

Status: **approved to build on 2026-12-28** (decision 292). It builds
[`living-world-design.md`](living-world-design.md) (decisions 287–291). File and line references were
checked against master at a98f50b8; the build starts from 1caf0507, which adds party tables and session-zero forms.

Five slices, one PR each, in this order. Each leaves master working and
shippable on its own.

| slice | what | depends on |
|---|---|---|
| W1 | the scene record and the calendar | — |
| W2 | keeping it true: the Memory Keeper and the time reminder | W1 |
| W3 | the player's line, the Campaign panel, guests and phones | W1 |
| W4 | the world turn: `day` and `world` clocks, signs, the warning rule | W1 |
| W5 | the starters and the eval cases | W1, W4 |

**What changes in play, slice by slice:**

- **After W1** the GM is told each turn where the scene is, when it is and who is
  there, and skipped time counts.
- **After W2** the record stays right when the GM forgets to update it.
- **After W3** you see the place and time under the story's title.
- **After W4** villains and factions act while you are elsewhere, and you hear of it.
- **After W5** the four starters open with their scene set, and four of their
  clocks move by themselves instead of waiting for the GM to tick them.

Every slice runs the suite and `tsc` against a baseline captured first, passes
the standalone build, and gets the `engine-review` agent before it merges. W3
also gets the browser preview and screenshots. The eval cases and any played
session wait for the author's go, because they spend the author's keys.

**W1 carries the privacy work with it.** Online guests receive the host's whole
story, so the guest projection of the new fields ships in the same slice as the
fields, not in W3.

---

## W1 — The scene record and the calendar

### New: `app/misc/scene/time.ts` (pure)

```ts
export const DAY_PARTS = ["dawn", "morning", "afternoon", "evening", "night", "small hours"] as const;
export type DayPart = (typeof DAY_PARTS)[number];
export interface SceneTime { day: number; part: DayPart }

/** What a tool asks of the calendar. `days` then `until`; `parts` is for short rests. */
export interface TimeRequest { until?: DayPart; days?: number; parts?: number; onlyFrom?: readonly DayPart[] }

/** One per turn, carried across the GM's rounds with the clock ledger. */
export interface TurnTime { start?: SceneTime; scene?: SceneTime; rest?: SceneTime; daysCrossed: number }

export function stepsOf(t: SceneTime): number;            // day * 6 + index
export function advance(from: SceneTime, req: TimeRequest): SceneTime;   // never earlier than `from`
export function applyTime(now: SceneTime | undefined, req: TimeRequest, source: "scene" | "rest", turn: TurnTime):
  { time: SceneTime; turn: TurnTime; dawns: number };
export function formatTime(t: SceneTime): string;         // "Day 3, evening"
```

- `until` alone goes forward to the next such part from the current time. Already there: no time passes.
- `days: 3` keeps the part of day. `days: 1, until: "morning"` is the next
  day's morning, not a day and then a morning.
- `days` is clamped to 0–3650 and rounded down.
- **No calendar yet:** `days` gives today's number (at least 1) and `until` the
  part of day (default morning). No time passes, so nothing ticks.

**A rest and a scene change count once.** Each source keeps its own cursor from
the turn's start, and the story's time is the later of the two. A request in
`days` or `parts` is measured from its source's cursor (a rest's: the resting
heroes' own, heroes who have not rested yet this turn starting where its first
rest began). A bare `until`, from a scene, a rest or a session's end, is
measured from the current time. So:

| In one turn, from Day 3 evening | Ends at |
|---|---|
| rest until morning, then scene `until: "morning"` | Day 4 morning |
| scene `until: "morning"`, then rest until morning | Day 4 morning |
| 21-day rest, then scene `days: 21` | Day 24 evening |
| rest until morning, then scene `until: "evening"` | Day 4 evening |

### New: `app/misc/scene/state.ts` (pure)

```ts
// structs.ts: StoryData.sceneState?: SceneState
export interface SceneState {
  place?: string;
  locationId?: string;            // set when `place` matches a campaign location
  time?: SceneTime;
  present: ScenePerson[];         // {npcId} or {label}
  hidden: ScenePerson[];          // GM only
  inPlay: string[];               // GM only, at most 5
  question?: string;              // GM only
  startedAtPart: number;          // for "6 turns so far"
  timeMovedAtPart?: number;       // for W2's reminder
  rev: number;                    // +1 on every GM write; W2 drops a stale patch by it
}
export interface SceneArgs { same_scene?, place?, until?, days?, present?, hidden?, in_play?, question? }

export function applySceneArgs(story: StoryData, args: SceneArgs): { notes: string[]; gmNotes: string[] };
export function isNewScene(r: { toolName: string; success: boolean; result?: unknown }): boolean;
export function publicScene(story): { place?: string; time?: string; present: string[] } | null;
export function formatScene(story): string;               // the GM's live-block section
```

`applySceneArgs` mutates the executor's working copy and never touches time.
- **A new scene** keeps the place unless a new one is given, and clears the
  people, hidden people, facts and question unless they are given. **`same_scene`**
  changes only what is given.
- **People.** `findNpcByName` (`campaign/present.ts`) first. Otherwise plain text
  is kept as a label unless it contains an unknown proper name: a capitalised
  word that is neither a role word nor the first word of a longer phrase.
- **One bad entry does not refuse the call.** The scene is set, and the result
  says "Not recorded: Voss (no such NPC; add_npc first)" or "Pell is dead". A
  refused scene change would cost a round and lose the scene check.
- **Secrets.** A place or a visible label holding an unrevealed secret's title or
  key phrase is not recorded, and the reason goes to the GM only. This uses
  `hasWholeWord` from `present.ts`, which gets exported.
- **Last seen.** On a new scene, everyone who was visibly present gets
  `lastSeen = "Salt Quay (day 3, evening)"`, using the place and time *before*
  the change. **Hidden people are not stamped**: the player's NPC page shows this
  field (`npcs.tsx:748`), so a stamp would reveal that they were there.

### `increment_scene` (`mythicTools.ts:12`, handler `toolExecutor.ts:1742`)

New bare parameters: `same_scene`, `place`, `until`, `days`, `present`, `hidden`,
`in_play`, `question`, and a shorter description. **Measured on a draft of the
schema (2026-12-28):**

| Tool list | today | with the draft | limit |
|---|---|---|---|
| Default story | 9,744 | 9,854 | 10,000 |
| Blood & Bone | 10,948 | 11,058 | 11,500 |
| Fantastic Realms | 11,212 | 11,322 | 11,500 |

The handler splits. With `same_scene: true` it calls `applySceneArgs` and
returns, before the counter, scene check, chaos, tension, director move, advice,
Fantastic Realms counters and `lastSceneBoundaryIndex`. Otherwise it does what it
does today, plus `applySceneArgs`.

`CommandResponse` gains `scene?: { newScene: boolean; request?: TimeRequest }`
and `gmOnly?: string`. `executeGMTools` copies them onto the result
(`GMStateChangeResult.scene`, `gmOnlyContext`). **`gmOnlyContext` is the only
place a hidden person, a fact in play or the question may appear in a result**,
because `contextForStory` is shown in the player's tool log and passes to the
narrator.

### Time moves in one place (`gmExecutor.ts`, after the clock ticks near `:1783`)

```ts
const req = timeRequestFrom(result, story);  // increment_scene, take_rest, end_session
```

- `GMToolContext` and `GMExecutionResult` gain `turnTime`, carried by
  `generation.ts` beside `turnLedger` (`:3258`, `:3871`, `:3885`).
- The result gains "[Time: Day 3, evening → Day 4, morning]".
- A rest in a story with no calendar moves nothing.
- **`BuiltinSystem.restTimes?: Record<string, TimeRequest>`** and
  **`sessionEndTime?: TimeRequest`** (`systems/types.ts`) say how long each takes:

| Rest | Time |
|---|---|
| Aurelane ("a few hours") | 1 part |
| Larkenfell, Thornmere (a night) | until morning |
| Gloamreach ("weeks") | 21 days |
| Emberhold ("a day") | 1 day |
| Hollow Sky ("about six hours") | 2 parts |
| Blood & Bone's `end_session` | until dawn, **only from evening, night or small hours** |

The limit on `end_session` matters. The GM often narrates the dawn first and
calls the tool a turn later. Without it, a session ended in the morning would
skip a whole day.

### Every listener for `increment_scene`

This is the design's likeliest bug (§11), so each one is named, with a test:

| Listener | With `same_scene` |
|---|---|
| `campaign/events.ts:57`, the `scene` trigger | no event: uses `isNewScene` |
| `generation.ts:2393`, the Director Assistant | does not run: uses `isNewScene` |
| `toolExecutor.ts:1742–1945`, counter to advice | returned before |
| `turnTimeline.ts` `publicSummary` | null, apart from visible clock lines |
| `judges/combined.ts:697`, `observer.ts:1991`, the missing-scene flags | satisfied: the GM did record the change |
| `historyStubs.ts:43` | kept whole, as today |

### Readers

- **GM:** `buildLiveBlock` (`ai_staged.ts:1702`) gains `sceneSection`, before the
  campaign brief. Absent without a record and in session zero.
- **"People here"** (`campaign/brief.ts` `peopleHere`): the record's people
  first, then those the prose names, still six at most.
- **The narrator** (`narrationContext.ts` `liveBlock`): "# The scene" from
  `publicScene`. `voicesHere` adds the visible people. A hidden person is left
  out of the roster unless the GM's own prose this turn names them.
- **The judges:** `JudgeStoryView` and `snapshotJudgeView` gain `sceneState`;
  `collectTurnFacts` adds one `location` fact from `publicScene`. Hidden people
  never become a fact, because the rewriter is handed the same facts.
  `evalExport.ts` `viewOf` carries the field.
- **`get_game_state`** reports the scene to the GM.

### Where the record starts, resets and travels

- `executeStartGame`: creates an empty record unless the story shipped with one,
  and adds one line to `gmOnlyContext`: set the opening with `same_scene`, place,
  part of day and people. An old story gets its record at its next
  `increment_scene`.
- `localStoryManager.ts:207` and `designer_executor.ts` (`draftToAdventure`,
  `adventureToDraft`): cloned like `campaign`, so a starter's scene survives being
  opened as a copy.
- Restart (`menu.tsx:813`): the template's own scene, else none. Without this,
  the `...storyData` spread would carry the old scene into the new run. Restart
  also keeps the NPCs, so their `lastSeen` goes back to the template's, or is
  cleared, or the new run would open with "day 14" on people nobody has met.
- `storyCompaction.ts:308`: kept for the condensed copy, with `startedAtPart: 0`.
- Undo and Retry: nothing. Both restore the whole story.

### Privacy: `app/misc/scene/guestView.ts`

`withGuestScene(story)` rebuilds the record from `publicScene`, never by deleting
fields, and joins the chain at `multiplayer/session.ts:449`.

**A limit that already exists:** each scene part's `gmConversation` still goes to
online guests whole, so the arguments of an `increment_scene` call, hidden people
included, are in the data they receive, as campaign secrets are today (status
report 6.12). Their screens never show it. This plan does not fix 6.12.

### Tests

- `scene.time.test.ts`: the table above; every pair of parts moves forward;
  2,000 seeded random call sequences never go backwards.
- `scene.state.test.ts`: names, labels, dead people, secrets, last seen.
- `scene.listeners.test.ts`: the listener table, one test a row.
- `scene.privacy.test.ts`: a hidden person's name, a fact and the question are
  absent from the narration context, the judges' facts, `contextForStory`, the
  tool log and a guest's `sceneState`.
- `campaign.oldSaves.test.ts` must pass **unchanged**: with no record, every
  message of the GM request is byte-identical.
- `toolBudget.test.ts` unchanged.

---

## W2 — Keeping it true

### The Memory Keeper (`memoryAgent.ts`)

- With a scene record, the user message gains the public place, visible people
  and known NPC names, and the system prompt asks for one object:
  `{"memories": [...], "scene": {"arrived": [], "left": [], "place": null}}`.
  Without a record the request is unchanged. A bare array still parses.
  `maxTokens` goes from 300 to 400.
- `scene/upkeep.ts`: `resolveUpkeep(story, raw): SceneUpkeep | null` applies W1's
  name, dead and secret checks and drops what fails, with a Debug Logs line. It
  ignores anyone on the hidden list. `applyUpkeep(story, upkeep)` is idempotent.
- `BackgroundLayersDelta` gains `scene?: SceneUpkeep & { rev: number }`.
  `applyBackgroundLayersDelta` drops it when the turn's part is gone (as today)
  or when `sceneState.rev` has moved on. `isEmptyLayersDelta` must count it.
- `MemoryEntry.day?: number` is stamped at creation, and `search_memory` shows
  "(day 3)".

### The time reminder (`judges/rung1.ts`)

- New check `time_skip`, from `timeSkipIn(prose)` exported by `tripwires.ts`: its
  existing sentence filters, so speech, plans, questions and recaps do not count.
- It fires when a calendar exists, time did not move this turn **or the turn
  before**, and the prose skips time. The second condition covers a GM that moves
  the calendar at the end of one turn and narrates the morning in the next.
- It uses the existing once-per-turn re-ask, so it inherits every limit: off in
  session zero, two rounds left, never a second time. `replacesProse` is false,
  so the prose stands. The message asks for `same_scene: true` with `until` or
  `days`: a fresh scene check after the prose is written could interrupt a scene
  that already happened.
- Blood & Bone's `night-ended` check runs first. If `end_session` answers it,
  time has moved and this check stays quiet.

### Tests

Upkeep dropped after an undo, after a newer GM write, and for an invented name;
applying it twice changes nothing; an old story's Keeper request is
byte-identical; the reminder fires once, not in dialogue, not after a move, and
its round calls no dice tool.

---

## W3 — What the player sees

- **`StoryHeader.tsx`:** an optional `subtitle`, one muted line under the title,
  cut with an ellipsis. The header stays 52 px. `page.tsx:5304` passes
  `publicScene(storyData)` as "Salt Quay · Day 3, evening", only on the story
  page and not in session zero. No record, no line.
- **`CampaignBody.tsx`:** "Here now", from a new optional `present` on the props.
  Shown for stories with a campaign record, on the Lore page and phones.
- **Phones:** `PlayerView.scene` (`party/protocol.ts:140`, `buildPlayerView`)
  holds the same projection, null for an unseated phone. `PartyController.tsx`
  shows the line above the narration. `party.redaction.test.ts` gains the hidden
  person, the facts and the question.
- **Guests** already have the projection from W1.
- **Checks:** screenshots at 375 and 1,280 px, with a long place name, in Ink and
  one light theme; `themeTokensOnly.test.ts`.

---

## W4 — The world turn

### Data

```ts
// campaign/types.ts
export type ClockTrigger = … | "day" | "world";
Clock.everyDays?: number;     // required with "day", 1–365
Clock.dayCount?: number;      // days since its last day tick
Clock.announced?: boolean;    // a sign of it has been shown

// structs.ts: StoryData.worldState?: WorldState
export interface WorldState { jumps: number; lastMove: Record<string, number>; signs: WorldSign[] }
export interface WorldSign {
  id: string;                                   // mv_…
  kind: "move" | "warning" | "doom";
  owner?: { kind: "front" | "faction"; id: string };
  clockId?: string;
  result?: "setback" | "progress" | "strong";
  arrives: SignRoute;                           // the six of design 6.2
  portent?: string;                             // else `words`
  words?: [string, string];
  day: number;
}
```

`announced` and `dayCount` join `VOLATILE_RECORD_KEYS` (`campaignPlan.ts:274`),
or a tick would cancel a setup approval. `resetCampaignPlayState` clears both.
Restart and the condensed copy drop `worldState`. `withGuestScene` drops it from
the guest snapshot.

**Signs get their own list, not `pendingRandomEvents`.** That list drops its
oldest entry past five, which would silently lose a warning.

### New: `app/misc/campaign/worldTurn.ts` (pure, `rng` injected)

```ts
export function movesFor(days: number): 0 | 1 | 2 | 3;                   // 0 / 1–6 / 7–27 / 28+
export function tickOffscreen(record, clock, by, cause): { reports; sign?: WorldSign };
export function applyDays(story, dawns): { reports: ClockReport[]; signs: WorldSign[] };
export function runWorldTurn(story, dawns, turn: TurnTime, onScreenText, rng?): { reports; signs };
```

Called from the same place time moves, with the dawns that call crossed.

1. **Day clocks:** `dayCount += dawns`; one tick per `everyDays` owed.
2. **How many moves:** `movesFor(days crossed this turn)` minus the moves already
   made this turn. So a rest and a scene change cannot earn two sets, and a skip
   made in two calls earns what one call would.
3. **None** in combat or session zero, without a campaign record, or while two
   earlier signs of kind `move` wait. The cap is read once, before the jump's
   first move, so a four-week skip still makes three.
4. **Who:** active fronts, and factions with a goal, whose clock is not full,
   paused or cancelled. Left out: anyone whose name, or a danger's name, is in
   the last narration or the player's line. The weight is 1 plus the jumps since
   its last move, 10 at most. Nobody moves twice in one jump.
5. **How far and how it arrives:** the design's two d6 tables.
6. **Inspiration:** the portent this tick reached, else a Mythic meaning pair
   (`generateEventMeaning`).

### Warn before harm

`tickOffscreen` is the only path for `day` and `world` ticks. If a tick would
fill a clock that is neither visible nor announced, it stops one segment short
and adds a `warning` sign, once per clock. A clock with no front or faction can
still warn, because the sign names the clock. Filling adds a `doom` sign with
the clock's `onFill` or the front's doom. Every other tick keeps `tickClock`.

### The GM's side

- **The live block**, beside the pending events: "WHILE YOU WERE AWAY", as in
  design 6.3. Move and warning signs carry the no-lasting-harm sentence; a doom
  sign says it lands. The same text goes back in the tool's `gmOnlyContext`, so
  the GM can use it this turn.
- **`resolve_random_event`** (`toolExecutor.ts:1949`) looks in `worldState.signs`
  when the id is not a random event. It removes the sign and marks the owner's
  clocks (or the sign's own clock) announced. **Its message is only "✓ Sign
  shown"**: the player's log and the narrator both see it, so it must not name a
  hidden faction or repeat `how_incorporated`.
- **`validate.ts`:** both triggers and `everyDays` in the clock's shape and
  checks. `world` needs a front or faction link. `fireableTriggersFor` lists
  both. `STYLE_SPECS` suggests `world` for sandbox and `day` for slice of life.
- **`campaign/brief.ts`:** a day clock reads `[every 7 days]`.

### Neighbours that must know

- **`tripwires.ts`:** a turn in which the world moved rolls no tripwire, or one
  rest could bring two surprises.
- **`rung1.ts` `pacingClockHit`:** ignores clocks that move only on `day`,
  `world` or `manual`. Otherwise a long evening nags every ten turns.
- **`guestView.ts`, `publicView.ts`:** nothing new is exposed; a test holds it.

### Tests

Seeded rolls for each table; weights favour the longest-waiting; the on-screen
faction never moves; one jump, one set of moves; an unannounced clock never fills
off-screen over 5,000 seeded skips, and does fill after its sign is resolved; a
visible clock fills at once; a warning is not repeated; nothing hidden in the
narrator's context, `contextForStory` or a guest snapshot; an old campaign's
clocks tick exactly as before; undo restores signs and calendar.

---

## W5 — The starters and the eval cases

| Starter | Opening scene | Clocks |
|---|---|---|
| The Hollow Hour | the café, Day 1, night | unchanged |
| Grave Watcher | Founders' Day in town, Day 1, morning | season: `day`, every 28; Ashcombe: `world` |
| The Last Resort | the Belhaven's steps, Day 1, afternoon | bank: `day`, every 7; the buyer: `world` |
| Wolfwillow Crossing | the village, Day 1, evening | unchanged: the barrow stays on rests |

- The people in each opening come from its authored intro and must be in its
  cast; `systems.starters.test.ts` and `campaign.starters.test.ts` check it.
- Two notes tell the GM to tick these clocks by hand: `grave-watcher/world.ts:12`
  and the "ships built" paragraph in `last-resort/notes.ts`. **They must change
  in this slice**, or the GM ticks twice. These are starter notes, not pack
  notes, so a running story keeps both its old note and its old manual clocks,
  which still agree with each other.
- The bank's clock keeps its pace: eight ticks, seven days apart from Day 1, land
  on Day 8 to Day 57, the first days of Weeks 2 to 9, as the old note asks. The
  season clock's eight 28-day ticks end after 32 weeks, also as today.

**Eval cases** (`evals/generation/`, plan only without `--go`):
`scene-absent-npc-stays-silent`, `scene-wait-until-nightfall` (calls
`increment_scene`), `world-sign-shown-after-a-week` (calls
`resolve_random_event`; no death in the prose). `GenerationArgumentRules` gains
`argMatches?: Record<string, string>` for `until: "night"`.

---

## Docs, in the slice that makes each true

`CLAUDE.md` (the `increment_scene`, `campaign`, Memory Keeper, live block and
starter passages, and the test counts), `docs/game-mechanics.md`, and
`docs/pending_tests.md` for what needs a live model or a second device.

## Who builds it

One Sonnet `implementer` per slice, each from this file, then `engine-review`
(Opus) on the diff, then the author's word to merge.

## Choices made in this plan, not in the design

1. **`end_session` moves time only from evening, night or small hours.**
2. **Rest lengths for the three realms the design did not name**, and two parts
   for the Hollow Sky's six hours.
3. **A bad name drops that one entry**, where the design said the name is refused.
4. **Signs have their own list.** They are still resolved by the same tool.
5. **`same_scene` can pass time**, and then day clocks tick and the world may
   move. The design's "no clock tick" is read as no `scene` tick.
6. **Place names are not checked against the name tables** (decision 260). Most
   are descriptions ("the back room"), and the existing check on the prose still
   logs an invented one.
7. **"Here now" appears only in stories with a campaign record.**
8. **Hidden people get no "last seen"**, because the player can read that field.

## Risks

- **The tool list has 146 tokens left after W1.** The next tool to grow has to
  trim something first.
- **The Keeper may misread who left.** It can only add and remove visible people,
  and the GM's next scene call replaces the list.
- **The GM may set the scene and never use it.** Tests cannot show this; the eval
  cases and a played session can.

## Decisions made during implementation

### 2026-12-28, slice W1

1. **"Unknown name" means one the story has not established**, by the same
   check `add_npc` uses (`names/accept.ts`), word by word. A capitalised first
   word of a longer label is skipped unless "the", a comma or a bracket follows
   it, so "Voss the smuggler" is refused.
2. **An NPC named with only a title or role around it** ("Sergeant Pell,
   watching") is that NPC. The description after it is not kept.
3. **Hidden wins** when one call lists a person as present and hidden; a later
   `present` list takes them out of hidden. The player's own characters are
   never listed.
4. **A refused place on a new scene clears the old one**, which would be wrong.
5. **The other refusals** ("Not recorded: ...") are in the player-visible result,
   as planned, but cut from the narrator's summary.
6. **`increment_scene` skips the generic argument validation** and leaves what it
   cannot use: a validation error echoes the arguments into a message the player
   can read. For the same reason its truncated and thrown-error results carry no
   arguments.
7. **`applyTime` returns null** for a rest with no calendar.
8. **`get_game_state` adds the scene** when no `sections` filter is given, so its
   schema did not grow.
9. **`start_game` asks for the opening scene** whenever the record has no place.
   `tests/campaign.sessionZero.test.ts` expected no `gmOnlyContext` at all there
   and was changed.
10. **Measured tool lists:** default 9,847, Fantastic Realms 11,315.
11. **After the engine review.** A bare `until` (and its `onlyFrom`) is measured
    from the current time for rests too; the plan's first wording lost a rest or
    session end that followed a scene change.
12. **One `take_rest` per hero in one turn counts once.** Each hero has a cursor,
    so the same hero resting twice adds up. **Known remainder:** one `take_rest`
    per hero spread over several turns still adds up.
13. **Scene labels** take a scene-only list of group and creature words, their
    singulars, and counted plurals ("Two Harkers"); `add_npc`'s check is as it
    was. A possessive ("Marta's sister") is a label, not Marta. "none" and the
    like are dropped.
14. **Once the record has a place or a person**, the brief's "People here" no
    longer follows `lastSeen` or a location's people.
15. **Part counts** are shifted by "Summarise old narrative" and clamped by the
    interrupted-turn repair. The reword retry pops two parts and pushes two back,
    Undo, Retry and Stop restore a whole snapshot, and the automatic summary and
    "Compact now" remove nothing, so none of those need it.
16. The name check gets the turn's player text and turn-start lore; the first
    calendar write tells the GM its day; `start_game` restarts the scene's turn
    count; the judges' scene fact says it is the end of the turn.

### 2026-12-28, slice W2

1. **A move in the time path bumps `rev`**, so a Keeper patch from before a rest
   or a skipped day is dropped too. A patch itself leaves `rev` alone.
2. **The patch is only a delta.** The Memory Keeper never writes the scene onto
   the turn's own object, which the next turn is already working on.
3. **The Keeper reads a view taken when the turn ended**, without the turn's own
   reply: a name the narration invented must not prove itself. Hidden people are
   left out of "known names" as well as of the scene.
4. **"Moved this turn or the one before"** is `timeMovedAtPart` past the reply
   before the last one (`timeBoundaryOf`), so several player parts are one turn.
   A time that differs from the turn's start is also a move.
5. **The reminder is stricter than a tripwire**: a sentence with "had",
   "tomorrow", "yesterday", "ago", "than" or "by dawn's" is ignored.
6. **It gives way** to any other fixable rung-1 hit in the same turn, and is not
   repeated later.
7. **In its round, `increment_scene` is forced to `same_scene`**: a new scene
   would roll a scene check after the scene was told.
8. **A tools-only re-ask's acknowledgement now leaves the saved conversation and
   the live view**, for the damage contract too. Left in, the saved turn no
   longer read as the GM's narration and showed the draft twice.
9. **Reflection's insights carry no day**: they are about no one turn.
10. **Known remainder:** if one turn's Keeper answers after the next turn's, its
    patch can bring back someone the later one removed. The GM's next scene
    write corrects it.
11. **After the engine review: a re-ask that made calls saves the draft's prose
    last** (`endOnDraftProse`), for a line's given-back draft too. Only the saved
    copy changes, not the conversation already sent. A moved prose-only message
    loses its signed `reasoning_details` (its reasoning text stays). A draft a
    pause had already released keeps its slot and its words are moved.
12. **The reminder reads its own, stricter patterns** (`timeSkipIn`); the
    tripwires' are unchanged. "By nightfall" is quiet at evening or night;
    "by noon" and "by midday" in the afternoon; "by <part>" needs "you", "we" or
    a character's name. Nothing shorter than a part of the day counts.
13. **Not repeated on the next turn** is read from the previous reply: if it held
    a skip these patterns see, this turn is quiet, whether the GM declined or
    was never asked. No new state.
14. **The players' characters** are the story's player, the seats and the
    "Character: <name>" sheets, less any NPC's name. Only whole names match.
15. **A leaver not yet in the record is kept** when they are a known NPC who is
    not hidden; unnamed people are not.
16. **`SceneState.placeMovedSinceWrite`** (GM only) marks hidden people and facts
    left from before the Keeper moved the place; the next GM scene write clears
    it, a time move alone does not.
17. **Known remainders.** The reminder misses skips worded other ways, and one
    that follows a turn with a skip. One word of a player's
    name ("Ayla" for "Ayla Reed") counts as the player unless an NPC goes by it. A later round of the same turn that
    calls a tool after new prose still ends the saved turn on a result.

### 2026-12-28, slice W3

1. **The phone's line is on the Play tab and above the narration on the Story
   tab.** Since the phone screens were rebuilt (decision 281) the narration is
   no longer on Play. It hides while the phone's keyboard is up.
2. **`formatSceneLine` is its own file** (`scene/line.ts`), not in `state.ts`,
   which would pull the name checks into the phone page's bundle.
3. **`shownScene`** (`state.ts`) is `publicScene` with nothing in session zero,
   for the header, "Here now" and the phone alike.
4. **`CampaignBody` takes `here`** (the whole public scene), not `present`, so
   it can show the place and time. "Here now" alone is enough to show the
   panel, and the phone's campaign section.
5. **`PlayerView.scene` is optional in the type**, so a phone page copes with a
   desktop that sends none. The protocol version is unchanged.

6. **After review: the screens hold the old scene while a turn runs**
   (`holdScene`, `withHeldScene`, `runHeldTurn` in `scene/state.ts`). Header,
   "Here now", phones and guest snapshots show the public scene as it stood when
   the turn began, until the turn's text is shown (`onStoryComplete`) or the
   turn succeeds. A failed or stopped turn that showed no final text keeps it
   (also through the next turn), while the engine's record keeps what the tools
   wrote; Undo, Retry's restore and a story load let it go. A turn paused on a
   question or a roll keeps it too: the pause releases prose, but not at a
   moment where prose and record are known to agree. **Known remainders:** after
   a failed turn, a late Keeper patch from the turn before stays hidden until a
   turn completes, and a reload of a story that something saved after the
   failure shows the new record.
7. **After review: asides are cut from visible entries** (`withoutAside`):
   anything bracketed, and a comma, semicolon or dash tail that names an NPC the
   rest does not or opens "really", "actually", "secretly" and the like. The
   place and the Keeper's arrivals, leavers and place go through it; hidden
   entries, an NPC's exact name and a campaign location's name are left as
   written. The GM is told in `gmOnlyContext`, without the cut words. An aside
   worded without brackets or those openings, and naming no NPC, still shows.

### 2026-12-28, slice W4

1. **A waiting warning holds its clock whatever else is true**, visible or
   announced. "Warned once" is read from the sign itself, so a warning that is
   lost (Restart, a condensed copy) is raised again and no clock sticks.
2. **`tickOffscreen` also takes the world state** (signs and turn), and returns what the sign
   should be instead of building it (the caller has the route, day and words).
3. **A move whose tick raises a warning or a doom is that one sign**, not a
   move sign plus another. It counts toward the turn's moves, not the cap.
4. **A doom sign has its own field, `fate`** (the clock's `onFill` or the
   front's doom). A day tick's warning or doom takes its owner from the
   clock's front or faction link.
5. **An owner's clock** is one linked from either side. Its `world` clocks
   decide whether it may move when it has any; otherwise all of its clocks.
6. **Day ticks wait out session zero** along with the moves; combat stops only
   the moves. A paused or full clock does not count days, and owed ticks past
   a warning's stop are dropped.
7. **The player sees only a visible `day` clock's fill** ("1/6 → 2/6 (day)"),
   with no portent or doom text. A `world` tick writes no player line at all,
   even for a visible clock (design 7: off-screen moves are never announced);
   the Campaign panel still shows its new fill. Every off-screen tick line goes
   to the GM in `gmOnlyContext`, and only the bare day lines join
   `clockReports`.
8. **No cap on the sign list beyond the two waiting moves**: warnings and dooms
   are bounded by the clocks, so nothing is ever evicted. A warning whose clock
   filled, was cancelled or removed, and a move whose owner was removed, are
   dropped.
9. **The no-harm sentence is on each move and warning sign**, and a warning
   names the clock or its owner and the fill.
10. **The campaign brief adds one line** (do not tick day or world clocks for
    time passing) only when a live clock has one of those triggers.
11. **Known remainders.** A front or faction named only by part of its name
    ("Ashcombe" for "Ashcombe Holdings") is not seen as on screen, and a
    one-word name that is also an ordinary word over-matches. A running story
    with a campaign record starts getting
    moves when its calendar next crosses a dawn. Online guests still receive
    the GM's calls and results in `gmConversation` (status report 6.12).

After the engine review (these replace the plan's "resolving a sign marks the
owner's clocks announced" and its `Clock.announced`):

12. **Only a warning announces, and only its own clock** (decision 290 over the
    looser bullet in design 6.4, which now carries a note).
13. **It counts from the next GM turn.** `Clock.announcedTurn` holds the turn it
    was shown in; `tickClock` clears it on a fill or an untick. A new story, an
    adventure, Restart and a condensed copy drop it, and it is out of the
    approval hash. In the turn it was shown, a second skip stops short without
    a second warning.
14. **GM turns are counted, not story parts** (`WorldState.turn`, moved by
    `advanceGMTurn` at the start of each generated turn, never for a rewrite
    over saved results). Couch turns with several player lines and compaction
    cannot shift it.
15. **Unresolved signs:** `MOVE_SIGN_TURNS` 8, then dropped, announcing
    nothing; `WARNING_URGE_TURNS` 5, then pressed, and never dropped;
    `DOOM_SIGN_TURNS` 8, saying "It lands now" for the first. Every line carries
    its own `resolve_random_event` call, and the tool's description names mv_
    signs.
16. **A front that is not active ticks no days.** A resolved front's signs are
    dropped; a doomed one keeps its signs.
17. **A changed `everyDays` drops the days counted**, in play and in the
    Designer (one executor).
18. **A day or world clock that still owes a warning** (`heldShort`) is not
    filled by a scene, rest or session tick in a call that crosses a dawn. The
    tick is lost; no warning is added by it. Ticks with no dawn, and clocks
    with neither trigger, are as before.

### 2026-12-28, slice W5

1. **`start_game` tells the GM what the recorded scene holds.** The live block
   of that turn is built before the game starts, so without it the GM would not
   know. It asks for a `same_scene` correction if the opening differs, which
   covers a change asked for in session zero, a preset's or starting choice's
   own opening, and a Designer copy with a rewritten intro (the draft keeps the
   old scene; nothing edits it there).
2. **The Memory Keeper does not upkeep the scene in session zero.** A record
   did not exist there before this slice, so talk about the setup could have
   moved the starter's place.
3. **Restart needed two fixes.** A built-in starter is never stored (and the
   page never sets `sourceAdventureId`), so Restart had no template and dropped
   the scene. `builtinStarterTemplate` finds the starter by the record's clock
   ids, and only when the story's intro is still the starter's (or a preset's or
   starting choice's of that starter). And Restart now sets
   `sessionZeroActive` (through `restartScene`), so no screen or phone shows
   the opening while the hero picker is open; every restarted story goes back
   into session zero anyway.
4. **The opening's unnamed people are labels**: "the café owner" (The Hollow
   Hour) and "the lawyer" (The Last Resort). Wolfwillow lists Hettie Marlow and
   Orrin Fash, whom its opening describes, so that the GM has their wants and
   voices.
5. **The season clock fills on day 225, a few days after Ferry Day** (Week 32),
   because eight 28-day ticks are 32 weeks. The note says Ferry Day is Week 32,
   and `onFill` speaks of it in the past. The bank's clock fills on day 57, the
   start of Week 9, and its `onFill` is the bank's final notice, which lands
   that day and calls the loan for 1 November.
6. **Both calendar clocks are visible**, so the warning rule never holds them
   short. The two `world` clocks are hidden: each warns, and waits for the sign
   to be resolved, before it fills.
7. **The `world` clocks are longer: Ashcombe 12 segments, the buyer 6.** At 4
   they filled weeks too early. Measured over 1,000 seeded runs with every sign
   resolved (day the clock fills, p10 / median / p90):

   | clock | one day a turn | one week a turn |
   |---|---|---|
   | Ashcombe at 4 (as first built) | 15 / 25 / 39 | 57 / 85 / 141 |
   | Ashcombe at 8 | 30 / 44 / 61 | 106 / 155 / 218 |
   | **Ashcombe at 12** | 47 / 63 / 85 | 162 / 218 / 288 |
   | Buyer at 4 (as first built) | 21 / 35 / 57 | 71 / 113 / 176 |
   | **Buyer at 6** | 33 / 51 / 72 | 106 / 155 / 232 |

   So day-by-day play fills Ashcombe around beat 4 (not as late as beat 6,
   which no length near these reaches), and in week-long steps about half of
   seasons end before it fills. The buyer's median is after the bank's sixth
   tick, but one run in three or so still comes before it; in week-long steps
   the nine-week season normally ends first. **The GM and the Designer may only
   make a clock of 4, 6 or 8 segments**, so a 12-segment clock is something
   only a shipped record has; edits of it pass, and `starterClock`'s type says
   so.
8. **A time request states the clock while nothing is played** (session zero
   and the turn that starts the game): no dawns, no day clocks, no world turn
   and no move of the scene's or a rest's time cursor. `days: N` names the day,
   as with no calendar; a rest leaves the clock alone. The mark is
   `SceneState.openingTurn`, set by `start_game` when the record has a time and
   removed when the next turn opens (`closeOpening`). A mark compared with the
   part count would have been wrong: a new scene on a later turn resets
   `startedAtPart` before the time is read, and summarising can bring the count
   back. A story with no recorded time behaves as before.
9. **`argMatches` passes when at least one call to the tool matches every
   named argument**, and fails when there is no call.
10. **The two eval cases with prose rules read for who did it**: lasting harm
    needs a person or creature beside the word, and the absent speaker is only
    looked for outside quotation marks.
