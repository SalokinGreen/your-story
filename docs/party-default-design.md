# Party mode on by default, and the new phone screens: design

**Status:** approved to build, 2026-12-27 (decision 283). Decisions 280–282
in [`decisions.md`](decisions.md). How it is built:
[`party-default-plan.md`](party-default-plan.md). Builds on
[`party-mode-design.md`](party-mode-design.md) and
[`phone-remote.md`](phone-remote.md). Working mockup:
[`mockups/party-phone.html`](mockups/party-phone.html).

## 1. What changes

1. Opening a story in the desktop app opens its table too. Nobody has to find
   Party Mode in the menu first (decision 280).
2. Until a phone takes a seat, solo play is exactly what it is today.
3. The remote and the player's screen become one design with tabs at the
   bottom (decisions 281, 282).

## 2. Ready and live

Today an open table has side effects even when nobody is at it: the party
strip appears, the solo mic goes, automatic portraits stop, and the ChatGPT
and Antigravity plans are blocked. Opening it for everyone needs two states.

| | Ready | Live |
|---|---|---|
| When | the story is open, no phone has a seat | from the first phone that takes a seat |
| The PC's screen | the solo screen, plus a phone button in the header | the party strip, as today |
| Mic, voice bubbles, automatic portraits | as without a table | as in party mode today |
| ChatGPT and Antigravity plans | in use | paused, with today's notice |
| Rolls and questions | on the PC | on the named player's phone |

- **Live starts between turns.** Someone who joins while the GM is writing has
  a seat at once, but the PC switches when that turn ends, so no turn changes
  model halfway.
- **Live lasts** when phones sleep or drop off. It ends when the last seat is
  removed, the table is closed, or the story is left.
- **Closing the table** keeps it closed until the story is opened again.
- **Online play** still excludes the table. No table opens while a room is
  open, or for an online guest.
- **If the automatic start fails** (no network, no free port), nothing pops up.
  The header button shows the reason and Try again.

**The switch** is Settings → Game → "Open a party table with every story", on
by default, kept on this PC and not synced. It shows only in the desktop app.
Off means today's behaviour: Open the table in the story menu.

**The way in** is a phone button in the story header, beside ☰, in the desktop
app only. It opens the existing Join window with the QR code.

**Safety is unchanged.** The server still needs the QR token, a home-network
address and the right origin, and serves only the phone page. What is new is
that it listens whenever a story is open. The remote already listens from Home,
so Windows should not ask about the firewall a second time.

## 3. The phone screens

Both phones use one frame: a header that says where you are and what is
happening, one job in the middle, and tabs at the bottom. Nothing on the main
tab needs scrolling in normal use. Colours are the phone's own theme (decision
140); the player's colour is the one strong field, and it fills the header when
the spotlight is theirs.

### 3.1 The remote

| Tab | Holds |
|---|---|
| **Play** | in a story: the suggested choices, one text box with a mic and Send, and the narration bar. Elsewhere: Continue playing, Library, Home |
| **Touchpad** | the pad, full height, with a scroll strip, and Back, Esc and Enter under it. When a text box or list is selected on the PC, typing or its options appear above the tabs |
| **Party** | Show the invite QR on the PC, who is at the table, and Play the turn once lines are queued |
| **More** | Home, Library, narration volume, theme |

- The separate Click button goes: tapping the pad already clicks.
- "Replace text on TV" and "Send TV draft" become one **Send** in a story. In
  any other field the button says **Put on PC**.
- The header names the story and shows "The GM is writing…" during a turn.

### 3.2 The player's screen

| Tab | Holds |
|---|---|
| **Play** | the spotlight; when it is yours, the text box, mic and suggestions. The queued lines and **Play the turn** sit just above the tabs |
| **Story** | the latest narration, full height, in reading size |
| **Character** | the player's sheet |
| **Table** | who is here, the campaign as players may see it, theme |

- **A roll or a question from the GM takes over Play**, whatever tab is open,
  and Play carries a dot until it is answered.
- **Go** becomes **Play the turn**, on the phone only.
- The join form keeps its fields: name, colour, play style, or an open seat.

### 3.3 The mic

One mic button replaces "Dictate" and "Voice clip". It offers **Record a clip**
(transcribed by Mistral through the PC, as today) and **Use my keyboard's mic**.

### 3.4 On every screen

Buttons are at least 44 px. Text boxes are 16 px, so iPhones do not zoom in.
The tab bar clears the home indicator and hides while the keyboard is up. Tabs
are real tabs for a screen reader, and the spotlight is said in words as well as
colour.

## 4. Not in this

- **A table that survives leaving the story.** Its link changes each time, so
  players scan again after the PC leaves and reopens a story, as today.
- Always-listening voice, and joining from the Android app (PR P2).
- New powers for phones. What a player's phone is sent does not change, and
  `buildPlayerView` is not touched.
