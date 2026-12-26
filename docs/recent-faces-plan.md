# Recent faces implementation plan

Approved by the author ("Yes build it") • [Design](recent-faces-design.md) • Decisions 55, 56, 263–265

## 1. Resolve visible mentions

In app/misc/noteMentions.ts reuse buildMentionMatcher and splitTextWithMentions behind findMentionedNpcIds. Expose matched text and offsets alongside NPC IDs. Preserve the existing illustration API. In new app/misc/recentFaces.ts add collectRecentFaces(turns: readonly VisibleTurn[], windowSize: number): RecentFace[]. VisibleTurn carries the displayed prose, part ID when available and public mentions. RecentFace carries the displayed label, last excerpt, position and optional safe portrait reference.

Have app/story/story.tsx supply the same completed narrative parts the player can read, ending at the selected history position. Exclude choices, hidden markup, reasoning, summaries, OOC and streaming drafts. Recompute on navigation, edit, undo and regeneration. Never use future turns to resolve earlier references.

Record optional public mention snapshots on ScenePart in app/misc/structs.ts at turn commit. Keep the displayed wording and eligible portrait ID as of that point. Only link a visible public name to a confirmed NPC. The current alias list alone cannot prove a reveal. Keep uncertain aliases separate and neutral. Never expose internal IDs in accessible labels or tooltips. For legacy history lacking evidence use text-only fallbacks and avoid matching against future roster changes. Test duplicate names, aliases, renamed NPCs and later portrait replacements before adding UI.

## 2. Compare layouts

Add app/story/RecentFaces.tsx with RecentFaces({ faces, placement, onPlacementChange }) and a single accessible portrait viewer. Mount in app/story/story.tsx using the reading area, composer and side column as alternative hosts. Reuse StoredPortrait or useStoredImage in app/components/StoryImage.tsx. Handle missing blobs and failed custom images without retry loops. Persist placement and window locally with validated defaults. No network generation in render or effects.

Check the same crowded passage in all positions at 320, 390 and 1280 px. Verify touch scrolling, keyboard focus, screen reader names, zoom, long names, no input overlap and no jump when a picture arrives.

## 3. Schedule automatic work

Add opt-in and bounded cap to app/misc/imageSettings.ts and app/components/ImageSettingsTab.tsx. Preserve old settings. Add selectPortraitCandidates(faces: readonly RecentFace[], remaining: number): string[] in recentFaces.ts. Run once from the successful live turn commit path in app/story/page.tsx, on the owning device only. Disable automatic work in multiplayer until ownership and public visibility are verified.

Use computeSceneKey as in app/misc/gmExecutor.ts. Store a separate scene counter and attempted NPC IDs under imageState. Persist reservations before any paid call. Key locks by story and NPC across manual and automatic work, including prompt writing. Skip existing images, attempted IDs, pending work and missing keys. Do not retry failures automatically. Guard against replay after reload and concurrent tabs. If reservation cannot be secured, skip the request.

Share enqueueImageJob in app/misc/imageJobs.ts with handleMakeNpcPortrait. Track automatic origin separately and attribute costs to the triggering part. Pass only a public appearance brief derived from visible narration with explicit attribution. If no reliable brief exists, defer. Audit prompt enrichment and reference selection for private data. Bypass characterLine and manual role/faction inputs for these jobs. Recheck story, part and NPC before attaching. Discard stale results after undo, deletion or a manual replacement. Update only eligible visible snapshots from the triggering turn onward.

## 4. Verify before handoff

Add Vitest coverage in tests for the design example, empty turns, ambiguous aliases, legacy saves, spoilers, cap reset, repeated commits, provider failure, cancellation and concurrent manual work. Mock paid providers. Assert exact outbound fields and zero requests during history navigation or settings changes. Run targeted suites, type checking and lint on touched files. Record unavailable device checks in docs/pending_tests.md. Recheck decision numbers against the stabilization branch before merging.

## Decisions made during implementation

2026-12-26, in the finishing session (the choices below follow the plan's text where the first build did not).

- **Never twice automatically.** The device journal is kept per story, not per scene: `attempted` is everyone ever tried, `scenes` counts attempts per scene. A failed or cancelled attempt stays tried; the manual button remains.
- **Not in session zero.** Setup chat is not narration, so it starts no paid work.
- **One painter per person** also covers the GM: `generate_image` refuses while a manual or automatic portrait of that NPC is in flight.
- **Leaving the story** during painting no longer discards a paid picture: it is filed on the stored story after the same checks, as other pictures are.
- **Edit and Undo revision** take a fresh mention snapshot of the newest turn only. Older turns keep matching the names already seen in them.
- **Old saves show no row** until a new turn is committed, apart from names in a turn's NPC reactions. This is the plan's text-only fallback.


After the engine review, same day:

- **The reservation is also written into live state**, so the next save cannot drop it, and the new portrait id is put on the person before the provider is called. A picture that lands during the next turn is not lost or bought twice.
- **A new turn returns the row to the live edge**, even if the reader had stepped back.
- **Trait attribution is stricter.** Hedged or negated clauses are skipped, and "has" or "with" counts only when the name opens the clause. A missed trait costs a portrait; a wrong one would paint the wrong person.
- **Restart forgets the attempts** for that story.
- **Accepted:** `combat:<name>` scene keys never expire, so a second fight of the same name gets no new automatic portraits. It fails towards spending less.
