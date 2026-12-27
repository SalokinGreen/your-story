"use client";

import { useEffect, useState } from "react";
import { DynamicIcon } from "./DynamicIcon";
import {
  CHATGPT_MANAGE_USAGE_URL,
  CHATGPT_PLAN_EVENT,
  PlanStatus,
  cancelPlanSignIn,
  chatgptPlanBlockReason,
  getCachedPlanModels,
  getPlanConnection,
  getPlanHelpersEnabled,
  hasSeenPlanNotice,
  isChatGptPlanModel,
  isChatGptPlanPlatform,
  markPlanNoticeSeen,
  refreshPlanModels,
  refreshPlanStatus,
  setPlanHelpersEnabled,
  signInToPlan,
  signOutOfPlan,
} from "@/app/misc/chatgptPlanModels";
import {
  REASONING_CONFIG_CHANGED_EVENT,
  getEffectiveSlot,
  getSubscriptionFallbacks,
} from "@/app/misc/reasoningTiers";
import {
  LAYER_SETTINGS_CHANGED_EVENT,
  SIDE_AGENT_DEFAULT_MODEL_KEY,
  getLayerSubscriptionFallbacks,
} from "@/app/misc/layerSettings";
import { ONLINE_SESSION_EVENT } from "@/app/misc/claudeCliModels";
import { openExternalUrl } from "@/app/misc/openExternal";

/** Re-renders whenever the sign-in, the model list or a block changes. */
export function useChatGptPlan(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const update = () => setVersion((n) => n + 1);
    const events = [
      CHATGPT_PLAN_EVENT,
      ONLINE_SESSION_EVENT,
      REASONING_CONFIG_CHANGED_EVENT,
      LAYER_SETTINGS_CHANGED_EVENT,
    ];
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
  signedOut: "you are signed out",
  unlisted: "OpenAI no longer lists it",
  helpersOff: "background helpers are off",
};

function planFallbacks() {
  return [
    ...getSubscriptionFallbacks(),
    ...getLayerSubscriptionFallbacks().map((layer) => ({
      ...layer,
      fallbackModelKey: SIDE_AGENT_DEFAULT_MODEL_KEY,
    })),
  ].filter((f) => isChatGptPlanModel(f.modelKey));
}

const linkClass = "text-xs text-ys-accent hover:underline disabled:opacity-50";

/**
 * Settings' "Use your ChatGPT plan" card (docs/chatgpt-plan-design.md §3).
 * The sign-in happens in the system browser; the tokens stay in the desktop
 * shell and never reach this component.
 */
