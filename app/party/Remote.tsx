import { useEffect, useRef, useState } from "react";
import { ArrowLeft, House, Library, MousePointer2, Volume2 } from "lucide-react";
import VoiceInput, { deliverVoice } from "./VoiceInput";

interface Screen {
  page: string;
  field: string;
  composer: boolean;
  choices: string[];
  recent: string[];
  party: boolean;
  ready: boolean;
  options: string[] | null;
  playing: string;
  volume: number;
}

const button = "flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-ys-border bg-ys-surface px-3 text-sm font-medium active:bg-ys-accent/20 disabled:opacity-40";

export default function Remote({ token }: { token: string }) {
  const socket = useRef<WebSocket | null>(null);
  const [screen, setScreen] = useState<Screen>();
  const [draft, setDraft] = useState("");
  const [offline, setOffline] = useState(false);
  const gesture = useRef({ x: 0, y: 0, distance: 0, scroll: false });
  useEffect(() => {
    let closed = false, retry = 0, last = Date.now();
    const key = "eaRemoteId";
    const id = localStorage.getItem(key) || Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(key, id);
    function connect() {
      const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws?t=" + encodeURIComponent(token));
      socket.current = ws;
      last = Date.now();
      ws.onopen = () => ws.send("pair:" + id);
      ws.onmessage = event => {
        if (closed || deliverVoice(event.data)) return;
        const data = JSON.parse(event.data);
        if (data.type === "screen") {
          last = Date.now();
          setScreen(data);
          setOffline(false);
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setOffline(true);
        setScreen(undefined);
        retry = window.setTimeout(connect, 2500);
      };
    }
    connect();
    const timer = setInterval(() => {
      if (Date.now() - last > 14000) socket.current?.close();
      else if (socket.current?.readyState === WebSocket.OPEN) socket.current.send("ping");
    }, 5000);
    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(timer);
      socket.current?.close();
    };
  }, [token]);

  function send(json: string) {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(json);
    return true;
  }
  const act = (action: string, value?: string | number) => send(JSON.stringify({ action, value }));
  return <main className="min-h-dvh bg-ys-bg text-ys-text">
    <div className="mx-auto max-w-md space-y-3 px-4 pb-12 pt-5">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">EA remote</h1>
        <span role="status" className="rounded-full bg-ys-accent/15 px-3 py-1 text-sm text-ys-accent">
          {screen ? "Connected · " + (screen.page.slice(1) || "Home") : offline ? "Reconnecting…" : "Pairing…"}
        </span>
      </header>
      {offline && <p>Check your Wi-Fi. If the desktop restarted or another phone paired, turn the remote off and on and scan again.</p>}
      <fieldset disabled={!screen} className="space-y-3">
        <nav className="flex gap-2">
          <button className={button} onClick={() => act("back")}><ArrowLeft size={17}/>Back</button>
          <button className={button} onClick={() => act("go", "/")}><House size={17}/>Home</button>
          <button className={button} onClick={() => act("go", "/library")}><Library size={17}/>Library</button>
        </nav>
        <div className="flex h-[clamp(150px,27dvh,300px)] touch-none select-none overflow-hidden rounded-3xl border border-ys-border bg-ys-surface"
          onPointerDown={e => {
            if (!e.isPrimary) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = { x: e.clientX, y: e.clientY, distance: 0, scroll: e.clientX > e.currentTarget.getBoundingClientRect().right - 54 };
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
          }}>
          <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-linear-to-br from-ys-accent/10 to-transparent text-ys-muted">
            <MousePointer2 size={26}/><span className="text-sm">Swipe to move · Tap to click</span>
          </div>
          <div className="grid w-[54px] place-items-center border-l border-ys-border text-xs text-ys-muted"><span>↕ Scroll</span></div>
        </div>
        <div className="flex gap-2">
          <button className={button} onClick={() => act("dismiss")}>Esc</button>
          <button className={button} onClick={() => act("tap")}>Click</button>
          <button className={button} onClick={() => act("enter")}>Enter</button>
        </div>
        {!!screen?.recent.length && <section className="space-y-2">
          <h2 className="text-sm font-semibold text-ys-muted">Continue playing</h2>
          {screen.recent.map((title,i) => <button key={i} className={button + " w-full"} onClick={() => act("recent", title)}>{title}</button>)}
        </section>}
        {screen?.page.startsWith("/story") && <div className="flex gap-2">
          <button className={button} onClick={() => act("party")}>{screen.party ? "Show invite QR" : "Party mode"}</button>
          {screen.party && <button className={button} disabled={!screen.ready} onClick={() => act("partyGo")}>Play queued turn</button>}
        </div>}
        {screen?.options && <select aria-label="Desktop selection" className="w-full rounded-xl bg-ys-surface p-3" value="" onChange={e => act("select", Number(e.target.value))}>
          <option value="" disabled>Choose an option</option>
          {screen.options.map((label,i) => <option key={i} value={i}>{label}</option>)}
        </select>}
        {screen?.choices.map((choice,i) => <button key={i} className={button + " w-full justify-start py-3 text-left"} onClick={() => act("choice", choice)}>{choice}</button>)}
        {(!screen?.party || screen.field) && <section className="space-y-2 rounded-2xl border border-ys-border p-3">
          <textarea id="remote-text" className="w-full rounded-xl bg-ys-surface p-3" rows={2} maxLength={10000}
            value={draft} placeholder={screen?.field || "Select a text box on the TV"} onChange={e => setDraft(e.target.value)} />
          <VoiceInput field="remote-text" send={send} onText={text => setDraft(prev => [prev,text].filter(Boolean).join(" "))}/>
          <button className="min-h-12 w-full rounded-xl bg-ys-accent font-semibold text-ys-on-accent disabled:opacity-40" disabled={!screen?.field}
            onClick={() => { if (act("type", draft)) setDraft(""); }}>Replace text on TV</button>
          {screen?.composer && <button className={button + " w-full"} onClick={() => {
            if (draft.trim()) act("type", draft);
            act("submit");
            setDraft("");
          }}>{draft.trim() ? "Send action" : "Send TV draft"}</button>}
        </section>}
        <section className="space-y-3 rounded-2xl border border-ys-border p-3">
          <label className="flex items-center gap-3 text-sm"><Volume2 size={19}/> Narration
            <input type="range" min="0" max="1" step=".05" className="min-w-0 flex-1" value={screen?.volume ?? 1}
              onChange={e => { if (screen) setScreen({ ...screen, volume: +e.target.value }); act("volume", +e.target.value); }}/>
          </label>
          <div className="flex gap-2">
            {["Previous sentence", screen?.playing || "Read aloud", "Next sentence", "Stop reading aloud"].map((item,i) =>
              <button key={i} aria-label={item} className={button} onClick={() => act("play", item)}>{["Prev",item,"Next","Stop"][i]}</button>)}
          </div>
        </section>
      </fieldset>
    </div>
  </main>;
}
