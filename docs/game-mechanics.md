# Game Mechanics

Your Story runs on a **GM (Game Master) tool-calling model**: instead of a
fixed dice/stat formula resolving every choice client-side, an AI acting as
GM reads the story's notes and decides in the moment whether and how to
roll, using a set of tools. There is no single "RPG system" setting - the
GM improvises dice mechanics per adventure, informed by a `mechanics` notes
entry the adventure (or its creator) can define.

This is a deliberate shift from an earlier, more mechanical version of the
app (momentum points, a picker of 8 fixed dice systems, automatic
advantage/disadvantage rolls, a point-buy stat shop, an XP/leveling
economy fed by quests and achievements, and a tiered status-condition
system). Those systems are gone. What replaced them is described below.

## Character State: Notes, Not Stat Blocks

A character's stats, personality, and mechanical quirks live in a
freeform **character sheet note** (`lore` entry of type `character_sheet`),
not in structured `Stat[]`/`Resource[]` fields. The GM reads this note (and
a `mechanics` note describing the adventure's dice conventions) instead of
consulting fixed numeric fields. This is what makes the app feel like a
tabletop GM keeping notes rather than a video game character sheet.

Some structured data still exists for systems that benefit from it:

- **NPCs** (`NPC[]`) - tracked characters with status/attitude, managed via
  `add_npc`, `update_npc`, `remove_npc`, plus `npc_reaction` for toast
  notifications when an NPC's opinion shifts.
- **Story Threads** (`StoryThread[]`) - open plotlines the GM tracks and
  can open/update/resolve/abandon on its own (`create_thread`,
  `update_thread`, `resolve_thread`, `abandon_thread`). Editable manually
  in the story's Threads tab.
- **Goals** (`Goal[]`) - player-facing objectives the GM can create, update,
  complete, or fail (`create_goal`, `update_goal`, `complete_goal`,
  `fail_goal`, `delete_goal`). Editable manually in the story's Goals tab.
  Together with Story Threads, this is where the old Quests/Achievements
  systems' functionality now lives - see "What Changed" below. Status
  effects and afflictions that used to be tracked as structured
  `Condition[]` entries are now just narrative detail: describe them in the
  character sheet note, or as a `formula_roll` consequence, the same way
  the GM narrates any other consequence.

## Dice & Checks

All dice resolution goes through the GM's own tool calls - there is no
client-side "Roll + Stat ≥ DC" formula anymore. The GM looks up whatever
values are relevant in the character sheet / mechanics notes, builds a
formula, and calls one of:

- **`formula_roll`**: throw dice and report what came up. Takes
  `formulas: string[]` - one entry per *independent* pool, almost always
  just `["1d20+5"]`. Supports `stakes` (low/medium/high/deadly), per-outcome
  `consequences`, and the `target`/`forces_choice` hardness dimensions.
- **`opposed_formula`**: both sides roll (e.g. player `1d20+4` vs. NPC
  `1d20+3`) and both totals are reported.
- **`calculate`**: math expressions *and comparisons*. `'17+3 >= 15'` comes
  back as TRUE or FALSE. Also handles damage after modifiers, resource
  costs, and anything else worth showing the arithmetic for.
- **`start_challenge`**: opens a "best of X successes" challenge for
  complex, high-stakes sequences (chases, boss fights, negotiations).
  Only one challenge is active at a time.
- **`record_challenge_result`**: banks one resolved check against the active
  challenge. Rolls nothing.

### The dice tools don't judge

**No dice tool takes a DC.** They roll; `calculate` decides. So a check is
always at least two calls:

1. `formula_roll` (or `opposed_formula`, `npc_roll`, `ask_for_roll`) - the
   dice land and the numbers are reported, with no verdict attached
2. `calculate` with a comparison - `'17+3 >= 15'` → **TRUE**

Inside a challenge there's a third: `record_challenge_result` with the
outcome the comparison gave.

This split exists because "beat one target number" isn't how every system
resolves a roll. Bundling the comparison into the dice tools forced
everything through that one shape, and mangled the systems that don't fit -
Starforged's 1d6 action die was being scored as "losing" to its own 2d10
challenge dice, and a roll-under system needed a special `reverse_dc` flag
to express something a plain `'38 <= 55'` says directly. Now the mechanics
note describes the comparison in ordinary arithmetic and the GM performs it:
beat-both-dice, roll-under, degrees of success, whatever the system does.

Multiple pools follow from the same idea. `formulas: ["1d6+2", "2d10"]`
rolls an action die and two challenge dice as one handful, reports three
numbers and two separate totals, and adds nothing across them - then one
`calculate` call per target ('6 > 4' → TRUE, '6 > 8' → FALSE) gives a weak
hit. Packing those into a single `"1d6+2d10"` string would sum them into a
meaningless number.

The player never picks a "reroll" or "guarantee success" option anymore -
momentum spending is gone. If a roll should be easier or harder, that's
expressed through the formula and the target the GM chooses, informed by the
narrative and the adventure's `mechanics` note.

## Oracle & Random Tables

There are two oracles, answering different shapes of question. Mythic's
answers a question you already know how to ask (yes/no, weighted). Prima
Materia's answers "what is actually going on here?" with a *condition* —
see [prima-materia.md](prima-materia.md), **including its provenance
warning: the appendix tables are unlicensed and alpha-only.**

- **`fate_question`**: a Mythic-style yes/no oracle for resolving unknown
  facts about the world ("Is the door locked?"), weighted by likelihood
  (Impossible → Has To Be) and the story's **chaos factor** (1-9, editable
  in the Chaos/Oracle tab). Higher chaos bends the odds toward yes and
  raises the chance of a triggered Random Event. Answers are **Exceptional
  Yes**, **Normal Yes**, **Yes, but**, **No, but**, **Normal No**,
  **Exceptional No** — the ordinary results are named explicitly because a
  bare "Yes" next to "Exceptional Yes" reads to the model as a truncation
  of it, and plain successes were getting narrated as if the oracle had
  swung hard. The two qualified results are the costed success and the
  consolation failure: partial outcomes had existed on the dice side
  (`formula_roll` stakes/consequences) but the oracle only ever spoke in
  absolutes. Each side of the target splits into fifths — outermost fifth
  exceptional, innermost fifth qualified — so **the yes/no odds are
  unchanged**. The chart itself is derived from Mythic's probability ladder
  in `mythic.ts` (`fateTargetNumber`), not a hand-typed table: a 50/50
  question at chaos 5 is a literal coin flip.
