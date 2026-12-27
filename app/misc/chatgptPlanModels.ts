/**
 * The models of the player's ChatGPT plan (docs/chatgpt-plan-design.md), and
 * what the rest of the app needs to know about them without loading the
 * translator: their keys, the list read from OpenAI, whether this device may
 * use the plan right now, and the background-helpers switch.
 *
 * ai_prices.ts, reasoningTiers.ts and layerSettings.ts read this, so it must
 * import nothing that imports ai_prices.ts. No token is ever here: the desktop
 * shell holds them (src-tauri/src/chatgpt_plan.rs).
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { logger } from "./logger";
import { isOnlineSessionActive } from "./claudeCliModels";

/** A model key is `chatgpt:<slug>`, the slug as OpenAI lists it. */
export const CHATGPT_PLAN_PREFIX = "chatgpt:";

export const CHATGPT_MANAGE_USAGE_URL = "https://chatgpt.com/settings/usage";

/** Fired on window when the sign-in, the model list or a block changes. */
export const CHATGPT_PLAN_EVENT = "chatgpt-plan-changed";

/** Device-local, none of them synced: a phone cannot use the plan. */
const MODELS_KEY = "ys:chatgptPlan:models";
const CONNECTION_KEY = "ys:chatgptPlan:connection";
const HELPERS_KEY = "chatgptPlanHelpers";
const NOTICE_KEY = "ys:chatgptPlan:noticeSeen";

export interface PlanModel {
  slug: string;
  displayName: string;
  /** Tokens; DEFAULT_CONTEXT_WINDOW when OpenAI does not say. */
  contextWindow: number;
  /** As listed ("low", "medium", ...); empty when OpenAI does not say. */
  reasoningLevels: string[];
}

const DEFAULT_CONTEXT_WINDOW = 128_000;

export function isChatGptPlanModel(model: string | undefined | null): boolean {
  return !!model && model.startsWith(CHATGPT_PLAN_PREFIX) && model.length > CHATGPT_PLAN_PREFIX.length;
}

export function planModelKey(slug: string): string {
  return `${CHATGPT_PLAN_PREFIX}${slug}`;
}

export function planModelSlug(key: string): string {
  return key.slice(CHATGPT_PLAN_PREFIX.length);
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
    // Storage full or unavailable: the choice lasts until the app restarts.
  }
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHATGPT_PLAN_EVENT));
}

/** Only the desktop app can hold the tokens and make the requests. */
export function isChatGptPlanPlatform(): boolean {
  return isTauri();
}

// ============================================================
// The sign-in, as this device last saw it
// ============================================================

/**
 * "ended" is a session OpenAI closed (an expired or disconnected sign-in), as
 * opposed to the player signing out. A chosen plan model stays chosen then, so
 * the turn stops and asks to sign in again rather than moving to a paid model.
 */
export type PlanConnection = "signedIn" | "ended" | "signedOut";

export function getPlanConnection(): PlanConnection {
  const stored = readStorage(CONNECTION_KEY);
  return stored === "signedIn" || stored === "ended" ? stored : "signedOut";
}

export function setPlanConnection(connection: PlanConnection): void {
  if (getPlanConnection() === connection) return;
  writeStorage(CONNECTION_KEY, connection);
  announce();
}

export interface PlanStatus {
  signedIn: boolean;
  planUsageGranted: boolean;
}

/** Asks the desktop shell, and records what it says. Off the desktop: signed out. */
export async function refreshPlanStatus(): Promise<PlanStatus> {
  const none = { signedIn: false, planUsageGranted: false };
  if (!isChatGptPlanPlatform()) return none;
  let status: PlanStatus;
  try {
    status = await invoke<PlanStatus>("chatgpt_status");
  } catch (error) {
    logger.warn("Could not read the ChatGPT sign-in", { error: String(error) });
    return none;
  }
  if (status.signedIn && status.planUsageGranted) setPlanConnection("signedIn");
  // Signing in again without granting plan use keeps an ended session ended.
  else if (status.signedIn) {
    if (getPlanConnection() !== "ended") setPlanConnection("signedOut");
  }
  else if (getPlanConnection() === "signedIn") setPlanConnection("ended");
  return status;
}

export async function signInToPlan(): Promise<PlanStatus> {
  const status = await invoke<PlanStatus>("chatgpt_sign_in");
  if (status.signedIn && status.planUsageGranted) {
    setPlanConnection("signedIn");
    try {
      await refreshPlanModels();
    } catch (error) {
      logger.warn("Signed in, but the model list could not be read", { error: String(error) });
    }
  }
  announce();
  return status;
}

export async function cancelPlanSignIn(): Promise<void> {
  await invoke("chatgpt_cancel_sign_in");
}

