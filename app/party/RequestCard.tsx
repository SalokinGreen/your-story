"use client";

// A roll or a question the GM has put to this player. It takes over the Play
// tab until it is answered.

import { useState } from "react";
import type { PartySocket } from "./usePartySocket";
import { PARTY_MAX_LINE_CHARS, type AnswerItem, type PartyRequestView } from "../misc/party/protocol";
import { NONE_ANSWER, offersNone } from "../misc/setupForm";
import TextRow from "./TextRow";
import { useVoiceClip } from "./VoiceInput";
import { label, pill, primaryButton, secondaryButton, tile } from "./phoneStyles";

const choicePill = (on: boolean) =>
  `${pill} ${on ? "bg-ys-accent text-ys-on-accent" : "bg-ys-surface text-ys-text active:bg-ys-surface-2"}`;

export default function RequestCard({
  sendClip,
  request,
  send,
}: {
  sendClip: PartySocket["sendClip"];
  request: PartyRequestView;
  send: PartySocket["send"];
}) {
  return request.kind === "roll" ? (
    <RollCard request={request} send={send} />
  ) : (
    <QuestionCard sendClip={sendClip} request={request} send={send} />
  );
}

function RollCard({
  request,
  send,
}: {
  request: Extract<PartyRequestView, { kind: "roll" }>;
  send: PartySocket["send"];
}) {
  const [value, setValue] = useState("");
  return (
    <section className="space-y-3" aria-label="The GM asks you to roll">
      <h2 className="text-xl font-semibold leading-snug">{request.title}</h2>
      {request.description && <p className="text-base text-ys-text">{request.description}</p>}
      {request.formula && (
        <p className={`${tile} text-center text-2xl font-semibold`}>{request.formula}</p>
      )}
      <label className="block space-y-1">
        <span className="text-sm text-ys-muted">What did you roll?</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={200}
          inputMode="text"
          autoComplete="off"
          className="w-full min-h-[52px] rounded-2xl border border-ys-border bg-ys-surface px-4 text-base text-ys-text"
        />
      </label>
      <button
        type="button"
        className={primaryButton}
        disabled={!value.trim()}
        onClick={() => send({ type: "roll_result", requestId: request.requestId, value: value.trim() })}
      >
        Send my roll
      </button>
      <button
        type="button"
        className={`${secondaryButton} w-full`}
        onClick={() => send({ type: "roll_result", requestId: request.requestId, value: null })}
      >
        Roll for me
      </button>
    </section>
  );
}

