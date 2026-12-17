import type { PlanWeekDraft, TrainingWeek } from "../../types/domain";

/** A plan-week draft with unsaved edits, set aside while the runner edits a rule. */
export type ParkedPlanWeek = { draft: PlanWeekDraft; sourceSignature: string };

/**
 * What a set-aside draft was based on. Saving the draft replaces the week's schedule, so any edit to the
 * week's workouts or recording matches since then (each bumps a version or changes a field here) must be caught.
 */
export function planWeekSourceSignature(week: TrainingWeek) {
  const workouts = week.workouts.map((workout) =>
    [workout.id, workout.version ?? "", workout.plannedDate, workout.plannedDistance ?? "", workout.title].join(":"));
  const sessions = (week.performedSessions ?? []).map((session) => `${session.id}:${session.version}`);
  return [...workouts.sort(), "|", ...sessions.sort()].join(",");
}

export function parkPlanWeek(draft: PlanWeekDraft, sourceWeek: TrainingWeek | undefined): ParkedPlanWeek {
  return { draft, sourceSignature: sourceWeek ? planWeekSourceSignature(sourceWeek) : "" };
}

/** True when the week changed after its draft was set aside, so resuming could overwrite newer edits. */
export function parkedWeekChanged(parked: ParkedPlanWeek, currentWeek: TrainingWeek | undefined) {
  return Boolean(currentWeek) && planWeekSourceSignature(currentWeek as TrainingWeek) !== parked.sourceSignature;
}
