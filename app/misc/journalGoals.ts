import type { Goal, StoryData } from "./structs";

// Use the original save order before filtering by status. Reserve all real IDs.
export function journalGoals(goals: Goal[] = []): Goal[] {
  const ids = new Set(goals.map((goal) => goal.id));
  return goals.map((goal, index) => {
    if (goal.id) return goal;
    let id = `legacy-goal-${index}`;
    while (ids.has(id)) id += "-";
    return { ...goal, id };
  });
}

// Apply to the latest state because a running turn may defer this edit.
export function toggleJournalGoal<T extends Pick<StoryData, "goals">>(current: T, id: string): T {
  const goals = journalGoals(current.goals);
  const index = goals.findIndex((goal) => goal.id === id);
  if (index < 0) return current;
  goals[index] = { ...goals[index], active: !goals[index].active };
  return { ...current, goals };
}
