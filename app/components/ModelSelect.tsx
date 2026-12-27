"use client";

import { AI_MODELS } from "@/app/misc/ai_prices";
import { CustomModel } from "@/app/misc/user_settings";
import { isClaudeCliAvailablePlatform } from "@/app/misc/claudeCliModels";
import {
  canRunChatGptPlan,
  getCachedPlanModels,
  isChatGptPlanModel,
  planModelKey,
  planModelSlug,
} from "@/app/misc/chatgptPlanModels";
import {
  agyModelKey,
  agyModelSlug,
  canRunAgy,
  getCachedAgyModels,
  isAgyModel,
} from "@/app/misc/agyModels";
import { useChatGptPlan } from "./ChatGptPlanPanel";
import { useAgy } from "./AgyPanel";

/** Group labels where the provider id would not say enough. */
const GROUP_LABELS: Record<string, string> = {
  "claude-cli": "claude (subscription, desktop)",
};

/**
 * Model dropdown grouped by provider, with an extra "Custom" group for
 * user-added OpenRouter models. Used for reasoning-tier slots, the narration
 * voice (AIConfigTab.tsx), and the per-stage overrides in
 * ArchitectureSettingsTab.tsx. When `requireToolCalling` is set, models with
 * supportsToolCalling===false are excluded too (stages that call tools
 * mid-turn need a model that supports it - narration/side-calls don't).
 * Claude subscription models are offered only in the desktop app, which can
 * run the `claude` CLI; elsewhere only a synced current value still shows.
 * ChatGPT plan models come from OpenAI's list and are offered when the plan
 * can be used here; a chosen one that cannot is still shown.
 * Antigravity plan models are offered only where `gameMaster` is set (the
 * Default and Advanced slots): nothing else may run on that plan.
 */
export default function ModelSelect({
  value,
  onChange,
  customModels,
  requireToolCalling,
  gameMaster,
  className,
}: {
  value: string;
  onChange: (modelKey: string) => void;
  customModels: CustomModel[];
  requireToolCalling?: boolean;
  gameMaster?: boolean;
  className?: string;
}) {
  const groups = new Map<string, { key: string; name: string }[]>();
  const canRunCli = isClaudeCliAvailablePlatform();
  useChatGptPlan();
  const planModels = canRunChatGptPlan()
    ? getCachedPlanModels().map((m) => ({
        key: planModelKey(m.slug),
        name: `${m.displayName} (ChatGPT plan)`,
      }))
    : [];
  if (isChatGptPlanModel(value) && !planModels.some((m) => m.key === value)) {
    planModels.push({ key: value, name: `${planModelSlug(value)} (ChatGPT plan)` });
  }
  if (planModels.length > 0) groups.set("chatgpt plan", planModels);
  useAgy();
  const agyModels =
    gameMaster && canRunAgy()
      ? getCachedAgyModels().map((m) => ({
          key: agyModelKey(m.slug),
          name: `${m.name} (Antigravity plan)`,
        }))
      : [];
  if (isAgyModel(value) && !agyModels.some((m) => m.key === value)) {
    agyModels.push({ key: value, name: `${agyModelSlug(value)} (Antigravity plan)` });
  }
  if (agyModels.length > 0) groups.set("antigravity plan", agyModels);
  for (const [key, cfg] of Object.entries(AI_MODELS)) {
    if (requireToolCalling && !cfg.supportsToolCalling) continue;
    if (cfg.provider === "claude-cli" && !canRunCli && key !== value) continue;
    if (!groups.has(cfg.provider)) groups.set(cfg.provider, []);
    groups.get(cfg.provider)!.push({ key, name: cfg.name });
  }

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ||
        "text-xs bg-ys-surface-2 border border-ys-border rounded-md px-2 py-1 text-ys-text"
      }
    >
      {Array.from(groups.entries()).map(([provider, models]) => (
        <optgroup key={provider} label={GROUP_LABELS[provider] ?? provider}>
          {models.map((m) => (
            <option key={m.key} value={m.key}>
              {m.name}
            </option>
          ))}
        </optgroup>
      ))}
      {customModels.length > 0 && (
        <optgroup label="custom (openrouter)">
          {customModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
