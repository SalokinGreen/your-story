# Playing on your ChatGPT plan inside the app (design)

**Status:** accepted 2026-12-26 (decision 269). The test script is built
(section 6); nothing in the app is. Plan:
[chatgpt-plan-implementation-plan.md](chatgpt-plan-implementation-plan.md),
which has Rust make the requests, so no token reaches the webview.

## 1. What was asked

The author wants to use their Codex, Claude and Antigravity subscriptions while
playing in the app's own screen.

| Subscription | Where it stands |
|---|---|
| Claude | Already works on the desktop app, through the installed `claude` CLI ([claude-gm-design.md](claude-gm-design.md)) |
| ChatGPT (what Codex runs on) | **This design** |
| Antigravity | Not covered. See section 9 |

## 2. The route: "Sign in with ChatGPT", not the Codex program

OpenAI documents a sign-in for
["open-source and locally hosted apps"](https://developers.openai.com/siwc/token-sharing-open-source)
that lets an app spend the person's ChatGPT plan. The app signs the player in
through their browser and calls OpenAI's Responses API itself. Codex does not
need to be installed.

It fits better than running `codex` in the background, the way the Claude route
runs `claude`:

| | Sign in with ChatGPT | Running `codex` |
|---|---|---|
| Documented for a third-party app | Yes, for open-source and local apps | OpenAI [recommends moving to Sign in with ChatGPT](https://learn.chatgpt.com/docs/app-server), and says app-server sign-in "has never been permitted for commercial or hosted services" |
| Needs another program | No | Yes |
| What the model can do | Only what the app offers it | Codex is a coding agent; its shell and file tools would have to be switched off |
| Start-up cost per call | None | A new process each time |

The player gets the same thing either way: the game master runs on their plan,
in the app's screen, with the app's own dice and rules.

### What OpenAI's terms require

From the [Sign in with ChatGPT terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)
and the developer pages, read on 2026-12-26:

- **Free.** Players must be able to use their plan "without paying you". A paid
  version of the app could not offer this route; OpenAI's partner programme is
  the path for that.
- **Open source or locally hosted.** The pages do not define either. The
  repository is public but **has no licence file**, so it is not open source in
  the usual sense today. See question 1 in section 10.
- **No sharing** of plan usage. Requests come from the player's own device.
- **Express consent** before background use.
- **Tokens** stay in protected local storage, out of browser storage, logs and
  analytics.
- The route is labelled a preview and can change.

## 3. What the player sees

- Settings → AI: a card, **Use your ChatGPT plan**, with **Continue with
  ChatGPT**. It opens the system browser; approval returns to the app.
- Once signed in, the model pickers list the plan's models (read from OpenAI,
  not written into the app), labelled "(ChatGPT plan)".
- A first-time notice, "You're using your ChatGPT plan", and a line by the
  reply box with a link to **Manage usage**.
- Cost reads "on your ChatGPT plan", $0, like the Claude subscription.
- **Sign out** revokes the session and deletes the tokens.

Desktop only. OpenAI documents the open-source route with a redirect to
`127.0.0.1`; phone apps are documented only for partners. A phone with a synced
ChatGPT-plan choice falls back to the slot's default model, as decision 16
does for Claude.

## 4. How it works

```
app (webview)                       Rust (desktop shell)          OpenAI
  Settings: sign in  ───────────▶  listen on 127.0.0.1, PKCE ──▶ browser sign-in
                                   store tokens in a file     ◀── tokens
  GM round           ───────────▶  give a current access token
  providerCall: build a Responses request ─────────────────────▶ /v1/responses
                     ◀───────────────────────────────────────── stream
  the app runs the tool calls, dice and gates as it does now
```

The GM loop, the gates, the judges and the dice do not change. This is a new
provider behind the same two functions every other provider uses.

### Sign-in and tokens

- A new Rust module holds the whole flow: the loopback listener, PKCE, the
  first-time client registration (`dynamic_agent_client`, then the issued id is
  saved), a stable per-install host id, refresh, and revocation.
- Tokens are written to a file in the app's data folder that only the user can
  read. They never enter `localStorage`, sync, exports, feedback or logs.
- The webview asks Rust for a current access token just before a request and
  keeps it in memory only. Access tokens last an hour; refresh tokens 30 days,
  renewed on each refresh. Refreshes run one at a time.
- A dead refresh token asks the player to sign in again. It never moves the
  turn to a paid provider.

### The request

`providerCall.ts` needs a translator, because the app speaks Chat Completions
and this route speaks Responses:

- System messages go in `instructions`; the route rejects `system` items.
- The history goes in `input`, tool calls and results as their Responses items.
- Tools are function tools, grouped as the preview requires (in namespaces or
  an `additional_tools` item).
- Every request sends `store: false` and `stream: true`. Calls that want one
  whole answer collect the stream.
- `temperature`, `top_p` and `max_output_tokens` are not sent. **The Response
  Length setting will not apply to these models.**
- There is no `previous_response_id` over HTTP, so the full history is sent
  each round, as for every other provider.

### Errors

| What OpenAI says | What the app does |
|---|---|
| Usage limit reached (429, or mid-stream) | Stops the turn, links to Manage usage, does not guess a reset time |
| Usage unavailable (503) | Retries a few times with a pause |
| Plan, region or workspace not eligible (403) | Says so and keeps the other models usable |
| Unsupported request field (400) | Stops; this is our bug and goes in the Debug Logs |

## 5. Rules for other play

- **Background helpers** (judges, memory keeper, director, summaries) do not
  use the plan unless the player turns on one switch that says they will. This
  is the terms' consent rule and matches decision 12. A player with no API keys
  who leaves it off plays without those helpers, and Settings says so.
- **Online multiplayer:** not used, host or guest (as decision 29).
- **Party mode and couch co-op:** see question 2.
- **Web build:** not offered.

## 6. What the test showed (2026-12-26)

`scripts/spike-chatgpt-plan.mjs` signed in on the author's plan, made eleven
small requests to `gpt-6.3-astra` and signed out. All eleven succeeded.

| Question | Result |
|---|---|
| Sign-in on `127.0.0.1:1455`, first-time registration, sign-out | Works |
| Function tools | Work in a namespace, in an `additional_tools` item **and at the top level**, although the docs ask for grouping. The app should still group them |
| Several calls in one reply | Works (two rolls) |
| Sending results back with `store: false` | Works |
| `tool_choice: "required"` | Accepted, and a call came back where none was needed |
| Reasoning effort | `low` and `high` accepted; `high` returned encrypted reasoning |
| Structured JSON output | Works |
| `prompt_cache_key` | Accepted, but **the second identical 3,800-token prompt was not served from cache** |
| Models listed | gpt-6.3-astra, 6.2-astra, 6.2-sol, 6.1-terra, 6.1-sol, 6-astra, 6-sol, 6-luna, 5.6-luna |
| Time for one small request | 2 to 3.5 seconds |

The route can run the game master.

Still open:

- **Caching.** Two requests seconds apart is a thin test. A game turn sends a
  large prompt several times, so without caching the plan's limit will run out
  much sooner. Measure it again with a real turn's prompt.
- **Replaying reasoning between tool rounds.** The tool rounds returned no
  reasoning item, so there was nothing to replay.
- **A full-size turn:** the whole tool list, the real prompt and its speed.
- **Another plan or model.** One account and one model were tested.

Since the build (2026-12-26): the request is made in Rust
(`src-tauri/src/chatgpt_plan.rs`), not in the webview, so the file table below
is as designed, not as built. The Game Designer offers the plan models too.

## 7. Files that change

| File | Change |
|---|---|
| `src-tauri/src/chatgpt_auth.rs` (new), `build.rs`, `lib.rs`, `capabilities/default.json`, `Cargo.toml` | Sign-in, token file, commands; allow `api.openai.com` and `auth.openai.com` |
| `app/misc/chatgptPlan.ts` (new) | Status, model list, request and stream translation, errors |
| `app/misc/providerCall.ts`, `providerFetch.ts`, `ai_prices.ts` | New provider `chatgpt-plan`, no key, $0 |
| `app/misc/reasoningTiers.ts`, `layerSettings.ts` | Fall back off-desktop and online; the helpers switch |
| `app/components/ChatGptPlanPanel.tsx` (new), `AIConfigTab.tsx`, `ModelSelect.tsx`, `app/story/page.tsx` | Settings card, picker labels, usage line |
| `tests/` | Translator, fallbacks, errors, and that no token reaches storage or logs |
| Privacy page, `CLAUDE.md`, `decisions.md` | Say what is sent to OpenAI and kept on the device |

## 8. Order of work

1. ~~Spike: sign-in and the basic checks.~~ Done, see section 6.
2. Provider and translator, with tests.
3. Settings, pickers, errors and sign-out.
4. A played session on the desktop build, with the author's go.

An implementation plan with signatures is written after this design is
approved.

## 9. Not covered

- **Antigravity** (its command-line tool `agy` 1.6.4 has structured output and
  an agent-protocol mode, so it may be technically possible). No documented route like this one was found, Google has
  [suspended accounts over third-party tools](https://github.com/google-gemini/gemini-cli/discussions/20632),
  and reports disagree about running its command line inside another app.
  Antigravity can still play the game from its own window through the
  [local MCP server](local-mcp-setup.md).
- **Phones**, for the reason in section 3.
- **The Game Designer** and picture generation. The Designer can follow once
  the provider works; this route has no image generation.

## 10. Questions for the author

1. **The licence.** Will you add an open-source licence to the repository, and
   keep this route in a free app only? *Recommended: yes, choose a licence
   first.* Without one, "open-source" is doubtful; "locally hosted" may still
   cover a desktop app, but no page defines it. The choice also lets others
   reuse the code, so it is yours to make.
2. **Party mode**, where friends' phones add lines to the game on your PC.
   *Recommended: switch this route off there.* The Claude route allows it
   (decision 30), but OpenAI's terms forbid sharing plan usage and no page says
   whether this counts.

The third question, whether to run the test, was answered yes (decision 268).
