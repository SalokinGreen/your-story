/**
 * Tests for the `calculate` GM tool, specifically the dice-count/sides bound
 * on its embedded "NdM" dice parser. This parser rolls dice itself instead
 * of going through diceFormula.ts, so it previously had no cap at all on
 * model-supplied count/sides - the same DoS shape diceFormula.ts's
 * MAX_DICE_COUNT/MAX_DICE_SIDES bound was built to close, reachable again
 * through this second, unguarded path.
 */

import type { GMCalculateResult } from "@/app/misc/gmExecutor";
import { describe, it, expect } from "vitest";
import { executeGMTools } from "@/app/misc/gmExecutor";
import { StoryData } from "@/app/misc/structs";
import { MAX_DICE_COUNT, MAX_DICE_SIDES } from "@/app/misc/diceFormula";

function createMockStoryData(overrides: Partial<StoryData> = {}): StoryData {
  return {
    story_name: "Test Story",
    player_name: "Hero",
    premise: "A test adventure",
    scene: { parts: [] },
    stats: [],
    resources: [],
    inventory: [],
    abilities: [],
    achievements: [],
    lore: [],
    memory: [],
    ...overrides,
  } as StoryData;
}

function createToolCall(
  name: string,
  args: Record<string, unknown>
): { id: string; function: { name: string; arguments: string } } {
  return {
    id: `test_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    function: { name, arguments: JSON.stringify(args) },
  };
}

describe("calculate tool dice bound", () => {
  it("evaluates a normal expression with a small dice roll", async () => {
    const storyData = createMockStoryData();
    const toolCall = createToolCall("calculate", {
      expression: "50 + 2d6",
      reason: "Damage calculation",
    });

    const result = await executeGMTools([toolCall], storyData);

    expect(result.results[0].success).toBe(true);
    const calcResult = result.results[0].result as GMCalculateResult;
    expect(calcResult.result).toBeGreaterThanOrEqual(52); // 50 + 2*1
    expect(calcResult.result).toBeLessThanOrEqual(62); // 50 + 2*6
  });

  it("rejects a dice count above MAX_DICE_COUNT", async () => {
    const storyData = createMockStoryData();
    const toolCall = createToolCall("calculate", {
      expression: `${MAX_DICE_COUNT + 1}d6`,
      reason: "Testing the bound",
    });

    const result = await executeGMTools([toolCall], storyData);

    expect(result.results[0].success).toBe(false);
    expect(result.storyContext).toContain("ERROR");
    expect(result.storyContext).toContain("Invalid dice");
  });

  it("rejects dice sides above MAX_DICE_SIDES", async () => {
    const storyData = createMockStoryData();
    const toolCall = createToolCall("calculate", {
      expression: `1d${MAX_DICE_SIDES + 1}`,
      reason: "Testing the bound",
    });

    const result = await executeGMTools([toolCall], storyData);

    expect(result.results[0].success).toBe(false);
    expect(result.storyContext).toContain("ERROR");
  });

  it("accepts dice at exactly the bound", async () => {
    const storyData = createMockStoryData();
    const toolCall = createToolCall("calculate", {
      expression: `1d${MAX_DICE_SIDES}`,
      reason: "Testing the exact bound",
    });

    const result = await executeGMTools([toolCall], storyData);

    expect(result.results[0].success).toBe(true);
  });
});

describe("calculate reads plain arithmetic or refuses (status report 6.17)", () => {
  const run = async (expression: string) =>
    (await executeGMTools([createToolCall("calculate", { expression, reason: "t" })], createMockStoryData()))
      .results[0];

  it.each([
    "min(12,10)",
    "max(100,200)",
    "2^3",
    "20% + 5",
    "2x3",
    "17 + STR + 3 >= 15",
    "half 20",
    "4 < 5 < 9",
    "10//3",
    "10/*2*/",
    "(1,200 + 300) * 2",
    "(100,200)",
  ])("refuses %s instead of guessing", async (expression) => {
    const r = await run(expression);
    expect(r.success).toBe(false);
    expect(r.contextForStory).toContain("ERROR");
    expect(r.contextForStory).toContain("Use numbers");
  });

  it.each([
    ["1,000 + 5", 1005],
    ["3 × 4", 12],
    ["12 ÷ 4", 3],
    ["05 + 010", 15],
    ["1.05 * 2", 2.1],
    ["-(3 + 4) * 2", -14],
    ["10 - -3", 13],
  ])("reads %s as %d", async (expression, value) => {
    const r = await run(expression);
    expect(r.success).toBe(true);
    expect((r.result as GMCalculateResult).result).toBeCloseTo(value);
  });

  it("settles a comparison written with ≥ or a labelled DC", async () => {
    expect((await run("17+3 ≥ 20")).success).toBe(true);
    expect((await run("17+3 >= DC 21")).success).toBe(false);
    expect((await run("17+3 >= DC 21")).contextForStory).toContain("FALSE");
  });

  it("rolls a bare d20 as 1d20", async () => {
    const r = await run("d20 + 100");
    const n = (r.result as GMCalculateResult).result;
    expect(n).toBeGreaterThanOrEqual(101);
    expect(n).toBeLessThanOrEqual(120);
  });
});
