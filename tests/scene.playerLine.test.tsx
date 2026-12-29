/**
 * Living world slice W3: the player's scene line under the story title, "Here
 * now" on the Campaign panel and the phone's line. Everything shown comes from
 * publicScene.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PhoneSceneLine from "@/app/party/PhoneSceneLine";
import CampaignBody from "@/app/story/CampaignBody";
import CampaignPanel from "@/app/story/CampaignPanel";
import { StoryHeader } from "@/app/story/StoryHeader";
import { publicCampaignView } from "@/app/misc/campaign/publicView";
import { emptyCampaign } from "@/app/misc/campaign/types";
import { withGuestScene } from "@/app/misc/scene/guestView";
import { formatSceneLine } from "@/app/misc/scene/line";
import { shownScene, type SceneState } from "@/app/misc/scene/state";
import type { NPC, StoryData } from "@/app/misc/structs";
import { canaryCampaign } from "./helpers/campaignCanaries";

const NPCS = [
  { id: "n1", name: "Margot", description: "" },
  { id: "n2", name: "HIDDEN_PERSON", description: "" },
] as NPC[];

const record = (extra: Partial<SceneState> = {}): SceneState => ({
  place: "Salt Quay",
  time: { day: 3, part: "evening" },
  present: [{ npcId: "n1" }, { label: "two customs men" }],
  hidden: [{ npcId: "n2" }],
  inPlay: ["HIDDEN_FACT"],
  question: "HIDDEN_QUESTION",
  startedAtPart: 0,
  rev: 1,
  ...extra,
});

const story = (sceneState?: SceneState, sessionZeroActive?: boolean) =>
  ({ npcs: NPCS, sceneState, sessionZeroActive }) as unknown as StoryData;

function header(s: StoryData): string {
  return renderToStaticMarkup(
    createElement(StoryHeader, {
      title: "The Hollow Hour",
      subtitle: formatSceneLine(shownScene(s)) || undefined,
      onBack: () => {},
      onOpenMenu: () => {},
      attention: false,
    }),
  );
}

describe("the header's scene line", () => {
  it("shows the place and time, and leaves the title alone", () => {
    const html = header(story(record()));
    expect(html).toContain("Salt Quay · Day 3, evening");
    expect(html).toContain('data-remote-title="The Hollow Hour"');
    expect(html).toContain(">The Hollow Hour</h1>");
    expect(html).toContain('<span class="sr-only">Scene: </span>');
    expect(html).not.toContain("HIDDEN");
  });

  it("shows either alone", () => {
    expect(formatSceneLine(shownScene(story(record({ time: undefined }))))).toBe("Salt Quay");
    expect(formatSceneLine(shownScene(story(record({ place: undefined }))))).toBe("Day 3, evening");
  });

  it("has no line without a record, with an empty one, or in session zero", () => {
    for (const s of [
      story(),
      story(record({ place: undefined, time: undefined })),
      story(record(), true),
    ]) {
      expect(header(s)).not.toContain("Scene:");
    }
  });

  it("truncates a long place and keeps it readable in the title attribute", () => {
    const place = "The Back Room of the Third Chandlery Behind the Drowned Bell, Lower Harbour";
    const html = header(story(record({ place })));
    expect(html).toContain(`title="${place} · Day 3, evening"`);
    expect(html).toContain("truncate");
  });

  it("is the same for an online guest's snapshot", () => {
    const host = story(record());
    expect(shownScene(withGuestScene(host))).toEqual(shownScene(host));
  });
});

describe("Here now", () => {
  const panel = (s: StoryData, campaign = emptyCampaign()) =>
    renderToStaticMarkup(
      createElement(CampaignPanel, { view: publicCampaignView(campaign), here: shownScene(s) }),
    );

  it("lists the visible people with the place and time, even with nothing else public", () => {
    const html = panel(story(record()));
    expect(html).toContain("Here now");
    expect(html).toContain("Margot");
    expect(html).toContain("two customs men");
    expect(html).toContain("Salt Quay · Day 3, evening");
    expect(html).not.toContain("HIDDEN");
  });

  it("has no heading with nobody present", () => {
    const empty = story(record({ present: [] }));
    expect(panel(empty)).toBe("");
    const full = panel(empty, canaryCampaign());
    expect(full).not.toBe("");
    expect(full).not.toContain("Here now");
    expect(full).not.toContain("Salt Quay");
  });

  it("is absent in the body without the prop, as an older desktop sends none", () => {
    const html = renderToStaticMarkup(
      createElement(CampaignBody, { view: publicCampaignView(canaryCampaign()) }),
    );
    expect(html).not.toContain("Here now");
  });
});

describe("the phone's scene line", () => {
  const line = (scene: Parameters<typeof PhoneSceneLine>[0]["scene"]) =>
    renderToStaticMarkup(createElement(PhoneSceneLine, { scene }));

  it("shows the line, and nothing for null or a missing field", () => {
    expect(line(shownScene(story(record())))).toContain("Salt Quay · Day 3, evening");
    expect(line(null)).toBe("");
    expect(line(undefined)).toBe("");
  });
});
