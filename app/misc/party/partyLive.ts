// A party table is open as soon as a story is (decision 280), so an open table
// must not change solo play. It is "live" once a phone has a seat, and only a
// live table changes the desktop's screen, pauses the shared plans and sends
// rolls and questions to phones.

import type { PartyTable } from "./partyRuntime";

/** A phone has claimed a seat, whether or not it is awake right now. */
export function hasPhoneSeat(table: PartyTable | null): boolean {
  return !!table?.players.some((p) => p.onPhone);
}

/**
 * Whether the table is live now. It goes live between turns, so a turn that
 * was already running finishes on the models and prompts it started with, and
 * it stays live while phones sleep, until the last phone's seat is removed.
 */
export function nextLive(wasLive: boolean, table: PartyTable | null): boolean {
  if (!table || !hasPhoneSeat(table)) return false;
  return wasLive || table.turn === "idle";
}
