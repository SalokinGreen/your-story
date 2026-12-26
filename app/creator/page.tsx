"use client";

/**
 * Adventure creator.
 *
 * The old creator was two wizards: a 12-step manual form and a staged batch
 * generator. Both are gone. Building an adventure is now a conversation with a
 * game designer, with a live inspector beside it for hand edits.
 */

import { useHydrated } from "../misc/useHydrated";
import { Suspense, useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { DynamicIcon } from "@/app/components/DynamicIcon";
import APIKeysModal from "@/app/components/APIKeysModal";
import LibraryPickerModal from "@/app/components/LibraryPickerModal";
import { useAPIKeys } from "@/app/misc/APIKeysContext";
import { useNotification } from "@/app/misc/NotificationContext";
import { getAvailableModels } from "@/app/misc/ai_prices";
import { useClaudeCliStatus } from "@/app/components/ClaudeSubscriptionPanel";
import { isClaudeCliAvailablePlatform, isClaudeCliModel } from "@/app/misc/claudeCliModels";
import {
  isChatGptPlanModel,
  isChatGptPlanPlatform,
  planModelSlug,
} from "@/app/misc/chatgptPlanModels";
import { useChatGptPlan } from "@/app/components/ChatGptPlanPanel";
import {
  REASONING_EFFORTS,
  ReasoningEffort,
  isReasoningEffort,
} from "@/app/misc/reasoningTiers";
import {
  getDesignerModel,
  getDesignerReasoningEffort,
  setDesignerReasoningEffort,
} from "@/app/misc/designerSettings";
import { getCustomModels } from "@/app/misc/user_settings";
import { LibraryNote } from "@/app/misc/localNotesLibraryManager";
import { startAdventureLocally } from "@/app/misc/localStoryManager";
import { draftToAdventure } from "@/app/misc/designer_executor";
import AdventureInspector from "./AdventureInspector";
import DesignerChat from "./DesignerChat";
import { useDesignerSession } from "./useDesignerSession";
import { useRouteBack } from "@/app/misc/useBackHandler";
import { useBackHandler } from "@/app/misc/useBackHandler";

type MobilePane = "chat" | "adventure";

const DEFAULT_MAX_OUTPUT = 8000;

function CreatorPage() {
  const router = useRouter();
  // Android back leaves the Designer for the Library (decision 133).
  useRouteBack(() => router.push("/library"));
  const searchParams = useSearchParams();
  const { keys: apiKeys } = useAPIKeys();
  // The Claude subscription models need no key, only the desktop app's
  // signed-in `claude` CLI; getAvailableModels reads its cached status.
  const cliStatus = useClaudeCliStatus();
  const planVersion = useChatGptPlan();
  const { addNotification } = useNotification();

  const editId = searchParams.get("edit") || undefined;

  const [mobilePane, setMobilePane] = useState<MobilePane>("chat");
  const [showSettings, setShowSettings] = useState(false);
  useBackHandler(showSettings, () => setShowSettings(false));
  const [showImport, setShowImport] = useState(false);
  const [showAPIKeys, setShowAPIKeys] = useState(false);

  const [model, setModel] = useState(getDesignerModel);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(getDesignerReasoningEffort);
  const [maxOutputTokens, setMaxOutputTokens] = useState(() => {
    const value = parseInt(localStorage.getItem("designerMaxOutput") || "", 10);
    return Number.isFinite(value) ? value : DEFAULT_MAX_OUTPUT;
  });
  const [customModels] = useState(getCustomModels);

  // Everything is BYOK: a model is offered when its provider's key is saved
  // (or, for a Claude subscription model, when the CLI is signed in).
  // The Designer works entirely through tool calls, so models that can't call
  // tools would produce a chat that never writes into the adventure.
  const availableModels = useMemo(() => {
    const entries: [string, string][] = getAvailableModels(
      {
        openRouterKey: !!apiKeys.openRouterKey,
        deepseekKey: !!apiKeys.deepseekKey,
        googleKey: !!apiKeys.googleKey,
        mistralKey: !!apiKeys.mistralKey,
        deepinfraKey: !!apiKeys.deepinfraKey,
        zaiKey: !!apiKeys.zaiKey,
      },
      { requireToolCalling: true },
    ).map(([key, config]) => [key, config.name]);
    // Custom models are OpenRouter-only.
    if (apiKeys.openRouterKey) {
      customModels.forEach((m) => entries.push([m.id, `⭐ ${m.name}`]));
    }
    // A stored subscription model stays chosen on the desktop while the CLI's
    // status is unknown or signed out, rather than quietly giving way to a
    // model the author pays for; the Designer's own error then says why.
    if (
      model &&
      isClaudeCliModel(model) &&
      isClaudeCliAvailablePlatform() &&
      !entries.some(([key]) => key === model)
    ) {
      entries.push([model, model]);
    }
    // The same for a plan model that cannot run right now (signed out, a
    // lapsed sign-in): its own error says why.
    if (
      model &&
      isChatGptPlanModel(model) &&
      isChatGptPlanPlatform() &&
      !entries.some(([key]) => key === model)
    ) {
      entries.push([model, `${planModelSlug(model)} (ChatGPT plan)`]);
    }
    return entries;
    // cliStatus is not read here, but getAvailableModels reads the cached
    // copy of it, so a fresh status has to recompute the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKeys, customModels, cliStatus, planVersion, model]);

  const hasAnyKey = availableModels.length > 0;
  // Fall back to the first usable model when nothing is stored, or when the
  // stored one belongs to a provider whose key has since been removed.
  const activeModel =
    model && availableModels.some(([key]) => key === model)
      ? model
      : (availableModels[0]?.[0] ?? "");

  const persistSetting = (key: string, value: string) => {
    if (typeof window !== "undefined") localStorage.setItem(key, value);
  };

  const handleError = useCallback(
    (message: string) => addNotification(message, "failure"),
    [addNotification],
  );

  const session = useDesignerSession({
    adventureId: editId,
    model: activeModel,
    reasoningEffort,
    maxOutputTokens,
    apiKeys,
    onError: handleError,
  });

  const {
    draft,
    updateDraft,
    importFromLibrary,
    messages,
    loading,
    save,
    dirty,
  } = session;

  const handleSave = async () => {
    const id = await save();
    if (id) {
      addNotification("Adventure saved", "success");
      if (!editId) {
        window.history.replaceState(null, "", `/creator?edit=${id}`);
      }
    }
  };

  const handleSaveAndPlay = async () => {
    const id = await save();
    if (!id) return;
    // Playing an adventure means spinning up a fresh local story from it —
    // the story player takes a storyId, not an adventure id.
    try {
      const storyId = await startAdventureLocally(draftToAdventure(draft));
      router.push(`/story?storyId=${storyId}`);
    } catch {
      addNotification("Couldn't start a story from this adventure.", "failure");
    }
  };

  const isBlank = !draft.title && !draft.premise && draft.lore.length === 0;

  const handleImport = useCallback(
    (notes: LibraryNote[]) => {
      importFromLibrary(notes);
      setShowImport(false);
      const count = notes.length;
      addNotification(
        `Imported ${count} item${count === 1 ? "" : "s"} from your library`,
        "success",
      );
    },
    [importFromLibrary, addNotification],
  );

  if (session.loadingAdventure) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[image:var(--ys-gradient)]">
        <div className="flex items-center gap-3 text-ys-muted">
          <DynamicIcon name="Loader2" className="w-5 h-5 animate-spin" />
          Loading adventure…
        </div>
      </div>
    );
  }

  return (
    <div className="h-dvh flex flex-col text-ys-text overflow-hidden bg-[image:var(--ys-gradient)]">
      {/* Header */}
      <header className="shrink-0 border-b border-ys-border bg-ys-surface backdrop-blur-md">
        <div className="flex items-center gap-3 px-3 sm:px-4 h-14">
          <Link
            href="/library"
            className="p-2 rounded-lg hover:bg-ys-surface-2 text-ys-muted hover:text-ys-text transition-colors shrink-0"
            title="Back to library"
          >
            <DynamicIcon name="ArrowLeft" className="w-4 h-4" />
          </Link>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold truncate">
                {draft.title || "New adventure"}
              </h1>
              {dirty && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-ys-warning shrink-0"
                  title="Unsaved changes"
                />
              )}
            </div>
            <p className="text-[11px] text-ys-muted">Game designer</p>
          </div>

          <button
            onClick={() => setShowImport(true)}
            className="p-2 rounded-lg hover:bg-ys-surface-2 text-ys-muted hover:text-ys-text transition-colors shrink-0"
            title="Import notes and tables from your library"
          >
            <DynamicIcon name="Import" className="w-4 h-4" />
          </button>
          <button
            onClick={() => setShowSettings((v) => !v)}
            className="p-2 rounded-lg hover:bg-ys-surface-2 text-ys-muted hover:text-ys-text transition-colors shrink-0"
            title="Model settings"
          >
            <DynamicIcon name="Settings2" className="w-4 h-4" />
          </button>
          <button
            onClick={handleSave}
            className="px-3 py-1.5 rounded-lg bg-ys-surface-2 hover:bg-ys-border text-sm transition-colors shrink-0"
          >
            Save
          </button>
          <button
            onClick={handleSaveAndPlay}
            className="flex px-3 py-1.5 rounded-lg text-sm font-medium transition-all items-center gap-1.5 shrink-0 bg-ys-accent text-ys-on-accent hover:opacity-90"
            title="Save and play"
          >
            <DynamicIcon name="Play" className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Play</span>
          </button>
        </div>

        {showSettings && (
          <div className="px-4 py-3 border-t border-ys-border bg-ys-surface space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={activeModel}
                onChange={(e) => {
                  setModel(e.target.value);
                  persistSetting("designerModel", e.target.value);
                }}
                disabled={!hasAnyKey}
                className="bg-ys-surface border border-ys-border rounded-lg px-3 py-1.5 text-xs text-ys-text focus:outline-none focus:border-ys-accent disabled:opacity-50"
              >
                {hasAnyKey ? (
                  availableModels.map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))
                ) : (
                  <option value="">No models available</option>
                )}
              </select>

              <label className="flex items-center gap-2 text-xs text-ys-muted">
                Effort
                <select
                  value={reasoningEffort}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (!isReasoningEffort(value)) return;
                    setReasoningEffort(value);
                    setDesignerReasoningEffort(value);
                  }}
                  title="How hard the Designer's model thinks. Higher effort means slower, dearer replies; 'none' is the cheapest each model allows."
                  className="bg-ys-surface border border-ys-border rounded-lg px-3 py-1.5 text-xs text-ys-text capitalize focus:outline-none focus:border-ys-accent"
                >
                  {REASONING_EFFORTS.map((effort) => (
                    <option key={effort} value={effort}>
                      {effort}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-xs text-ys-muted">
                Response length
                <input
                  type="range"
                  min={2000}
                  max={16000}
                  step={1000}
                  value={maxOutputTokens}
                  onChange={(e) => {
                    const value = parseInt(e.target.value, 10);
                    setMaxOutputTokens(value);
                    persistSetting("designerMaxOutput", String(value));
                  }}
                  className="accent-ys-accent"
                />
                <span className="tabular-nums text-ys-muted">
                  {(maxOutputTokens / 1000).toFixed(0)}k
                </span>
              </label>
            </div>
            {!hasAnyKey && (
              <p className="text-xs text-ys-warning">
                No API key saved yet — the Designer runs on your own provider
                key.{" "}
                <button
                  onClick={() => setShowAPIKeys(true)}
                  className="underline hover:text-ys-warning"
                >
                  Add one now
                </button>
                .
              </p>
            )}
          </div>
        )}
      </header>

      {/* Mobile pane switcher */}
      <div className="md:hidden shrink-0 flex border-b border-ys-border bg-ys-surface">
        {(["chat", "adventure"] as MobilePane[]).map((pane) => (
          <button
            key={pane}
            onClick={() => setMobilePane(pane)}
            className={`flex-1 py-2.5 text-xs font-medium transition-colors ${
              mobilePane === pane
                ? "text-ys-accent border-b-2 border-ys-accent"
                : "text-ys-muted"
            }`}
          >
            {pane === "chat" ? "Conversation" : "Adventure"}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 flex">
        <div
          className={`flex-1 min-w-0 ${
            mobilePane === "chat" ? "flex" : "hidden"
          } md:flex flex-col`}
        >
          <DesignerChat
            messages={messages}
            loading={loading}
            onSend={session.send}
            onStop={session.stop}
            showSuggestions={isBlank}
            onImport={() => setShowImport(true)}
          />
        </div>

        <div
          className={`w-full md:w-[380px] lg:w-[440px] shrink-0 md:border-l border-ys-border ${
            mobilePane === "adventure" ? "block" : "hidden"
          } md:block`}
        >
          <AdventureInspector draft={draft} onChange={updateDraft} />
        </div>
      </div>

      <LibraryPickerModal
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        onImport={handleImport}
        title="Import into this adventure"
        description="Bring saved notes, rules, character sheets and random tables into the draft. The Designer builds on top of whatever you import."
        confirmLabel="Import"
      />

      <APIKeysModal
        isOpen={showAPIKeys}
        onClose={() => setShowAPIKeys(false)}
      />
    </div>
  );
}

// The page reads saved settings while it first renders, so it waits for the
// browser. It is not keyed on ?edit=: the first save adds that parameter, and a
// remount would drop the Designer's conversation.
function CreatorRoute() {
  return useHydrated() ? <CreatorPage /> : null;
}

export default function CreatorPageWrapper() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[image:var(--ys-gradient)]">
          <DynamicIcon
            name="Loader2"
            className="w-5 h-5 animate-spin text-ys-muted"
          />
        </div>
      }
    >
      <CreatorRoute />
    </Suspense>
  );
}
