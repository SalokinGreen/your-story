import { useState } from "react";
import { Ellipsis, House, Library, MessageSquare, Mouse, QrCode, Users, Volume2 } from "lucide-react";
import { PhoneFrame, PhonePanel, type PhoneTab } from "./PhoneFrame";
import PhoneTheme from "./PhoneTheme";
import RemotePad from "./RemotePad";
import { NarrationBar, RemotePlay } from "./RemotePlay";
import TextRow from "./TextRow";
import { useDraft } from "./VoiceInput";
import { useRemoteSocket } from "./useRemoteSocket";
import { choiceButton, label, primaryButton, secondaryButton, tile } from "./phoneStyles";

type TabId = "play" | "pad" | "party" | "more";
const TABS: PhoneTab<TabId>[] = [
  { id: "play", label: "Play", icon: MessageSquare },
  { id: "pad", label: "Touchpad", icon: Mouse },
  { id: "party", label: "Party", icon: Users },
  { id: "more", label: "More", icon: Ellipsis },
];
const PAGES: Record<string, string> = { "/library": "Library", "/creator": "Game Designer" };
const MAX_TEXT = 10000;

export default function Remote({ token }: { token: string }) {
  const { screen, offline, send, act, setVolume } = useRemoteSocket(token);
  const [tab, setTab] = useState<TabId>("play");
  const { text: draft, setText: setDraft, voice } = useDraft(send, MAX_TEXT);
  const inStory = !!screen?.page.startsWith("/story");
  const status = !screen
    ? offline ? "Reconnecting…" : "Pairing…"
    : screen.busy ? "The GM is writing…" : "Connected to your PC";

  const places = (
    <div className="flex gap-2">
      <button type="button" className={secondaryButton} onClick={() => act("go", "/")}>
        <House size={19} aria-hidden="true" /> Home
      </button>
      <button type="button" className={secondaryButton} onClick={() => act("go", "/library")}>
        <Library size={19} aria-hidden="true" /> Library
      </button>
    </div>
  );

  return (
    <PhoneFrame
      tabs={TABS}
      active={tab}
      onTab={setTab}
      header={
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold leading-snug">
            {screen?.title || PAGES[screen?.page ?? ""] || "Endless Adventure"}
          </h1>
          <p role="status" className={label}>{status}</p>
        </div>
      }
      notice={offline && !screen && (
        <p className="mx-4 rounded-2xl bg-ys-warning/15 px-4 py-3 text-sm text-ys-text">
          Check your Wi-Fi. If the PC restarted or another phone paired, turn the remote off and on
          there, then scan again.
        </p>
      )}
    >
      <fieldset disabled={!screen} className="contents">
        <PhonePanel
          id="play"
          active={tab === "play"}
          dock={inStory && screen ? (
            <>
              <TextRow
                value={draft}
                onChange={setDraft}
                maxLength={MAX_TEXT}
                placeholder={screen.composer ? "Or type an action" : screen.field || "Or type an action"}
                voice={voice}
                // While the GM writes there is nothing to send to: keep the draft.
                canSend={!!screen.field && !(screen.composer && screen.busy)}
                wordy={!screen.composer}
                sendLabel={screen.composer ? "Send" : "Put on PC"}
                onSend={() => {
                  if (!act("type", draft)) return;
                  if (screen.composer) act("submit");
                  setDraft("");
                }}
              />
              <NarrationBar screen={screen} act={act} />
            </>
          ) : places}
        >
          {screen && <RemotePlay screen={screen} act={act} />}
        </PhonePanel>

        <PhonePanel
          id="pad"
          active={tab === "pad"}
          dock={screen?.options ? (
            <div className="max-h-[38dvh] space-y-2 overflow-y-auto" role="group" aria-label="Choose an option">
              {screen.options.map((option, i) => (
                <button key={i} type="button" className={choiceButton} onClick={() => act("select", i)}>
                  {option}
                </button>
              ))}
            </div>
          ) : screen?.field && !screen.composer ? (
            <TextRow
              value={draft}
              onChange={setDraft}
              maxLength={MAX_TEXT}
              placeholder={screen.field}
              voice={voice}
              wordy
              sendLabel="Put on PC"
              onSend={() => {
                if (act("type", draft)) setDraft("");
              }}
            />
          ) : undefined}
        >
          <RemotePad send={send} act={act} />
          <div className="flex gap-2 group-data-[keyboard=true]/frame:hidden">
            <button type="button" className={secondaryButton} onClick={() => act("back")}>Back</button>
            <button type="button" className={secondaryButton} onClick={() => act("dismiss")}>Esc</button>
            <button type="button" className={secondaryButton} onClick={() => act("enter")}>Enter</button>
          </div>
        </PhonePanel>

        <PhonePanel
          id="party"
          active={tab === "party"}
          dock={inStory ? (
            <>
              <button type="button" className={secondaryButton + " w-full"} onClick={() => act("party")}>
                <QrCode size={20} aria-hidden="true" /> Show the invite QR on the PC
              </button>
              {screen?.party && (
                <button type="button" className={primaryButton} disabled={!screen.ready} onClick={() => act("partyGo")}>
                  Play the turn
                </button>
              )}
            </>
          ) : undefined}
        >
          {!inStory ? (
            <p className="my-auto text-center text-ys-muted">Open a story to play it together.</p>
          ) : screen?.players.length ? (
            <>
              <h2 className={label}>At the table</h2>
              {screen.players.map((name, i) => <p key={i} className={tile}>{name}</p>)}
            </>
          ) : (
            <p className="my-auto text-center text-ys-muted">
              Nobody has joined yet. Friends scan the invite with their own phones, on this Wi-Fi.
            </p>
          )}
        </PhonePanel>

        <PhonePanel id="more" active={tab === "more"}>
          {places}
          <label className="mt-3 block space-y-2">
            <span className={label}>Narration volume</span>
            <span className="flex min-h-11 items-center gap-3">
              <Volume2 size={21} aria-hidden="true" />
              <input
                type="range" min="0" max="1" step=".05"
                className="min-w-0 flex-1 accent-ys-accent"
                value={screen?.volume ?? 1}
                onChange={e => setVolume(+e.target.value)}
              />
            </span>
          </label>
          <div className="mt-3"><PhoneTheme /></div>
        </PhonePanel>
      </fieldset>
    </PhoneFrame>
  );
}
