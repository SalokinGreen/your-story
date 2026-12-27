/**
 * The models of the player's Antigravity plan (docs/agy-design.md), and what
 * the rest of the app needs to know about them without loading the bridge:
 * their keys, the list read from `agy`, and whether this device may use the
 * plan right now.
 *
 * ai_prices.ts and reasoningTiers.ts read this, so it must import nothing that
 * imports ai_prices.ts. No credential is ever here: `agy` signs in by itself
 * (`agy login`), and the desktop shell only runs it.
 *
 * Antigravity writes the game master's turns and nothing else: the narration
 * voice, choices, side agents, judges and the Designer never resolve to one of
 * these keys.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { logger } from "./logger";
import { isOnlineSessionActive } from "./claudeCliModels";
import { isPartyTableOpen } from "./chatgptPlanModels";

/** A model key is `agy:<slug>`, the slug as `agy` lists it. */
export const AGY_PREFIX = "agy:";

/** The version the protocol and the permission rules were tested with. */
export const AGY_TESTED_VERSION = "1.6.4";

export const AGY_LOGIN_COMMAND = "agy login";

/** Fired on window when the sign-in or the model list changes. */
export const AGY_EVENT = "agy-changed";

/** Device-local, neither synced: a phone cannot run `agy`. */
const MODELS_KEY = "ys:agy:models";
const CONNECTION_KEY = "ys:agy:connection";

export interface AgyModel {
  slug: string;
  name: string;
  /** Thinking levels as listed ("low", "medium", ...). */
  levels: string[];
}

export function isAgyModel(model: string | undefined | null): boolean {
  return !!model && model.startsWith(AGY_PREFIX) && model.length > AGY_PREFIX.length;
}

export function agyModelKey(slug: string): string {
  return `${AGY_PREFIX}${slug}`;
}

export function agyModelSlug(key: string): string {
  return key.slice(AGY_PREFIX.length);
}

function readStorage(key: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full or unavailable: the answer lasts until the app restarts.
  }
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AGY_EVENT));
}

/** Only the desktop app can run `agy`. */
export function isAgyPlatform(): boolean {
  return isTauri();
}

// ============================================================
// The sign-in, as this device last saw it
// ============================================================

/**
 * "ended" is a device that was signed in and no longer is (or lost `agy`). A
 * chosen model stays chosen then, so the turn stops with its message rather
 * than moving to a paid model. "none" never worked here, so a synced choice
 * falls back to the slot's default.
 */
export type AgyConnection = "signedIn" | "ended" | "none";

export function getAgyConnection(): AgyConnection {
  const stored = readStorage(CONNECTION_KEY);
  return stored === "signedIn" || stored === "ended" ? stored : "none";
}

export function setAgyConnection(connection: AgyConnection): void {
  if (getAgyConnection() === connection) return;
  writeStorage(CONNECTION_KEY, connection);
  announce();
}

/** Marks the sign-in as lost, keeping a device that never had one at "none". */
export function markAgyLost(): void {
  if (getAgyConnection() === "signedIn") setAgyConnection("ended");
}

export interface AgyStatus {
  installed: boolean;
  version: string | null;
  signedIn: boolean;
  error: string | null;
}

/** Asks the desktop shell, and records what it says. */
export async function refreshAgyStatus(): Promise<AgyStatus> {
  const none = { installed: false, version: null, signedIn: false, error: null };
  if (!isAgyPlatform()) return none;
  let status: AgyStatus;
  try {
    status = await invoke<AgyStatus>("agy_status");
  } catch (error) {
    logger.warn("Could not check Antigravity", { error: String(error) });
    return { ...none, error: String(error) };
  }
  if (status.signedIn) setAgyConnection("signedIn");
  // A check that failed for another reason says nothing about the sign-in.
  else if (!status.error) markAgyLost();
  return status;
}

export function getCachedAgyModels(): AgyModel[] {
  try {
    const parsed = JSON.parse(readStorage(MODELS_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as AgyModel[]) : [];
  } catch {
    return [];
  }
}

export function getCachedAgyModel(key: string): AgyModel {
  const slug = agyModelSlug(key);
  return getCachedAgyModels().find((m) => m.slug === slug) ?? { slug, name: slug, levels: [] };
}

export async function refreshAgyModels(): Promise<AgyModel[]> {
  const models = await invoke<AgyModel[]>("agy_models");
  // An empty answer is not a reason to forget the list: it would move every
  // saved choice to its default.
  if (models.length > 0) {
    writeStorage(MODELS_KEY, JSON.stringify(models));
    announce();
  }
  return models;
}

// ============================================================
// Where the plan may be used
// ============================================================
// Online play and party mode: off, because Google's terms forbid sharing one
// person's plan with others (decision 273).

export type AgyBlockReason = "device" | "online" | "party" | "missing" | "signedOut";

/** Why the plan cannot be used here and now; null when it can. */
export function agyBlockReason(): AgyBlockReason | null {
  if (!isAgyPlatform()) return "device";
  if (isOnlineSessionActive()) return "online";
  if (isPartyTableOpen()) return "party";
  const connection = getAgyConnection();
  if (connection === "none") return "signedOut";
  return null;
}

export function canRunAgy(): boolean {
  return agyBlockReason() === null;
}

/**
 * Whether this saved model can run here and now: the plan can be used and,
 * once a list has been read, the model is still on it.
 */
export function canRunAgyModel(key: string): boolean {
  if (!canRunAgy()) return false;
  const models = getCachedAgyModels();
  return models.length === 0 || models.some((m) => m.slug === agyModelSlug(key));
}
