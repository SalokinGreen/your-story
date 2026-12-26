# Playing on your ChatGPT plan: implementation plan

**Design:** [chatgpt-plan-design.md](chatgpt-plan-design.md), accepted
2026-12-26 (decision 269). **Status:** approved to build (decision 270).

## 0. Before starting

- Branch from `master`, not from the local MCP branch. Bring over
  `scripts/spike-chatgpt-plan.mjs`, the two ChatGPT documents and decisions
  267 to 269.
- Record the baseline (Vitest, `tsc`, lint) with the `verify` skill.
- **Licence:** the author chooses and adds it before a build with this feature
  is given to anyone. It does not block building.
- **Party mode:** this route is off there.
- Live requests in slices 1 and 5 use the author's plan and need their go and
  their sign-in.

## 1. One change from the design

The design had the webview fetch a short-lived token from Rust and call OpenAI
itself. Instead **Rust makes the request**, as it already runs `claude` for the
Claude route. Tokens never enter the webview, the desktop HTTP allowlist does
not change, and there is no question of OpenAI rejecting the webview's origin.
TypeScript builds the request body; Rust adds the address and the token and
passes the stream back.

## 2. Slices

Each slice ends with its tests passing and a commit.

### Slice 1: the Rust side

`src-tauri/src/chatgpt_plan.rs` (new, desktop only), registered in `lib.rs`,
named in `build.rs`'s manifest and granted in `capabilities/default.json`.
`Cargo.toml` gains `reqwest` (rustls, stream), `sha2` and `base64` under the
desktop dependencies.

| Command | Does |
|---|---|
| `chatgpt_status() -> Status { signed_in, plan_usage_granted }` | Reads the token file; no network |
| `chatgpt_sign_in() -> Status` | Loopback on 127.0.0.1 (1455, else any port), PKCE, state check, opens the browser, exchanges the code |
| `chatgpt_cancel_sign_in()` | Closes the listener |
| `chatgpt_sign_out() -> { revoked: bool }` | Revokes, deletes tokens, keeps client and host id |
| `chatgpt_models() -> Value` | `GET /v1/models` |
| `chatgpt_request(request_id, body: Value, on_event: Channel)` | `POST /v1/responses`; streams each SSE `data:` line, then `exit {status, error}` |
| `chatgpt_cancel(request_id)` | Drops the connection |

- Rules in Rust: the two hosts are constants; `store: false` and `stream: true`
  are set over whatever arrives; no command returns a token.
- Tokens and ids: `app_local_data_dir()/chatgpt-plan.json`, written to a
  temporary file and renamed, `0600` on Unix.
- Refresh when under five minutes are left or on a 401, behind one mutex. A
  refused refresh deletes the tokens and returns `SIGN_IN_AGAIN`.
- Cargo tests: PKCE and authorize URL, callback state mismatch refused, client
  id taken from the callback, refresh serialised, no token in any returned
  value or log line.
- The spike is the reference for the parameters that are known to work.

Then, with the author's go, build and sign in once from the desktop app.

### Slice 2: the translator

`app/misc/chatgptPlan.ts` (new):

```ts
export function chatgptPlanFetch(
  path: "/api/generate" | "/api/generate-stream",
  body: GenerateRequestBody,
  signal?: AbortSignal,
): Promise<Response>;
export function toResponsesRequest(body: GenerateRequestBody, model: PlanModel): ResponsesRequest;
export function readResponsesEvents(lines: AsyncIterable<string>): AsyncGenerator<PlanEvent>;
export class ChatGptPlanError extends Error { code: PlanErrorCode }
```

`providerFetch.ts` calls it before anything else, next to the Claude branch,
and it returns the same SSE frames and JSON as `claudeCliFetch`.
`providerCall.ts` gets the provider name `chatgpt-plan`, a clear "desktop only"
error, and no request building.

Request rules:

- Leading system messages join into `instructions`; a later system message
  becomes a `developer` message.
- Assistant tool calls become `function_call` items (namespace `game`) and tool
  messages `function_call_output`, matched by id.
- Tools go in one `{type: "namespace", name: "game"}`, in the app's order.
- `toolChoice` maps to `tool_choice`; unset is left out.
- Effort: the nearest of the model's `supported_reasoning_levels`.
- `prompt_cache_key` from `cacheKey`. No temperature, `top_p`, penalties or
  `max_output_tokens`. Stop sequences are cut client-side with `StopCutter`
  (move it out of `claudeCli.ts`).
- Encrypted reasoning items are kept in `reasoning_details` as
  `{type: "chatgpt.reasoning", item}` and replayed only for the current turn.
- **`providerCall.ts` must drop `chatgpt.reasoning` entries** from requests to
  every other provider, since a tier change can move a turn mid-way.

Errors, from the design's table: usage limit (also mid-stream) stops the turn
with a Manage usage link; 503 retries twice; not eligible explains; unsupported
field logs `error.param`. Never a paid fallback.

Tests (`tests/chatgptPlan.*.test.ts`, with a fake Rust bridge like
`tests/helpers/fakeClaudeCli.ts`): request shape; cache-stable bytes across
rounds; both response shapes; several tool calls; abort; each error; foreign
reasoning dropped both ways; one full GM turn through `generation.ts`.

### Slice 3: models, fallbacks and consent

`app/misc/chatgptPlanModels.ts` (new, importing nothing that imports
`ai_prices.ts`): status and model cache, `isChatGptPlanModel`,
`canRunChatGptPlan()`, `chatgptPlanBlockReason(): "device" | "online" |
"party" | "signedOut" | null`.

