# Faster setup for two players: implementation plan

Builds [`session-zero-fast-design.md`](session-zero-fast-design.md) (decisions
284, 285). Read the design first; this file says how. Slices 1 and 2 land in
one pull request. Slice 4 (phones) waits for
`claude/party-mode-pc-improvements-10ebe4`.

## Hard rules

- Every new saved field is optional. A story without them behaves as today
  except for the full-mode rules below.
- Nothing per-turn goes in the system prompt, the stable block or the tool
  list. The tool list stays byte-identical in every mode
  (`sessionZeroBlock.steps.test.ts`) and inside `toolBudget.test.ts`
  (a Fantastic Realms story has about 50 tokens to spare).
- Quick mode keeps its three required steps (`setting`, `tone`, `tone_safety`).
- Lines and veils (`tone_safety`) can never be delegated.
- No built-in note text changes. No party protocol, host or runtime changes.
- No `any`, no `Math.random()`/`Date.now()` in render, `ys-*` colours only.

## Slice 1: the engine

### Forms (`setupSteps.ts`, `systems/types.ts`, both systems)

- `CreationStep.form?: number`, read through `stepForm(step)` (default 1).
  `BuiltinSystem.stepForms?: Partial<Record<string, number>>`, applied over
  the shared steps by `getCreationSteps`, where `stepHints` is applied.

| Steps | Form |
|---|---|
| cohort, setting, tone | 1 |
| style, tone_safety, campaign | 2; all 1 when `campaign.origin === "starter"`, `campaign_review` too |
| name_look, abilities | 1 |
| history, drives | 2 |
| Blood & Bone | kind, path 1; archetype, power, stats, burden, gear 2; vow, connections 3; `stepForms` drives 1, history 3 |
| Fantastic Realms | concept and the realm-tie step 1; feats 2; `stepForms` drives 1 |

- `currentSetupForm(story, players?): SetupForm | null`, with
  `interface SetupForm { key: string; items: MissingCreationStep[] }`. From
  the required missing steps: missing table steps first, lowest form number.
  Then player steps: the lowest form number missing for anyone; people without
  a pre-made sheet are paired in order ((0,1), (2,3)…) and the first pair with
  a step missing in that form is asked. `key` is `table:<n>` or
  `player:<n>:<ids>`. In quick mode it is all missing steps, key `quick`.
- `CreationProgress.form: SetupForm | null`, so callers holding a progress
  have it.

### State (`structs.ts`)

`SetupState` gains:

- `finish?: true`
- `refusedForm?: string`, the form key already refused once
- `answers?: SetupAnswer[]`, `{ step: string; playerId?: string; player?: string; text: string; delegated?: true }`,
  one per (step, player); recording it again replaces it.

`isStepRequired` with `finish`: only `tone_safety`, in either mode.

`setupSteps.ts` exports `KeptSetup = Pick<SetupState, "covered" | "answers" |
"conceptDone" | "questionsAsked" | "finish" | "mode" | "premadeFor">`,
`pickKeptSetup(story)`, and `applyKeptSetup(story, kept)`, which merges those
fields into `story.setup` only while `sessionZeroActive` is true. It never
carries `approval`, `referenceTitles` or `refusedForm`.

### Asking and recording (`gmTools.ts`, `gmExecutor.ts`)

- `ask_question` schema: `maxItems: 12`; the description says up to 3
  questions, up to 12 for a setup form. `executeAskQuestion` refuses more than
  3 outside session zero and more than 12 inside, asking nothing.
- `AskQuestionAnswerItem.delegated?: boolean`; `AskQuestionAnswer.finish?: true`;
  `AskQuestionItem.no_delegate?: boolean` (set by the engine on `tone_safety`
  items, never in the schema); `AskQuestionRequest.setup?: true` in session zero.
- `prepareSetupQuestions`, full mode without `finish`: a call that carries at
  least one known tag is checked against `currentSetupForm`. If it leaves out
  any (step, player) of the form, or carries a player step outside the form,
  it is refused with the exact list, and the form's key is stored in
  `setup.refusedForm` on the working copy. If that key is already stored, the
  call goes through. The function stays pure; it returns `refusedForm` and the
  executor stores it. The intro rule is unchanged and is reported in the same
  refusal, so one repair fixes both. A form refusal must never repeat; an
  intro refusal can, as today.
- A delegated answer on a non-`no_delegate` item is an answer: `skipped`
  false, `answer` "You decide", and the GM reads
  `→ you decide: choose something that fits, and mark it "(chosen for you)" on the sheet`.
  Delegated on a `no_delegate` item counts as skipped.
- `recordCreationSteps` groups by (tag, target player) instead of by tag. It
  no longer refuses several player steps in one call: a player's answer is
  never thrown away, and the refusal above is what keeps forms in order. It
  writes `answers`. Its tail names the next form's steps.
- `answer.finish` sets `setup.finish` before recording, and the result ends
  with "The player asked you to finish the setup".
