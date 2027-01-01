# NPC memories: people who remember you — design

Status: **approved 2027-01-01 (decision 294) and built the same day
(decision 295).** The author asked for it in decision 293. The implementation
plan, with what changed while building, is
[`npc-memory-plan.md`](npc-memory-plan.md).
Reading copy: https://claude.ai/artifact/WKewRZZEwmciGefLE1Nzd6

## 1. The problem

Everything the story remembers sits in one pool, written from nobody's point of
view. It can hold "Owes the blacksmith 50 gold", but not that the blacksmith
was humiliated, that only his daughter saw it happen, or that he blames Anna
and quite likes Nik.

What a person in the story has today:

- A `relationship` phrase and a five-step `attitude`, which change only when
  the GM remembers to call `update_npc`.
- In a campaign record, a want, a secret and a voice, written before play.
- Whatever the GM finds if it thinks to call `search_memory` with their name.

So someone you wronged ten scenes ago greets you as their prep notes say, and
people sometimes know things they were not there to see.

The living world work supplies the missing piece. The scene record now says who
is present, and the calendar says when. The engine can therefore decide who saw
something instead of trusting the model.

## 2. What real play shows, and the ceiling

From three web searches on 2027-01-01. I read the search summaries, not the
full pages, so treat these as pointers.

- **Real tables:** the Alexandrian adds an
  [activity log](https://thealexandrian.net/wordpress/50793/roleplaying-games/advanced-npc-roleplaying-templates-part-2-activity-logs)
  to the notes of long-term NPCs, for people who meet the player characters
  again and again. It is kept for recurring people, not everyone.
- **Rules:** [Ironsworn](https://tedtschopp.github.io/Ironsworn-SRD/Ironsworn%20SRD.html)
  represents NPCs mostly through the fiction instead of numbers. That argues
  against a hidden "affection score".
- **Fiction's ceiling:** in *Shadow of Mordor*'s Nemesis system each meeting
  shapes the next, and the enemy says so to your face
  ([GDC talk](https://www.gdcvault.com/play/1025150)). The same move
  as a GM's log, made louder.

The move to copy: **a short log for people you meet again, used out loud at the
next meeting.**

## 3. What it would be like to play

> Day 3. Anna pockets the toll money while Marta the ferrywoman watches. Nik
> pays the toll out of his own purse.
>
> Day 9. You need a boat at night. Marta looks past Anna. "For him, I'll row.
> You keep your hands where I can see them."

Marta has one line about Anna and one about Nik. Her brother, who was not
there, treats both of them as strangers.

## 4. The design

### 4.1 What is kept

Each NPC in the story's list may hold:

- **Memories**, at most eight. Each has one sentence from their side, the
  in-world day, who it is about (one player, or the group), an importance from
  0 to 10, and the turn it came from.
- **A view** of each player, one short sentence, replaced as it changes:
  "Thinks Anna is a thief who got lucky".

With eight held, a new memory pushes out the least important one, oldest first.
A betrayal therefore outlasts small talk.

### 4.2 Who writes it

The Memory Keeper already runs once after each turn and already reports who
arrived and left. The same call would also report what people will remember.
**No extra AI call is added**, only a slightly longer answer.

The model proposes and the engine disposes. The engine drops an entry when:

- the person is not in the story's NPC list (a nameless guard keeps no log);
- **they were not in the scene**, by the scene record;
- they are dead or gone;
- it holds an unrevealed secret, by the check the scene record uses;
- it repeats something they already hold.

At most two people gain a memory in a turn. Most turns should add none.

Hidden people are not covered. The Keeper is never told they exist, and that
must stay so.

### 4.3 When the GM sees it

- **When the person is here:** their view of each player and their two most
  important memories, as one or two lines beside the people in the scene.
- **When the GM reads their record** (`read_notes` with their name): all of it.
- **Otherwise nothing.** A cast of thirty costs no tokens while off screen.

One added rule in the prompt: show a memory through what the person does or
says, and never recite it. The GM tools do not change, so the tool list stays
inside its limit.

### 4.4 What it does not do

- **It never changes `attitude` by itself.** That stays the GM's call, made with
  the reason now in front of it.
- **It gives nobody plans.** What villains do off screen belongs to the world
  turn, which already warns before harm.
- **Gossip does not spread.** People know what they saw. Word travelling between
  people is a possible second step, once this works.

### 4.5 Who can see it

The GM only. The separate narration call does not get it, party phones do not,
and it is removed from what online guests receive.

### 4.6 Undo, restart and old stories

- Each memory names its turn. Undo or Retry removes what that turn added.
- Restart clears them.
- Older stories start empty and gain memories as you play. A story with no scene
  record gets none, because the engine cannot tell who was present.

## 5. Choices made here, for you to overrule

| # | choice | why | the other way |
|---|---|---|---|
| 1 | The player never sees the memories listed | The fun is a person showing it; a list spoils that | A "What they remember" section on the NPCs page |
| 2 | Separate views of each player | You play as two; one shared opinion loses the point | One view of the group |
| 3 | Same call as the Memory Keeper | No added call or wait after a turn | A dedicated call: better focus, more cost |
| 4 | Only people who were present | Stops people knowing what they can't | Let the GM add hearsay by hand |

## 6. Cost

- After each turn: a somewhat longer question and answer on the side model.
- In each turn: roughly 40 to 80 more tokens for each remembered person in the
  scene (an estimate), capped at four people.

Both would be measured while building.

## 7. What could go wrong

- **Everyone remembers everything.** The limits in 4.2 are the guard. The sign
  would be logs full of "the player asked about the inn".
- **Every greeting becomes a callback.** Only two memories show, and the prompt
  says to use one when it matters. A test case should hold a person whose
  memory is irrelevant, and expect silence.
- **The wrong player gets the blame.** Lines already carry the speaker's name.
  If the Keeper cannot tell, the memory is about the group.
- **The scene record is wrong**, so a witness is missed. They then remember
  nothing, which is how it works today.

## 8. How it would be built

Three slices, each its own pull request:

1. **Keep:** the data, the Memory Keeper's answer, the engine's checks, undo and
   restart.
2. **Show:** the lines in the scene, the full record in `read_notes`, the prompt
   rule, and the guest and phone checks.
3. **Measure:** three behaviour cases (a wronged person shows it, an absent
   person does not know, an irrelevant memory stays quiet), and one played
   evening.

The living world's own played test should come first, because this relies on the
scene record being right about who is present.
