"use client";

// The phone controller (docs/party-mode-design.md §4.3): a screen for one
// player at the table. It shows what that player may see and sends what they
// do; the desktop decides everything. It is its own small page: no story
// bundle or provider keys. It runs over plain HTTP from the desktop.

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { BookOpen, MessageSquare, User, Users } from "lucide-react";
import { usePartySocket, type PartySocket } from "./usePartySocket";
import { PARTY_MAX_NAME_CHARS, type PlayerView } from "../misc/party/protocol";
import { DEFAULT_JOIN_COLOR, textOnPlayerColor } from "../misc/multiplayer/palette";
import { PhoneFrame, PhonePanel, type PhoneTab } from "./PhoneFrame";
import PhoneTheme from "./PhoneTheme";
import PhoneSceneLine from "./PhoneSceneLine";
import PlayerPlay from "./PlayerPlay";
import PlayerTable from "./PlayerTable";
import Remote from "./Remote";
import { label, primaryButton, secondaryButton } from "./phoneStyles";

const PROFILE_STORAGE_KEY = "yourStoryPartyProfile";

interface Profile {
  name: string;
  color: string;
  archetype: string;
}

function loadProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

function saveProfile(profile: Profile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Next time the form starts empty.
  }
}

const noSubscription = () => () => {};

// The QR token, read without a hydration mismatch (the page is prerendered).
function useToken(): string | null {
  const search = useSyncExternalStore(
    noSubscription,
    () => location.search,
    () => "",
  );
  return new URLSearchParams(search).get("t");
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-ys-bg text-ys-text">
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
        {children}
        <div className="mt-auto pt-6">
          <PhoneTheme />
        </div>
      </div>
    </main>
  );
}

function ToastBanner({ text }: { text: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setShown(false), 4500);
    return () => clearTimeout(id);
  }, []);
  if (!shown) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-md rounded-2xl border border-ys-border bg-ys-surface-2 px-4 py-3 text-[15px] text-ys-text shadow-lg"
    >
      {text}
    </div>
  );
}

export default function PartyController() {
  const token = useToken();
  if (token && new URLSearchParams(location.search).has("remote")) return <Remote token={token} />;
  return <Table token={token} />;
}

function Table({ token }: { token: string | null }) {
  const socket = usePartySocket(token);
  const { view, state, toast } = socket;

  if (!token) {
    return (
      <Shell>
        <h1 className="mt-8 text-3xl font-semibold leading-tight">Endless Adventure</h1>
        <p className="text-ys-text">
          Scan the QR code on the table&apos;s screen to join. It opens this page with your link.
        </p>
      </Shell>
    );
  }

  if (state === "ended") {
    return (
      <Shell>
        <h1 className="mt-8 text-3xl font-semibold leading-tight">Disconnected</h1>
        <div className="space-y-3 text-base text-ys-text">
          <p>
            {socket.kickedReason?.includes("removed")
              ? "You were removed from the table."
              : "This seat is open on another screen, so this one was disconnected."}
          </p>
        </div>
        <button type="button" className={primaryButton} onClick={socket.retry}>
          Join again
        </button>
      </Shell>
    );
  }

  if (state === "failed") {
    return (
      <Shell>
        <h1 className="mt-8 text-3xl font-semibold leading-tight">Can&apos;t reach the table</h1>
        <div className="space-y-3 text-base text-ys-text">
          <p>Check that this phone is on the same Wi-Fi as the computer running Endless Adventure.</p>
          <p>
            If the table was closed and opened again, its link has changed: scan the QR code on the
            screen again.
          </p>
        </div>
        <button type="button" className={primaryButton} onClick={socket.retry}>
          Try again
        </button>
      </Shell>
    );
  }

  if (!view) {
    return (
      <Shell>
        <h1 className="mt-8 text-3xl font-semibold leading-tight">Endless Adventure</h1>
        <p className="text-ys-text">
          {state === "reconnecting" ? "Reconnecting to the table…" : "Joining the table…"}
        </p>
      </Shell>
    );
  }

  const notice = state !== "open" && (
    <p role="status" className="mx-4 rounded-2xl bg-ys-warning/15 px-4 py-2.5 text-sm text-ys-text">
      Reconnecting to the table…
    </p>
  );
  return (
    <>
      {view.me ? (
        <Seated socket={socket} view={view} me={view.me} notice={notice} />
      ) : (
        <Shell>
          {notice}
          <JoinForm socket={socket} view={view} />
        </Shell>
      )}
      {toast && <ToastBanner key={toast.id} text={toast.text} />}
    </>
  );
}

// ---------------------------------------------------------------- joining

