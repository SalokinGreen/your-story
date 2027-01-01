/**
 * A GM whose rounds held only <thinking> wrote no story: the narrator writes
 * the turn instead of an empty one being saved (status report 6.19).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateStoryTurn, type GenerationOptions } from "@/app/misc/generation";
import { createMockGMFetch, sseStreamResponse } from "./helpers/mockGMFetch";
import type { StoryData } from "@/app/misc/structs";

const story = () =>
  ({
    story_name: "Test",
    premise: "Test premise",
    player_name: "Test Player",
    scene: { parts: [] },
    lore: [],
    memory: [],
    npcs: [],
  }) as unknown as StoryData;

const options: GenerationOptions = {
  storyModel: "test-model",
  toolsModel: "test-model",
  choicesModel: "test-model",
  enableTools: true,
  skipChoices: true,
};

describe("a GM turn of thinking only", () => {
  const originalFetch = global.fetch;
  beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it.each([
    ["thinking", "<thinking>They knock. Nobody is home.</thinking>"],
    ["thinking and a divider", "<thinking>Nobody is home.</thinking>\n\n---"],
  ])("falls through to the narrator: %s", async (_label, content) => {
    const mock = createMockGMFetch([{ content }]);
    let narratorCalls = 0;
    global.fetch = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (!body.tools?.length && String(url).includes("generate-stream")) {
        narratorCalls++;
        return sseStreamResponse({ content: "Nobody answers the door." });
      }
      return (mock.fetchMock as unknown as typeof fetch)(url, init);
    }) as unknown as typeof fetch;

    const result = await generateStoryTurn(story(), "I knock", options, {});
    expect(narratorCalls).toBe(1);
    expect(result.content).toBe("Nobody answers the door.");
  });
});
