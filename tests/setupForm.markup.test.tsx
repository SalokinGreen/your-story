import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The mic needs the app's providers; the form's markup does not.
vi.mock("@/app/components/STTButton", () => ({ default: () => null }));

import SetupFormModal from "@/app/components/SetupFormModal";
import type { AskQuestionRequest } from "@/app/misc/gmExecutor";

const request: AskQuestionRequest = {
  setup: true,
  questions: [
    {
      question: "Where are we?",
      setup_step: "setting",
      intro: "The world.",
      options: [{ label: "A city" }],
    },
    {
      question: "Lines and veils?",
      setup_step: "tone_safety",
      no_delegate: true,
      options: [{ label: "Gore" }],
      multi_select: true,
    },
    { question: "Your Kind?", target_player_name: "Nik", options: [{ label: "Witch" }] },
  ],
};

function render(r: AskQuestionRequest | null): string {
  return renderToStaticMarkup(
    createElement(SetupFormModal, { request: r, onAnswer: () => {} }),
  );
}

describe("setup form markup", () => {
  it("renders nothing without a request", () => {
    expect(render(null)).toBe("");
  });

  it("shows the first tab's questions together, with tabs and progress", () => {
    const html = render(request);
    expect(html).toContain('role="tablist"');
    expect(html).toContain("Everyone");
    expect(html).toContain("Nik");
    expect(html).toContain("0 of 3 answered");
    expect(html).toContain("Where are we?");
    expect(html).toContain("The world.");
    expect(html).toContain("Lines and veils?");
    expect(html).not.toContain("Your Kind?");
    expect(html).toContain('role="radio"');
    expect(html).toContain('role="checkbox"');
    expect(html).not.toContain("Skip");
  });

  it("gives lines and veils a None button and no You decide", () => {
    const html = render({ setup: true, questions: [request.questions[1]] });
    expect(html).toContain(">None</button>");
    expect(html).not.toContain("You decide");
  });

  it("keeps Continue disabled until the tab is answered", () => {
    expect(render(request)).toMatch(/<button[^>]*disabled=""[^>]*>Continue<\/button>/);
  });
});
