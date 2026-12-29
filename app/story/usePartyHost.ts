"use client";

// Party mode on the story page: the React side of PartyRuntime
// (app/misc/party/partyRuntime.ts). The runtime owns the table's state and
// talks to the LAN server; this hook gives the page its start/stop, the table
// snapshot for the strip and lobby, and the few hooks into the GM loop (the
// turn, rolls and questions).

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { CouchPlayer, StoryData } from "../misc/structs";
import type {
  AskQuestionAnswer,
  AskQuestionRequest,
  ManualRollAnswer,
  ManualRollRequest,
} from "../misc/gmExecutor";
import type { HeldScene } from "../misc/scene/state";
import { setPartyTableOpen } from "../misc/chatgptPlanModels";
import { isAgyModel } from "../misc/agyModels";
import { getSubscriptionFallbacks } from "../misc/reasoningTiers";
import { getLayerSubscriptionFallbacks } from "../misc/layerSettings";
import {
  isPartyAvailable,
  tauriPartyBridge,
  toPartyError,
  type PartyBridge,
  type PartyError,
  type PartyInfo,
} from "../misc/party/partyBridge";
import {
  PartyRuntime,
  type PartyPending,
  type PartyTable,
  type RosterChange,
} from "../misc/party/partyRuntime";
import type { PartySetupForm } from "../misc/party/setupSplit";
import { hasPhoneSeat, nextLive } from "../misc/party/partyLive";
import { withPartyNote } from "../misc/party/partyNote";
import { loadAutoOpen, loadCooldownMs, saveCooldownMs } from "../misc/party/partySettings";
import { transcribeChunks } from "../misc/party/transcribeChunks";

export type PartyStatus = "off" | "starting" | "on";

export interface UsePartyHostOptions {
  storyData: StoryData | null;
  // The scene held while a turn runs: as state, so phones are refreshed when
  // it is let go, and as a getter, so a view built at once is right.
  heldScene?: HeldScene | null;
  getHeldScene?: () => HeldScene | null;
  setStoryData: Dispatch<SetStateAction<StoryData | null>>;
  // True while a turn is generating, however it started.
  turnBusy: boolean;
  submitTurn: (
    text: string,
    speakerIds: string[],
    inputKind: "freeform" | "voice",
  ) => Promise<void>;
  mistralKey: string;
  // A roll or question that was on a phone goes back to the desktop to be
  // answered there (its player was removed, or the table closed).
  onReturnRequest: (pending: PartyPending) => void;
  /** Slots that leave the ChatGPT plan because the table is open. */
  onPlanBlocked?: (plan: "ChatGPT" | "Antigravity", slots: string[]) => void;
  // The story whose table may open by itself (decision 281), or null while it
  // may not. Decided once per story: closing the table by hand, or changing
  // the setting, has no effect until another story is opened.
  autoOpenFor: string | null;
  // Tests substitute a fake server.
  bridge?: PartyBridge;
}

export interface PartyHostApi {
  // Only the desktop app can host a party.
  available: boolean;
  status: PartyStatus;
  info: PartyInfo | null;
  error: PartyError | null;
  // The table once it is live, i.e. a phone has a seat (partyLive.ts). Null
  // while it is only open and waiting, when the desktop stays a solo screen.
  table: PartyTable | null;
  // A phone took its seat during a turn; the table goes live when that ends.
  joining: boolean;
  cooldownMs: number;
  start: (interfaceIp?: string) => Promise<void>;
  stop: () => Promise<void>;
  go: () => void;
  removePlayer: (playerId: string) => void;
  setCooldownMs: (ms: number) => void;
  offerRoll: (
    request: ManualRollRequest,
    onAnswer: (answer: ManualRollAnswer | null) => void,
  ) => string | null;
  offerQuestion: (
    request: AskQuestionRequest,
    onAnswer: (answer: AskQuestionAnswer | null) => void,
  ) => string | null;
  cancelRequest: (requestId: string) => void;
  // A setup form split between phones and the PC (setupSplit.ts).
  setupForm: PartySetupForm | null;
  answerSetupForm: (id: string, answer: AskQuestionAnswer) => void;
  takeSetupPart: (requestId: string) => void;
  decideSetupPart: (requestId: string) => void;
}