/** Signs out. `revoked` false means OpenAI did not confirm it. */
export async function signOutOfPlan(): Promise<{ revoked: boolean }> {
  const result = await invoke<{ revoked: boolean }>("chatgpt_sign_out");
  setPlanConnection("signedOut");
  writeStorage(MODELS_KEY, "[]");
  announce();
  return result;
}

// ============================================================
// The model list
// ============================================================

interface ListedModel {
  slug?: unknown;
  display_name?: unknown;
  visibility?: unknown;
  context_window?: unknown;
  supported_reasoning_levels?: unknown;
}

/**
 * OpenAI's answer to GET /v1/models, in its order. Only `slug`,
 * `display_name` and `visibility` are documented, so the rest is read if it is
 * there, in either shape a level can take ("low" or {effort: "low"}).
 */
export function readPlanModels(raw: unknown): PlanModel[] {
  const models = (raw as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  const out: PlanModel[] = [];
  for (const entry of models as ListedModel[]) {
    if (typeof entry?.slug !== "string" || !entry.slug) continue;
    if (entry.visibility !== undefined && entry.visibility !== "list") continue;
    const levels = Array.isArray(entry.supported_reasoning_levels)
      ? entry.supported_reasoning_levels
          .map((l) => (typeof l === "string" ? l : (l as { effort?: unknown } | null)?.effort))
          .filter((l): l is string => typeof l === "string")
      : [];
    out.push({
      slug: entry.slug,
      displayName: typeof entry.display_name === "string" ? entry.display_name : entry.slug,
      contextWindow:
        typeof entry.context_window === "number" && entry.context_window > 0
          ? entry.context_window
          : DEFAULT_CONTEXT_WINDOW,
      reasoningLevels: levels,
    });
  }
  return out;
}

export function getCachedPlanModels(): PlanModel[] {
  try {
    const parsed = JSON.parse(readStorage(MODELS_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as PlanModel[]) : [];
  } catch {
    return [];
  }
}

export function getCachedPlanModel(key: string): PlanModel {
  const slug = planModelSlug(key);
  return (
    getCachedPlanModels().find((m) => m.slug === slug) ?? {
      slug,
      displayName: slug,
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      reasoningLevels: [],
    }
  );
}

export async function refreshPlanModels(): Promise<PlanModel[]> {
  const models = readPlanModels(await invoke<unknown>("chatgpt_models"));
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
// Online play: as for the Claude subscription (decision 29). Party mode: off
// too, because OpenAI's terms forbid sharing plan usage (decision 269).

let partyTableOpen = false;

/** Also read by agyModels.ts: no plan is used while a table is open. */
export function isPartyTableOpen(): boolean {
  return partyTableOpen;
}

/** Called by usePartyHost whenever its table opens or closes. */
export function setPartyTableOpen(open: boolean): void {
  if (partyTableOpen === open) return;
  partyTableOpen = open;
  announce();
}

export type PlanBlockReason = "device" | "online" | "party" | "signedOut";

/** Why the plan cannot be used here and now; null when it can. */
export function chatgptPlanBlockReason(): PlanBlockReason | null {
  if (!isChatGptPlanPlatform()) return "device";
  if (isOnlineSessionActive()) return "online";
  if (partyTableOpen) return "party";
  return getPlanConnection() === "signedOut" ? "signedOut" : null;
}

export function canRunChatGptPlan(): boolean {
  return chatgptPlanBlockReason() === null;
}

/**
 * Whether this saved model can run here and now: the plan can be used and,
 * once a list has been read, the model is still on it.
 */
export function canRunPlanModel(key: string): boolean {
  if (!canRunChatGptPlan()) return false;
  const models = getCachedPlanModels();
  return models.length === 0 || models.some((m) => m.slug === planModelSlug(key));
}

// ============================================================
// Background helpers (decision 269, OpenAI's consent rule)
// ============================================================

export function getPlanHelpersEnabled(): boolean {
  return readStorage(HELPERS_KEY) === "on";
}

export function setPlanHelpersEnabled(on: boolean): void {
  writeStorage(HELPERS_KEY, on ? "on" : "off");
  announce();
}

/** Whether a side agent (judges, memory, director, summaries) may run on this model now. */
export function canHelpersUsePlanModel(key: string): boolean {
  return getPlanHelpersEnabled() && canRunPlanModel(key);
}

// ============================================================
// The first-time notice
// ============================================================

export function hasSeenPlanNotice(): boolean {
  return readStorage(NOTICE_KEY) === "1";
}

export function markPlanNoticeSeen(): void {
  writeStorage(NOTICE_KEY, "1");
}

/** For tests. */
export function resetChatGptPlanState(): void {
  partyTableOpen = false;
}
