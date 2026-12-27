import { useEffect, useState } from "react";
import { CHUNK, MAX_CLIP, clipExtension } from "../misc/party/voiceRelay";

export function deliverVoice(data: string) {
  if (!data.startsWith('{"type":"voiceResult",')) return false;
  window.dispatchEvent(new CustomEvent("ea-transcript", { detail: JSON.parse(data) }));
  return true;
}

// Sends a recorded clip to the PC in pieces and waits for its words. Only the
// clip's own answer is used; the id tells several text boxes apart.
export function useVoiceClip(send: (json: string) => boolean, onText: (text: string) => void) {
  const [pending, setPending] = useState("");
  const [hint, setHint] = useState("");
  useEffect(() => {
    if (!pending) return;
    const receive = (event: Event) => {
      const result = (event as CustomEvent).detail;
      if (result.id !== pending) return;
      setPending("");
      setHint(result.error || "Check your words before sending.");
      if (result.transcript) onText(result.transcript);
    };
    window.addEventListener("ea-transcript", receive);
    return () => window.removeEventListener("ea-transcript", receive);
  }, [pending, onText]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending("");
      setHint("No answer from the PC. Try your keyboard's mic.");
    }, 60000);
    return () => clearTimeout(timer);
  }, [pending]);

  async function upload(clip: File) {
    if (!clip.size || clip.size > MAX_CLIP || !clipExtension(clip.type)) {
      setHint("Use a short audio clip under 3 MB, or your keyboard's mic.");
      return;
    }
    const id = Math.random().toString(36).slice(2);
    setPending(id);
    setHint("");
    try {
      const bytes = new Uint8Array(await clip.arrayBuffer());
      for (let i = 0; i < bytes.length; i += CHUNK * 3 / 4) {
        const part = bytes.subarray(i, i + CHUNK * 3 / 4);
        let binary = "";
        for (const byte of part) binary += String.fromCharCode(byte);
        if (!send(JSON.stringify({ type: "voice", id, mime: clip.type, data: btoa(binary),
          first: !i, last: i + part.length === bytes.length }))) throw Error();
      }
    } catch {
      setPending("");
      setHint("Couldn't send the recording. Check your connection.");
    }
  }

  return { upload, busy: !!pending, hint, setHint };
}
