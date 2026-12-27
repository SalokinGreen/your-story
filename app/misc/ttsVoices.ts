/**
 * Which ElevenLabs voices the app offers, and how a saved voice or model
 * choice from an older build is read today. Pure, so the settings screen, the
 * player and the TTS call all use the same rules.
 */

import { TTS_MODELS, type TTSModelKey } from "@/app/misc/ai_prices";

/** v4 Turbo: the price and speed class of the Flash v2.5 model it replaced. */
export const DEFAULT_TTS_MODEL: TTSModelKey = "eleven_v4_turbo";

/** Janet, ElevenLabs' own replacement for Rachel, the app's old default. */
export const DEFAULT_VOICE_ID = "eLDc7xhWxG2FElT3kUTj";

/**
 * ElevenLabs' "Infinity" voices. They replace the Default voices, which stop
 * working on 2026-12-31
 * (https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices,
 * read 2026-12-27; every ID but Janet's is from that page's table). Janet's ID
 * is what the API returned for Rachel's
 * (https://github.com/withceleste/celeste-python/pull/509). The table's
 * replacement Callum is left out: its ID is reported to answer 404.
 */
export const ELEVENLABS_VOICES: Readonly<Record<string, string>> = {
  eLDc7xhWxG2FElT3kUTj: "Janet",
  gOupLcAkjEnguROwi4oS: "Darian - Warm Grounded Storyteller",
  "8dEUmyPMdDdK91vboYih": "Sawyer - Midnight Storyteller",
  "22N9cF8z0o7y23njdyaY": "Florence - Atmospheric Storyteller",
  WQP7cQUF5aAS6Axh5yaa: "Elara - Crisp Pro Narrator",
  dvbL7qkNGZY1IqPGZAjM: "Elowen - Upbeat Modern Narrator",
  "6WwXjDDEMyNmFG95zycZ": "Eldrin - Crisp British Baritone",
  OZ0L6eISlOejga3XjDFt: "Talia - Warm Soft Guide",
  FrS6cKLB1wg4WYgPa9GW: "Wyatt - Seasoned Mentor",
  "10NkTYmU7tSz3Kkl3Lex": "Kaelen - Amateur Warrior",
  jSuBIjxMKhqIfb0wCK1F: "Baxter - Dry Calm Aussie",
  fnYMz3F5gMEDGMWcH1ex: "Finley - Articulate Anchor",
  BFd5oBc2DDna33pSi4Gf: "Alicia - Polished Global Anchor",
  AaOhDHYJ1XLZk74lXhdE: "Caleb - Trusted Guide",
  ktkP7Nsj67dw2zcplQYt: "Lawrence - Bright and Informative",
  l7kNoIfnJKPg7779LI2t: "Eddie - Natural and Helpful",
  QtY3JBOUKEB5xzrRfOKc: "Maisie - Friendly Casual Neighbor",
  "7QN34D2r3hCNwbOYIeK0": "Warren - Effortless and Cool",
  g7LVvkPWALzPxOQbF6OE: "Jade - Upbeat and Natural",
};

/** A retired voice's ID, mapped to the voice that now speaks for it. */
const RETIRED_VOICES: Readonly<Record<string, string>> = {
  // The voices this app used to bundle. Rachel, Domi and Sarah (listed here as
  // "Bella") follow ElevenLabs' tables; for the rest ElevenLabs gives no ID, so
  // the closest voice above was chosen here.
  "21m00Tcm4TlvDq8ikWAM": DEFAULT_VOICE_ID, // Rachel
  EXAVITQu4vr4xnSDxMaL: "OZ0L6eISlOejga3XjDFt", // Sarah -> Talia
  AZnzlk1XvdvUeBnXmlld: "WQP7cQUF5aAS6Axh5yaa", // Domi -> Elara
  ErXwobaYiN019PkySvjV: "ktkP7Nsj67dw2zcplQYt", // Antoni -> Lawrence
  pNInz6obpgDQGcFmaJgB: "8dEUmyPMdDdK91vboYih", // Adam -> Sawyer
  TxGEqnHWrfWFTfGW9XjX: "gOupLcAkjEnguROwi4oS", // Josh -> Darian
  yoZ06aMxZJJ28mfd3POQ: "l7kNoIfnJKPg7779LI2t", // Sam -> Eddie
  // The other Default voices, which a player may have added by hand
  // (ElevenLabs' own replacements).
  CwhRBWXzGAHq8TQ4Fs17: "gOupLcAkjEnguROwi4oS", // Roger
  FGY2WhTYpPnrIDTdsKH5: "WQP7cQUF5aAS6Axh5yaa", // Laura
  IKne3meq5aSn9XLyUdCD: "jSuBIjxMKhqIfb0wCK1F", // Charlie
  JBFqnCBsd6RMkjVDRZzb: "6WwXjDDEMyNmFG95zycZ", // George
  SAz9YHcvj6GT2YYXdXww: "dvbL7qkNGZY1IqPGZAjM", // River
  SOYHLrjzK2X1ezoPC6cr: "10NkTYmU7tSz3Kkl3Lex", // Harry
  TX3LPaxmHKxFdv7VOQHJ: "ktkP7Nsj67dw2zcplQYt", // Liam
  Xb7hH8MSUJpSbSDYk0k2: "BFd5oBc2DDna33pSi4Gf", // Alice
  XrExE9yKIg1WjnnlVkGX: "QtY3JBOUKEB5xzrRfOKc", // Matilda
  bIHbv24MWmeRgasZH58o: "7QN34D2r3hCNwbOYIeK0", // Will
  cgSgspJ2msm6clMCkdW9: "g7LVvkPWALzPxOQbF6OE", // Jessica
  cjVigY5qzO86Huf0OWal: "l7kNoIfnJKPg7779LI2t", // Eric
  iP95p4xoKVk53GoZ742B: "AaOhDHYJ1XLZk74lXhdE", // Chris
  nPczCjzI2devNBz1zQrb: "8dEUmyPMdDdK91vboYih", // Brian
  onwK4e9ZLuTAKqWW03F9: "fnYMz3F5gMEDGMWcH1ex", // Daniel
  pFZP5JQG7iQjIQuC4Bku: "22N9cF8z0o7y23njdyaY", // Lily
  pqHfZKP75CvOlQylNhV4: "FrS6cKLB1wg4WYgPa9GW", // Bill
};

/** False for a Cartesia UUID, which older builds let a player save. */
export function isElevenLabsVoiceId(voiceId: string): boolean {
  return /^[A-Za-z0-9]{15,25}$/.test(voiceId);
}

/** The voice a saved ID means today; anything unusable is the default voice. */
export function resolveVoiceId(saved: string | null | undefined): string {
  if (!saved || !isElevenLabsVoiceId(saved)) return DEFAULT_VOICE_ID;
  return RETIRED_VOICES[saved] ?? saved;
}

/** Older builds saved "elevenlabs" (Flash v2.5) or "cartesia"; both read as the default. */
export function resolveTTSModel(saved: string | null | undefined): TTSModelKey {
  return saved && Object.keys(TTS_MODELS).includes(saved)
    ? (saved as TTSModelKey)
    : DEFAULT_TTS_MODEL;
}
