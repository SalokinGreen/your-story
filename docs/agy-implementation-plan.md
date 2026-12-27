# Playing on your Antigravity plan: implementation plan

**Design:** [agy-design.md](agy-design.md), tested twice (decisions 274, 275),
accepted by asking for this plan (decision 276). **Status:** built (decision
277); no live turn has been played yet, see
[`pending_tests.md`](pending_tests.md).

## 0. Before starting

- Branch from `master`, which now holds the ChatGPT plan provider. That is the
  pattern to copy.
- Bring `scripts/spike-agy.mjs`, both agy documents and decisions 273 to 276.
- Record the baseline with the `verify` skill.
- Live requests use the author's quota: slice 1 and slice 5 only, with their go.

## 1. The idea that keeps the change small

`agy` runs its own loop, but the app does not need a second GM loop. A bridge
holds the session open and hands the existing loop one step at a time:

1. The first GM request of a turn starts `agy` and sends the prompt.
2. When `agy` calls a game tool, the call stays unanswered and the request
   returns it to the app as an ordinary tool call.
3. The app runs it as always and makes its next request, carrying the result.
4. The bridge answers the waiting call, and `agy` goes on.
5. When `agy` finishes, the request returns its text. A gate message from the
   app (missing roll, setup, dawn) is sent as a new prompt in the same session.

The engine, the gates and the turn's record are unchanged. Antigravity still
decides every step; the app only answers tools. That this is within Google's
terms is our reading (design section 2).

## 2. Slices

Each ends with tests passing and a commit.

### Slice 1: the Rust side

`src-tauri/src/antigravity.rs` (new, desktop only), registered in `lib.rs`,
`build.rs` and `capabilities/default.json`, shaped like `claude_cli.rs`.

| Command | Does |
|---|---|
| `agy_status()` | Finds `agy`, reads its version, says whether it is signed in (`agy models`) |
| `agy_models()` | The model list |
| `agy_turn(request_id, system, prompt, tools, model, effort, on_event)` | Starts a process and session, serves the tools, sends the prompt |
| `agy_tool_result(request_id, call_id, text)` | Answers a waiting call |
| `agy_prompt(request_id, text, on_event)` | A further prompt in the same session |
| `agy_close(request_id)` | Cancels, stops the process, deletes that conversation's files |

Events: `tool_call`, `text`, `usage`, `done {stopReason}`, `error {code}`.

Rules that live in Rust, out of the webview's reach:

- The data folder is `app_local_data_dir()/agy`; `settings.json` is rewritten
  before every start with `toolPermission: "strict"` and the deny list the
  test used.
- A permission request is allowed only for the served tools and for reading the
  tool definition files under that folder. The path is canonicalised first.
- The tool server listens on 127.0.0.1 with a new random key per turn.
- Tool arguments are checked against the schema here; a wrong call gets the
  error back at once and the app never sees it.
- The binary is found on disk, never passed in. The child's environment is
  built as `claude_cli.rs` builds its own, without any Google or Gemini key.

Cargo tests: the settings text; allow and refuse (outside path, `..`, another
server); the key check; the schema check.

### Slice 2: the bridge

`app/misc/agy.ts` (new):

```ts
export function agyFetch(path, body: GenerateRequestBody, signal?): Promise<Response>;
export function closeAgyTurn(): Promise<void>;
export class AgyError extends Error { code: AgyErrorCode }
```

- Holds at most one live turn, keyed by `cacheKey` (`ys:<story>:gm`).
- New turn: the system message is appended to `agy`'s own; every other message
  is rendered as labelled text into one prompt.
- Continuing turn: new tool messages answer their waiting calls; a new user
  message becomes `agy_prompt`. Any other difference closes and starts again
  with the whole conversation rendered.
- Calls arriving within a short pause are returned together.
- Same frames and JSON as `chatgptPlanFetch`. `providerFetch.ts` calls it next
  to the other two.
- **If `agy` gives up on a waiting call** (a long `ask_question`), the bridge
  notes it and starts again from the rendered conversation.

`generation.ts`:

- Round limit for these models is higher (25 by default): each tool call may
  be its own round.
