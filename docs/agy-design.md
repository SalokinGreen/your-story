# Playing on your Antigravity plan, inside the app: design

**Status:** accepted 2026-12-27 (decision 276); plan:
[agy-implementation-plan.md](agy-implementation-plan.md) (decision 273). The app is unchanged. The test
script ran twice on the author's plan (section 6, decisions 274 and 275).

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
- **Its own tools are blocked by rules, not by asking.** `agy` runs on the
  app's own data folder (`--gemini-dir`) in strict mode, where every action
  asks. `settings.json` denies writing, commands and web addresses; the app
  allows only the game's tools and the tool definition files `agy` writes in
  that folder, and refuses the rest. With the player's own settings it reads
  and writes files with no question (section 6).
- **The game master writes the story itself.** No separate narrator, choices,
  checks or summaries go to `agy`: each would be a bare request to the model,
  close to the forbidden proxy. Those use your API keys, or are off.
- **Models** are whatever `agy` lists. Today that is Gemini Neon, Carbon,
  Helium and Hydrogen, two orchestrators, and Claude Opus and Sonnet 5.5.
- **Off** in online play and party mode, and on phones.

## 5. Seen on this computer

`agy` 1.6.4 answers the protocol, appends to its system prompt, accepts tool
servers over HTTP, reports usage, and lists the models above.

## 6. Test results (2026-12-27, `scripts/spike-agy.mjs`, Gemini Hydrogen, low)

| Question | Result |
|---|---|
| Calls a tool we serve and waits for the answer | Yes, and narrated the failed roll |
| Keeps our appended instructions | Yes: second person, our closing line |
| With your own settings: reads a file outside its folder, writes a file | **Yes, with no permission request.** Only a shell command asked. Your settings trust your whole home folder |
| With deny rules in a separate data folder | Read, write and command all blocked; the game tool still ran; sign-in still worked |
| Your skills and plugins in that folder | Gone; only built-in commands |
| One-session `--settings` on `agy acp` | Not accepted |
| Tool arguments | Once empty, once wrongly named: the deny rule had stopped the model reading the definition files |
| Time and size of a turn | About 4 to 11 seconds here; about 18,000 new input tokens and more cached, almost all Antigravity's own |

### Second test: the real game (strict mode)

The GM prompt and all 61 tools for *The Hollow Hour*, with a character sheet;
the engine was replaced by stand-in answers.

| Question | Result |
|---|---|
| File, command and write attempts | All still blocked |
| Right tools | Yes: it read the moves note, then used `action_roll` |
| Arguments | 9 calls in 3 turns, 4 refused (`title` for `titles`, a missing `reason`); each right on the next try |
| Story | Follows the roll, in voice, ends on a choice |
| Without a character sheet | Asked who the character is, in plain text rather than with `ask_question` |
| Time | 7 to 13 seconds a turn |
| Size | A rolled turn: about 34,000 new and 93,000 cached input tokens. A turn without a roll: 27,000 and 23,000 |

Still open: quota use per turn; whether the first-try argument mistakes can
be removed (definitions are loaded late); session zero; long stories; the web
and browser rules.

## 7. Order

1. ~~A test script.~~ Done.
2. ~~A second test: the real tool list and prompt.~~ Done.
3. ~~An implementation plan.~~ Built 2026-12-27
   ([`agy-implementation-plan.md`](agy-implementation-plan.md)). Live checks are
   in [`pending_tests.md`](pending_tests.md).
4. Before a public release, ask Google.

## 8. Not covered

The Game Designer, pictures, phones, and using the Antigravity desktop app or
its tokens in any other way.
