# Party mode on by default, and the new phone screens: implementation plan

**Status:** approved to build, 2026-12-27 (decision 284). Implements
[`party-default-design.md`](party-default-design.md), decisions 281–283.
One PR, three slices, built in order.

## Slice 1: ready and live

- `app/misc/party/partyBridge.ts`: run each slot's `start` and `stop` through a
  promise queue. The Tauri commands are async, so today an unmounting story's
  `party_stop` can land after the next story's `party_start` and close the new
  table. Rare by hand, routine once every story opens one.
- `app/misc/party/partySettings.ts`: `PARTY_AUTO_OPEN_KEY`
  (`partyAutoOpen`), `loadAutoOpen()` (true unless `"off"`), `saveAutoOpen()`.
- New `app/misc/party/partyLive.ts`: `nextLive(live, table, turnBusy): boolean`,
  pure. No table or no players: false. Already live: true. Otherwise true when
  a player is connected and no turn is busy.
- `app/story/usePartyHost.ts`:
  - `live` in the API. `table` is null until live, so every existing
    `party.table` / `partyTable` check on the page follows without edits.
  - `setPartyTableOpen(live)` and the plan notice key on `live`, not `status`.
  - `offerRoll` / `offerQuestion` return null until live.
  - option `autoOpen: boolean`: start once per story when true and `status` is
    off. A manual `stop()` holds it closed until the story id changes. A failed
    automatic start sets `error` only.
- `app/story/page.tsx`: pass `autoOpen` (story loaded, `party.available`,
  setting on, no `netSession`, no join or host deep link pending). The
  `ea-party` event always opens the lobby window.
- `app/components/PartyLobby.tsx`: `PartyLobbyModal` gets the start button,
  reason and Try again when the table is not open.
- `app/story/StoryHeader.tsx`: optional `onOpenParty`, `partyLive`; the phone
  button.
- `app/components/APIKeysModal.tsx`: the switch, on the Game tab.

**Tests:** `party.live.test.ts` (seat, sleep, last seat removed, join during a
turn, a roster with nobody connected); `party.bridge.test.ts` (stop then start
stays in order, a failed call does not jam the queue); the plan-block tests in
`agy.test.ts` and `chatgptPlan.test.ts` stay as they are.

## Slice 2: the shared frame and the remote

- New `app/party/PhoneFrame.tsx`: header, content, tab bar (roving-focus
  `tablist`), keyboard-aware through `visualViewport`.
- New `app/party/PhoneTheme.tsx`: the theme picker, moved out of
  `PartyController.tsx`.
- `app/party/Remote.tsx` splits: `useRemoteSocket.ts` (pairing, retry, ping;
  behaviour unchanged), `RemotePlay.tsx`, `RemotePad.tsx`, and the shell.
- `app/party/VoiceInput.tsx`: one mic button with the two choices.
- `app/misc/party/remoteControls.ts`: `snapshot()` gains `title`, `busy` and
  `players`, read from `data-remote-title` (StoryHeader), `data-remote-busy`
  (composer) and `data-remote-player` (PartyTableStrip). `run()` is unchanged.

**Tests:** `party.remote.test.ts` gains the new snapshot fields.

## Slice 3: the player's screen

- `app/party/PartyController.tsx` keeps the socket states and the join form.
  `Seated` splits into `PlayerPlay.tsx`, `PlayerTable.tsx` and `RequestCard.tsx`.
- Text being typed is held above the tabs, so changing tab does not lose it.
- `protocol.ts`, `partyHost.ts` and `buildPlayerView` are not touched, and
  `party.redaction.test.ts` must pass unedited.

## Checks

- The suite, `tsc` and lint, with a baseline taken first. New files go into
  `tests/themeTokensOnly.test.ts`.
- Screenshots at 360, 390 and 430 px wide, in Ink and Paper White, of every tab
  and of a roll and a question, driven by a stand-in socket.
- `engine-review` on slice 1.
- `tauri build` and a launch: a story opens its table; a headless page takes a
  seat; solo becomes party; leaving and opening another story keeps the new
  table up; closing it keeps it closed; the switch turns it off.
- For `pending_tests.md`: a real phone on Wi-Fi (touchpad feel, keyboard, mic,
  home indicator).
- Docs in the same PR: `CLAUDE.md`, `phone-remote.md`, `party-mode-design.md`,
  the terms page if it says when the server runs.

## What could break

| Risk | Guard |
|---|---|
| Solo play changes with nobody joined | `table` is null until live; tests and a before/after screenshot |
| Plan usage continues with guests at the table | live starts no later than the end of the turn they joined in; no new turn starts on a plan |
| Two stories' tables cross over | the bridge queue |
| Someone who wants no server | the switch, and Close the table |

## Decisions made during implementation (2026-12-27)

- **Live means a phone holds a seat**, connected or not (`seatKey`, shown to the
  page as `onPhone`). Going by the connection would drop the table back to solo
  every time a phone slept.
- **`joining`** covers the gap between the first seat and the end of a running
  turn. The page hides the couch bubbles during it.
- **The plan flag is set in the runtime's own callback**, not in an effect, so
  no turn can start on a subscription between the two.
- **The late-stop race had two routes.** Besides the bridge queue, the runtime
  no longer sends a second stop when a cancelled start finally returns.
- **The header button and the remote open the lobby dialog**, not the story
  menu's Party section. That section is still there, with the cooldown setting.
- **The automatic open is decided once per story id** (`autoOpenFor`), so
  changing the setting mid-story never restarts or reopens a table, and a visit
  that began as an online link never opens one (found by `engine-review`).
- **`PartySettingsSection.tsx`** holds the switch, on Settings → Game.
- **`TextRow.tsx`** is the one text box, mic and Send for both phone screens.
  `VoiceInput.tsx` keeps only the clip upload, as a hook.
- **Every tab stays mounted and hidden**, which is what keeps typed text and
  scroll positions, rather than lifting the draft above the tabs.
- **While the GM writes, both phones keep the draft** and disable Send. A player
  can still take or let go of the spotlight then, as before.
- **A voice clip outlives its text box** (`useDraft`, and a file box made
  outside the page's own tree), because the box can go while the recorder is
  open. Its words land in the draft whenever they arrive.
- **Text on a player's colour is black or white by contrast**
  (`textOnPlayerColor`, `palette.ts`). White fails on the amber and yellow.