function JoinForm({ socket, view }: { socket: PartySocket; view: PlayerView }) {
  const join = view.join;
  const [profile] = useState<Profile | null>(() => loadProfile());
  const [name, setName] = useState(profile?.name ?? "");
  const [color, setColor] = useState(profile?.color ?? join?.palette[0] ?? DEFAULT_JOIN_COLOR);
  const [archetype, setArchetype] = useState(profile?.archetype ?? "");

  if (!join) return null;

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    saveProfile({ name: trimmed, color, archetype });
    socket.send({
      type: "join",
      name: trimmed,
      color,
      archetype: join.archetypes.some((a) => a.id === archetype)
        ? (archetype as (typeof join.archetypes)[number]["id"])
        : undefined,
    });
  };

  return (
    <>
      <header className="mt-2">
        <p className={label}>You&apos;re joining</p>
        <h1 className="text-3xl font-semibold leading-tight">{view.storyName || "the table"}</h1>
      </header>

      {join.openSeats.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Are you one of these players?</h2>
          <div className="flex flex-wrap gap-2">
            {join.openSeats.map((seat) => (
              <button
                key={seat.id}
                type="button"
                className={`${secondaryButton} grow-0`}
                onClick={() => socket.send({ type: "join", name: "", color: "", seatId: seat.id })}
              >
                <span className="size-3 rounded-full" style={{ backgroundColor: seat.color }} aria-hidden="true" />
                {seat.name}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-5">
        <h2 className="text-lg font-semibold">
          {join.openSeats.length > 0 ? "Or join as someone new" : "Who are you?"}
        </h2>
        <label className="block space-y-1">
          <span className="text-sm text-ys-muted">Your name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={PARTY_MAX_NAME_CHARS}
            autoComplete="off"
            className="w-full min-h-[52px] rounded-2xl border border-ys-border bg-ys-surface px-4 text-base text-ys-text"
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
          />
        </label>
        <div className="space-y-1">
          <span className="text-sm text-ys-muted">Your colour</span>
          <div className="flex flex-wrap gap-3 pt-1.5">
            {join.palette.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Colour ${c}`}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                className={`size-11 rounded-full ${color === c ? "ring-[3px] ring-ys-text ring-offset-[3px] ring-offset-ys-bg" : ""}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-sm text-ys-muted">How do you like to play? (optional)</span>
          <select
            value={archetype}
            onChange={(e) => setArchetype(e.target.value)}
            className="w-full min-h-[52px] rounded-2xl border border-ys-border bg-ys-surface px-3 text-base text-ys-text"
          >
            <option value="" className="text-ys-text">
              No preference
            </option>
            {join.archetypes.map((a) => (
              <option key={a.id} value={a.id} className="text-ys-text">
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={primaryButton}
          style={{ backgroundColor: color, color: textOnPlayerColor(color) }}
          disabled={!name.trim()}
          onClick={submit}
        >
          Join the table
        </button>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- playing

type TabId = "play" | "story" | "character" | "table";

function Seated({
  socket,
  view,
  me,
  notice,
}: {
  socket: PartySocket;
  view: PlayerView;
  me: NonNullable<PlayerView["me"]>;
  notice: ReactNode;
}) {
  const [tab, setTab] = useState<TabId>("play");
  // A new roll or question brings the player back to Play, once.
  const waiting = view.requests[0]?.requestId;
  const [shownRequest, setShownRequest] = useState<string | undefined>(undefined);
  if (waiting !== shownRequest) {
    setShownRequest(waiting);
    if (waiting) setTab("play");
  }

  const holder = view.seats.find((s) => s.id === view.spotlightHolderId) ?? null;
  const generating = view.turn === "generating";
  const mine = holder?.id === me.id;
  const status = waiting
    ? "The GM is waiting for you"
    : generating
      ? "The GM is writing…"
      : mine
        ? "You have the spotlight"
        : holder
          ? `${holder.name} has the spotlight`
          : "The floor is open";

  const tabs: PhoneTab<TabId>[] = [
    { id: "play", label: "Play", icon: MessageSquare, dot: !!waiting },
    { id: "story", label: "Story", icon: BookOpen },
    { id: "character", label: "Character", icon: User },
    { id: "table", label: "Table", icon: Users },
  ];

  return (
    <PhoneFrame
      tabs={tabs}
      active={tab}
      onTab={setTab}
      notice={notice}
      headerStyle={mine ? { backgroundColor: me.color, color: textOnPlayerColor(me.color) } : undefined}
      header={
        <>
          <span
            className="grid size-11 shrink-0 place-items-center rounded-full border-2 text-lg font-bold"
            style={{ borderColor: mine ? "currentColor" : me.color }}
            aria-hidden="true"
          >
            {me.name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold leading-snug">{me.name}</h1>
            <p role="status" className={`truncate text-sm ${mine ? "" : "text-ys-muted"}`}>
              {status}
            </p>
          </div>
          {mine && (
            <button
              type="button"
              className="min-h-11 shrink-0 rounded-full border border-current px-4 text-[15px] active:opacity-70"
              onClick={() => socket.send({ type: "spotlight_release" })}
            >
              Let go
            </button>
          )}
        </>
      }
    >
      <PlayerPlay socket={socket} view={view} me={me} active={tab === "play"} />
      <PhonePanel id="story" active={tab === "story"}>
        <PhoneSceneLine scene={view.scene} />
        {view.narration ? (
          <p className="whitespace-pre-wrap break-words text-lg leading-relaxed">{view.narration}</p>
        ) : (
          <p className="my-auto text-center text-ys-muted">The story hasn&apos;t started yet.</p>
        )}
      </PhonePanel>
      <PhonePanel id="character" active={tab === "character"}>
        {view.sheet ? (
          <>
            <h2 className="text-xl font-semibold">{view.sheet.title}</h2>
            <p className="whitespace-pre-wrap break-words text-base leading-relaxed">{view.sheet.content}</p>
          </>
        ) : (
          <p className="my-auto text-center text-ys-muted">
            Your character sheet shows here once the GM has written it.
          </p>
        )}
      </PhonePanel>
      <PlayerTable view={view} me={me} active={tab === "table"} />
    </PhoneFrame>
  );
}