// How long the story must sit still before phones are sent a fresh view.
const VIEW_REFRESH_MS = 250;

function mergeRoster(prev: CouchPlayer[], change: RosterChange): CouchPlayer[] {
  const removed = new Set(change.removedIds);
  const upserts = new Map(change.players.map((p) => [p.id, p]));
  const merged = prev
    .filter((p) => !removed.has(p.id))
    .map((p) => (upserts.has(p.id) ? { ...p, ...upserts.get(p.id)! } : p));
  for (const p of change.players) {
    if (!merged.some((m) => m.id === p.id) && !removed.has(p.id)) merged.push(p);
  }
  return merged;
}

export function usePartyHost(opts: UsePartyHostOptions): PartyHostApi {
  const [status, setStatus] = useState<PartyStatus>("off");
  const [info, setInfo] = useState<PartyInfo | null>(null);
  const [error, setError] = useState<PartyError | null>(null);
  const [table, setTable] = useState<PartyTable | null>(null);
  const [live, setLive] = useState(false);
  const [setupForm, setSetupForm] = useState<PartySetupForm | null>(null);
  const liveRef = useRef(false);
  // Read once from this device. The Menu is only drawn after the story has
  // loaded, so this never meets the prerendered page.
  const [cooldownMs, setCooldownState] = useState(() => loadCooldownMs());

  // The runtime's callbacks read the latest props through this ref.
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });
  const cooldownRef = useRef(cooldownMs);
  const runtimeRef = useRef<PartyRuntime | null>(null);

  const getRuntime = useCallback((): PartyRuntime => {
    if (!runtimeRef.current) {
      runtimeRef.current = new PartyRuntime({
        bridge: optsRef.current.bridge ?? tauriPartyBridge,
        getStory: () => optsRef.current.storyData,
        getHeldScene: () => optsRef.current.getHeldScene?.() ?? null,
        applyRoster: (change) => {
          optsRef.current.setStoryData((prev) => {
            if (!prev) return prev;
            const couchPlayers = mergeRoster(prev.multiplayer?.couchPlayers ?? [], change);
            return {
              ...prev,
              // The GM learns it is running a party table once players are on it.
              lore: couchPlayers.length > 0 ? withPartyNote(prev.lore) : prev.lore,
              multiplayer: { ...prev.multiplayer, enabled: couchPlayers.length > 0, couchPlayers },
            };
          });
        },
        submitTurn: (text, speakerIds, kind) => optsRef.current.submitTurn(text, speakerIds, kind),
        allowVoice: token => sessionStorage.getItem("eaPartyVoice") === token,
        transcribe: (chunks, mimeType) =>
          transcribeChunks(chunks, mimeType, optsRef.current.mistralKey),
        onTable: (next) => {
          liveRef.current = nextLive(liveRef.current, next);
          // Plan usage cannot be shared (decisions 267, 269). Set here, not in
          // an effect, so a turn a phone starts at once already sees it.
          setPartyTableOpen(liveRef.current);
          setLive(liveRef.current);
          setTable(next);
        },
        onReturnRequest: (pending) => optsRef.current.onReturnRequest(pending),
        onSetupForm: setSetupForm,
        onError: (e) => {
          setError(e);
          setInfo(null);
          setStatus("off");
        },
        cooldownMs: cooldownRef.current,
      });
    }
    return runtimeRef.current;
  }, []);

  const start = useCallback(
    async (interfaceIp?: string) => {
      if (!isPartyAvailable() && !optsRef.current.bridge) {
        setError({
          code: "UNAVAILABLE",
          message: "Party mode runs in the Endless Adventure desktop app.",
        });
        return;
      }
      const runtime = getRuntime();
      setStatus("starting");
      setError(null);
      try {
        const roster = optsRef.current.storyData?.multiplayer?.couchPlayers ?? [];
        const started = await runtime.start({ interfaceIp }, roster);
        setInfo(started);
        setStatus("on");
        // Seats added or renamed while the lobby was coming up.
        runtime.setTurnBusy(optsRef.current.turnBusy);
      } catch (e) {
        const error = toPartyError(e);
        // Closed while it was opening: that was asked for, not an error.
        if (error.code !== "CANCELLED") setError(error);
        setInfo(null);
        setStatus("off");
      }
    },
    [getRuntime],
  );

  const stop = useCallback(async () => {
    await runtimeRef.current?.stop();
    setInfo(null);
    setStatus("off");
  }, []);

  // The server runs only while party mode is open: leaving the story ends it.
  // There is nowhere left to show a waiting prompt, so those are skipped.
  useEffect(() => {
    return () => {
      void runtimeRef.current?.stop({ returnToDesktop: false });
    };
  }, []);

  // Say which slots left the host's plans once players are at the table.
  useEffect(() => {
    if (!live) return;
    const slots = [...getSubscriptionFallbacks(), ...getLayerSubscriptionFallbacks()].filter(
      (f) => f.reason === "party",
    );
    for (const plan of ["ChatGPT", "Antigravity"] as const) {
      const blocked = slots.filter((f) => isAgyModel(f.modelKey) === (plan === "Antigravity"));
      if (blocked.length > 0) {
        optsRef.current.onPlanBlocked?.(plan, blocked.map((f) => f.slot));
      }
    }
  }, [live]);
  useEffect(() => () => setPartyTableOpen(false), []);

  // Every story opens its table (decision 281). One try per story: a failure
  // waits in the lobby with its reason, a table closed by hand stays shut, and
  // one that is already open is left alone.
  const { autoOpenFor } = opts;
  const autoOpenDecidedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoOpenFor || autoOpenDecidedRef.current === autoOpenFor) return;
    autoOpenDecidedRef.current = autoOpenFor;
    if (status === "off" && loadAutoOpen()) void start();
  }, [autoOpenFor, status, start]);

  // The queue locks while the GM works.
  useEffect(() => {
    runtimeRef.current?.setTurnBusy(opts.turnBusy);
  }, [opts.turnBusy]);

  // Names and colours follow the story's roster (a rename in the Menu, an
  // undo); seats the party holds are written back if it loses them.
  const couchPlayers = opts.storyData?.multiplayer?.couchPlayers;
  // A solo story has no roster at all until a player joins, so an undo to one
  // arrives as undefined: the party's seats are written back all the same.
  useEffect(() => {
    if (status === "on") runtimeRef.current?.syncRoster(couchPlayers ?? []);
  }, [couchPlayers, status]);

  // Phones' views follow the story: the narration, choices and sheets.
  const storyForViews = opts.storyData;
  const heldForViews = opts.heldScene;
  useEffect(() => {
    if (status !== "on") return;
    const timer = setTimeout(() => runtimeRef.current?.refreshViews(), VIEW_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [storyForViews, heldForViews, status]);

  const setCooldownMs = useCallback((ms: number) => {
    const saved = saveCooldownMs(ms);
    cooldownRef.current = saved;
    setCooldownState(saved);
    runtimeRef.current?.setCooldownMs(saved);
  }, []);

  return {
    available: isPartyAvailable() || !!opts.bridge,
    status,
    info,
    error,
    table: live ? table : null,
    joining: !live && hasPhoneSeat(table),
    cooldownMs,
    start,
    stop,
    go: useCallback(() => runtimeRef.current?.go(), []),
    removePlayer: useCallback((id: string) => runtimeRef.current?.removePlayer(id), []),
    setCooldownMs,
    offerRoll: useCallback(
      (request, onAnswer) =>
        (liveRef.current ? runtimeRef.current?.offerRoll(request, onAnswer) : null) ?? null,
      [],
    ),
    offerQuestion: useCallback(
      (request, onAnswer) =>
        (liveRef.current ? runtimeRef.current?.offerQuestion(request, onAnswer) : null) ?? null,
      [],
    ),
    cancelRequest: useCallback((id: string) => runtimeRef.current?.cancelRequest(id), []),
    setupForm,
    answerSetupForm: useCallback(
      (id: string, answer: AskQuestionAnswer) => runtimeRef.current?.answerSetupForm(id, answer),
      [],
    ),
    takeSetupPart: useCallback((id: string) => runtimeRef.current?.takeSetupPart(id), []),
    decideSetupPart: useCallback((id: string) => runtimeRef.current?.decideSetupPart(id), []),
  };
}
