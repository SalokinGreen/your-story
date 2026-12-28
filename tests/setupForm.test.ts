/**
 * The PC's setup form, without a DOM (docs/session-zero-fast-design.md 2,
 * 3.3, 3.4): tabs, drafts to answers, "You decide" and "Finish it for me".
 */
import { describe, expect, it } from "vitest";
import type { AskQuestionItem } from "@/app/misc/gmTools";
import {
  answeredCount,
  chooseOption,
  decideRest,
  draftEntry,
  draftToAnswer,
  finishForm,
  groupSetupTabs,
  isTabDone,
  nextOpenTab,
  offersNone,
  setupIntros,
  toggleDelegated,
  toggleNone,
  typeAnswer,
  type SetupDraft,
} from "@/app/misc/setupForm";

function q(question: string, extra: Partial<AskQuestionItem> = {}): AskQuestionItem {
  return { question, options: [{ label: "A" }, { label: "B" }, { label: "C" }], ...extra };
}

const questions: AskQuestionItem[] = [
  q("Kind, Nik", { target_player_name: "Nik", setup_step: "kind", intro: "Your Kind." }),
  q("Setting", { setup_step: "setting" }),
  q("Kind, Eva", { target_player_name: "Eva", setup_step: "kind", intro: "Your Kind." }),
  q("More Nik", { target_player_name: " nik ", setup_step: "kind", intro: "Again." }),
  q("Lines", { setup_step: "tone_safety", no_delegate: true }),
];

const tabs = groupSetupTabs(questions);

describe("groupSetupTabs", () => {
  it("puts shared questions first, then one tab per player", () => {
    expect(tabs.map((t) => [t.label, t.indexes])).toEqual([
      ["Everyone", [1, 4]],
      ["Nik", [0, 3]],
      ["Eva", [2]],
    ]);
  });

  it("calls a lone shared tab Questions", () => {
    expect(groupSetupTabs([q("Setting")])[0].label).toBe("Questions");
  });

  it("shows a step's intro once per player", () => {
    expect(setupIntros(questions, tabs[1])).toEqual({ 0: "Your Kind." });
    expect(setupIntros(questions, tabs[2])).toEqual({ 2: "Your Kind." });
  });
});

describe("drafts", () => {
  const single = q("One");
  const multi = q("Many", { multi_select: true });

  it("keeps one of label, own words or delegated on a single choice", () => {
    let d: SetupDraft = chooseOption({}, 0, single, "A");
    d = typeAnswer(d, 0, single, "mine");
    expect(draftEntry(d, 0)).toEqual({ selected: [], text: "mine", delegated: false });
    d = chooseOption(d, 0, single, "B");
    expect(draftEntry(d, 0)).toEqual({ selected: ["B"], text: "", delegated: false });
    d = toggleDelegated(d, 0, single);
    expect(draftEntry(d, 0)).toEqual({ selected: [], text: "", delegated: true });
    expect(draftToAnswer([single], d).answers).toEqual([{ delegated: true, skipped: false }]);
  });

  it("combines picks in option order with own words on a multi select", () => {
    let d: SetupDraft = chooseOption({}, 0, multi, "C");
    d = chooseOption(d, 0, multi, "A");
    d = typeAnswer(d, 0, multi, " and more ");
    expect(draftToAnswer([multi], d).answers).toEqual([
      { selectedLabels: ["A", "C"], customText: "and more", skipped: false },
    ]);
  });

  it("keeps request order and length, unanswered as skipped", () => {
    const d = chooseOption({}, 2, questions[2], "B");
    const { answers } = draftToAnswer(questions, d);
    expect(answers).toHaveLength(questions.length);
    expect(answers[2]).toEqual({ selectedLabel: "B", skipped: false });
    expect(answers[0]).toEqual({ skipped: true });
    expect(answeredCount(questions, d)).toBe(1);
  });

  it("never delegates a no_delegate question", () => {
    const lines = questions[4];
    expect(toggleDelegated({}, 4, lines)).toEqual({});
    const d = decideRest(questions, {}, tabs[0].indexes);
    expect(draftEntry(d, 1).delegated).toBe(true);
    expect(draftEntry(d, 4).delegated).toBe(false);
    expect(isTabDone(questions, d, tabs[0])).toBe(false);
  });

  it("offers a one-tap None unless an option already says it", () => {
    expect(offersNone(questions[4])).toBe(true);
    expect(offersNone(q("x", { no_delegate: true, options: [{ label: "None." }] }))).toBe(false);
    expect(offersNone(questions[1])).toBe(false);
    const d = toggleNone({}, 4);
    expect(draftToAnswer(questions, d).answers[4]).toEqual({ customText: "None", skipped: false });
    expect(draftToAnswer(questions, toggleNone(d, 4)).answers[4]).toEqual({ skipped: true });
  });

  it("decides the rest of one tab only, keeping what was answered", () => {
    const start = chooseOption({}, 0, questions[0], "A");
    const d = decideRest(questions, start, tabs[1].indexes);
    expect(draftEntry(d, 0).selected).toEqual(["A"]);
    expect(draftEntry(d, 3).delegated).toBe(true);
    expect(draftEntry(d, 2).delegated).toBe(false);
  });

  it("Continue goes to the next unfinished tab, then submits", () => {
    let d = decideRest(questions, {}, tabs[1].indexes);
    expect(nextOpenTab(questions, d, tabs, tabs[1].key)?.label).toBe("Eva");
    d = decideRest(questions, d, tabs[2].indexes);
    expect(nextOpenTab(questions, d, tabs, tabs[2].key)?.label).toBe("Everyone");
    d = toggleNone(decideRest(questions, d, tabs[0].indexes), 4);
    expect(nextOpenTab(questions, d, tabs, tabs[0].key)).toBeNull();
  });
});

describe("finishForm", () => {
  it("stops at an open lines-and-veils question", () => {
    expect(finishForm(questions, {})).toEqual({ blocked: 4 });
  });

  it("delegates everything open and asks to finish", () => {
    const d = toggleNone(chooseOption({}, 0, questions[0], "A"), 4);
    const outcome = finishForm(questions, d);
    if (outcome.blocked !== null) throw new Error("not blocked");
    expect(outcome.answer.finish).toBe(true);
    expect(outcome.answer.answers).toEqual([
      { selectedLabel: "A", skipped: false },
      { delegated: true, skipped: false },
      { delegated: true, skipped: false },
      { delegated: true, skipped: false },
      { customText: "None", skipped: false },
    ]);
  });
});