- **`roll_portent`**: the Prima Materia oracle. Returns two loaded concepts
  joined by a relation the dice fix (`Knowledge against Spirit`), each with
  a bright/shadow polarity, read through a **Frame** (Literal / Personal /
  Structural) the *engine* picks from live state. Use it when a scene feels
  significant but unreadable, when an NPC's or faction's motive is genuinely
  open, or when threads are converging. It describes a condition, not an
  outcome. Doubles trigger a **Lens Shift**, moving the story's standing
  tonal register (`AGMTState.tint`: Day / Neutral / Night) — the register
  reaches the narrator stage, not just the GM stage.
- **`roll_table`**: rolls on a **built-in** element table (character traits,
  locations, plot twists, atmosphere, and more) for on-the-fly inspiration.
  (The Prima Materia `pm_` tables were removed on 2026-10-21; see
  `docs/prima-materia.md`. The director's two pressure moves now draw their
  complication seed from an original list instead.)
- **The adventure's own tables are notes**, not a structured type the engine
  rolls. A table is a `StoryLore` entry with `type: "table"` that names a die
  and lists what each number gives, plus whatever prose the author wants
  around it — when to roll it, what a result means, which entries lead
  somewhere else. The GM reads the note and rolls it itself with
  `formula_roll`, then reads off the matching entry.

  This replaced `CustomTable[]` (`{name, description, entries: [{text,
  weight}]}`) and its weighted-pick executor. The old shape could only hold
  the results, so everything *around* a table had nowhere to live; the GM
  also got a bare result string with none of the context that explains it.
  Existing tables convert on load (`tableNotes.ts`) — weights become ranges
  over a summed die, so 3/4/3 renders as a d10 reading 1-3 / 4-7 / 8-10 and
  keeps the distribution the weighted pick had. `CustomTable` and
  `StoryData.customTables` remain in `structs.ts` as deprecated read-only
  back-compat; nothing writes them.

  Every way a table gets *authored* produces that note directly: the
  Designer's `write_note`, the notes library, and the PDF/OCR importer, which
  asks the extraction model for `tableNotes` — a title and prose naming the
  die and its results (`ocrSummarizeCall.ts`). A model that answers with the
  old structured shape anyway still has it rendered into a note rather than
  dropped, both in the committed result and in the live preview.

## Scenes and in-world time

The story keeps a small record of the current scene: the place, the day and
part of the day (dawn, morning, afternoon, evening, night, small hours), who
is there, and, for the GM alone, anyone hidden, a few facts in play and the
question the scene will settle. The GM writes it with `increment_scene`; with
`same_scene` it only corrects the record, with no scene check. Time only moves
forward, through `increment_scene`, a Fantastic Realms rest (by realm) and
Blood & Bone's `end_session` (to dawn). The day number changes at dawn.

