import type { TrainingPlan } from "../../types/domain";
import { derivedGoalType, savedGoalSentence, type GoalDraft } from "./goalDrafts";

/** The plan's own version of a weekly goal, e.g. "Spring plan: at most 3 hard days", or null when the plan has none. */
export function baselineOverrideDescription(draft: GoalDraft, plan: TrainingPlan | null) {
  if (!plan) return null;
  const overrides = plan.recurringGoals.filter((goal) =>
    (goal.metricKey || goal.category) === draft.metricKey && goal.goalType === derivedGoalType(draft)
  );
  if (!overrides.length) return null;
  const versions = overrides.map((goal) => {
    const sentence = savedGoalSentence(goal);
    const value = sentence.charAt(0).toLowerCase() + sentence.slice(1);
    return goal.mesocyclePhase ? `${goal.mesocyclePhase} phase: ${value}` : value;
  });
  return `${plan.name}: ${Array.from(new Set(versions)).join(" · ")}`;
}
