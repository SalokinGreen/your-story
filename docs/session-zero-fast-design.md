# Faster setup for two players: design

Status: **approved 2026-12-27** (decisions 285, 286). Built from
[`session-zero-fast-implementation-plan.md`](session-zero-fast-implementation-plan.md).
It changes how step-by-step setup is asked (decision 148,
[`session-zero-detail-design.md`](session-zero-detail-design.md)), not what it
covers. 

## 1. The problem

The author, playing with their girlfriend: "The start is so slow and painful."

Step by step asks every personal step in its own AI call, one player at a
time. While one player answers, the other waits; then both wait for the AI.

| Adventure, two players | Setup steps | Question rounds today, at least | Question rounds after |
|---|---|---|---|
| Blood & Bone starters | 30 | 26 | 4 |
| Wolfwillow Crossing | 18 | 14 | 3 |

A round is one AI call and one wait. "Today" is one call per personal step
(24 and 12) plus two for the six shared steps, at three questions a call.
These come from the step lists in the code. No real setup has been timed.

Three things make it worse:

- Every setup call runs at the Advanced slot's effort, "high" by default.
- A turn ends after 10 rounds, so setup stops and waits for "go on".
- A skipped step is asked again, and the style can't be changed once chosen.

## 2. What the players see

1. **One shared form.** Setting, tone, lines and veils, style, why you are
   together, and a review of the campaign, on the PC's screen. A campaign
   built from nothing gets two shared forms, because the style depends on the
   setting.
2. **Personal forms, for both players at once.** In party mode each phone gets
   its own form and both players answer at the same time. The PC shows who is
   done. On one shared screen, each player has a tab and they answer in either
   order, with no AI wait between them.
3. **"You decide" on every question** except lines and veils, and "Decide the
   rest for me" at the end of each form.
4. **"Finish it for me"** beside the setup checklist and in the PC's form. The
   GM fills in whatever is left and goes to the setup card.
5. **The setup card, as now.** Anything the GM chose is marked "chosen for
   you" on the sheet, and "Change something" still works.

Solo step-by-step setup gets the same forms. Quick setup keeps its three
required steps and gains the two buttons.

## 3. How it works

### 3.1 Forms

`CreationStep` (`app/misc/setupSteps.ts`) gains `form: number`. Steps in one
form don't depend on each other's answers; a later form may use an earlier one.

| Who | Form 1 | Form 2 | Form 3 |
|---|---|---|---|
| Table, starter adventure | cohort, setting, tone, style, lines and veils, campaign review | | |
| Table, own campaign | cohort, setting, tone | style, lines and veils, campaign | |
| Blood & Bone player | Kind, Path, name and look, drives | Archetype, Power, stats, burden, gear | history, Vow, connections |
| Fantastic Realms player | concept, realm tie, name and look, drives | feats, history | |
| No system, player | abilities, name and look | history, drives | |

- **One call per form, for up to two players.** `ask_question` takes 12
  questions instead of 3. The largest form, Blood & Bone's third, needs 6 per
  player. Three or more players are asked in pairs.
- The limit is one fixed number in the schema, so the tool list stays the same
  every turn and keeps its cache. Outside setup the executor will refuse more
  than 3; today only the schema says so.
- **The engine holds the GM to the form.** In `prepareSetupQuestions`
  (`gmExecutor.ts`), a full-mode call that leaves out a missing step of the
  current form, or a player in the pair, is refused once with the list of what
  is missing. The next call is let through, so a weak model can't loop.
- `recordCreationSteps` accepts several player steps in one call when they
  belong to the current form. Every item still needs its tag and its player.
- Each step keeps its intro and described options (decision 148).
- `creationRules`, `setupModeLines` and `creationNextStep` (`ai_staged.ts`)
  describe the next form instead of the next step.

### 3.2 Both players at once

- `PartyRuntime.offerQuestion` sends a form with several names to the PC today.
  It will split the form by player, send each phone only its own questions and
  resolve once every part is in, with the answers in their original order.
- A player with no connected phone answers on the PC. If a phone drops, its
  questions wait for it to reconnect, and the PC offers "Answer here" and
  "Decide for them".
- Shared forms always open on the PC. Today an untargeted question goes to
  whoever holds the spotlight.
- The phone protocol's limit of 3 answers (`protocol.ts`) becomes 12.
- A phone never receives another player's questions or answers.
  `party.redaction.test.ts` gets a case for it.
- Stop cancels every open part.
- Online guests are unchanged: questions aren't sent to them today, so the
  host answers.

### 3.3 "You decide"

- An answer gains `delegated: true`, which is different from `skipped`. A
  delegated step counts as covered, and the GM reads "→ you decide: choose
  something that fits, and say so on the sheet".
- In setup forms "You decide" replaces "Skip". Skip stays in normal play.
- **Lines and veils can't be delegated**, because the GM can't know what
  someone doesn't want to see. "None" is a one-tap answer.

