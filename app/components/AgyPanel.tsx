"use client";

import { useEffect, useState } from "react";
import { DynamicIcon } from "./DynamicIcon";
import {
  AGY_EVENT,
  AGY_LOGIN_COMMAND,
  AGY_TESTED_VERSION,
  AgyStatus,
  agyBlockReason,
  agyModelSlug,
  getCachedAgyModels,
  getAgyConnection,
  isAgyModel,
  isAgyPlatform,
  refreshAgyModels,
  refreshAgyStatus,
} from "@/app/misc/agyModels";
import { CHATGPT_PLAN_EVENT } from "@/app/misc/chatgptPlanModels";
import { ONLINE_SESSION_EVENT } from "@/app/misc/claudeCliModels";
import {
  REASONING_CONFIG_CHANGED_EVENT,
  getEffectiveSlot,
  getSubscriptionFallbacks,
} from "@/app/misc/reasoningTiers";

/** Re-renders whenever the sign-in, the model list or a block changes. */
export function useAgy(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const update = () => setVersion((n) => n + 1);
    // The party table announces itself on the ChatGPT plan's event.
    const events = [AGY_EVENT, CHATGPT_PLAN_EVENT, ONLINE_SESSION_EVENT, REASONING_CONFIG_CHANGED_EVENT];
    events.forEach((e) => window.addEventListener(e, update));
    update();
    return () => events.forEach((e) => window.removeEventListener(e, update));
  }, []);
  return version;
}

const REASONS: Record<string, string> = {
  device: "not on this device",
  online: "not during online play",
  party: "not while a party table is open",
  signedOut: "you are not signed in",
  missing: "agy was not found",
  unlisted: "agy no longer lists it",
};

const linkClass = "text-xs text-ys-accent hover:underline disabled:opacity-50";

/**
 * Settings' "Use your Antigravity plan" card (docs/agy-design.md). The player
 * installs and signs in to `agy` themselves; the app only runs it.
 */
export default function AgyPanel() {
  useAgy();
  const [status, setStatus] = useState<AgyStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const onDesktop = isAgyPlatform();

  const show = async () => {
    try {
      const next = await refreshAgyStatus();
      setStatus(next);
      if (next.signedIn) await refreshAgyModels();
      else if (next.error) setProblem(next.error);
    } catch (error) {
      setProblem(String(error instanceof Error ? error.message : error).replace(/^[A-Z_0-9]+:\s*/, ""));
    }
  };

  const check = async () => {
    setBusy(true);
    setProblem("");
    await show();
    setBusy(false);
  };

  useEffect(() => {
    if (isAgyPlatform()) void refreshAgyStatus().then(async (next) => {
      setStatus(next);
      if (next.signedIn) await refreshAgyModels().catch(() => {});
      else if (next.error) setProblem(next.error);
    });
  }, []);

  const fallbacks = getSubscriptionFallbacks().filter((f) => isAgyModel(f.modelKey));
  if (!onDesktop && fallbacks.length === 0) return null;

  const models = getCachedAgyModels();
  const block = agyBlockReason();
  const signedIn = getAgyConnection() === "signedIn";

  return (
    <div className="p-4 ys-card rounded-lg space-y-3">
      <h4 className="text-sm font-medium text-ys-text flex items-center gap-2">
        <DynamicIcon name="Sparkles" className="w-4 h-4" />
        Use your Antigravity plan
      </h4>

      {onDesktop && (
        <>
          <p className="text-xs text-ys-muted">
            Play on your Google Antigravity plan through <code>agy</code>, installed and signed in by
            you. No API key is needed. Your story and the prompt of each such turn are sent to Google
            under your account.
          </p>
          <ul className="text-xs text-ys-muted list-disc pl-4 space-y-0.5">
            <li>A turn uses a lot of your quota. A turn that reaches the limit stops.</li>
            <li>
              Only the game master runs on it, and writes the story. Choices, the background helpers
              and the Designer need an API key, and are off without one.
            </li>
            <li>It is not used in online play, party mode or on phones.</li>
          </ul>

          <div className="flex items-center gap-3 flex-wrap">
            {signedIn ? (
              <>
                <span className="flex items-center gap-1.5 text-xs text-ys-success">
                  <DynamicIcon name="CircleCheck" className="w-3.5 h-3.5" />
                  Signed in
                </span>
                <span className="text-xs text-ys-muted">
                  {models.length} model{models.length === 1 ? "" : "s"}
                </span>
              </>
            ) : status && !status.installed ? (
              <span className="text-xs text-ys-warning">
                <code>agy</code> was not found. Install Google&rsquo;s Antigravity command line tool,
                then check again.
              </span>
            ) : status ? (
              <span className="text-xs text-ys-warning">
                Not signed in. Run <code className="text-ys-text">{AGY_LOGIN_COMMAND}</code> in a
                terminal, then check again.
              </span>
            ) : null}
            <button onClick={() => void check()} disabled={busy} className={linkClass}>
              {busy ? "Checking…" : "Check again"}
            </button>
          </div>

          <p className="text-[11px] text-ys-muted">
            Tested with agy {AGY_TESTED_VERSION}
            {status?.version ? `; yours is ${status.version}` : ""}.
          </p>
          {signedIn && models.length > 0 && (
            <p className="text-xs text-ys-muted">
              Pick an &ldquo;(Antigravity plan)&rdquo; model for Default or Advanced above.
            </p>
          )}
        </>
      )}

      {block === "online" && (
        <p className="text-xs text-ys-warning">
          An online game is active, so your Antigravity plan is not used.
        </p>
      )}
      {block === "party" && (
        <p className="text-xs text-ys-warning">
          A party table is open, so your Antigravity plan is not used: it cannot be shared.
        </p>
      )}
      {fallbacks.length > 0 && (
        <ul className="text-xs text-ys-muted list-disc pl-4 space-y-0.5">
          {fallbacks.map((f) => (
            <li key={f.slot}>
              {f.slot} uses {f.fallbackModelKey} instead of {agyModelSlug(f.modelKey)} (
              {REASONS[f.reason]}).
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="text-xs text-ys-danger">{problem}</p>}
    </div>
  );
}

/** The line above the composer while a turn would run on the plan. */
export function AgyPlanLine() {
  useAgy();
  const usesPlan = (["default", "advanced"] as const).some((slot) =>
    isAgyModel(getEffectiveSlot(slot).modelKey),
  );
  if (!usesPlan) return null;
  return (
    <p className="mx-auto w-full max-w-3xl px-4 pb-1 text-[11px] text-ys-muted">
      Using Antigravity plan · a turn uses a lot of your quota
    </p>
  );
}