- Model keys are `chatgpt:<slug>`. The list is cached in localStorage
  (`ys:chatgptPlan:models`, not synced): slug, display name,
  `context_window`, reasoning levels.
- `ai_prices.ts`: `isKnownModelKey` accepts the prefix; `getModelConfig`
  builds a config from the cache ($0, `maxTokens` from `context_window`);
  `getAvailableModels` adds the cached models when they can run;
  `confirmModelFamily` returns `openai`. Check every direct `AI_MODELS[...]`
  read for a key that is not there.
- `reasoningTiers.ts` (`runsOnThisDevice`, `getSubscriptionFallbacks`),
  `layerSettings.ts` (`resolveSideCallModel`, `resolveObserverRewriteModel`,
  `getLayerSubscriptionFallbacks`), `judges/confirm.ts`: the same treatment as
  subscription models, with the new reasons.
- **Helpers switch** `chatgptPlanHelpers` (off, not synced). While off, no
  side agent resolves to a plan model, including an unpinned one that would
  follow the narration voice. A player with no key then has no helpers.
- `useNetSession.ts` already reports online play. `usePartyHost.ts` reports an
  open table.
- `turnCost.ts`: $0, "on your ChatGPT plan".

Tests: a synced `chatgpt:` choice on a phone, signed out, online and at a party
table each falls back; helpers off never reaches the plan; a model the list
drops falls back.

### Slice 4: the screens

- `app/components/ChatGptPlanPanel.tsx` (new), in `AIConfigTab.tsx`: sign in
  with **Continue with ChatGPT**, cancel, sign out, model refresh, the helpers
  switch with what it sends, Manage usage
  (`https://chatgpt.com/settings/usage`).
- First sign-in notice: "You're using your ChatGPT plan", "Got it".
- `ModelSelect.tsx` and `ModelSlot`: the group and labels.
- `app/story/page.tsx`: the composer line "Using ChatGPT plan · Manage usage",
  and the online and party notices.
- A player with no API keys must be able to sign in and play: walk that path
  and fix any "add a key" gate on it.
- The Game Designer offers the models too, since it uses the same path (the
  design left it for later; excluding it would be extra code).
- A new file under `app/` goes into `tests/themeTokensOnly.test.ts`.

### Slice 5: prove it on the desktop, then document

`tauri build`, launch, then with the author's go and sign-in:

| Check | Expected |
|---|---|
| Session zero from a starter | Questions, sheet, plan, start |
| Five played turns with rolls | Dice from the engine, tool calls run, reasoning replays without errors |
| Stop mid-reply | Stops; nothing saved |
| Sign out, then play | Falls back with a notice |
| Cached tokens in the turn details over those turns | Recorded either way; if zero, report what a turn used of the plan |
| Speed per turn | Recorded |

Then: privacy page, `CLAUDE.md`, the design's open list, `decisions.md`,
`pending_tests.md` for anything not run, and `engine-review` on the `app/misc`
changes.

## 3. What could stop it

| Risk | Then |
|---|---|
| The real GM tool list or prompt is rejected | Stop at slice 2 and report the `error.param` |
| No caching on real turns | Ship only with the usage said plainly in the panel; the author decides |
| OpenAI changes the preview | The provider is one module and one Rust file; other models are unaffected |

## 4. Size

Five slices, one branch, one PR. Slices 1 and 2 carry the risk; 3 touches the
most files.

## Decisions made during implementation (2026-12-26)

- The model-list parser accepts either shape of reasoning level and defaults
  the context window to 128,000, because OpenAI documents neither field.
- A sign-in OpenAI ended is remembered as `ended`: the saved plan choice stays
  and the turn errors, instead of falling back to a model the player pays for.
  Signing out by hand falls back.
- An unpinned background helper keeps running on the player's own key even
  when the helpers switch is on; it follows the plan only with no such key.
- A 503 is retried twice, and only while nothing has been shown.
- `StopCutter` moved to `stopCutter.ts` so both keyless routes share it.
- The party host hook tells the page which slots left the plan through a new
  `onPlanBlocked` option.
- The settings card and the composer line live in one new file,
  `ChatGptPlanPanel.tsx`.
- From the engine review: with the voice on the plan and helpers off, an
  unpinned helper takes any model the player has a key for; a signed-out or
  unlisted plan slot is announced on the play screen; plan models sort after
  the catalog so signing in moves nobody by itself; the cut-off retry is
  skipped (the route takes no output cap).
- Left as is: opening a party table or going online mid-turn can lose that
  turn, because the narration model is read at its start.

## Live checks (2026-12-27, built app, the author's plan and go)

GPT-6-Luna in both slots, *The Hollow Hour*, background helpers on the plan.

| Check | Result |
|---|---|
| Sign-in and model list | Worked; nine models, with context windows and reasoning levels |
| Session zero, quick | Questions, notes read, table roll, sheet, setup card, start |
| Five turns with rolls | Engine dice, tool calls ran, no errors across tool rounds (seven reasoning items captured) |
| Stop mid-reply | Stopped, nothing saved; the screen also showed "Error: signal is aborted without reason" |
| Sign out, then reopen the story | Warning that the plan is not used; slots show the fallback |
| Caching | 7 of 40 requests reported cached tokens: 145,792 of 912,827 prompt tokens (16%) |
| Output | 6,124 tokens over the 40 requests |
| Speed per turn | 18, 9, 9, 14 and 11 seconds |
| Tokens in storage or logs | None found in the story or the debug log |
