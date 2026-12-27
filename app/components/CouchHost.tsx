"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { QR_BACKGROUND, QR_FOREGROUND } from "../misc/multiplayer/palette";
import { QRCodeSVG } from "qrcode.react";
import { isPartyAvailable, remoteBridge, toPartyError, type PartyInfo } from "../misc/party/partyBridge";
import { createControls } from "../misc/party/remoteControls";
import { transcribeChunks } from "../misc/party/transcribeChunks";
import { VoiceRelay } from "../misc/party/voiceRelay";

export default function CouchHost() {
  const path = usePathname();
  const router = useRouter();
  const [mount, setMount] = useState<HTMLElement | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [ip, setIp] = useState("");
  const [info, setInfo] = useState<PartyInfo>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("Waiting for phone");
  const cursor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isPartyAvailable()) return;
    // The streamed home route can mount after the persistent layout.
    const findHome = () => {
      const home = path === "/" ? document.getElementById("couch-pair") : null;
      setMount(home);
      if (home) {
        observer.disconnect();
        setEnabled(prev => prev ?? localStorage.getItem("eaRemote") !== "off");
      }
    };
    const observer = new MutationObserver(findHome);
    if (path === "/") observer.observe(document.body, { childList: true, subtree: true });
    const frame = requestAnimationFrame(findHome);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [path]);

  useEffect(() => {
    const pointer = cursor.current;
    if (!enabled || !pointer) return;
    const controls = createControls(pointer, path => router.push(path));
    const voice = new VoiceRelay(remoteBridge, (chunks, mime) =>
      transcribeChunks(chunks, mime, localStorage.getItem("mistralKey") || ""));
    let owner = "", client = "", last = "", closed = false;
    const sync = () => {
      if (!client) return;
      const data = controls.snapshot();
      if (data === last) return;
      last = data;
      void remoteBridge.send({ kind: "client", id: client }, data).catch(() => { last = ""; });
    };
    const timer = setInterval(sync, 450);
    void remoteBridge.start({ preferredPort: 8800, interfaceIp: ip || undefined }, event => {
      if (closed) return;
      if (event.kind === "disconnected") {
        voice.drop(event.clientId);
        if (client === event.clientId) {
          client = "";
          pointer.hidden = true;
          setStatus("Reconnecting");
        }
      } else if (event.kind === "message") {
        const { clientId, json } = event;
        if (clientId !== client) {
          if (!/^pair:[a-f0-9]{32}$/.test(json) || (owner && owner !== json)) {
            void remoteBridge.kick(clientId);
            return;
          }
          if (client) void remoteBridge.kick(client);
          owner = json;
          client = clientId;
          last = "";
          pointer.hidden = false;
          setStatus("Phone connected");
          sync();
        } else if (json === "ping") {
          last = "";
          sync();
        } else if (!voice.receive(client, json, true)) controls.run(json);
      } else if (event.kind === "error") setError(event.message);
    }).then(result => {
      if (!closed) setInfo(result);
    }).catch(err => {
      if (!closed) setError(toPartyError(err).message);
    });
    return () => {
      closed = true;
      pointer.hidden = true;
      clearInterval(timer);
      void remoteBridge.stop().catch(() => {});
    };
  }, [enabled, ip, router]);

  function toggle(on: boolean) {
    localStorage.setItem("eaRemote", on ? "on" : "off");
    setEnabled(on);
    setIp("");
    setInfo(undefined);
    setError("");
    setStatus("Waiting for phone");
  }

  return <>
    <div hidden ref={cursor} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[2147483647]">
      <div className="size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-ys-text bg-ys-warning/70 ring-2 ring-ys-bg shadow-lg" />
    </div>
    {mount && createPortal(<section data-pairing className="mx-auto mt-5 flex max-w-2xl items-center gap-6 rounded-3xl border border-ys-accent/30 bg-ys-surface p-5 text-left">
      {enabled && info && status === "Waiting for phone" && !error &&
        <div className="shrink-0 rounded-xl p-3" style={{ backgroundColor: QR_BACKGROUND }}><QRCodeSVG bgColor={QR_BACKGROUND} fgColor={QR_FOREGROUND} size={164} level="M" value={info.url + "&remote=1"} title="Scan for full EA control"/></div>}
      <div className="space-y-2">
        <h2 className="text-xl font-semibold text-ys-text">{enabled ? status === "Waiting for phone" ? "Play from your phone" : status : "Phone remote is off"}</h2>
        {enabled && <p className="text-sm text-ys-muted">{error || (status === "Waiting for phone" ?
          "Scan on the same Wi-Fi for full EA control. Use a trusted network. The local connection is unencrypted." :
          "Use the touchpad to control EA. Turn off to unpair.")}</p>}
        {info && info.interfaces.length > 1 && status === "Waiting for phone" &&
          <select aria-label="Remote network" className="block bg-ys-surface text-ys-text" value={info.ip} onChange={e => { setInfo(undefined); setIp(e.target.value); }}>
            {info.interfaces.map(item => <option key={item.ip} value={item.ip}>{item.name} · {item.ip}</option>)}
          </select>}
        <button className="text-sm font-semibold text-ys-accent" onClick={() => toggle(!enabled)}>{enabled ? "Turn off remote" : "Enable phone remote"}</button>
      </div>
    </section>, mount)}
  </>;
}