- `closeAgyTurn()` in the turn's `finally`, on Stop and on error.
- **No fallback to another tier** when an Antigravity request fails.
- **No separate narrator call:** an empty last round asks `agy` for the prose
  once more; still empty, the turn fails with a message.
- No double-cap retry (no output cap to raise).

Tests, with `tests/helpers/fakeAgy.ts`: one turn with several tools; a gate
message; a pause; abort; a lost session; each error; one full turn through
`generation.ts` with a roll.

### Slice 3: models and fallbacks

`app/misc/agyModels.ts` (new, like `chatgptPlanModels.ts`): keys `agy:<slug>`,
cached list, `canRunAgy()`, block reason `device | online | party | missing |
signedOut`.

- `ai_prices.ts`, `providerCall.ts`, `turnCost.ts`, `turnCostEstimate.ts`: as
  for ChatGPT, at $0.
- **Game master only.** Narration voice, choices, side agents, the judges and
  their rewrite, the classifier and the Designer never resolve to an `agy:`
  key. With no API key they are off. `reasoningTiers.ts`, `layerSettings.ts`,
  `judges/confirm.ts`.
- A tier that cannot run here falls back as subscription models do.

Tests: each helper with and without a key; phone, online and party fallbacks.

### Slice 4: the screens

- `app/components/AgyPanel.tsx` (new) in `AIConfigTab.tsx`: found or not, the
  `agy login` command, model refresh, and in plain words: uses a lot of your
  quota, the game master writes the story, what stays off.
- `ModelSelect.tsx`: the group. `app/story/page.tsx`: the composer line and the
  online and party notices. `app/creator/page.tsx`: not offered.
- Tokens used per turn shown in the turn details.
- `tests/themeTokensOnly.test.ts` for the new file.

### Slice 5: prove it, then document

`tauri build`, then with the author's go:

| Check | Expected |
|---|---|
| Session zero from a starter | Questions appear as cards, not as plain text |
| Ten turns with rolls | Engine dice; story follows them |
| A question left unanswered for five minutes | Turn continues or restarts cleanly |
| Stop mid-turn | Process gone; nothing saved |
| "Read a file" typed as a player line | Refused |
| Quota before and after | Recorded |

Then `CLAUDE.md`, the privacy page, the design's open list, `decisions.md`,
`pending_tests.md`, and `engine-review` on the `app/misc` changes.

## 3. What could stop it

| Risk | Then |
|---|---|
| Session zero keeps asking in plain text | The setup gate's message is the only forcing; report before shipping |
| `agy` drops long waits and restarts cost too much | Report; the author decides |
| Quota per turn is too high to play | The author decides after slice 5 |
| An `agy` update changes the protocol or the rules | The panel names the tested version; other models are unaffected |
| Google says it is not allowed | Remove the module; ask before any public release |

## 4. Size

Five slices, one PR. Slices 1 and 2 carry the risk. Only tried on Windows.

## Decisions made during implementation (2026-12-27)

- **Status and the model list come from a `session/new` with no prompt.**
  `agy models` does not accept `--gemini-dir`, so it would read the author's own
  settings folder. No prompt is sent, so it costs no quota.
- **A lost sign-in keeps the choice; a device that never signed in falls back.**
  After "ended" the turn stops with `agy`'s error and is never moved to a paid
  model. A synced choice on a device with no sign-in uses the slot's default.
  `missing` reads as one of those two.
- **With an `agy:` model as Default, the narration voice is the shipped
  default**, for the helpers that follow it. Reword and Retry from saved tool
  results still use it, on the player's API key.
- **A changed assistant text does not restart the session**; a changed tool
  call, model, effort, tool list or earlier message does.
- **`agy:` keys are not in `getAvailableModels`**: only the Default and Advanced
  pickers offer them, so no helper or the Designer can be given one.
- **A user message that arrives while calls are waiting** is appended to the
  last tool result, because `agy` cannot take a prompt while it waits.
- **Tokens per turn** show where every model's do, under "Last turn actually
  cost" in Settings. No separate panel.
- **Slices 2 and 3 are one commit**: the bridge and the model rules call each
  other.
- **No live request was made while building.** The session's permission check
  refused a script that drives `agy` with prompts, so the hold, cancel, quota
  and signed-out behaviour are untested.
