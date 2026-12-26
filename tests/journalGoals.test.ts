import { expect, it } from "vitest";
import { journalGoals, toggleJournalGoal } from "@/app/misc/journalGoals";

const legacy = Object.freeze({
  id: "", title: "Find the key", description: "", shortDescription: "",
  active: true, fulfilled: false,
});

it("keeps duplicate legacy titles distinct without mutating a save or reusing real IDs", () => {
  const goals = [legacy, legacy, { ...legacy, id: "legacy-goal-0" }];
  const ids = journalGoals(goals).map((goal) => goal.id);
  expect(new Set(ids).size).toBe(3);
  expect(journalGoals(goals).map((goal) => goal.id)).toEqual(ids);
  expect(legacy.id).toBe("");
});

it("toggles only the requested goal and preserves changes made during a turn", () => {
  const latest = { goals: [{ ...legacy, id: "key", fulfilled: true }, legacy] };
  const result = toggleJournalGoal(latest, "key");
  expect(result.goals[0]).toMatchObject({ active: false, fulfilled: true });
  expect(result.goals[1].active).toBe(true);
  expect(latest.goals[0].active).toBe(true);
  expect(toggleJournalGoal(latest, "removed")).toBe(latest);
});
