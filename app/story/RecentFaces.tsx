import React, { useEffect, useRef, useState } from "react";
import { DynamicIcon } from "../components/DynamicIcon";
import { useStoredImage } from "../components/StoryImage";
import { useBackHandler } from "../misc/useBackHandler";
import { faceWindow, readWindow, type RecentFace } from "../misc/recentFaces";

const positions = ["Above narration", "Above reply", "Beside narration", "Hide"];

export function useCastPreferences() {
  const [placement, setPlacement] = useState(() => {
    try {
      const n = Number(localStorage.getItem("cast.position"));
      return positions[n] ? n : 0;
    } catch {
      return 0;
    }
  });
  const [size, setSize] = useState(readWindow);
  // Moving the row remounts it, so the new one takes focus back.
  const refocus = useRef(false);
  function change(position: number, turns: number) {
    refocus.current = position !== placement;
    setPlacement(position);
    setSize(faceWindow(turns));
    try {
      localStorage.setItem("cast.position", String(position));
      localStorage.setItem("cast.window", String(faceWindow(turns)));
    } catch {
      /* Session-only when device storage is disabled. */
    }
  }
  // True once after a move.
  function takeRefocus() {
    const due = refocus.current;
    refocus.current = false;
    return due;
  }
  return { placement, size, change, takeRefocus };
}

function Picture({ face, large = false }: { face: RecentFace; large?: boolean }) {
  const view = useStoredImage(face.portrait);
  const [failed, setFailed] = useState<string[]>([]);
  const src = [view.status === "ready" ? view.url : undefined, face.custom].find(
    (url) => url && !failed.includes(url)
  );
  return (
    <span
      className={
        "mx-auto flex items-center justify-center overflow-hidden bg-ys-border " +
        (large ? "aspect-square w-full rounded-xl text-5xl" : "size-11 rounded-full text-lg")
      }
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-cover object-top"
          onError={() => setFailed((old) => [...old, src])}
        />
      ) : (
        face.symbol ? (
          <DynamicIcon name={face.symbol} className={large ? "size-16" : "size-6"} />
        ) : (
          Array.from(face.label)[0]
        )
      )}
    </span>
  );
}

type PanelProps = ReturnType<typeof useCastPreferences> & {
  faces: RecentFace[];
  typing: boolean;
  repair?: (id: string) => void;
};

// Empty means nothing on screen, and the panel's viewer state goes with it.
export function RecentFaces(props: PanelProps) {
  return props.faces.length ? <CastPanel {...props} /> : null;
}

function CastPanel({
  faces,
  placement,
  size,
  change,
  typing,
  repair,
  takeRefocus,
}: PanelProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [selected, select] = useState<RecentFace>();
  const [isOpen, setOpen] = useState(false);
  // Escape, the backdrop, Close and Android back all end in the dialog's own
  // close event, which is what clears the state.
  useBackHandler(isOpen, () => dialog.current?.close());
  useEffect(() => {
    if (takeRefocus()) opener.current?.focus();
    // On mount only: the row has just arrived in its new place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const side = placement === 2;
  const collapsed = placement === 3 || (placement === 1 && typing);
  function open(face?: RecentFace) {
    select(face);
    setOpen(true);
    dialog.current?.showModal();
  }
  const tiles = faces.map((face) => (
    <button
      type="button"
      key={face.npcId ?? "alias:" + face.label}
      aria-label={face.label}
      onClick={() => open(face)}
      className="w-20 shrink-0 rounded-lg p-1 text-center text-xs hover:bg-ys-border focus-visible:outline-ys-accent"
    >
      <Picture face={face} />
      <span className="mt-1 block truncate">{face.label}</span>
    </button>
  ));
  return (
    <section
      aria-label="Recently mentioned"
      className={
        "min-h-0 shrink-0 border-ys-border text-ys-text " +
        (side ? "md:w-28 md:overflow-y-auto md:border-l" : "border-b")
      }
    >
      <button
        ref={opener}
        type="button"
        className="block min-h-9 w-full px-3 text-left text-xs font-semibold text-ys-accent"
        aria-haspopup="dialog"
        onClick={() => open()}
      >
        {placement === 3 ? "Cast" : "Recently mentioned (" + faces.length + ")"} ▾
      </button>
      {!collapsed && (
        <div
          className={
            side
              ? "hidden md:flex flex-col items-center"
              : "flex max-h-[20dvh] overflow-auto px-2 pb-1 [@media(max-height:480px)]:hidden"
          }
        >
          {tiles}
        </div>
      )}
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-label={selected?.label ?? "Recently mentioned"}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className="fixed inset-x-0 bottom-0 top-auto mx-auto max-h-[85dvh] w-full max-w-sm overflow-auto rounded-t-2xl bg-ys-surface text-ys-text backdrop:bg-ys-bg/80 md:inset-0 md:m-auto md:rounded-2xl"
      >
        <div className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <strong className="break-all">{selected?.label ?? "Recently mentioned"}</strong>
            <button
              type="button"
              className="min-h-11 px-2 text-ys-accent"
              onClick={() => dialog.current?.close()}
            >
              Close
            </button>
          </div>
          {selected ? (
            <>
              <Picture face={selected} large />
              <p className="break-words text-sm">{selected.excerpt}</p>
              {selected.npcId && repair && (selected.portrait || selected.custom) && (
                <button
                  type="button"
                  className="min-h-11 text-ys-accent"
                  onClick={() => {
                    dialog.current?.close();
                    repair(selected.npcId!);
                  }}
                >
                  Manage portrait
                </button>
              )}
            </>
          ) : (
            <>
              <label className="flex items-center justify-between">
                Position
                <select
                  className="min-h-11 bg-ys-bg"
                  value={placement}
                  onChange={(e) => {
                    dialog.current?.close();
                    change(Number(e.target.value), size);
                  }}
                >
                  {positions.map((name, i) => (
                    <option key={name} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center justify-between">
                Narration turns
                <select
                  className="min-h-11 bg-ys-bg px-3"
                  value={size}
                  onChange={(e) => change(placement, Number(e.target.value))}
                >
                  {Array.from({ length: 10 }, (_, i) => (
                    <option key={i}>{i + 1}</option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap justify-center">{tiles}</div>
            </>
          )}
        </div>
      </dialog>
    </section>
  );
}