- `GMInteractionHandlers.onSetupAnswered?: (kept: KeptSetup) => void`, called
  in the `ask_question` case right after the working copy is updated, before
  any later tool runs. Not called when the turn was aborted.
- `confirm_setup` and `start_game` need no change beyond
  `getCreationProgress`; check their messages read right with `finish`.

### Words (`ai_staged.ts`, `campaignPlan.ts`)

- `creationNextStep`: `NEXT FORM TO ASK, in one ask_question call:` then one
  line per item: tag, player, hint. A hint shared by two players is written
  once.
- `creationRules` and `setupModeLines` (full): one call holds the whole form;
  every item has `setup_step`, and `target_player_name` with several players;
  a step may have several questions; 12 at most. Drop "asked alone", "one at a
  time" and "one question per step" everywhere, including `setupNextStep`.
- `ANSWERS SO FAR` in `buildSessionZeroBlock`: `setup.answers`, one line each,
  in every mode while session zero runs. Without it a form's answers are
  stubbed out of later turns' history.
- When anything was delegated, or `finish` is set: the GM makes those choices,
  marks each "(chosen for you)" on the sheet, and does not ask about them.
  With `finish` the mode lines are replaced: ask only what is still missing,
  then write the sheets, the campaign (or keep the shipped one), then
  `confirm_setup`.
- `setupGateMessage`'s interview case names the whole form.

### Effort, rounds and timing (`reasoningTiers.ts`, `generation.ts`)

- `atMostEffort(effort, cap)` beside `atLeastEffort`.
- At the start of each round, on a session-zero turn whose game has not
  started, cap the round's effort at `SETUP_LIGHT_EFFORT` ("low") when
  `next` is `interview` or `concept`, or `next` is `confirm` and this turn
  already wrote the sheet or the campaign and the card was not handed back.
  (A turn that opens on `confirm` may be about changes to the sheet, so it
  keeps full effort.) Never for an `agy` model. Once the setup gate rejects a
  round, no later round of the turn is light.
- A round of a session-zero turn that made progress before the game started
  adds one to `MAX_GM_ROUNDS`, up to `max(SETUP_ROUND_CEILING = 40, the
  player's own limit)`. Per round, not from the sticky
  `setupProgressThisTurn`. Refused calls, reads and dismissed cards add nothing.
- Log `Setup round timing` with the round, effort, AI milliseconds and
  milliseconds spent waiting on the player.
- `GenerationCallbacks.onSetupAnswered`, passed to the executor.

## Slice 2: saved answers

- `InterruptedTurn.setup?: KeptSetup`. `recordTurnSetup(storyId, turnId, kept)`
  updates the record only if it belongs to `turnId`.
- `repairInterruptedStory` applies it after cutting the parts back.
- `page.tsx`: `generateTrackedTurn` wraps `onSetupAnswered`: it stores the
  value in a ref and calls `recordTurnSetup`. The ref is cleared when a turn
  starts. `handleStop` applies the ref after restoring the snapshot and before
  saving. `handleRetry`'s full reroll keeps the current story's answers across
  the snapshot restore, so Retry goes on at the next form. `handleUndo` is
  unchanged, so Undo removes them.

## Slice 3: the PC's form and buttons

- New `app/components/SetupFormModal.tsx`, shown for a request with
  `setup: true`; `AskQuestionModal` handles every other request. Pure helpers
  in `app/misc/setupForm.ts` with tests: grouping questions into tabs
  (untargeted first, then one per player), draft to answer, "decide the rest"
  for one tab, finish, and what is still open.
- One scrolling form per tab, player colours on the tabs, "n of m answered" at
  the top. Each question: intro, options (single or multi), own words with
  `STTButton`, "You decide" unless `no_delegate`. There is no Skip.
- "Decide the rest for me" fills the open tab. Continue is enabled when every
  question on every tab is answered. "Finish it for me" delegates everything
  open and sends `finish: true`; if a `no_delegate` question is open it goes
  to that question and says it needs their own answer.
- Closing (X, backdrop, Android back) minimises to a bar "Setup form: open",
  keeping the draft, so Stop and the feed stay reachable. `useBackHandler`.
- Setup questions always open on the PC until slice 4: `requestPlayerAnswer`
  does not offer a `setup` request to the phones. (The phone protocol takes 3
  answers, so a form would be cut.)
- `SetupStrip`: "Finish it for me" while a creation step is missing or a sheet
  or campaign is missing, and `finish` is not set. It sets `setup.finish` and
  sends "Finish the setup for me." through `handleCustomInput`, the way
  `handleChooseSetupStyle` sets the mode. Not for online guests.
- `tests/themeTokensOnly.test.ts` lists the new files.

## Slice 4: phones (built 2026-12-28, see the decisions below)

Design §3.2: split a form by player in `PartyRuntime.offerQuestion`, answers
limit 12, "Answer here" and "Decide for them", and the redaction test.

## What breaks

`gmTools.setupStep`, `setupSteps`, `sessionZeroBlock.steps`, `gmPrompt.slice3`,
`generation.setupDetail` and `generation.setupGate` assert one player step per
call. Update an assertion only where this plan changes the rule; keep the rest.

