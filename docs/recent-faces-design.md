# Recent faces during play

Approved by the author • [Implementation plan](recent-faces-plan.md) • [Decisions 55, 263–265](decisions.md)

When Elena comes back after two turns, the player should recognize her without opening the NPC list. Show one face per person, with the name the player just read. Call the group **Recently mentioned** because a person discussed in a letter might be miles away.

## Try three positions

Switch in place from the cast menu. Remember the choice on this device. Display one copy at a time, with a Hide option.

| Position | Desktop | Phone |
| --- | --- | --- |
| Above narration (proposed default) | A row at the top of the reading area | One horizontally scrollable row |
| Above the reply box | Faces stay close to the next action | Collapse to a count while typing, tap to expand |
| Beside narration | A narrow right column | A button opens a bottom sheet |

Keep names visible under faces. Tap or use the keyboard to enlarge a portrait and see the last visible mention in context. Restore focus on close. Leave choices, dice and input accessible at 320 px and with the keyboard open. Hide the row when empty.

## Who stays visible

Proposed default of three completed narration turns, adjustable from one to ten. Count the turn being read and work backwards. Include every unambiguously identified NPC in that window, including people mentioned in passing. Order by newest mention, then reading order. Never truncate the list to fit the screen.

For example, turn 1 names Elena and Marcus, turn 2 names Theo, and turn 3 names Elena again. Show Elena, Theo, Marcus. A quiet fourth turn drops Marcus. Reading back to turn 1 shows only Elena and Marcus.

Use stable identities internally. An alias must never reveal a real name or visually connect two identities before the story does. For uncertain links show a neutral tile under the visible wording, without a shared portrait or identity details. Skip ambiguous matches. Unknown names without a character record cannot reliably receive faces. This first version covers tracked NPCs. Player and co-op portraits would need separate matching rules.

## Automatic portraits

Use a saved portrait first, then an existing custom image, then a symbol or initials. A missing local file gets a fallback and a manual repair option. Never charge for a replacement just because a file failed to load.

Proposed player setting **Automatically make missing portraits**, off until enabled with a provider and a clear notice about charges and text shared with the provider. Once enabled, no per-face confirmation. Propose two automatic attempts per scene, separate from GM illustrations. Count failed attempts too. This limits requests, not total money spent.

On each new completed turn prioritize newly mentioned people, then eligible people still in the window. Generate only from publicly established appearance. Wait if the identity or appearance is unclear. Never send private notes, roles or hidden affiliations. Keep the story playable while jobs run. Opening a save, scrolling history, switching layouts and increasing the window never trigger paid work.

## Review

The author approved this design with its implementation plan ("Yes build it"). The three placements, the window range and default, NPC scope, consent and the cap are decisions 263–265; where the text above says "proposed", read "approved". Stabilization stays separate.
