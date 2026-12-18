import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { RuleEvaluation, RuleStatus } from "../../features/goals/ruleEvaluation";
import { buildPlanRules, evaluateRulesForWeek, inferGoalMetric, ruleStatusLabels } from "../../features/goals/ruleEvaluation";
import { savedGoalSentence } from "../../features/goals/goalDrafts";
import type { GoalCardViewModel, GoalDisplayStatus } from "../../features/weekGoals/buildWeekCommandCenterViewModel";
import { useRuleContext } from "../../features/goals/useRuleContext";
import { todayDateString } from "../../lib/dates";
import type { TrainingWeek, Workout } from "../../types/domain";
import { selectVisibleWeekChecks } from "./weekChecks";

const attentionStatuses = new Set<RuleStatus>(["warning", "fail"]);

export function WeekChecksCard({
  goalCards = [],
  week,
  onEditWorkout,
  onOpenPlanWeek
}: {
  /** The week's own goals (long run, sessions, strength…), listed beside the standing checks so every goal is in one place. */
  goalCards?: GoalCardViewModel[];
  week: TrainingWeek;
  onEditWorkout: (workout: Workout) => void;
  onOpenPlanWeek: (week: TrainingWeek) => void;
}) {
  const { plan, defaultGoals, isLoading, error } = useRuleContext();

  const evaluations = useMemo(() => {
    if (isLoading || error) {
      return [];
    }
    const rules = buildPlanRules({ defaultGoals, plan });
    const summary = plan?.weekSummaries.find((candidate) => candidate.weekStartDate === week.weekStartDate) ?? null;
    const mesocycle = summary?.mesocycleId
      ? plan?.mesocycles.find((candidate) => candidate.id === summary.mesocycleId) ?? null
      : null;
    const ruleEvaluations = evaluateRulesForWeek(rules, { week, summary, mesocycle }, todayDateString()).filter(
      (evaluation) => evaluation.status !== "not_applicable"
    );
    return [...ruleEvaluations, ...weekGoalEvaluations(goalCards, week, ruleEvaluations)];
  }, [defaultGoals, error, goalCards, isLoading, plan, week]);

  const issueCount = evaluations.filter((evaluation) => attentionStatuses.has(evaluation.status)).length;
  const pendingCount = evaluations.filter((evaluation) => evaluation.status === "pending").length;
  const visibleEvaluations = selectVisibleWeekChecks(evaluations);
  const [isOpen, setIsOpen] = useState(false);

  // Each selected week starts collapsed; the summary keeps issue state visible without adding noise.
  useEffect(() => {
    setIsOpen(false);
  }, [week.weekStartDate]);

  // An entirely pending week has nothing to check yet — stay out of the way.
  if (isLoading || error || evaluations.length === 0 || evaluations.every((evaluation) => evaluation.status === "pending")) {
    return null;
  }

  const summary = issueCount
    ? `${issueCount} need${issueCount === 1 ? "s" : ""} attention`
    : pendingCount
      ? `${pendingCount} pending`
      : "All met";

  return (
    <details className="week-checks-card" open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary className="week-checks-header">
        <span className="week-checks-title">
          <ListChecks size={15} />
          <strong>Goals</strong>
        </span>
        <span className="week-checks-summary">
          <small>{summary}</small>
          <ChevronDown aria-hidden="true" size={16} />
        </span>
      </summary>
      <ul className="week-checks-list">
        {visibleEvaluations.map((evaluation) => (
          <WeekCheckRow
            key={evaluation.ruleId}
            evaluation={evaluation}
            onOpen={() => {
              const workout = firstRelatedWorkout(evaluation, week);
              if (workout) {
                onEditWorkout(workout);
              } else {
                onOpenPlanWeek(week);
              }
            }}
          />
        ))}
      </ul>
    </details>
  );
}

export function WeekCheckRow({ evaluation, onOpen }: { evaluation: RuleEvaluation; onOpen: () => void }) {
  const needsAttention = attentionStatuses.has(evaluation.status);
  const detail = evaluation.metrics ? `${evaluation.reason} ${evaluation.metrics}` : evaluation.reason;
  const contents = (
    <>
      <span className="week-check-dot" aria-hidden="true" />
      <span className="week-check-copy">
        <strong>{evaluation.ruleLabel}</strong>
        <span title={detail}>{evaluation.reason}</span>
        {evaluation.originLabel ? <small>{evaluation.originLabel}</small> : null}
      </span>
      <span className={`week-check-status week-check-status--${evaluation.status}`}>
        {ruleStatusLabels[evaluation.status]}
      </span>
      {needsAttention ? (
        <span className="week-check-action" aria-hidden="true">
          Fix <ChevronRight size={15} />
        </span>
      ) : null}
    </>
  );

  return (
    <li className={`week-check-row week-check-row--${evaluation.status}`}>
      {needsAttention ? (
        <button
          type="button"
          className="week-check-row-action"
          title={`Fix "${evaluation.ruleLabel}"`}
          aria-label={`Fix "${evaluation.ruleLabel}" in this week`}
          onClick={onOpen}
        >
          {contents}
        </button>
      ) : (
        <span className="week-check-row-content">{contents}</span>
      )}
    </li>
  );
}

function firstRelatedWorkout(evaluation: RuleEvaluation, week: TrainingWeek) {
  const workoutId = evaluation.relatedWorkoutIds[0];
  return workoutId ? week.workouts.find((workout) => workout.id === workoutId) ?? null : null;
}

const goalCardStatus: Record<GoalDisplayStatus, RuleStatus | null> = {
  planned: "pending",
  on_track: "pass",
  achieved: "pass",
  exceeded: "pass",
  at_risk: "warning",
  partial: "warning",
  missed: "fail",
  waived: "override",
  no_goal: null
};

/**
 * Rows for the week's goals that no standing check already covers. Weekly mileage is left out:
 * the progress line above already measures it against its target.
 */
function weekGoalEvaluations(
  goalCards: GoalCardViewModel[],
  week: TrainingWeek,
  ruleEvaluations: RuleEvaluation[]
): RuleEvaluation[] {
  const checkedMetrics = new Set(ruleEvaluations.map((evaluation) => evaluation.metricKey).filter(Boolean));
  return goalCards.flatMap((card) => {
    const goal = card.goalId ? week.goals.find((candidate) => candidate.id === card.goalId) : undefined;
    const status = goalCardStatus[card.status];
    const metricKey = goal ? inferGoalMetric(goal) : null;
    if (!goal || !status || goal.category === "mileage" || (metricKey && checkedMetrics.has(metricKey))) {
      return [];
    }
    return [{
      ruleId: `week-goal-${goal.id}`,
      ruleLabel: savedGoalSentence(goal),
      weekId: week.id,
      weekStartDate: week.weekStartDate,
      weekEndDate: week.weekEndDate,
      status,
      reason: card.explanation,
      relatedWorkoutIds: [],
      category: goal.category,
      metricKey,
      origin: "baseline" as const,
      originLabel: ""
    }];
  });
}
