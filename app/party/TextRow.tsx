"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Keyboard, LoaderCircle, Mic } from "lucide-react";
import { useVoiceClip } from "./VoiceInput";
import { roundButton } from "./phoneStyles";

// The phone's one text box: a field that grows, a mic, and Send. The page runs
// over plain HTTP, where a browser gives no live microphone, so the mic offers
// the two ways that do work.
export default function TextRow({
  value,
  onChange,
  placeholder,
  maxLength,
  disabled,
  sendClip,
  onSend,
  sendLabel = "Send",
  // Send as words rather than an arrow, where an arrow would mislead.
  wordy,
  canSend = true,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  maxLength: number;
  disabled?: boolean;
  sendClip: (json: string) => boolean;
  // Left out where a button of its own sends the answer.
  onSend?: () => void;
  sendLabel?: string;
  wordy?: boolean;
  canSend?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const voice = useVoiceClip(sendClip, (words) =>
    onChange([value, words].filter(Boolean).join(" ").slice(0, maxLength)),
  );
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight + 2, 120) + "px"; // 2 for its border
  }, [value, placeholder]);
  const sendable = !!onSend && !disabled && canSend && !!value.trim();

  return (
    <div className="space-y-2">
      {menu && (
        <div className="grid gap-1 rounded-2xl bg-ys-surface-2 p-1.5" role="group" aria-label="Speak instead of typing">
          <button
            type="button"
            className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-left active:bg-ys-surface"
            onClick={() => {
              setMenu(false);
              file.current?.click();
            }}
          >
            <AudioLines size={20} aria-hidden="true" />
            <span>
              Record a clip
              <span className="block text-sm text-ys-muted">The PC sends it to Mistral to write out</span>
            </span>
          </button>
          <button
            type="button"
            className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-left active:bg-ys-surface"
            onClick={() => {
              setMenu(false);
              field.current?.focus();
              voice.setHint("Tap the mic on your keyboard and speak.");
            }}
          >
            <Keyboard size={20} aria-hidden="true" />
            Use my keyboard&apos;s mic
          </button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={field}
          rows={1}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="min-h-12 min-w-0 flex-1 resize-none rounded-3xl border border-ys-border bg-ys-surface px-4 py-[11px] text-base leading-6 text-ys-text placeholder:text-ys-muted disabled:opacity-40"
        />
        <button
          type="button"
          disabled={disabled || voice.busy}
          aria-label={voice.busy ? "Writing out your clip" : "Speak"}
          aria-expanded={menu}
          onClick={() => setMenu((open) => !open)}
          className={`${roundButton} bg-ys-surface-2 text-ys-text`}
        >
          {voice.busy ? (
            <LoaderCircle size={21} className="animate-spin motion-reduce:animate-none" />
          ) : (
            <Mic size={21} />
          )}
        </button>
        {onSend && (
          <button
            type="button"
            disabled={!sendable}
            aria-label={wordy ? undefined : sendLabel}
            onClick={onSend}
            className={
              wordy
                ? "min-h-12 shrink-0 rounded-3xl bg-ys-accent px-4 font-semibold text-ys-on-accent active:opacity-80 disabled:opacity-40"
                : `${roundButton} bg-ys-accent text-ys-on-accent`
            }
          >
            {wordy ? sendLabel : <ArrowUp size={22} />}
          </button>
        )}
      </div>
      <input
        hidden
        ref={file}
        type="file"
        accept="audio/*"
        capture="user"
        onChange={(e) => {
          const clip = e.target.files?.[0];
          e.target.value = "";
          if (clip) void voice.upload(clip);
        }}
      />
      {voice.hint && (
        <p role="status" className="px-1 text-sm text-ys-muted">
          {voice.hint}
        </p>
      )}
    </div>
  );
}