## Tests to add

Form sequences: solo, two and three players, both systems, starter and own
campaign, one pre-made player; Blood & Bone starter for two is 4 forms and
Wolfwillow for two is 3. Refusal once, then through. Mixed typed and delegated.
Delegated lines and veils not recorded. Finish from every point. 3 and 12
question limits. Light and full effort per round, including after a gate
rejection. The ceiling of 40, and that no-progress rounds still stop at the
player's limit. `onSetupAnswered` fires before a later tool, and not on abort.
Repair, Stop, Retry and Undo. An old save mid-setup continues.

## Checks

Suite and `tsc` after each slice; eslint on touched files; `engine-review`
after slices 1 and 2; the standalone build and the browser preview after
slice 3. A real two-player setup, before and after, waits for the author's go.

## Decisions made during implementation

**2026-12-27, slices 1 and 2**

- `SetupAnswer.text` of a step asked with several questions is
  `question → answer; …`; a one-question step is the answer alone. Recording a
  (step, player) again replaces it, as planned, so a step split over two calls
  keeps only the later call's text.
- What was answered is kept in `answers` even when the step is not covered
  (part of it skipped). A player step with no usable target in a couch game is
  kept without a player.
- `setup.finish` leaves `tone_safety` required even when no mode was chosen.
- A round "made progress" when it holds an answered `ask_question` or changed
  the sheet, plan or campaign hash. A `confirm_setup` sent back or closed adds
  nothing.
- `onSetupAnswered` also fires when a call only set `finish`.
- The block's step list marks every step of the next form with `→`, and the
  gate's message carries that form's hints.
- `ask_question`'s schema (`maxItems: 12`) already refuses 13 before the
  executor does; the executor's own check is what holds play to 3.
- The page keeps the turn's answered setup with its story id, so Stop cannot
  apply one story's answers to another.
- `evals/generation/setup-full-one-player-step-per-call.json` was revised to
  ask for the next form (name and look). Its file name is unchanged.
- **Merge order:** until slice 3's guard ("a `setup` request is not offered to
  phones") or slice 4 lands, a party-mode form of more than 3 questions sent to
  a phone cannot be answered there (`protocol.ts` takes 3 answers).

**2026-12-27, slice 3**

- Continue is enabled once the open tab is answered (not every tab, as the
  slice text says): it goes to the next unfinished tab, and submits when all
  are done.
- A question's own words replace its ticked option on a single choice and are
  sent with the picks on a multi select. Any text counts as an answer, so the
  one-tap "None" (custom text "None") works on a question without own words.
- The minimised bar sits under the header at the top of the screen, away from
  the composer and Stop. The story's shortcuts stay suspended while it shows,
  because the turn is still paused.
- Online host: the finish is written to the story at once, like the mode, and
  left out of the batched turn's undo snapshot, so Undo removes it. The mode
  itself stays in that snapshot, as before.
- The interrupted-turn banner's Retry sends the finish flag again when the
  lost line was "Finish the setup for me.".

**2026-12-27, review fixes (engine review and the browser run)**

These replace what the slices above say on the same points.

- `SetupAnswer` holds `items: { question, answer }[]`, not `text`. The same
  question asked again replaces its answer; another question is added. A step
  split over two calls (lines first, veils later) therefore loses nothing.
- `confirm` rounds keep the full effort. A campaign counts as ready from its
  first part, so the GM may still be building it. Only `interview` and
  `concept` are light.
- The result's "Next:" line carries the next form's hints, because the
  prompt's block is built once per turn.
- `saveSetupAnswers` (`localStoryManager.ts`) writes each answered form into
  the saved story at once, in one transaction, changing only `setup`. Before
  it, a crash, a failed Retry and a second reload lost every answer: the
  turn's record goes when the turn ends, and a failed turn is not saved.
- "Decide the rest for me" scrolls to the lines-and-veils question it leaves
  open.

**2026-12-28, slice 4**

- The split and the merge live in `PartyRuntime`, with the pure parts in
  `app/misc/party/setupSplit.ts`. `offerQuestion` returns one id for the whole
  form; the PC's share goes through `answerSetupForm`, so the split survives a
  closed table.
- The PC shows who is done inside the setup form (`SetupFormModal`), which
  stays open (or minimised) even when every question is on a phone. "Answer
  here" and "Decide for them" show there once a phone drops; the table strip
  keeps its own "Answer here" for any waiting phone.
- With one character in the story, its untargeted player steps go to its
  phone, since the GM need not name a lone player.
- "Decide for them" and "Finish it for me" never delegate a `no_delegate`
  question: an open one moves to the PC.
- A phone's setup form is refused while incomplete (a toast, the form stays).
- The protocol version stays 1: the phone page is served by the same build.
- A phone's answered part is saved with the story only when the whole form is
  in, because `onSetupAnswered` fires per `ask_question` call. A Stop or a
  crash before then asks the form again.