function QuestionCard({
  sendClip,
  request,
  send,
}: {
  sendClip: PartySocket["sendClip"];
  request: Extract<PartyRequestView, { kind: "question" }>;
  send: PartySocket["send"];
}) {
  const [answers, setAnswers] = useState<AnswerItem[]>(() =>
    request.questions.map(() => ({ skipped: false })),
  );
  const setup = request.setup === true;
  const set = (index: number, answer: AnswerItem) =>
    setAnswers((prev) => prev.map((a, i) => (i === index ? answer : a)));
  // A question is answered once it has a pick, some text, or is skipped (in a
  // setup form: left to the GM).
  const isAnswered = (a: AnswerItem) =>
    !!(
      a.skipped ||
      a.delegated ||
      a.selectedLabel ||
      (a.selectedLabels?.length ?? 0) > 0 ||
      a.customText?.trim()
    );
  const count = answers.filter(isAnswered).length;
  const complete = count === answers.length;
  const decideRest = () =>
    setAnswers((prev) =>
      prev.map((a, i) =>
        isAnswered(a) || request.questions[i].noDelegate ? a : { delegated: true, skipped: false },
      ),
    );
  // A multi-select question ticks and unticks; typing keeps the ticks.
  const toggle = (index: number, label: string) =>
    setAnswers((prev) =>
      prev.map((a, i) => {
        if (i !== index) return a;
        const current = a.skipped ? [] : (a.selectedLabels ?? []);
        const next = current.includes(label)
          ? current.filter((l) => l !== label)
          : [...current, label];
        // A one-tap "None" cannot sit beside a pick.
        const text = request.questions[i].noDelegate && a.customText === NONE_ANSWER ? undefined : a.customText;
        return { selectedLabels: next, customText: text, skipped: false };
      }),
    );

  return (
    <section className="space-y-6" aria-label="The GM asks you a question">
      {setup && (
        <p role="status" className={label}>
          Your setup: {count} of {answers.length} answered
        </p>
      )}
      {request.questions.map((q, i) => (
        <div key={i} className="space-y-2">
          <h2 className="text-xl font-semibold leading-snug">{q.question}</h2>
          {q.intro && <p className="whitespace-pre-line text-sm text-ys-muted">{q.intro}</p>}
          {q.multiSelect && <p className="text-sm text-ys-muted">Pick as many as you like.</p>}
          <div className="flex flex-col gap-2">
            {q.options.map((option) => {
              const picked = q.multiSelect
                ? !answers[i].skipped && (answers[i].selectedLabels ?? []).includes(option.label)
                : answers[i].selectedLabel === option.label && !answers[i].skipped;
              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={picked}
                  className={`w-full min-h-14 rounded-2xl px-4 py-3.5 text-left text-base leading-snug ${
                    picked ? "bg-ys-accent text-ys-on-accent" : "bg-ys-surface text-ys-text active:bg-ys-surface-2"
                  }`}
                  onClick={() =>
                    q.multiSelect
                      ? toggle(i, option.label)
                      : set(i, { selectedLabel: option.label, skipped: false })
                  }
                >
                  <span className="block font-semibold">{option.label}</span>
                  {option.description && (
                    <span className={`mt-0.5 block text-sm ${picked ? "" : "text-ys-muted"}`}>
                      {option.description}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {q.allowCustom && (
            <OwnWords
              value={answers[i].customText ?? ""}
              sendClip={sendClip}
              onChange={(customText) =>
                set(i, {
                  ...(q.multiSelect ? { selectedLabels: answers[i].selectedLabels } : {}),
                  customText,
                  skipped: false,
                })
              }
            />
          )}
          {setup ? (
            <div className="flex gap-2">
              {offersNone({ question: q.question, options: q.options, no_delegate: q.noDelegate }) && (
                <button
                  type="button"
                  aria-pressed={answers[i].customText === NONE_ANSWER}
                  className={choicePill(answers[i].customText === NONE_ANSWER)}
                  onClick={() =>
                    set(i, {
                      ...(answers[i].customText === NONE_ANSWER ? {} : { customText: NONE_ANSWER }),
                      skipped: false,
                    })
                  }
                >
                  {NONE_ANSWER}
                </button>
              )}
              {!q.noDelegate && (
                <button
                  type="button"
                  aria-pressed={!!answers[i].delegated}
                  className={choicePill(!!answers[i].delegated)}
                  onClick={() =>
                    set(i, answers[i].delegated ? { skipped: false } : { delegated: true, skipped: false })
                  }
                >
                  You decide
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              aria-pressed={answers[i].skipped}
              className="min-h-11 px-1 text-sm text-ys-muted underline"
              onClick={() => set(i, { skipped: true })}
            >
              {answers[i].skipped ? "Skipped" : "Skip this one"}
            </button>
          )}
        </div>
      ))}
      {setup && !complete && (
        <button type="button" className={`${secondaryButton} w-full`} onClick={decideRest}>
          Decide the rest for me
        </button>
      )}
      <button
        type="button"
        className={primaryButton}
        disabled={!complete}
        onClick={() => send({ type: "answer", requestId: request.requestId, answers })}
      >
        Send my answers
      </button>
    </section>
  );
}

function OwnWords({
  value,
  onChange,
  sendClip,
}: {
  value: string;
  onChange: (text: string) => void;
  sendClip: PartySocket["sendClip"];
}) {
  const voice = useVoiceClip(sendClip, (words) =>
    onChange([value, words].filter(Boolean).join(" ").slice(0, PARTY_MAX_LINE_CHARS)),
  );
  return (
    <TextRow
      value={value}
      onChange={onChange}
      placeholder="Or in your own words"
      maxLength={PARTY_MAX_LINE_CHARS}
      voice={voice}
    />
  );
}
