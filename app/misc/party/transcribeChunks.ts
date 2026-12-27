import { PARTY_MAX_TAKE_BYTES } from "./protocol";
import { sttFetch } from "../sttFetch";
import { clipExtension } from "./voiceRelay";

function base64ToBlob(chunks: string[], mimeType: string): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = chunks.map((chunk) => {
    const bin = atob(chunk);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  });
  return new Blob(parts, { type: mimeType });
}

// A phone's recorded take, transcribed on the desktop with its own key, as
// the couch bubbles do (the phone needs no key).
export async function transcribeChunks(
  chunks: string[],
  mimeType: string,
  mistralKey: string,
): Promise<string> {
  if (typeof window !== "undefined" && localStorage.getItem("sttEnabled") === "false") {
    throw new Error("Speech-to-text is turned off on the desktop");
  }
  if (!mistralKey) throw new Error("The desktop has no Mistral key for speech-to-text");
  const blob = base64ToBlob(chunks, mimeType);
  if (blob.size < 1000) return "";
  if (blob.size > PARTY_MAX_TAKE_BYTES) throw new Error("That recording is too long");
  const form = new FormData();
  form.append("audio", blob, "recording." + (clipExtension(mimeType) ?? "webm"));
  form.append("mistralKey", mistralKey);
  const response = await sttFetch(form);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Couldn't transcribe that");
  }
  const data = await response.json();
  return typeof data.transcript === "string" ? data.transcript : "";
}