Two things keep the record true when the GM forgets. After each turn the Memory
Keeper, on the same side call that writes memories, reports who arrived, who
left and whether the place changed; it sees and changes only what the player
can see, never the time, and its report is dropped if the turn was undone or
the GM has written the scene since. And if the GM's prose skips time ("Hours
later, ...") while the calendar moved neither that turn nor the one before, the
GM gets one reminder, which it may decline, and is not reminded again on the
next turn. If the Keeper moves the place, the hidden people and facts set before
stay, marked for the GM to update. Memories record their day.

## The world moves off screen

The four built-in starters open with their place, Day 1 and the people their
opening shows already recorded. Until something has been played there (session
zero and the turn that starts the game), a change of time corrects the clock
and nothing counts as having passed. *Grave Watcher*'s season clock ticks every 28
days, *The Last Resort*'s bank clock every 7, and the two buyers' clocks move
with their owners off screen. A story begun before this keeps its hand-ticked
clocks.

A campaign clock can tick `day` (one segment every so many in-world days) or
`world` (when its front or faction moves off screen). When time crosses a dawn
in a story with a campaign record, the engine ticks the day clocks and rolls
which fronts and factions moved: one move, two after a week, three after four
weeks, however many calls the skip took. The GM gets a brief for each and
writes what the player notices; `resolve_random_event` clears it. No move
happens in combat or session zero, or while two earlier moves still wait, and
nobody the party is dealing with moves. A clock the player has had no warning
of never fills off screen: it stops one segment short and the GM is told to
show a warning. Only a shown warning gives that clock leave to fill, from the
next turn. A move nobody shows is let go after 8 turns; a warning waits, and is
pressed after 5; a doom is let go after 8. A resolved front's clocks stop
counting days.

## Rolling behind the screen

`gm_roll` is `formula_roll` for checks the player must not know happened.
It reports pools and computes no verdict like every other dice tool, but it
is always resolved digitally — never handed to the physical dice tray, since
asking the player to throw a secret roll defeats it — and it is filtered out
of every player-facing view of the turn (the tool log in `ContextViewer`,
the per-turn timeline in `story.tsx`).

The test is whether *the existence of the roll* is a spoiler. A hidden
Perception check is the archetype: rolled openly, a low total tells the
player there was something to find even though their character never learned
it. Ordinary declared actions stay on `formula_roll` — the player is
entitled to see their own checks.

Results are flagged `hiddenFromPlayer` centrally in `gmExecutor.ts`, keyed by
tool name rather than set inside the executor, so a call that fails schema
validation before any executor runs is still hidden — otherwise a malformed
`gm_roll` would appear in the log and announce the secret. The timeline
additionally drops the block by tool name, covering saves where the result is
missing entirely. A hidden roll still satisfies the M2 roll-invariant gate:
it settles the outcome with dice rather than with narration, which is all
that gate asks.

## Naming

`generate_name` exists because models have a strong attractor toward the
same handful of names (Elara, Kael, Lyra, Thorne...), and a curated name
list only postpones the problem. So the usual split is inverted: instead of
the engine producing a finished name, it rolls the **constraints** a name
has to satisfy and the GM writes a name that fits them.

