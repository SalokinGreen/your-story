import { Pause, Play, SkipBack, SkipForward, Square } from "lucide-react";
import { choiceButton, label, secondaryButton } from "./phoneStyles";
import type { RemoteScreen, RemoteSocket } from "./useRemoteSocket";

// The Play tab's middle: what to do next in a story, or a story to open.
export function RemotePlay({ screen, act }: { screen: RemoteScreen; act: RemoteSocket["act"] }) {
  if (!screen.page.startsWith("/story")) {
    return (
      <>
        {screen.recent.length > 0 ? (
          <>
            <h2 className={label}>Continue playing</h2>
            {screen.recent.map((title, i) => (
              <button key={i} type="button" className={choiceButton} onClick={() => act("recent", title)}>
                {title}
              </button>
            ))}
          </>
        ) : (
          <p className="my-auto text-center text-ys-muted">
            Use the touchpad to browse, or go Home to pick up a recent story.
          </p>
        )}
      </>
    );
  }
  if (screen.busy) {
    return <p className="my-auto text-center text-lg text-ys-muted">The GM is writing. Watch the PC.</p>;
  }
  return (
    <>
      <h2 className={label}>What do you do?</h2>
      {screen.choices.length > 0 ? (
        screen.choices.map((choice, i) => (
          <button key={i} type="button" className={choiceButton} onClick={() => act("choice", choice)}>
            {choice}
          </button>
        ))
      ) : (
        <p className="my-auto text-center text-ys-muted">Type or say your action below.</p>
      )}
    </>
  );
}

// Read-aloud on the PC: one play or pause button, with the sentence either side.
export function NarrationBar({ screen, act }: { screen: RemoteScreen; act: RemoteSocket["act"] }) {
  // Nothing to play yet, but something to stop: the voice is being made.
  const making = !screen.playing && screen.stoppable;
  const main = screen.playing || (making ? "Getting ready…" : "Read aloud");
  const pausing = main === "Pause";
  const started = pausing || main.startsWith("Resume");
  const side = secondaryButton + " px-0";
  return (
    <div className="flex gap-2 group-data-[keyboard=true]/frame:hidden">
      <button type="button" aria-label="Previous sentence" disabled={!started} className={side} onClick={() => act("play", "Previous sentence")}>
        <SkipBack size={21} />
      </button>
      <button type="button" disabled={making} className={secondaryButton + " grow-[2.4] whitespace-nowrap"} onClick={() => act("play", main)}>
        {pausing ? <Pause size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
        {main.startsWith("Resume") ? "Resume" : main}
      </button>
      <button type="button" aria-label="Next sentence" disabled={!started} className={side} onClick={() => act("play", "Next sentence")}>
        <SkipForward size={21} />
      </button>
      {screen.stoppable && (
        <button type="button" aria-label="Stop reading aloud" className={side} onClick={() => act("play", "Stop reading aloud")}>
          <Square size={19} />
        </button>
      )}
    </div>
  );
}
