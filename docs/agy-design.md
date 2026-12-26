# Playing on your Antigravity plan, inside the app: design

**Status:** draft, 2026-12-27 (decision 273). Nothing is built, and no prompt
has been sent to a model.

## 1. What this is

You play in the app's own screen, and Antigravity on your computer (`agy`)
writes the game master's turns on your Google plan. Desktop only.

## 2. What Google allows

From the [terms](https://antigravity.google/terms), section 6, and the
[FAQ](https://antigravity.google/docs/faq):

- **Allowed:** the unmodified program "through its supported interfaces",
  including "wrapping it with a third-party user interface (e.g., via agent
  client protocol)".
- **Not allowed:** "repurposing the Antigravity harness to act as a raw model
  proxy for an external agent loop or inference backend", taking its sign-in
  tokens into another program, or sharing one person's plan with others.
- **Penalty:** suspension of Antigravity access; the terms say the wider
  Google account is not affected.

A [forum reply](https://discuss.ai.google.dev/t/can-a-third-party-desktop-app-run-the-official-antigravity-cli-with-the-user-s-own-google-ai-pro-ultra-subscription/190447)
says an app may not do this. The replier could not be confirmed as Google
staff, and the reply points at a FAQ section that is not there. The terms and
FAQ are the published rule; the reply is a reason to ask Google before a
public release.

## 3. The shape that follows from the rule

The Claude route asks the model for one step at a time and the app runs the
loop. With `agy` that would be the forbidden "external agent loop". So it is
turned round:

1. The app starts `agy acp` and opens a session.
2. The app offers the turn's game tools to that session as a local tool server.
3. The app sends the game master's prompt once.
4. **Antigravity runs its own loop.** It calls the tools; the engine rolls the
   dice and changes the story, as now.
5. Its final text is the turn's story.

This is the normal use of an agent with tools. That it falls on the allowed
side is our reading; Google has said nothing about a game.

## 4. How it works

- **Rust** (`antigravity.rs`, beside `claude_cli.rs`) runs the installed `agy`
  and speaks the protocol. It serves the tools on 127.0.0.1 with a new random
  key each turn and hands each call to the app. The app never reads Google's
  sign-in; you sign in with `agy login` yourself.
- **One new session per turn.** The app's saved story stays the only memory.
- **The app's gates** (session zero, the missing roll, dawn) become a second
  message in the same session. A tool call cannot be forced.
- **Its own tools are refused.** Every permission request for anything but a
  game tool is denied, and the session runs in an empty folder.
- **The game master writes the story itself.** No separate narrator, choices,
  checks or summaries go to `agy`: each would be a bare request to the model,
  close to the forbidden proxy. Those use your API keys, or are off.
- **Models** are whatever `agy` lists. Today that is Gemini Neon, Carbon,
  Helium and Hydrogen, two orchestrators, and Claude Opus and Sonnet 5.5.
- **Off** in online play and party mode, and on phones.

## 5. Seen on this computer (no prompt sent)

`agy` 1.6.4 answers the protocol, offers to append to its system prompt,
accepts tool servers over HTTP, reports usage, and lists the models above.

One thing was worse than hoped: with `--include-default-customizations=false`
the session still loaded your installed skills (ChatCut among them). A game
turn may carry your other Antigravity setup with it.

## 6. What only a live test can answer

It spends a little of your Antigravity quota.

| Question | If no |
|---|---|
| Does it call a dice tool we serve, and wait for the answer? | Stop: no route |
| Can its own file, command and web tools be kept out? | Stop unless refusals hold |
| Does it write story prose, not a coding assistant's reply? (our prompt can only be appended to its own) | Stop or accept the quality |
| Can your plugins and skills be kept out? | Say so in the panel |
| Time and quota for one turn | Decide whether it is playable |

## 7. Order

1. A test script: one session, one dice tool, one short scene, plus a request
   to read a file, which must be refused.
2. An implementation plan, if the answers allow it.
3. Before a public release, ask Google.

## 8. Not covered

The Game Designer, pictures, phones, and using the Antigravity desktop app or
its tokens in any other way.
