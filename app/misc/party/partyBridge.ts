// The webview's side of party mode's LAN server (src-tauri/src/party_server.rs).
// Rust serves the phone page and relays WebSocket messages; this is the only
// place that talks to it. Everything it carries is opaque JSON text.
//
// Party mode needs the desktop app: the server exists only there. The web
// build and the Android app (until PR P2) have no bridge.

import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { isStandalone } from "../standalone";

export interface PartyNetInterface {
  name: string;
  ip: string;
  isDefault: boolean;
}

export interface PartyInfo {
  // What the QR code holds: http://<ip>:<port>/party?t=<token>
  url: string;
  ip: string;
  port: number;
  token: string;
  interfaces: PartyNetInterface[];
}

export type PartyServerEvent =
  | { kind: "connected"; clientId: string; userAgent: string }
  | { kind: "message"; clientId: string; json: string }
  | { kind: "disconnected"; clientId: string }
  | { kind: "error"; code: string; message: string };

export type PartyTarget = { kind: "all" } | { kind: "client"; id: string };

// What went wrong, in terms the lobby can explain. The codes are Rust's
// PartyError codes, plus UNAVAILABLE for a build with no server.
export interface PartyError {
  code: string;
  message: string;
}

export interface PartyBridge {
  start(
    opts: { preferredPort?: number; interfaceIp?: string },
    onEvent: (event: PartyServerEvent) => void,
  ): Promise<PartyInfo>;
  send(to: PartyTarget, json: string): Promise<void>;
  kick(clientId: string): Promise<void>;
  stop(): Promise<void>;
}

// Only the desktop app's packaged build has the server.
export function isPartyAvailable(): boolean {
  return isStandalone() && isTauri();
}

export function toPartyError(e: unknown): PartyError {
  if (typeof e === "object" && e !== null && "code" in e && "message" in e) {
    const { code, message } = e as { code: unknown; message: unknown };
    if (typeof code === "string" && typeof message === "string") return { code, message };
  }
  return { code: "UNKNOWN", message: e instanceof Error ? e.message : String(e) };
}

// Runs calls one after another, in the order they were made. Rust runs each
// command on its own task, so without this the stop of a story being left could
// land after the start of the next one and close its new table. A call that
// fails does not hold up the ones behind it.
export function createCallQueue(): <T>(call: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (call) => {
    const result = last.then(call);
    last = result.catch(() => {});
    return result;
  };
}

function createBridge(remote: boolean): PartyBridge {
  const inOrder = createCallQueue();
  return {
    start(opts, onEvent) {
      return inOrder(() => {
        const channel = new Channel<PartyServerEvent>();
        channel.onmessage = onEvent;
        return invoke<PartyInfo>("party_start", { remote, opts, onEvent: channel });
      });
    },
    async send(to, json) {
      await invoke("party_send", { remote, to, json });
    },
    async kick(clientId) {
      await invoke("party_kick", { remote, clientId });
    },
    stop() {
      return inOrder(() => invoke<void>("party_stop", { remote }));
    },
  };
}

export const tauriPartyBridge = createBridge(false);
export const remoteBridge = createBridge(true);
