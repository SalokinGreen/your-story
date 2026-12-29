"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import type { AskQuestionAnswer, AskQuestionRequest } from "../misc/gmExecutor";
import type { CouchPlayer } from "../misc/structs";
import { DynamicIcon } from "./DynamicIcon";
import STTButton from "./STTButton";
import { useBackHandler } from "../misc/useBackHandler";
import { PLAYER_TEXT_COLOR } from "../misc/multiplayer/palette";
import {
  NONE_ANSWER,
  answeredCount,
  chooseOption,
  decideRest,
  draftEntry,
  draftToAnswer,
  finishForm,
  groupSetupTabs,
  isAnswered,
  isTabDone,
  nextOpenTab,
  offersNone,
  setupIntros,
  toggleDelegated,
  toggleNone,
  typeAnswer,
  type SetupDraft,
} from "../misc/setupForm";
import type { PartySetupForm } from "../misc/party/setupSplit";

interface SetupFormModalProps {
  /** A session-zero question batch (`setup: true`), or null. */
  request: AskQuestionRequest | null;
  /** Couch players, for the tabs' colours. */
  couchPlayers?: CouchPlayer[];
  onAnswer: (answer: AskQuestionAnswer) => void;
  /** Party mode: what of this form is on the phones. */
  party?: PartySetupForm | null;
  onAnswerHere?: (requestId: string) => void;
  onDecideFor?: (requestId: string) => void;
}

const BLOCKED_LINE = 'Lines and veils need your own answer. "None" is fine.';

const choiceClass = (on: boolean) =>
  `w-full text-left px-4 py-3 rounded-xl border active:scale-[0.99] transition-all ${
    on
      ? "bg-ys-text/10 border-ys-accent"
      : "bg-ys-text/5 border-ys-border hover:border-ys-muted hover:bg-ys-text/10"
  }`;

const toggleClass = (on: boolean) =>
  `rounded-xl border px-4 py-2 text-sm transition-colors ${
    on
      ? "border-ys-accent bg-ys-text/10 text-ys-text"
      : "border-dashed border-ys-border text-ys-muted hover:text-ys-text"
  }`;

/**
 * Session zero's setup form: every question of the batch at once, one tab per
 * player, sent together. Closing it minimises to a bar, so the feed and Stop
 * stay reachable and nothing typed is lost.
 */
