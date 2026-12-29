# The living world: scene, time and off-screen moves — design

Status: **approved by the author on 2026-12-28** (decision 291). Decisions
287–290 shaped it. Nothing here is built. The implementation plan is
[`living-world-plan.md`](living-world-plan.md).

## 1. The problem

The audit of the GM's tools (decision 280) compared it with a human GM. A
human at the table always knows three things that our GM has to guess from old
prose:

- **Where we are and who is here.** `increment_scene` takes no arguments. It
  counts scenes and rolls the scene check, but nothing records the place, the
  people or what the scene is about. "People here" in the campaign brief is
  worked out by looking for names in the last narration.
- **What time it is.** No field holds a day or an hour. The engine can only spot
  phrases such as "the next morning" after the GM has written them.
- **What everyone else is doing.** Clocks tick on a miss, a scene, a rest or a
  session. If the player waits three weeks, nothing in the engine knows. *Grave
  Watcher* and *The Last Resort* both have clocks meant to move weekly or
  monthly, and the GM must remember to tick them by hand.

So people appear in two places, evenings last forever, and villains wait
politely for the player.

## 2. What real play shows

From a research pass on 2026-12-27. *(s)* marks a secondary source.

- **Scenes** are framed on the next meaningful choice and end when their
  question is answered, or when they stall
  ([The Art of Pacing](https://thealexandrian.net/wordpress/15447/roleplaying-games/the-art-of-pacing),
  [closing](https://thealexandrian.net/?p=31533)). Fate gives a scene 3–5
  short facts anyone can use
  ([Fate SRD](https://fate-srd.com/fate-core/setting-scene)).
- **Time** is tracked coarsely unless something depends on it: small turns in a
  dungeon, days on the road, weeks in downtime. GMs call exact tracking a chore
  that slows play *(s)*
  ([EN World](https://www.enworld.org/threads/keeping-track-of-time-in-game.717729)).
- **Off-screen moves** are few and come when time passes. In Blades in the
  Dark, the GM advances a few faction clocks in downtime, with a roll for how
  far, and the news arrives as rumour
  ([Blades](https://bladesinthedark.com/node/37)). Sly Flourish suggests about
  three fronts at once, shown through clues and rumours
  ([on fronts](https://slyflourish.com/looking_back_on_fronts.html)).
- **Warn, then strike.** Apocalypse World's GM announces future badness so the
  players can act on it *(s)*
  ([Daily Apocalypse](https://daily-apocalypse.com/daily-apocalypse/47-think-offscreen-too)).
- **Language models lose state.** In one small study (24 scenes, seven raters),
  a GM with both dice and state functions scored best on consistency: 4.39 of 5,
  against 3.42 with state functions alone
  ([arXiv 2409.06949](https://arxiv.org/html/2409.06949v1)). It still made some
  updates late or not at all, so a design cannot rely on the GM remembering.

Not verified: Stars Without Number's faction turn and Forbidden Lands' quarter
days. Their rules text was out of reach, so nothing here rests on them.

## 3. The author's decisions

| # | Decision |
|---|---|
| 287 | Time is a **day and a part of the day**. |
| 288 | The player sees **a small line in play**. |
| 289 | **The engine picks who acts off-screen and how far; the GM writes it.** |
| 290 | **Warn before harm.** Lasting harm off-screen only comes when a clock fills, after at least one warning the player could see. |

## 4. The scene record

One small record on the story, `StoryData.sceneState`. It is optional, so old
saves load unchanged.

| Field | Holds | Player sees it? |
|---|---|---|
| Place | A short name, linked to a campaign location when one matches | Yes |
| Time | Day number and part of day (§5) | Yes |
| Present | Known NPCs by id, plus unnamed people as plain text ("two customs men") | Yes |
| Hidden | Anyone present whom the player has not noticed | **Never** |
| In play | Up to five short facts: "fog", "the lamp is out" | No |
| Question | What this scene will settle | No |

Exits are left out: a place's features already live on its campaign location,
and a separate list would go stale.

### 4.1 Who keeps it up to date

Two writers, and the engine checks both.

1. **The GM, through `increment_scene`.** The tool gains optional arguments for
   the fields above and for time passing. **No new tool.** With `same_scene:
   true` it only corrects the record, for example when the party steps into the
   next room. There is then no scene check, no chaos change and no clock tick.
2. **The Memory Keeper, after every turn.** It already reads each finished turn
   on the side-agent model. The same call will also report who arrived, who left
   and whether the place changed. That is **no extra model call**, about 100
   more tokens in and 40 out. This is the safety net for a GM that forgets.

The Keeper may not touch time, hidden people or the scene's question. Its answer
arrives after the turn, so it is applied as a patch: dropped if that turn was
undone or if the scene has changed since.

### 4.2 What the engine does with it

- **Checks names.** A present person must match a known NPC, or be a role label.
  An invented proper name is refused with the usual pointer to `add_npc`.
- **Refuses the impossible.** Someone dead or departed cannot be present.
- **Guards secrets.** A place name containing an unrevealed secret's key phrase
  is refused, because the player will see it.
- **Fills in "last seen".** When a scene ends, everyone present gets the place
  and time, without the GM having to call `update_npc`.
- **Replaces guessing.** "People here" and the narrator's voices use the record
  first. Names in the prose become the fallback.

### 4.3 What each reader gets

- **The GM**, in the live block, in under about 150 tokens:

  ```
  ## SCENE 7 (6 turns so far)
  Salt Quay · Day 3, evening
  Here: Marta the ferrywoman; two customs men
  Hidden from the player: Sergeant Pell, watching from the net loft
  In play: fog; the ferry's lamp is out
  Question: will Marta carry them across tonight?
  ```

- **The narrator**: place, time and visible people only.
- **The judges**: place, time and visible people, as facts for the
  world-consistency judge.
- **Online guests and party phones**: a projection built from a list of public
  fields, as for the campaign record. Hidden people, facts in play and the
  question are not on that list.

## 5. In-world time

**Six parts:** dawn, morning, afternoon, evening, night, small hours. **The day
number changes at dawn**, so a night belongs to the day it began on. That suits
Blood & Bone, where the night is the unit of play.

**Time moves only through the engine:**

| Cause | Effect |
|---|---|
| `increment_scene` with `until: "evening"` | Moves forward to the next evening. Already evening: no time passes. |
| `increment_scene` with `days: 3` | Three days on, at the same part of day unless `until` is given. |
| `take_rest` | Each realm's rest gets a length. Larkenfell: until morning. Aurelane: one part. Gloamreach: three weeks. |
| `end_session` in Blood & Bone | Until dawn, because its session is a night. |

- **Time never runs backwards.** A flashback simply passes no time.
- **A rest and a scene change in one turn count once.** If both say "until
  morning", the second does nothing. The plan must hold this with a test.
- **The result says the new time**, so the GM always sees what it did.

**When the GM forgets.** The engine already recognises phrases like "the next
morning". If the finished prose skips time and no call moved the calendar, the
GM gets one reminder and may decline it. This uses the existing once-per-turn
re-ask, with its limits: never in session zero, and only with rounds to spare.
If the GM declines, the calendar stays wrong until corrected. The player can say
so in a line, and the GM fixes it with `same_scene`.

**What time is good for beyond the clock on the wall:**
- Memories are stamped with their day, so `search_memory` can say "(day 3)".
- Clocks can tick on days (§6.1), which lifts decision 230's "not yet".

## 6. The world moves

### 6.1 Two new clock triggers

- **`day`**, with "every N days". *Grave Watcher*'s season clock becomes every
  28 days, *The Last Resort*'s bank clock every 7. A long skip ticks it as many
  times as it is owed.
- **`world`**: the clock moves when its front or faction makes an off-screen
  move.

Clocks that exist today keep their triggers, so no running story speeds up.

### 6.2 The world turn

**When:** once per jump in time that crosses at least one dawn, however long the
jump. The number of moves depends on how much time passed:

| Time passed | Moves |
|---|---|
| To the next dawn, up to 6 days | 1 |
| 7 to 27 days | 2 |
| 28 days or more | 3 |

It never runs in session zero, in combat, or in a story without a campaign
record. It also makes no new move while two earlier signs are still waiting to
be shown. That stops news piling up faster than the story can use it.

**Who:** the engine rolls among active fronts and factions with a goal. Those
that have waited longest are likelier. Anyone the player is dealing with right
now is left out, because their moves belong on screen.

**How far:** one d6.

| d6 | Result | Clock with `world` |
|---|---|---|
| 1–2 | It goes wrong for them | No tick |
| 3–5 | Progress | +1 |
| 6 | A strong step | +2 |

A front or faction with no `world` clock still acts, but its move is only a sign.

**How the player hears of it:** another d6 picks the way in.

| d6 | The sign arrives as |
|---|---|
| 1 | A rumour from someone with no stake in it |
| 2 | A messenger, a letter or a visitor |
| 3 | Something visibly changed in a place they know |
| 4 | A person behaving differently |
| 5 | Something or someone missing |
| 6 | An approach: they want something from the player |

### 6.3 What the GM does

The GM gets a short brief: who moved, how it went, the front's next portent or
two inspiration words, and how the sign arrives. **It writes everything else.**

```
WHILE YOU WERE AWAY (show a sign of this when it fits, then resolve it)
- [mv_12] Ashcombe Holdings, progress (clock 2/4). Goal: own the waterfront.
  Arrives as: something visibly changed. Inspiration: "seize / shelter"
```

The brief stays in the live block until the GM calls `resolve_random_event`
with its id. That tool already does this for random events, so nothing new is
needed. The narrator never sees the brief, only what the GM turns into prose.

### 6.4 Warn before harm (decision 290)

- A move never states lasting harm. The brief says so in words: no deaths, no
  lost places, no broken friendships.
- **The engine will not fill an unannounced clock.** If a `day` tick or a world
  move would fill a clock and the player has had no warning, it stops one
  segment short, and the brief tells the GM to show a warning now.
- A clock counts as announced if it is visible to the player, or if a sign from
  its owner has been resolved.
- After that warning, the next tick may fill it, and the doom lands in full.

*Note, 2026-12-28 (built in slice W4, after its engine review).* The second
bullet above was too loose: resolving any sign, a setback included, announced
all of an owner's clocks for good, so a hidden clock could go from one segment
to its doom in one skip with no warning. Decision 290 asks for a warning before
harm, so only resolving a **warning** sign announces, and only that sign's own
clock. It counts from the next GM turn, never the one it was shown in, and ends
when the clock fills, is wound back or is reset. So that signs nobody resolves
cannot stop the world: a move sign is dropped after 8 GM turns (announcing
nothing), a warning waits and is pressed after 5, and a doom says it lands once
and is dropped after 8.

**The limit of this rule:** the engine knows the GM *said* it showed the sign.
It cannot prove the prose did. A judge for that is possible later, but it would
be one more call, so it is not in this design.

Ticks from misses, scenes, rests and sessions keep today's behaviour. They
happen in play, in front of the player.

## 7. What the player sees

- **One muted line under the title** on the story screen: "Salt Quay · Day 3,
  evening". It sits inside the existing 52-pixel header, so the story loses no
  room. A long place name is cut with an ellipsis.
- **The Lore page's Campaign panel** adds who is visibly present.
- **No line at all** until a scene exists, so old stories look as they do now.
- **Off-screen moves are never announced by the interface.** The player learns of
  them in the story.

## 8. Old stories and starters

- **A new story** gets its first scene from its opening. Built-in starters ship
  theirs. Elsewhere, the Memory Keeper fills in the first place and people, and
  the GM sets the time.
- **A running story** starts its record the next time a scene is set. The first
  call may give a day number, so turn 200 need not claim to be Day 1.
- **Starters:** the weekly and monthly clocks move to `day`. Faction clocks that
  the GM ticks by hand today move to `world`. *Wolfwillow Crossing*'s barrow
  clock keeps ticking on rests.
- **Undo and Retry need nothing special.** Undo restores the whole story from a
  snapshot, scene and calendar included. A retried turn rolls its moves again.

## 9. What it costs

- **Tool list:** 9,744 tokens today against a limit of 10,000. The new arguments
  are estimated at 150 tokens. `increment_scene`'s long description can shrink to
  pay for most of it.
- **Each turn:** about 150 tokens of scene, plus up to 100 while a sign waits.
  All of it goes in the live block, so the prompt cache is unaffected.
- **Model calls:** none added on a normal turn. The time reminder can add one GM
  round, at most once per turn.

These are estimates. The plan must measure them.

## 10. What it does not do

- No clock hours or travel times. The GM decides that a road takes three days.
- No map, distances or zones. Combat positions are a separate idea.
- No off-screen moves for single NPCs. Fronts and factions come first.
- No ledger of rulings and no private messages to one player. Both were on the
  audit's wish list and need their own designs.

## 11. Risks

- **A wrong record is worse than none**, because the GM trusts it. The Memory
  Keeper corrects people and place after each turn, and the player can see place
  and time and object.
- **Too much news.** Limited by one move per dawn and the two-sign cap. If it
  still feels busy, the table in §6.2 is the dial.
- **Moves that ignore the story.** The engine picks from a list the GM or author
  wrote, and the GM decides what it looks like.
- **The GM resolves a sign without showing it.** See §6.4.
- **`same_scene` leaks into scene logic.** Everything that listens for
  `increment_scene` today (the `scene` clock trigger, the Director Assistant, the
  scene check, summary boundaries) must ignore it. This is the likeliest bug, and
  it needs a test for each listener.

## 12. Slices

Each one is useful alone and can ship alone.

1. **The scene record and calendar:** the fields, `increment_scene`'s arguments,
   rests, "last seen", the live block, the narrator and judges.
2. **Keeping it true:** the Memory Keeper's upkeep and the time reminder.
3. **The player's line**, the Campaign panel, guests and party phones.
4. **The world turn:** the two triggers, the rolls, the signs and the warning rule.
5. **The starters**, and the eval cases.

## 13. How we will know it worked

- **Tests, free:** time never goes backwards; a rest and a scene count once; an
  unannounced clock never fills off-screen; nothing hidden reaches the narrator,
  a guest or a phone; an old save plays exactly as before.
- **Eval cases, which spend the author's keys and wait for a go:**
  - someone who left the scene does not speak in it;
  - "we wait until nightfall" moves the calendar;
  - after a week's skip, the narration shows a sign of the move and no lasting
    harm.
- **In play:** ten turns after a scene change, ask the GM who is in the room.

## 14. Choices made here, not by the author

Any of these can be changed before the plan is written:

1. The day number changes at dawn, not midnight.
2. One move per dawn, two after a week, three after four weeks.
3. The d6 tables for how far a move gets and how the news arrives.
4. The Memory Keeper as the second writer, instead of a new side agent.
5. The `same_scene` switch, instead of a new tool.
6. World moves only in stories with a campaign record.
