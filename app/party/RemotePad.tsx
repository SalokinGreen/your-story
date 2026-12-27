import { useRef } from "react";
import { ArrowUpDown, MousePointer2 } from "lucide-react";
import type { RemoteSocket } from "./useRemoteSocket";

const SCROLL_STRIP = 54;

// The touchpad: drag to move the PC's pointer, tap to click, drag the right
// edge to scroll.
export default function RemotePad({ send, act }: Pick<RemoteSocket, "send" | "act">) {
  const gesture = useRef({ x: 0, y: 0, distance: 0, scroll: false });
  return (
    <div
      aria-label="Touchpad"
      className="flex min-h-40 flex-1 touch-none select-none overflow-hidden rounded-[26px] bg-ys-surface"
      onPointerDown={e => {
        if (!e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        gesture.current = { x: e.clientX, y: e.clientY, distance: 0,
          scroll: e.clientX > e.currentTarget.getBoundingClientRect().right - SCROLL_STRIP };
      }}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const g = gesture.current;
        const x = e.clientX - g.x, y = e.clientY - g.y;
        g.x = e.clientX;
        g.y = e.clientY;
        g.distance += Math.hypot(x, y);
        const speed = Math.min(7, 1 + Math.hypot(x, y) / 2);
        if (g.scroll) act("scroll", -y * 4);
        else send(JSON.stringify({ action: "move", x: x * speed, y: y * speed }));
      }}
      onPointerUp={e => {
        if (e.isPrimary && !gesture.current.scroll && gesture.current.distance < 7) act("tap");
      }}
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-ys-muted">
        <MousePointer2 size={26} aria-hidden="true" />
        <span className="text-[15px]">Swipe to move, tap to click</span>
      </div>
      <div className="grid place-items-center border-l border-ys-border text-ys-muted" style={{ width: SCROLL_STRIP }}>
        <ArrowUpDown size={22} aria-label="Scroll" />
      </div>
    </div>
  );
}
