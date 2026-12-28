/**
 * The always-ready table (decision 281): it is open in every story, and only
 * becomes "live", which is what changes the desktop, once a phone has a seat.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasPhoneSeat, nextLive } from "@/app/misc/party/partyLive";
import { createCallQueue } from "@/app/misc/party/partyBridge";
import { PARTY_AUTO_OPEN_KEY, loadAutoOpen, saveAutoOpen } from "@/app/misc/party/partySettings";
import type { PartyTable } from "@/app/misc/party/partyRuntime";

const player = (id: string, onPhone: boolean, connected = onPhone) => ({
  id, name: id, color: "#22c55e", connected, onPhone,
});
const table = (players: PartyTable["players"], turn: PartyTable["turn"] = "idle"): PartyTable => ({
  players, holderId: null, lockedUntil: {}, queue: [], turn, pending: [],
});

describe("nextLive", () => {
  it("stays a solo screen with nobody, or only couch players, at the table", () => {
    expect(nextLive(false, null)).toBe(false);
    expect(nextLive(false, table([]))).toBe(false);
    expect(nextLive(false, table([player("ada", false)]))).toBe(false);
  });
  it("goes live when a phone takes a seat", () => {
    expect(nextLive(false, table([player("ada", false), player("mara", true)]))).toBe(true);
  });
  it("waits for a running turn to end, then goes live", () => {
    const busy = table([player("mara", true)], "generating");
    expect(hasPhoneSeat(busy)).toBe(true);
    expect(nextLive(false, busy)).toBe(false);
    expect(nextLive(false, table([player("mara", true)]))).toBe(true);
  });
  it("stays live through turns and sleeping phones", () => {
    expect(nextLive(true, table([player("mara", true)], "generating"))).toBe(true);
    expect(nextLive(true, table([player("mara", true, false)]))).toBe(true);
  });
  it("ends when the last phone's seat is removed or the table closes", () => {
    expect(nextLive(true, table([player("ada", false)]))).toBe(false);
    expect(nextLive(true, null)).toBe(false);
  });
});

describe("createCallQueue", () => {
  it("keeps a slow stop ahead of the next start", async () => {
    const inOrder = createCallQueue();
    const log: string[] = [];
    let release = () => {};
    const stop = inOrder(async () => {
      await new Promise<void>((r) => (release = r));
      log.push("stop");
    });
    const start = inOrder(async () => { log.push("start"); return "info"; });
    await Promise.resolve();
    expect(log).toEqual([]);
    release();
    await stop;
    expect(await start).toBe("info");
    expect(log).toEqual(["stop", "start"]);
  });
  it("carries on after a call fails", async () => {
    const inOrder = createCallQueue();
    const bad = inOrder(async () => { throw new Error("no network"); });
    const good = inOrder(async () => 1);
    await expect(bad).rejects.toThrow("no network");
    expect(await good).toBe(1);
  });
});

describe("the setting", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is on until it is switched off", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    expect(loadAutoOpen()).toBe(true);
    saveAutoOpen(false);
    expect(store.get(PARTY_AUTO_OPEN_KEY)).toBe("off");
    expect(loadAutoOpen()).toBe(false);
    saveAutoOpen(true);
    expect(loadAutoOpen()).toBe(true);
  });
});
