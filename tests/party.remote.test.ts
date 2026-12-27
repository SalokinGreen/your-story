import { describe, expect, it, vi } from "vitest";
import { VoiceRelay, CHUNK } from "@/app/misc/party/voiceRelay";
import type { PartyBridge } from "@/app/misc/party/partyBridge";
import { createControls } from "@/app/misc/party/remoteControls";

function setup() {
  const send = vi.fn(async () => {});
  const transcribe = vi.fn(async () => "Open the gate");
  const relay = new VoiceRelay({ send } as unknown as PartyBridge, transcribe);
  return { send, transcribe, relay };
}
const part = (extra = {}) => JSON.stringify({
  type: "voice", id: "one", data: "AAAA", mime: "audio/mp4", first: true, last: true, ...extra,
});

describe("phone voice drafts", () => {
  it("only sends the result to the original phone", async () => {
    const { send, transcribe, relay } = setup();
    relay.receive("a", part({ last: false }), true);
    relay.receive("b", part({ first: false }), true);
    expect(transcribe).not.toHaveBeenCalled();
    relay.receive("a", part({ first: false, data: "BBBB" }), true);
    expect(transcribe).toHaveBeenCalledWith(["AAAABBBB"], "audio/mp4");
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ kind: "client", id: "a" },
      JSON.stringify({ type: "voiceResult", id: "one", transcript: "Open the gate" })));
  });

  it("rejects disabled, disconnected, oversized and unsupported uploads", () => {
    const { transcribe, relay } = setup();
    relay.receive("a", part(), false);
    relay.receive("a", part({ last: false }), true);
    relay.drop("a");
    relay.receive("a", part({ first: false }), true);
    relay.receive("a", part({ data: "A".repeat(CHUNK + 1) }), true);
    relay.receive("a", part({ mime: "text/plain" }), true);
    expect(transcribe).not.toHaveBeenCalled();
  });
});

describe("remote controls", () => {
  it("limits navigation and ignores malformed pointer events", () => {
    vi.stubGlobal("innerWidth", 900);
    vi.stubGlobal("innerHeight", 600);
    try {
      const cursor = { style: { transform: "" } };
      const navigate = vi.fn();
      const controls = createControls(cursor as HTMLElement, navigate);
      controls.run("invalid");
      controls.run('{"action":"go","value":"https://example.com"}');
      controls.run('{"action":"move","x":2,"y":null}');
      expect(cursor.style.transform).toBe("translate(450px,300px)");
      expect(navigate).not.toHaveBeenCalled();
      controls.run('{"action":"move","x":900,"y":-900}');
      expect(cursor.style.transform).toBe("translate(899px,0px)");
      controls.run('{"action":"go","value":"/library"}');
      expect(navigate).toHaveBeenCalledWith("/library");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("tells the phone the story's title, the players and whether the GM is writing", () => {
    const one: Record<string, unknown> = {
      "[data-remote-title]": { dataset: { remoteTitle: "The Hollow Hour" } },
      "[data-remote-busy]": {},
    };
    const many: Record<string, unknown[]> = {
      "[data-remote-player]": [{ dataset: { remotePlayer: "Nik" } }, { dataset: { remotePlayer: "Sam" } }],
    };
    vi.stubGlobal("innerWidth", 900);
    vi.stubGlobal("innerHeight", 600);
    vi.stubGlobal("location", { pathname: "/story" });
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal("HTMLSelectElement", class {});
    vi.stubGlobal("HTMLTextAreaElement", class {});
    vi.stubGlobal("HTMLInputElement", class {});
    vi.stubGlobal("document", {
      activeElement: null,
      querySelector: (q: string) => one[q] ?? null,
      querySelectorAll: (q: string) => many[q] ?? [],
    });
    try {
      const controls = createControls({ style: { transform: "" } } as HTMLElement, vi.fn());
      expect(JSON.parse(controls.snapshot())).toMatchObject({
        title: "The Hollow Hour", busy: true, players: ["Nik", "Sam"], party: false, ready: false,
      });
      delete one["[data-remote-title]"];
      delete one["[data-remote-busy]"];
      many["[data-remote-player]"] = [];
      // The voice is being made: nothing to pause yet, but it can be stopped.
      many["button[title]"] = [
        { title: "Stop reading aloud", disabled: false, getClientRects: () => [{}] },
      ];
      expect(JSON.parse(controls.snapshot())).toMatchObject({
        title: "", busy: false, players: [], playing: "", stoppable: true,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
