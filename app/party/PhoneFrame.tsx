"use client";

import { useEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface PhoneTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  // Something on this tab is waiting for the player.
  dot?: boolean;
}

interface Viewport {
  height: number;
  top: number;
  keyboard: boolean;
}

// What the on-screen keyboard leaves visible. The page itself does not shrink
// under it, so the frame has to, or the text box ends up behind the keys.
function useViewport(): Viewport | null {
  const [viewport, setViewport] = useState<Viewport | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const read = () => {
      // Pinched in to read: leave the layout alone.
      if (vv.scale > 1.01) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === "text");
      const keyboard =
        typing && (vv.height < window.innerHeight - 120 || vv.height < window.screen.height * 0.6);
      setViewport({ height: vv.height, top: vv.offsetTop, keyboard });
    };
    read();
    vv.addEventListener("resize", read);
    vv.addEventListener("scroll", read);
    return () => {
      vv.removeEventListener("resize", read);
      vv.removeEventListener("scroll", read);
    };
  }, []);
  return viewport;
}

// One phone screen: a header, one panel at a time, and the tabs. The remote
// and the player's screen are both built from it.
export function PhoneFrame<T extends string>({
  header,
  headerStyle,
  notice,
  tabs,
  active,
  onTab,
  children,
}: {
  header: ReactNode;
  headerStyle?: CSSProperties;
  notice?: ReactNode;
  tabs: PhoneTab<T>[];
  active: T;
  onTab: (tab: T) => void;
  children: ReactNode;
}) {
  const viewport = useViewport();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const at = tabs.findIndex((t) => t.id === active);
    const next = tabs[(at + step + tabs.length) % tabs.length];
    onTab(next.id);
    document.getElementById("tab-" + next.id)?.focus();
  };
  return (
    <main
      data-keyboard={viewport?.keyboard ?? false}
      className="group/frame fixed inset-x-0 top-0 mx-auto flex h-dvh max-w-lg flex-col overflow-hidden bg-ys-bg text-ys-text"
      style={viewport ? { height: viewport.height, transform: `translateY(${viewport.top}px)` } : undefined}
    >
      <header
        className="flex shrink-0 items-center gap-3 px-5 pb-3.5 pt-[max(1.1rem,env(safe-area-inset-top))] transition-colors motion-reduce:transition-none"
        style={headerStyle}
      >
        {header}
      </header>
      {notice}
      {children}
      <nav
        role="tablist"
        aria-label="Screens"
        onKeyDown={onKeyDown}
        className="flex shrink-0 gap-1 border-t border-ys-border bg-ys-surface px-1.5 pb-[max(0.4rem,env(safe-area-inset-bottom))] pt-1.5 group-data-[keyboard=true]/frame:hidden"
      >
        {tabs.map(({ id, label, icon: Icon, dot }) => (
          <button
            key={id}
            id={"tab-" + id}
            type="button"
            role="tab"
            aria-selected={active === id}
            aria-controls={"panel-" + id}
            tabIndex={active === id ? 0 : -1}
            onClick={() => onTab(id)}
            className={`relative flex min-h-[54px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl text-[13px] ${
              active === id ? "bg-ys-surface-2 font-semibold text-ys-text" : "text-ys-muted"
            }`}
          >
            <Icon size={22} aria-hidden="true" />
            {label}
            {dot && (
              <span className="absolute left-1/2 top-1.5 ml-2 size-2.5 rounded-full bg-ys-warning">
                <span className="sr-only">waiting for you</span>
              </span>
            )}
          </button>
        ))}
      </nav>
    </main>
  );
}

// A tab's content: what scrolls, and what stays docked above the tabs. Every
// panel stays mounted, so half-typed text and scroll positions survive a look
// at another tab.
export function PhonePanel({
  id,
  active,
  children,
  dock,
}: {
  id: string;
  active: boolean;
  children: ReactNode;
  dock?: ReactNode;
}) {
  return (
    <section
      id={"panel-" + id}
      role="tabpanel"
      aria-labelledby={"tab-" + id}
      hidden={!active}
      className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-[18px] py-3">
        {children}
      </div>
      {dock && <div className="shrink-0 space-y-2.5 border-t border-ys-border px-3.5 py-2.5">{dock}</div>}
    </section>
  );
}