export default function SetupFormModal({
  request,
  couchPlayers = [],
  onAnswer,
  party = null,
  onAnswerHere,
  onDecideFor,
}: SetupFormModalProps) {
  const [draft, setDraft] = useState<SetupDraft>({});
  const [tabKey, setTabKey] = useState<string | null>(null);
  const [minimised, setMinimised] = useState(false);
  // The question "Finish it for me" stopped on; `n` repeats the scroll.
  const [blocked, setBlocked] = useState<{ index: number; n: number } | null>(null);
  const cardRefs = useRef<Record<number, HTMLElement | null>>({});
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // A new batch starts clean (adjust-state-during-render, as AskQuestionModal).
  const [prevRequest, setPrevRequest] = useState<AskQuestionRequest | null>(null);
  if (request !== prevRequest) {
    setPrevRequest(request);
    setDraft({});
    setTabKey(null);
    setMinimised(false);
    setBlocked(null);
  }

  const open = !!request && request.questions.length > 0 && !minimised;

  // Android back and Escape minimise; they never drop the draft.
  useBackHandler(open, () => setMinimised(true));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMinimised(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (blocked) cardRefs.current[blocked.index]?.scrollIntoView({ block: "center" });
  }, [blocked]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [tabKey]);

  if (!request || request.questions.length === 0) return null;

  const { questions } = request;
  // Questions answered already, or waiting on a phone, are not asked here.
  const hidden = new Set(party ? [...party.answered, ...party.onPhone] : []);
  const tabs = groupSetupTabs(questions, hidden);
  // Undefined when nothing is left for this screen: it then shows the phones.
  const tab = tabs.find((t) => t.key === tabKey) ?? tabs.at(0);
  const intros = tab ? setupIntros(questions, tab) : {};
  const count = (party?.answered.length ?? 0) + answeredCount(questions, draft, hidden);
  const tabDone = !!tab && isTabDone(questions, draft, tab);
  const stillBlocked =
    !!blocked &&
    !hidden.has(blocked.index) &&
    !isAnswered(questions[blocked.index], draftEntry(draft, blocked.index));

  if (minimised) {
    return (
      <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+3.5rem)] z-40 flex justify-center px-3">
        <button
          type="button"
          onClick={() => setMinimised(false)}
          className="pointer-events-auto flex items-center gap-2 rounded-full border border-ys-accent bg-ys-surface px-4 py-2 text-sm font-semibold text-ys-text shadow-2xl"
        >
          <DynamicIcon name="HelpCircle" className="w-4 h-4" />
          Setup form: open
          <span className="font-normal text-ys-muted">
            {count} of {questions.length}
          </span>
        </button>
      </div>
    );
  }

  const colorOf = (name?: string) =>
    name
      ? couchPlayers.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())
          ?.color
      : undefined;

  const handleContinue = () => {
    if (!tab) return;
    const next = nextOpenTab(questions, draft, tabs, tab.key);
    if (next) setTabKey(next.key);
    else onAnswer(draftToAnswer(questions, draft));
  };

  const showBlocked = (index: number) =>
    setBlocked((prev) => ({ index, n: (prev?.n ?? 0) + 1 }));

  const handleDecideRest = () => {
    if (!tab) return;
    const next = decideRest(questions, draft, tab.indexes);
    setDraft(next);
    // Lines and veils stay open: show which question still needs the player.
    const left = tab.indexes.find((i) => !isAnswered(questions[i], draftEntry(next, i)));
    if (left !== undefined) showBlocked(left);
  };

  const handleFinish = () => {
    const outcome = finishForm(questions, draft, hidden);
    if (outcome.blocked === null) {
      onAnswer(outcome.answer);
      return;
    }
    const index = outcome.blocked;
    const target = tabs.find((t) => t.indexes.includes(index));
    if (target) setTabKey(target.key);
    showBlocked(index);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center ys-modal-backdrop p-2 sm:p-4">
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        onClick={() => setMinimised(true)}
        className="absolute inset-0 cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative bg-ys-surface border border-ys-border rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)]"
      >
        {/* Header */}
        <div className="px-4 pt-3 bg-ys-text/5 shrink-0">
          <div className="flex items-center gap-3">
            <h3 id={titleId} className="text-lg font-bold text-ys-text">
              Setup
            </h3>
            <span className="mr-auto text-xs text-ys-muted" role="status">
              {count} of {questions.length} answered
            </span>
            <button
              type="button"
              onClick={() => setMinimised(true)}
              aria-label="Minimise the setup form"
              className="rounded-lg p-2 text-ys-muted hover:text-ys-text"
            >
              <DynamicIcon name="X" className="w-5 h-5" />
            </button>
          </div>
          <div role="tablist" className="mt-1 flex gap-2 overflow-x-auto pb-2">
            {tabs.map((t) => {
              const selected = t.key === tab?.key;
              const done = isTabDone(questions, draft, t);
              const color = colorOf(t.player);
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTabKey(t.key)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full border-2 px-3 py-1 text-sm font-semibold ${
                    selected ? "border-ys-text" : "border-transparent"
                  } ${color ? "" : "bg-ys-text/10 text-ys-text"}`}
                  style={color ? { backgroundColor: color, color: PLAYER_TEXT_COLOR } : undefined}
                >
                  {t.label}
                  {done && (
                    <span className="flex" aria-label="done">
                      <DynamicIcon name="Check" className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Party mode: who is answering on their phone, and who is done */}
        {party && party.phones.length > 0 && (
          <ul aria-label="On the phones" className="shrink-0 space-y-1 px-4 py-2 text-sm">
            {party.phones.map((phone) => (
              <li key={phone.requestId} className="flex flex-wrap items-center gap-2">
                <span
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: phone.color }}
                  aria-hidden="true"
                />
                <span className="font-semibold text-ys-text">{phone.name}</span>
                <span className="mr-auto text-ys-muted">
                  {phone.status === "done"
                    ? "done"
                    : phone.status === "offline"
                      ? "phone disconnected, their questions are waiting"
                      : `answering ${phone.count} on their phone`}
                </span>
                {phone.status === "offline" && (
                  <>
                    <button
                      type="button"
                      onClick={() => onAnswerHere?.(phone.requestId)}
                      className={toggleClass(false)}
                    >
                      Answer here
                    </button>
                    <button
                      type="button"
                      onClick={() => onDecideFor?.(phone.requestId)}
                      className={toggleClass(false)}
                    >
                      Decide for them
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* The open tab's questions */}
        <div
          ref={bodyRef}
          role="tabpanel"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3"
        >
          {!tab && (
            <p className="py-4 text-center text-ys-muted">
              Waiting for the answers from the phones.
            </p>
          )}
          {tab?.indexes.map((i) => {
            const question = questions[i];
            const entry = draftEntry(draft, i);
            const multi = question.multi_select === true;
            const none = offersNone(question);
            const noneOn = none && entry.text === NONE_ANSWER;
            return (
              <section
                key={i}
                ref={(el) => {
                  cardRefs.current[i] = el;
                }}
                className={`rounded-xl border p-3 space-y-2 ${
                  stillBlocked && blocked?.index === i ? "border-ys-warning" : "border-ys-border"
                }`}
              >
                {intros[i] && (
                  <p className="text-sm text-ys-muted whitespace-pre-line">{intros[i]}</p>
                )}
                <h4 className="font-bold text-ys-text">{question.question}</h4>
                {multi && <p className="text-xs text-ys-muted">Pick as many as you like.</p>}
                <div
                  role={multi ? "group" : "radiogroup"}
                  aria-label={question.question}
                  className="space-y-2"
                >
                  {question.options.map((opt, idx) => {
                    const on = entry.selected.includes(opt.label);
                    return (
                      <button
                        key={idx}
                        type="button"
                        role={multi ? "checkbox" : "radio"}
                        aria-checked={on}
                        onClick={() =>
                          setDraft((d) => chooseOption(d, i, question, opt.label))
                        }
                        className={choiceClass(on)}
                      >
                        <div className="flex items-start gap-2">
                          <span className="mr-auto">
                            <span className="block font-semibold text-ys-text text-sm">
                              {opt.label}
                            </span>
                            {opt.description && (
                              <span className="block text-xs text-ys-muted mt-0.5">
                                {opt.description}
                              </span>
                            )}
                          </span>
                          {on && (
                            <span className="flex text-ys-accent" aria-hidden="true">
                              <DynamicIcon name="Check" className="w-4 h-4" />
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {question.allow_custom !== false && (
                  <div className="flex items-stretch gap-2">
                    <input
                      type="text"
                      value={noneOn ? "" : entry.text}
                      onChange={(e) => {
                        const text = e.target.value;
                        setDraft((d) => typeAnswer(d, i, question, text));
                      }}
                      aria-label={`Your own answer: ${question.question}`}
                      placeholder="Type your own answer..."
                      className="min-w-0 w-full px-4 py-2 bg-ys-text/5 border border-ys-border rounded-xl text-ys-text text-sm focus:outline-none focus:ring-2 focus:ring-ys-accent"
                    />
                    <STTButton
                      onTranscript={(text) =>
                        setDraft((d) => typeAnswer(d, i, question, text))
                      }
                      className="shrink-0"
                    />
                  </div>
                )}
                {(none || !question.no_delegate) && (
                  <div className="flex flex-wrap gap-2">
                    {none && (
                      <button
                        type="button"
                        aria-pressed={noneOn}
                        onClick={() => setDraft((d) => toggleNone(d, i))}
                        className={toggleClass(noneOn)}
                      >
                        {NONE_ANSWER}
                      </button>
                    )}
                    {!question.no_delegate && (
                      <button
                        type="button"
                        aria-pressed={entry.delegated}
                        onClick={() => setDraft((d) => toggleDelegated(d, i, question))}
                        className={toggleClass(entry.delegated)}
                      >
                        You decide
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-ys-border p-3 space-y-2">
          {stillBlocked && (
            <p role="alert" className="text-sm text-ys-warning">
              {BLOCKED_LINE}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {tab && (
              <button
                type="button"
                onClick={handleDecideRest}
                className="rounded-xl border border-ys-border px-3 py-2 text-sm text-ys-muted hover:text-ys-text"
              >
                Decide the rest for me
              </button>
            )}
            <button
              type="button"
              onClick={handleFinish}
              className="rounded-xl border border-ys-border px-3 py-2 text-sm text-ys-muted hover:text-ys-text"
            >
              Finish it for me
            </button>
            {tab && (
              <button
                type="button"
                onClick={handleContinue}
                disabled={!tabDone}
                className="w-full sm:w-auto sm:ml-auto rounded-xl bg-ys-text px-6 py-2 text-sm font-semibold text-ys-bg hover:opacity-90 disabled:opacity-40"
              >
                Continue
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