export default function ChatGptPlanPanel() {
  useChatGptPlan();
  const [status, setStatus] = useState<PlanStatus | null>(null);
  const [busy, setBusy] = useState<"signIn" | "signOut" | "models" | null>(null);
  const [problem, setProblem] = useState("");
  const [noticeSeen, setNoticeSeen] = useState(() => hasSeenPlanNotice());
  const onDesktop = isChatGptPlanPlatform();

  useEffect(() => {
    if (!isChatGptPlanPlatform()) return;
    refreshPlanStatus().then(async (next) => {
      setStatus(next);
      if (next.signedIn && next.planUsageGranted) {
        await refreshPlanModels().catch(() => {});
      }
    });
  }, []);

  const fallbacks = planFallbacks();
  if (!onDesktop && fallbacks.length === 0) return null;

  const connection = getPlanConnection();
  const signedIn = connection === "signedIn";
  const models = getCachedPlanModels();
  const block = chatgptPlanBlockReason();

  const run = async (what: "signIn" | "signOut" | "models", action: () => Promise<void>) => {
    setBusy(what);
    setProblem("");
    try {
      await action();
    } catch (error) {
      const text = String(error instanceof Error ? error.message : error).replace(/^[A-Z_0-9]+:\s*/, "");
      setProblem(text);
    } finally {
      setBusy(null);
    }
  };

  const signIn = () =>
    run("signIn", async () => {
      const next = await signInToPlan();
      setStatus(next);
      if (next.signedIn && !next.planUsageGranted) {
        setProblem(
          "Signed in, but permission to use your plan was not granted. Sign out, then sign in again and allow it.",
        );
      }
    });

  const signOut = () =>
    run("signOut", async () => {
      const { revoked } = await signOutOfPlan();
      setStatus({ signedIn: false, planUsageGranted: false });
      if (!revoked) {
        setProblem(
          "Signed out on this computer, but OpenAI did not confirm it. You can also disconnect the app in ChatGPT's settings.",
        );
      }
    });

  return (
    <div className="p-4 ys-card rounded-lg space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-ys-text flex items-center gap-2">
          <DynamicIcon name="Sparkles" className="w-4 h-4" />
          Use your ChatGPT plan
        </h4>
        {onDesktop && (
          <button onClick={() => openExternalUrl(CHATGPT_MANAGE_USAGE_URL)} className={linkClass}>
            Manage usage
          </button>
        )}
      </div>

      {onDesktop && (
        <>
          {signedIn && !noticeSeen && (
            <div className="p-3 rounded-lg border border-ys-accent bg-ys-surface-2 space-y-2">
              <p className="text-sm font-medium text-ys-text">You&rsquo;re using your ChatGPT plan</p>
              <p className="text-xs text-ys-muted">
                Turns on a &ldquo;(ChatGPT plan)&rdquo; model count toward your plan&rsquo;s usage
                limits. A game turn sends a large prompt several times. A turn that reaches a limit
                stops; it is never moved to a paid provider.
              </p>
              <button
                onClick={() => {
                  markPlanNoticeSeen();
                  setNoticeSeen(true);
                }}
                className="ys-button ys-button--primary text-xs px-3 py-1"
              >
                Got it
              </button>
            </div>
          )}

          <p className="text-xs text-ys-muted">
            Sign in with your ChatGPT account, then pick a &ldquo;(ChatGPT plan)&rdquo; model for
            Default and Advanced. No API key is needed. Your story and the prompt of each such turn
            are sent to OpenAI; your sign-in is kept on this computer only. Response Length does not
            apply to these models.
          </p>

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
                <button
                  onClick={() => run("models", async () => void (await refreshPlanModels()))}
                  disabled={busy !== null}
                  className={linkClass}
                >
                  {busy === "models" ? "Refreshing…" : "Refresh models"}
                </button>
                <button onClick={signOut} disabled={busy !== null} className={linkClass}>
                  {busy === "signOut" ? "Signing out…" : "Sign out"}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={signIn}
                  disabled={busy !== null}
                  className="ys-button ys-button--primary text-xs px-3 py-1.5 disabled:opacity-50"
                >
                  {busy === "signIn" ? "Waiting for your browser…" : "Continue with ChatGPT"}
                </button>
                {busy === "signIn" && (
                  <button onClick={() => void cancelPlanSignIn()} className={linkClass}>
                    Cancel
                  </button>
                )}
                {connection === "ended" && (
                  <span className="text-xs text-ys-warning">Your sign-in ended. Sign in again.</span>
                )}
                {(connection === "ended" || status?.signedIn) && (
                  <button onClick={signOut} disabled={busy !== null} className={linkClass}>
                    Sign out
                  </button>
                )}
              </>
            )}
          </div>

          <label className="flex items-start gap-2 text-xs text-ys-muted">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={getPlanHelpersEnabled()}
              onChange={(e) => setPlanHelpersEnabled(e.target.checked)}
            />
            <span>
              <span className="text-ys-text">Let background helpers use my plan.</span> The judges,
              memory keeper, director and summaries would send your story, notes and latest turn to
              OpenAI after or during a turn, using more of your plan. While this is off they run on
              your API keys, or not at all if you have none.
            </span>
          </label>
        </>
      )}

      {block === "online" && (
        <p className="text-xs text-ys-warning">
          An online game is active, so your ChatGPT plan is not used.
        </p>
      )}
      {block === "party" && (
        <p className="text-xs text-ys-warning">
          A party table is open, so your ChatGPT plan is not used: plan usage cannot be shared.
        </p>
      )}
      {fallbacks.length > 0 && (
        <ul className="text-xs text-ys-muted list-disc pl-4 space-y-0.5">
          {fallbacks.map((f) => (
            <li key={f.slot}>
              {f.slot} uses {f.fallbackModelKey} instead of {f.modelKey.replace("chatgpt:", "")} (
              {REASONS[f.reason]}).
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="text-xs text-ys-danger">{problem}</p>}
    </div>
  );
}

/**
 * The line above the composer while a turn would run on the plan
 * (docs/chatgpt-plan-design.md §3).
 */
export function ChatGptPlanLine() {
  useChatGptPlan();
  const usesPlan = (["default", "advanced"] as const).some((slot) =>
    isChatGptPlanModel(getEffectiveSlot(slot).modelKey),
  );
  if (!usesPlan) return null;
  return (
    <p className="mx-auto w-full max-w-3xl px-4 pb-1 text-[11px] text-ys-muted">
      Using ChatGPT plan ·{" "}
      <button
        type="button"
        onClick={() => openExternalUrl(CHATGPT_MANAGE_USAGE_URL)}
        className="text-ys-accent hover:underline"
      >
        Manage usage
      </button>
    </p>
  );
}
