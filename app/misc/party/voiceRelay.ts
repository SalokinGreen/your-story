import type { PartyBridge } from "./partyBridge";

export const MAX_CLIP = 3 * 1024 * 1024;
export const CHUNK = 120000;
const formats: Record<string, string> = {
  "audio/webm": "webm", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
  "audio/ogg": "ogg", "audio/aac": "aac", "audio/3gpp": "3gp",
};

export function clipExtension(type: string) {
  return Object.hasOwn(formats, type) ? formats[type] : undefined;
}

// Only completed clips from a seated player or the paired remote reach STT.
export class VoiceRelay {
  private uploads = new Map<string, { id: string; data: string; mime: string }>();
  private busy = new Set<string>();
  constructor(
    private bridge: PartyBridge,
    private transcribe: (chunks: string[], mime: string) => Promise<string>,
  ) {}

  drop(client: string) {
    this.uploads.delete(client);
  }

  receive(client: string, json: string, allowed: boolean) {
    if (!json.startsWith('{"type":"voice",')) return false;
    let msg;
    try { msg = JSON.parse(json); } catch { return true; }
    const { id, data, mime, first, last } = msg;
    if (typeof id !== "string" || id.length > 64 || typeof data !== "string" ||
        data.length > CHUNK || typeof mime !== "string" || !clipExtension(mime)) return true;
    const reply = (result: { transcript?: string; error?: string }) =>
      this.bridge.send({ kind: "client", id: client }, JSON.stringify({ type: "voiceResult", id, ...result })).catch(() => {});
    if (first) this.drop(client);
    const upload = first ? { id, data: "", mime } : this.uploads.get(client);
    if (!upload || id !== upload.id) return true;
    if (!allowed || this.busy.has(client) || this.busy.size >= 3) {
      this.drop(client);
      void reply({ error: !allowed ? "Ask the host to enable party voice clips." :
        "Voice is busy. Try again shortly." });
      return true;
    }
    upload.data += data;
    if (upload.data.length > MAX_CLIP * 4 / 3) {
      this.drop(client);
      void reply({ error: "Clip too large." });
    } else if (!last) {
      this.uploads.set(client, upload);
    } else {
      this.drop(client);
      this.busy.add(client);
      void this.transcribe([upload.data], upload.mime)
        .then(transcript => reply(transcript ? { transcript } : { error: "No speech detected." }))
        .catch(() => reply({ error: "Check desktop STT and the Mistral key, or try keyboard dictation." }))
        .finally(() => this.busy.delete(client));
    }
    return true;
  }
}
