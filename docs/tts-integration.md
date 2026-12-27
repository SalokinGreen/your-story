# Text-to-Speech (TTS) Integration

## Overview

The app reads the story aloud through **ElevenLabs only** (decision 278), on
its v4 models: **Eleven v4 Turbo** (the default) and **Eleven v4**. It is BYOK:
the player's own ElevenLabs key, from Settings. Cartesia was removed on
2026-12-27 and DeepInfra's Kokoro/Orpheus before that, in July 2026.

## Features

✅ **Real-time narration** - Listen to AI-generated story content  
✅ **Two models** - Eleven v4 Turbo (fast) or Eleven v4 (most expressive)  
✅ **19 built-in voices plus custom voice IDs** from ElevenLabs' voice library  
✅ **Playback controls** - Play, pause/resume, and stop audio  
✅ **TTS-friendly text cleaning** - Strips markdown formatting, emoji, and
misc Unicode symbols, and converts markdown tables into short spoken
sentences instead of leaving raw `| a | b |` syntax for the engine to
stumble over  
✅ **Chunked generation** - Handles long text with intelligent, sentence-boundary-aware splitting into small chunks for fast time-to-first-audio  
✅ **Streaming playback** - Starts playing as soon as the first chunk is ready, instead of waiting for the whole narration to finish generating  
✅ **Live auto-narration** - The TTS button doubles as the auto-narrate switch: activating it starts reading sentence-by-sentence as the GM is still streaming the response (in addition to reading whatever's already on screen), instead of waiting for the whole turn to finish  
✅ **Non-destructive stop** - Stopping playback mid-generation only silences it; the remaining audio keeps generating in the background so a later press resumes right where you left off, instead of throwing away work in progress  
✅ **Responsive UI** - Works on mobile and desktop

## TTS Models

Facts read from ElevenLabs' docs on 2026-12-27
([models](https://elevenlabs.io/docs/overview/models),
[v4](https://elevenlabs.io/docs/overview/capabilities/text-to-speech/eleven-v4),
[API pricing](https://elevenlabs.io/pricing/api)).

| Model | `model_id` | List price per 1M characters | Speed |
| --- | --- | --- | --- |
| Eleven v4 Turbo (default) | `eleven_v4_turbo` | $40 | ~100 ms median |
| Eleven v4 | `eleven_v4` | $80 | not published |

Turbo is the default because it matches the price and speed of the Flash v2.5
model it replaced. Both take two voice settings only, `stability` and
`similarity_boost`; v4 has no style or speed setting and no SSML. v4 does
support inline audio tags such as `[whispers]`; the app does not use them, and
`cleanTextForTTS()` strips square brackets.

## Voices

`app/misc/ttsVoices.ts` holds the list. ElevenLabs' Default voices **stop
working on December 31, 2026**, so the app offers their "Infinity"
replacements, with the IDs from
[ElevenLabs' table](https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices).
The default is Janet, ElevenLabs' replacement for Rachel (its ID comes from
[a third party's API check](https://github.com/withceleste/celeste-python/pull/509)).
The replacement for Callum is left out because its ID is reported to return 404.

- `resolveVoiceId()` moves a saved Default voice to its replacement and reads a
  Cartesia UUID as the default voice. For Antoni, Adam, Josh and Sam the
  replacement is this app's own pick, since ElevenLabs gives no ID.
- `resolveTTSModel()` reads the older builds' `elevenlabs` and `cartesia` as v4
  Turbo.
- ElevenLabs' docs say Voice Library voices are not available through the API on
  its free plan, and the Infinity voices live there, so a free key may be refused.
- A cloned voice made before v4 may need retraining to sound right on it.

## Implementation

### Components

**`app/components/TTSControls.tsx`**

- Main TTS UI component - a single toggle button (activate/stop/resume/replay)
- Activating the button turns on the persistent `ttsAutoGenerate` setting
  (so future streamed turns start reading themselves too) *and* starts
  reading whatever text is on screen right now - see "Live Auto-Narration"
  below
- Stopping playback mid-generation doesn't cancel the in-flight
  request/stream - it mutes playback while letting the remaining audio keep
  generating in the background, so a later press resumes immediately with
  everything that's ready instead of regenerating from scratch - see
  "Stop vs. Mute" below
- Handles voice/model selection, playback, and audio state
- Uses the player's `elevenlabsKey`
- Integrates with NotificationContext for user feedback
- Runs a live, sentence-by-sentence auto-narration pipeline when auto-narrate
  is enabled and `storyTextReady` is false (narration still streaming) - see
  "Live Auto-Narration" below

**`app/components/APIKeysModal.tsx`**

- Settings UI for TTS configuration and the ElevenLabs key
- Model selector (v4 Turbo/v4)
- Voice dropdown; the voice is kept on a model switch, since both models share voices
- Volume slider and auto-generate toggle

**`app/components/CustomVoiceManager.tsx`**

- Free-form list of extra voice IDs, shared across both models
- Refuses an entry that is not shaped like an ElevenLabs ID, and hides saved Cartesia ones

### API Routes

**`app/api/tts/generate/route.ts`** → **`app/misc/ttsCall.ts`**

- POST endpoint to generate speech from text
- Accepts: `text` (string), `voiceId` (string), `model` ("eleven_v4_turbo" | "eleven_v4"), `elevenlabsKey`
- Automatically chunks long text at sentence boundaries
- Streams the response body: each chunk's MP3 audio is sent as soon as it's generated, framed as `[4-byte big-endian length][chunk bytes]` (see `frameChunk()`/`generateTTSAudioStream()` in `ttsCall.ts`), instead of waiting for every chunk and concatenating one big buffer. `TTSControls.tsx` reads the frames off the stream and starts playing chunk 0 as soon as it arrives.
- The very first chunk is still awaited before any bytes are streamed, so a bad/rate-limited key fails with a normal JSON error (400/429/403) exactly as before, rather than a half-streamed response
- Fully BYOK - no server-side coin deduction happens for TTS; the request 400s if the key is missing

### Pricing

Defined in `app/misc/ai_prices.ts` (`TTS_MODELS`). These are cost *estimates*
only, used for the optional cost-preview UI - since TTS is BYOK, the actual
amount billed depends on the user's own plan with that provider:

- **Eleven v4 Turbo**: $40 / 1M characters
- **Eleven v4**: $80 / 1M characters

## Usage

1. Go to **Settings** (gear icon) → **API Keys** tab, add your ElevenLabs key
2. Go to **Settings** → **Voice** tab, enable TTS
3. Choose a model: Eleven v4 Turbo or Eleven v4
4. Select a voice from the dropdown (or add a custom voice ID)
5. Adjust volume as needed
6. Optionally enable auto-generate for automatic narration
7. On story pages, click "TTS" button to generate and play audio

## Configuration

TTS settings are stored in localStorage:

| Key               | Description                   | Default                  |
| ----------------- | ------------------------------ | ------------------------ |
| `ttsEnabled`      | TTS feature toggle            | `true`                    |
| `ttsModel`        | Selected model                | `"eleven_v4_turbo"`       |
| `ttsLastVoice`    | Selected voice ID             | `"eLDc7xhWxG2FElT3kUTj"`  |
| `ttsVolume`       | Playback volume (0-1)         | `1.0`                     |
| `ttsAutoGenerate` | Auto-narrate new content - also flipped to `true` by activating the TTS button | `false` |
| `ttsCustomVoices` | Custom voice IDs (JSON array) | `[]`                      |

The API key (`elevenlabsKey`) lives in `APIKeysContext`, also
backed by localStorage.

## Technical Details

### Audio Generation Flow

1. User clicks "TTS" button - this also flips the persistent `ttsAutoGenerate` setting on
2. Component shows loading state
3. POST request sent to `/api/tts/generate` with text, voiceId, model, and the ElevenLabs key
4. `generateTTSAudioStream()` runs `cleanTextForTTS()` (strips markdown, emoji/symbols, converts tables) and splits the result into 500-character chunks so the first request comes back fast
5. ElevenLabs is called in parallel for each chunk and returns raw MP3 bytes
6. The first chunk's audio is awaited, then streamed to the client frame-by-frame as each subsequent chunk finishes (still generated in parallel behind the scenes, just emitted in order)
7. `TTSControls.tsx` parses frames off the response stream and plays chunk 0 in the `<audio>` element the moment it lands, queuing later chunks to play back-to-back via `onended` as they arrive
8. Playback finishes once the last chunk has played and the stream has closed

### Stop vs. Mute

Pressing the button while it's active (playing or loading) always stops
*playback* immediately, but only cancels the underlying generation if
nothing was left to generate anyway:

- If audio is still being generated (a manual whole-text stream mid-flight,
  or a live auto-narration session while the GM is still streaming), the
  press **mutes** rather than aborts: `playbackMutedRef`/`isMuted` go true,
  `onChunkArrived` keeps appending arriving chunks to the cached queue but
  stops auto-playing them, and the underlying fetch/stream keeps running to
  completion in the background.
- Pressing the button again while muted **resumes**: if audio has already
  arrived it starts playing from chunk 0 immediately (same as Replay);
  otherwise it shows the loading state and plays chunk 0 the moment
  `onChunkArrived` delivers it.
- This means a mid-stream Stop never throws away in-flight work - the
  common case is a player wanting a moment of quiet, not to cancel
  narration outright.

### Live Auto-Narration

When `ttsAutoGenerate` is on, narration doesn't wait for the GM's response to
finish before starting - it reads along as the response streams in:

1. `app/story/page.tsx` exposes `storyTextReady` (narrower than the older
   `loadingStage`): `false` from the moment a turn's narration starts
   streaming, `true` once that narration's own text is final (independent of
   the tool-execution/choice-generation phase that runs afterward).
2. `TTSControls.tsx` watches `storyTextReady` flip to `false` and, if
   auto-narrate is on, starts a live session: as `text` grows with each
   streamed token, `extractCompleteSentences()` splits off every
   newly-completed sentence (same `. `/`! `/`? ` boundary heuristic as the
   server's chunk splitter) and queues each one as its own
   `/api/tts/generate` request.
3. Sentence requests are dispatched **sequentially** (not in parallel) so
   audio always arrives - and therefore plays - in the same order the
   sentences were written, even though each request can take a different
   amount of time to complete.
4. Each request's resulting audio is pushed into the same ordered playback
   queue the manual, whole-text flow uses, so the button UI (spinner ->
   Stop -> Replay) behaves identically either way, and pressing the button
   while a live session is playing always stops (mutes) it - `disabled`
   blocks *starting* something new, never stops/mutes/resumes something
   already active. See "Stop vs. Mute" above - muting a live session lets
   the remaining sentences keep generating in the background exactly like
   the manual flow does.
5. When `storyTextReady` flips back to `true`, whatever trailing partial
   sentence is left (no closing punctuation yet, since the stream just
   ended there) is flushed as one final request.

### Text Processing

`cleanTextForTTS()` in `app/misc/ttsCall.ts` automatically:

- Removes markdown symbols (`#`, `*`, `_`, `~`, `` ` ``)
- Removes horizontal rules (`---`, `***`, `___`) and blockquote (`>`) markers
- Converts links `[text](url)` to just `text`
- Removes hidden text (`||spoilers||`)
- Converts GFM pipe tables into short spoken sentences (`| Name | HP |` /
  `| Goblin | 7 |` becomes "Name: Goblin, HP: 7."), and neutralizes any
  other stray `|` characters
- Strips emoji and pictographic symbols (`\p{Extended_Pictographic}`, flag
  sequences, skin-tone modifiers) plus arrows, geometric shapes, dingbats,
  and enclosed-alphanumeric symbol blocks that read aloud as garbage
- Reduces multiple newlines to double newlines
- Removes brackets that may confuse TTS
- Trims whitespace
- Limits to 10,000 characters total (truncated before cleaning)

Covered by `tests/ttsTextCleaning.test.ts`.

### Chunking Strategy

- 500 character chunks for both models
- Small chunk sizes are deliberate: only the *first* chunk gates
  time-to-first-audio (the rest generate in parallel behind it), so keeping
  it short is what makes both the manual and live-narration paths start
  playing quickly instead of waiting on one large request
- Splits at sentence boundaries when possible
- Falls back to paragraph → newline → space boundaries

## Environment Variables

None required for TTS specifically - it is BYOK, so the
key comes from the request body (`elevenlabsKey`,
from `APIKeysContext`/localStorage), not a server env var.

## Error Handling

- Missing API key → 400 error with notification
- Invalid text → 400 error
- Rate limit → 429 error with retry message
- Auth failure → 401/403 error
- Chunk errors → Continues with remaining chunks (unless first chunk fails)

## Testing

To test TTS:

1. Start dev server: `npm run dev`
2. Navigate to Settings → API Keys tab, add an ElevenLabs key
3. Navigate to Settings → Voice tab, enable TTS and select model/voice
4. Go to a story and generate content
5. Click "TTS" and verify audio plays
6. Test pause/stop controls
7. Try both models (v4 Turbo, v4)

## Credits

- **ElevenLabs**: [Eleven v4](https://elevenlabs.io/v4)
- **Integration**: Cartesia/ElevenLabs added July 2026, DeepInfra's Kokoro/Orpheus removed July 2026, Cartesia removed and v4 adopted December 2026
