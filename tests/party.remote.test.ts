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
});