Per name part it returns a **starting letter** and a **syllable count**
(binding — the GM's name must match) plus a few **seed syllables**
(inspiration only, meant to be reshaped so the name lands in the
adventure's language and genre). Rolled initials deliberately steer away
from letters already used by NPCs, combatants, world-note titles and the
characters/locations notes point at, so a campaign's cast doesn't fill up
with names sharing three initials; scaffolding notes ("Mechanics",
"Campaign Plan", the character sheet) are excluded from that scan since
their titles name nobody. When most of the alphabet is spoken for,
avoidance drops rather than squeezing every later name into the leftovers.

The GM can pass `kind` (person/place/faction/creature/object), `parts` (1-3,
covering middle names), a free-text `flavor` hint that is echoed back
untouched, and `starts_with` to lock a letter when a collision is
deliberate (a sibling of an existing NPC, a clan naming convention) —
locked letters bypass the avoidance check. The tool is read-only; the name
is recorded through `add_npc`/`create_note` like any other. Logic lives in
`app/misc/nameGenerator.ts`.

## Combat

Turn-based tactical combat is tracked via `start_combat`, `add_combatant`,
`remove_combatant`, `update_combatant_stat`, `toggle_combatant_condition`,
`npc_roll`, `advance_turn`, and `end_combat`. Combatants can be the player,
allies, or enemies with their own stat blocks (HP, AC, initiative, etc.)
independent of the player's own character sheet.

## Notes, Memory & Goals

- **Notes** (`read_notes`, `search_notes`, `create_note`, `edit_note`,
  `delete_note`, and the `edit_lore_*`/`merge_lore`/`duplicate_lore`
  family): the GM's primary way of reading and updating the world - lore,
  secrets, the character sheet, and the mechanics note all live here.
- **Memory** (`search_memory`): durable recall of key past events, searched
  rather than replayed in full each turn. The GM does not write memory: the
  Memory Keeper records each turn and Reflection adds its insights.
- **Goals** (`create_goal`, `update_goal`, `complete_goal`, `fail_goal`,
  `delete_goal`): tracked objectives shown in the Goals tab, alongside
  Story Threads in the same Journal view. Purely narrative - completing a
  goal doesn't award any points or currency.
- **Timers** (`manage_timer`): countdown timers for deadlines/events.

## What Changed From the Old System

**2026-10-23: the arcade leftovers removed** (decisions 125–131,
[`legacy-removal-design.md`](legacy-removal-design.md)). Gone: the character
creation form (a Hollow Hour story now starts in session zero, and the GM
builds the sheet from the adventure's template in conversation), the
preset picker's stat, resource and item badges, the Abilities, Variables
and Relationships editors, the game-over screen and New Game+, and the
unoffered GM tools (`game_over`, `delegate_task`, `reaction_check`,
`negotiate_price`, `request_continuation`, `end_gm_thinking`, `add_memory`,
the ability tools, `update_challenge`, `resolve_challenge`, `skip_tools`,
`list_inactive_notes`, `toggle_lore`) and `take_rest`. Also gone:
`rpgSystems.ts`, the skill trees, and the Brave Search key and Web Research
toggle. The structured stats, resources, inventory, abilities,
relationships, variables, skill trees and shop fields leave `StoryData`; an
old save is stripped when it loads, and its notes, sheet, NPCs, goals and
history stay. `end_combat` no longer copies combatant stats into resources,
and `formula_roll` and `opposed_formula` no longer take `stat_name`. Rests,
abilities and their cooldowns are now prose in the sheet note (or a system's
meters), like everything else.

For reference, the following mechanics existed in an earlier version of
the app and have been removed:

- **Momentum**: a spendable metacurrency for rerolls/guaranteed success.
- **RPG System picker**: a fixed choice of 8 dice systems (3d6, 1d20,
  1d100, percentile, PbtA, Fate, YZE, Explosive) with matching
  advantage/disadvantage and DC-scaling rules baked into the client.
- **Passives**: a freestanding list of AI-grantable "passive traits" that
  never actually affected any roll or mechanic.
- **Point-buy upgrades**: spending accumulated points to directly increase
  a stat, resource max, or add a custom item.
- **Structured Stats & Resources editor**: numeric stat blocks are now
  described in the character sheet note instead of a dedicated tab.
- **Structured Inventory**: `InventoryItem[]` and its tools (`add_item`,
  `remove_item`, `modify_item`, `break_item`, `repair_item`, `damage_item`,
  `upgrade_item`, `consume_item`), the Inventory tab, and the creator's
  starting-inventory authoring UI have all been removed. Items are now
  described in the character sheet note like everything else, following
  the same pattern already used for Stats & Resources. (`Choice.item_used`
  and the last of the inventory field went on 2026-10-23.)
- **Conditions**: the tiered (I-VI) status-effect system (`Condition[]`,
  `add_condition`/`upgrade_condition`/`downgrade_condition`/
  `remove_condition`/`modify_condition`) has been removed, along with the
  Conditions tab. Status effects and injuries are now purely narrative -
  the GM describes them in prose or via `formula_roll` consequences
  instead of tracking a structured tier. `game_over` no longer accepts a
  tier-6-condition path; it's gated solely on the player's combatant being
  downed (HP 0 or inactive) in active combat. This does not affect
  `toggle_combatant_condition`, the separate combat-only status-effect
  toggle used by `start_combat`/`add_combatant` (e.g. "Stunned", "Prone",
  "On Fire") - that's unchanged.
- **Achievements**: `Achievement[]` and `trigger_achievement` have been
  removed, along with the Achievements tab. Milestones are now just
  narrated, or tracked as a Goal if they're something the player should
  see progress toward.
- **Quests & XP/Leveling**: the `Quest[]` type (with its `points` field),
  `create_quest`/`update_quest`/`complete_quest`/`fail_quest`/
  `delete_quest`, and the entire XP/leveling economy (`points`, `level`,
  `upgradesSpent`, `levelingSettings`, and the per-quest/achievement/
  challenge point rewards) have been removed. Objectives are now tracked
  as **Goals** (see above) with no points attached, and Scene Challenges no
  longer award points on victory - only narrative outcomes.

If you have an older save that still has these fields, they're preserved
for backward compatibility but no longer do anything - the GM doesn't read
them, and the UI no longer exposes them.

---

_Last updated: July 2026 (Goals replace Quests/Achievements/XP; Conditions removed)_
