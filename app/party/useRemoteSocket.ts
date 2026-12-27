import { useCallback, useEffect, useRef, useState } from "react";
import { deliverVoice } from "./VoiceInput";

// What the PC says is on its screen (remoteControls.ts, snapshot()).
export interface RemoteScreen {
  page: string;
  title: string;
  busy: boolean;
  field: string;
  composer: boolean;
  choices: string[];
  recent: string[];
  party: boolean;
  ready: boolean;
  players: string[];
  options: string[] | null;
  playing: string;
  // Read-aloud is running, or still being made.
  stoppable: boolean;
  volume: number;
}

export interface RemoteSocket {
  screen: RemoteScreen | undefined;
  offline: boolean;
  send: (json: string) => boolean;
  act: (action: string, value?: string | number) => boolean;
  // Shown at once; the PC's next snapshot confirms it.
  setVolume: (volume: number) => void;
}

// Pairs this phone with the PC and keeps the line open. The id it pairs with
// is kept, so the same phone gets back in after a dropped connection.
export function useRemoteSocket(token: string): RemoteSocket {
  const socket = useRef<WebSocket | null>(null);
  const [screen, setScreen] = useState<RemoteScreen>();
  const [offline, setOffline] = useState(false);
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

  const send = useCallback((json: string) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(json);
    return true;
  }, []);
  const act = useCallback(
    (action: string, value?: string | number) => send(JSON.stringify({ action, value })),
    [send],
  );
  const setVolume = useCallback((volume: number) => {
    setScreen(prev => prev && { ...prev, volume });
    act("volume", volume);
  }, [act]);
  return { screen, offline, send, act, setVolume };
}
