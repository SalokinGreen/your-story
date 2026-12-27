/**
 * What the ElevenLabs request carries, and how a voice or model saved by an
 * older build (Cartesia, Flash v2.5, the Default voices ElevenLabs retires on
 * 2026-12-31) is read.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { TTS_MODELS } from "@/app/misc/ai_prices";
import { generateTTSAudioStream, type TTSRequestBody } from "@/app/misc/ttsCall";
import {
  DEFAULT_TTS_MODEL,
  DEFAULT_VOICE_ID,
  ELEVENLABS_VOICES,
  resolveTTSModel,
  resolveVoiceId,
} from "@/app/misc/ttsVoices";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function sentRequest(over: Partial<TTSRequestBody> = {}) {
  const fakeFetch = vi.fn(async () => new Response(new Uint8Array(8).fill(1), { status: 200 }));
  vi.stubGlobal("fetch", fakeFetch);
  const result = await generateTTSAudioStream({
    text: "The door opens onto a long hall.",
    elevenlabsKey: "fake-key",
    ...over,
  });
  if ("error" in result) throw new Error(`Expected success, got error: ${result.error}`);
  const [url, init] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit];
  return {
    url,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(init.body as string) as Record<string, unknown>,
  };
}

describe("the ElevenLabs request", () => {
  it("sends the default voice on v4 Turbo when nothing is chosen", async () => {
    const { url, headers, body } = await sentRequest();
    expect(url).toBe(
      `https://api.elevenlabs.io/v1/text-to-speech/${DEFAULT_VOICE_ID}?output_format=mp3_44100_128`,
    );
    expect(headers["xi-api-key"]).toBe("fake-key");
    expect(body).toEqual({
      text: "The door opens onto a long hall.",
      model_id: "eleven_v4_turbo",
      // v4 has no style or speed setting.
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
    });
  });

  it("sends the chosen model and a custom voice as they are", async () => {
    const { url, body } = await sentRequest({
      model: "eleven_v4",
      voiceId: "AbCdEfGhIjKlMnOpQrSt",
    });
    expect(body.model_id).toBe("eleven_v4");
    expect(url).toContain("/AbCdEfGhIjKlMnOpQrSt?");
  });

  it("asks for the ElevenLabs key when there is none", async () => {
    const result = await generateTTSAudioStream({ text: "Hello." });
    expect(result).toMatchObject({ status: 400, error: expect.stringContaining("ElevenLabs") });
  });
});

describe("choices saved by older builds", () => {
  it("offers only the two v4 models", () => {
    expect(Object.keys(TTS_MODELS)).toEqual(["eleven_v4_turbo", "eleven_v4"]);
  });

  it("reads an old, missing or unknown model as the default", () => {
    for (const saved of ["elevenlabs", "cartesia", "", null, undefined, "toString"]) {
      expect(resolveTTSModel(saved), String(saved)).toBe(DEFAULT_TTS_MODEL);
    }
    expect(resolveTTSModel("eleven_v4")).toBe("eleven_v4");
  });

  it("moves every voice the app used to bundle to one it offers now", () => {
    const old = [
      "21m00Tcm4TlvDq8ikWAM",
      "EXAVITQu4vr4xnSDxMaL",
      "ErXwobaYiN019PkySvjV",
      "pNInz6obpgDQGcFmaJgB",
      "TxGEqnHWrfWFTfGW9XjX",
      "yoZ06aMxZJJ28mfd3POQ",
      "AZnzlk1XvdvUeBnXmlld",
    ];
    for (const id of old) {
      expect(ELEVENLABS_VOICES[id], id).toBeUndefined();
      expect(ELEVENLABS_VOICES[resolveVoiceId(id)], id).toBeDefined();
    }
  });

  it("falls back to the default voice for a Cartesia UUID or nothing", () => {
    expect(resolveVoiceId("a0e99841-438c-4a64-b679-ae501e7d6091")).toBe(DEFAULT_VOICE_ID);
    expect(resolveVoiceId(null)).toBe(DEFAULT_VOICE_ID);
    expect(ELEVENLABS_VOICES[DEFAULT_VOICE_ID]).toBe("Janet");
  });
});
