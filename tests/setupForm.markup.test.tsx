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

  it("in party mode asks only what isn't on a phone, and shows who is done", () => {
    const phone = { requestId: "p", color: "#ec4899", count: 1 };
    const withParty = (status: "answering" | "offline" | "done") =>
      renderToStaticMarkup(
        createElement(SetupFormModal, {
          request,
          onAnswer: () => {},
          party: {
            id: "f",
            request,
            answered: [],
            onPhone: [2],
            phones: [{ ...phone, name: "Nik", status }],
          },
        }),
      );
    const answering = withParty("answering");
    expect(answering).toContain("answering 1 on their phone");
    expect(answering).not.toContain('>Nik</button>');
    expect(answering).not.toContain("Answer here");
    expect(withParty("done")).toContain("done");
    const offline = withParty("offline");
    expect(offline).toContain("Answer here");
    expect(offline).toContain("Decide for them");
  });

  it("waits for the phones when this screen has nothing left", () => {
    const html = renderToStaticMarkup(
      createElement(SetupFormModal, {
        request,
        onAnswer: () => {},
        party: { id: "f", request, answered: [0, 1], onPhone: [2], phones: [] },
      }),
    );
    expect(html).toContain("Waiting for the answers from the phones.");
    expect(html).toContain("2 of 3 answered");
    expect(html).toContain("Finish it for me");
    expect(html).not.toContain(">Continue</button>");
    expect(html).not.toContain("Decide the rest for me");
  });

  it("keeps Continue disabled until the tab is answered", () => {
    expect(render(request)).toMatch(/<button[^>]*disabled=""[^>]*>Continue<\/button>/);
  });
});
