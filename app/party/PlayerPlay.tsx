"use client";

import { useEffect, useState } from "react";
import type { PartySocket } from "./usePartySocket";
import { PARTY_MAX_LINE_CHARS, type PlayerView } from "../misc/party/protocol";
import { PhonePanel } from "./PhoneFrame";
import PhoneSceneLine from "./PhoneSceneLine";
import { textOnPlayerColor } from "../misc/multiplayer/palette";
import RequestCard from "./RequestCard";
import TextRow from "./TextRow";
import { useDraft } from "./VoiceInput";
import { choiceButton, label, primaryButton } from "./phoneStyles";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

// The Play tab: whatever this player can do right now, and nothing else. In
// order: answer the GM, say something, or take the spotlight. The spotlight can
// change hands while the GM writes; lines wait until it is done.
export default function PlayerPlay({
  socket,
  view,
  me,
  active,
}: {
  socket: PartySocket;
  view: PlayerView;
  me: NonNullable<PlayerView["me"]>;
  active: boolean;
}) {
  const { send, sendClip } = socket;
  const { text, setText, voice } = useDraft(sendClip, PARTY_MAX_LINE_CHARS);
  const lockEnd = socket.viewAt + (view.seats.find((s) => s.id === me.id)?.lockoutMs ?? 0);
  // The clock only runs while a lockout does, so it can be older than the
  // view that reported one: never count from before the view arrived.
  const now = Math.max(useNow(lockEnd > socket.viewAt), socket.viewAt);
  const lockedMs = Math.max(0, lockEnd - now);
  const holder = view.seats.find((s) => s.id === view.spotlightHolderId) ?? null;
  const mine = holder?.id === me.id;
  const generating = view.turn === "generating";
  const sceneLine = <PhoneSceneLine scene={view.scene} />;

  if (view.requests.length > 0) {
    return (
      <PhonePanel id="play" active={active}>
        {sceneLine}
        {view.requests.map((request) => (
          <RequestCard key={request.requestId} request={request} send={send} sendClip={sendClip} />
        ))}
      </PhonePanel>
    );
  }

  const count = view.queue.length;
  const queue = count > 0 && !generating && (
    <div className="space-y-2.5 group-data-[keyboard=true]/frame:hidden">
      <ul className="max-h-24 space-y-1 overflow-y-auto px-1 text-[15px] leading-snug" aria-label="Lines in this turn">
        {view.queue.map((line) => (
          <li key={line.id} className="flex items-baseline gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: line.color }} aria-hidden="true" />
            <span className="min-w-0 break-words">
              <b className="font-semibold">{line.name}</b> {line.text}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className={primaryButton} onClick={() => send({ type: "go" })}>
        Play the turn ({count} {count === 1 ? "line" : "lines"})
      </button>
    </div>
  );

  if (mine) {
    return (
      <PhonePanel
        id="play"
        active={active}
        dock={
          <>
            <TextRow
              value={text}
              onChange={setText}
              maxLength={PARTY_MAX_LINE_CHARS}
              placeholder="What do you do?"
              voice={voice}
              canSend={!generating}
              sendLabel="Add to the turn"
              onSend={() => {
                if (send({ type: "line", text: text.trim(), kind: "typed" })) setText("");
              }}
            />
            {queue}
          </>
        }
      >
        {sceneLine}
        {generating ? (
          <div className="my-auto space-y-1 text-center">
            <p className="text-lg">The GM is writing…</p>
            <p className="text-ys-muted">You can get your next line ready.</p>
          </div>
        ) : view.choices.length > 0 ? (
          <>
            <h2 className={label}>Say what you do, or pick one</h2>
            {view.choices.map((choice, i) => (
              <button
                key={i}
                type="button"
                className={choiceButton}
                onClick={() => send({ type: "line", text: choice, kind: "choice" })}
              >
                {choice}
              </button>
            ))}
          </>
        ) : (
          <p className="my-auto text-center text-lg text-ys-muted">
            Everyone&apos;s listening. Type or say what you do.
          </p>
        )}
      </PhonePanel>
    );
  }

  return (
    <PhonePanel id="play" active={active} dock={queue || undefined}>
      {sceneLine}
      <div className="my-auto flex flex-col items-center gap-4 text-center">
        {lockedMs > 0 ? (
          <Lockout ms={lockedMs} total={view.cooldownMs} color={me.color} />
        ) : (
          <button
            type="button"
            className="grid size-48 place-items-center rounded-full p-6 text-[21px] font-bold leading-tight active:scale-95 motion-safe:transition-transform"
            style={{ backgroundColor: me.color, color: textOnPlayerColor(me.color) }}
            onClick={() => send({ type: "spotlight_take" })}
          >
            Take the spotlight
          </button>
        )}
        <p className="text-ys-muted">
          {lockedMs > 0
            ? `${holder ? holder.name : "Someone"} took the spotlight. You can take it back soon.`
            : holder
              ? `This takes it from ${holder.name}.`
              : generating
                ? "The GM is writing. Take it now to go first."
                : "Then say what you do."}
        </p>
      </div>
    </PhonePanel>
  );
}

// The spotlight button's shape while it is out of reach, filling as the wait ends.
function Lockout({ ms, total, color }: { ms: number; total: number; color: string }) {
  const radius = 90;
  const around = 2 * Math.PI * radius;
  const left = Math.min(1, ms / Math.max(1, total));
  return (
    <div className="relative grid size-48 place-items-center">
      <svg viewBox="0 0 192 192" className="absolute inset-0" aria-hidden="true">
        <circle cx="96" cy="96" r={radius} fill="none" strokeWidth="8" className="stroke-ys-surface-2" />
        <circle
          cx="96"
          cy="96"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={around}
          strokeDashoffset={around * left}
          transform="rotate(-90 96 96)"
        />
      </svg>
      <span className="text-4xl font-bold tabular-nums">{Math.ceil(ms / 1000)} s</span>
    </div>
  );
}
