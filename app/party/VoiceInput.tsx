import { useEffect, useRef, useState } from "react";
import { Mic, AudioLines } from "lucide-react";
import { CHUNK, MAX_CLIP, clipExtension } from "../misc/party/voiceRelay";

export function deliverVoice(data: string) {
  if (!data.startsWith('{"type":"voiceResult",')) return false;
  window.dispatchEvent(new CustomEvent("ea-transcript", { detail: JSON.parse(data) }));
  return true;
}

export default function VoiceInput({ send, onText, disabled, field }: {
  send: (json: string) => boolean;
  onText: (text: string) => void;
  disabled?: boolean;
  field: string;
}) {
  const [pending, setPending] = useState("");
  const [hint, setHint] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!pending) return;
    const receive = (event: Event) => {
      const result = (event as CustomEvent).detail;
      if (result.id !== pending) return;
      setPending("");
      setHint(result.error || "Review your words before sending.");
      if (result.transcript) onText(result.transcript);
    };
    window.addEventListener("ea-transcript", receive);
    return () => window.removeEventListener("ea-transcript", receive);
  }, [pending, onText]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending("");
      setHint("No response. Try keyboard dictation.");
    }, 60000);
    return () => clearTimeout(timer);
  }, [pending]);

  async function upload(clip: File) {
    if (!clip.size || clip.size > MAX_CLIP || !clipExtension(clip.type)) {
      setHint("Use a short audio clip under 3 MB, or dictate with your keyboard.");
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

  return <div className="space-y-2">
    <div className="flex gap-2">
      <button type="button" disabled={disabled || !!pending}
        className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-ys-accent/15 font-semibold text-ys-accent disabled:opacity-40"
        onClick={() => {
          document.getElementById(field)?.focus();
          setHint("Tap the microphone on your phone keyboard to dictate.");
        }}><Mic size={19}/> Dictate</button>
      <button type="button" disabled={disabled || !!pending} onClick={() => file.current?.click()}
        className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-ys-border disabled:opacity-40">
        <AudioLines size={19}/> {pending ? "Transcribing…" : "Voice clip"}
      </button>
    </div>
    <input hidden ref={file} type="file" accept="audio/*" capture="user" onChange={e => {
      const clip = e.target.files?.[0];
      e.target.value = "";
      if (clip) void upload(clip);
    }}/>
    <p role="status" className="text-xs text-ys-muted">{hint || "Voice clips go via the PC to Mistral for transcription."}</p>
  </div>;
}