### 3.4 "Finish it for me"

- `SetupState` gains `finish?: true`. Only the lines and veils step is then
  still required. Everything already answered is kept.
- Pressed between turns, it sends "Finish the setup for me." Pressed on an
  open form, it keeps the answers given so far and delegates the rest.
- If lines and veils haven't been asked, that one question comes first.
- Only the PC or the online host has this button. A phone can only delegate
  its own character.
- The player's OK on the setup card is still required (decision 143).

### 3.5 Lighter thinking for questions

- Rounds that ask questions use the **same Advanced model at "low" effort**,
  or the Advanced effort if that is already lower. The model stays the same so
  its cache and its replayed reasoning keep working.
- Writing the sheets and the campaign, and the opening scene, keep the full
  Advanced effort.
- `generation.ts` decides at the start of each round from
  `getSetupProgress().next`: `interview` and `concept` are light. (`confirm` was light in the approved text; it keeps the full effort since the engine review, because the GM may still be building the campaign.)
- If the setup gate rejects a light round, the rest of that turn goes back to
  full effort.
- Antigravity models keep one effort, because a change restarts their session.

### 3.6 No stops halfway

A setup round that made progress (an answered form, a sheet or campaign part
written) no longer counts against the round limit. A hard ceiling of 40 rounds
stays, and the player's own limit still applies to rounds without progress.

### 3.7 Answers survive a crash or Stop

Fewer stops mean longer turns, and today a closed app or a Stop throws away
the whole turn. Without this part, the design could lose both players' forms.

- `SetupState` gains `answers?`: step, player and answer text. The
  session-zero block carries them until the game starts.
- Each answered form is also written to the interrupted-turn record
  (`interruptedTurn.ts`). `repairInterruptedStory` puts it back on load, and
  `handleStop` keeps it after its revert.
- Retry continues at the next form. Undo still removes the turn's answers.

## 4. What changes where

| Part | Files |
|---|---|
| Forms, recording, "you decide", finish | `setupSteps.ts`, both systems' creation steps, `gmTools.ts`, `gmExecutor.ts`, `campaignPlan.ts`, `structs.ts` |
| Prompt, effort, round limit | `ai_staged.ts`, `generation.ts` |
| Saved answers | `interruptedTurn.ts`, `app/story/page.tsx` |
| PC form and buttons | new `SetupFormModal.tsx`, `SetupStrip.tsx`, `setupStrip.ts`, `app/story/page.tsx` |
| Phones | `party/protocol.ts`, `partyHost.ts`, `partyRuntime.ts`, `PartyController.tsx` |

`AskQuestionModal.tsx` stays as it is for normal play. All new saved fields are
optional, so old saves load, and a setup already in progress continues with the
form that holds its next missing step.

## 5. Build order

1. **Engine:** forms, recording, "you decide", finish, effort, round limit.
   `engine-review` before merging.
2. **Saved answers.** In the same pull request as step 1, never after it.
3. **The PC's form and buttons.**
4. **Phones.** After `claude/party-mode-pc-improvements-10ebe4` merges, because
   it rebuilds the same phone screens (decisions 280–283). Built 2026-12-28;
   the implementation plan records what was decided while building it.

Steps 1 to 3 already help on one shared screen. Answering at the same time
needs step 4.

## 6. How we'll know it worked

- **Tests:** the question rounds in the table above for one, two and three
  players; refusal then let-through; mixed "you decide" and typed answers;
  finish from every point; a dropped phone; Stop, crash, Retry and Undo; the
  40-round ceiling; the tool list identical every turn and within its budget.
- **Timing:** each setup round logs the AI's time and the players' time to the
  Debug Logs, so the claim can be measured.
- **A real setup before and after**, for two players, on the author's keys and
  only with the author's go.
- **On screen:** the PC form, and two real phones answering at once.

## 7. Risks

- **Plainer questions.** Low effort and longer calls could make options
  thinner. The before-and-after run compares them. The fallback is to raise the
  light effort to "normal".
- **Long forms.** Six questions on a phone is a scroll. Progress shows at the
  top, and "Decide the rest for me" is always there.
- **Longer replies.** A 12-question form may be about 2,000 tokens. It should
  fit the default Response Length of 8,000; a cut-off reply is already retried
  at double the cap.
- **Clashing characters.** Two players answering at once can't react to each
  other. The shared form's "why you are together" comes first for that reason.

## 8. Not included

- Sending setup questions to online guests.
- Changing Quick setup's three required steps.
- Changing what a character needs in either system.

## 9. Choices the author approves with this design

1. **Three personal forms for Blood & Bone, two for Fantastic Realms.** One big
   form would be faster, but Archetype and Power depend on the Kind.
2. **Shared questions open on the PC**, not on the spotlight holder's phone.
3. **Lines and veils always need a person's answer**, even with "Finish it for
   me".
4. **Questions run at "low" effort on the Advanced model**, not on a different
   model.
