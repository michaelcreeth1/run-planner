import { parseDate, toDateInputValue } from "../../lib/dates";
import { formatNumber, formatShortDate } from "../../lib/formatters";
import { weekPurposes } from "../../lib/options";
import { actualPerformedSessions, completedSessionCount, remainingPlannedMileage } from "../../lib/weekMetrics";
import type { TrainingWeek, WeekGoal, WeekGoalEvaluation, WeekGoalStatus, Workout } from "../../types/domain";

export type WeekMode = "planning" | "execution" | "review";

export type GoalDisplayStatus =
  | "planned"
  | "on_track"
  | "at_risk"
  | "achieved"
  | "partial"
  | "missed"
  | "exceeded"
  | "waived"
  | "no_goal";

export type DisplaySeverity = "neutral" | "info" | "success" | "warning" | "danger";

export type WeekActionViewModel = {
  id: string;
  label: string;
  variant: "primary" | "secondary" | "ghost" | "danger";
  icon?: string;
  disabled?: boolean;
  tooltip?: string;
};

export type GoalCardViewModel = {
  id: string;
  goalId?: string;
  label: string;
  primaryValue: string;
  actualValue?: number;
  projectedValue?: number;
  targetValue?: number;
  status: GoalDisplayStatus;
  statusLabel: string;
  explanation: string;
  severity: DisplaySeverity;
  priority: "primary" | "secondary";
  editable?: boolean;
};

export type GuardrailWarningViewModel = {
  id: string;
  label: string;
  detail: string;
  severity: "info" | "warning" | "danger";
};

export type CompactWeekStatViewModel = {
  label: string;
  value: string;
  detail?: string;
  severity?: DisplaySeverity;
  outcome?: "hit" | "missed";
};

export type WeekProgressViewModel = {
  completedMiles: number;
  scheduledMiles: number;
  projectedMiles: number;
  targetMiles: number | null;
  deltaMiles: number | null;
  progressPercent: number | null;
  completedSessions: number;
  /** Planned sessions other than rest, so a week of strength or mobility still reads as planned. */
  scheduledSessions: number;
};

export type WeekCommandCenterViewModel = {
  weekStartDate: string;
  weekEndDate: string;
  title: string;
  mode: WeekMode;
  modeLabel: string;
  purposeTag: string;
  purpose?: string;
  narrative: string;
  isUnplanned: boolean;
  primarySummary: string;
  secondarySummary?: string;
  actionButtons: WeekActionViewModel[];
  goalCards: GoalCardViewModel[];
  primaryGoalCards: GoalCardViewModel[];
  detailGoalCards: GoalCardViewModel[];
  guardrailWarnings: GuardrailWarningViewModel[];
  guardrailDetails: GuardrailWarningViewModel[];
  notesDetail?: string;
  detailSummary: string;
  compactStats?: CompactWeekStatViewModel[];
  progress: WeekProgressViewModel;
};

type BuildWeekCommandCenterOptions = {
  week: TrainingWeek;
  today: string;
};

const QUALITY_TYPES = new Set([
  "tempo",
  "threshold",
  "interval",
  "hill",
  "race",
  "time_trial",
  "progression",
  "strides"
]);

export function getWeekMode(weekStartDate: string, weekEndDate: string, today: string): WeekMode {
  if (today < weekStartDate) {
    return "planning";
  }
  if (today > weekEndDate) {
    return "review";
  }
  return "execution";
}

export function buildWeekCommandCenterViewModel({
  week,
  today
}: BuildWeekCommandCenterOptions): WeekCommandCenterViewModel {
  const mode = getWeekMode(week.weekStartDate, week.weekEndDate, today);
  const evaluationsByGoal = new Map(week.goalEvaluations.map((evaluation) => [evaluation.goalId, evaluation]));
  const achievementGoals = week.goals.filter((goal) => goal.isEnabled && goal.goalType === "achievement");
  const guardrailGoals = week.goals.filter((goal) => goal.isEnabled && goal.goalType === "guardrail");
  const goalCards = buildGoalCards({
    achievementGoals,
    evaluationsByGoal,
    mode,
    today,
    week
  });
  const primaryGoalCards = goalCards.filter((card) => isPrimaryGoalCard(card.id));
  const detailGoalCards = goalCards.filter((card) => !isPrimaryGoalCard(card.id));
  const guardrailWarnings = buildGuardrailWarnings(guardrailGoals, evaluationsByGoal);
  const guardrailDetails = buildGuardrailDetails(guardrailGoals, evaluationsByGoal);
  const compactStats = buildCompactStats(week, goalCards, mode, today);
  const isUnplanned = isUnplannedWeek(week);

  return {
    weekStartDate: week.weekStartDate,
    weekEndDate: week.weekEndDate,
    title: formatWeekRange(week.weekStartDate, week.weekEndDate),
    mode,
    modeLabel: week.reviewedAt
      ? "Reviewed"
      : isUnplanned && mode === "review"
        ? "Empty week"
        : isUnplanned
          ? "Not planned yet"
          : modeLabel(mode),
    purposeTag: buildPurposeTag(week, isUnplanned),
    purpose: buildPurpose(week, goalCards),
    narrative: buildNarrative(week, goalCards, mode, today, isUnplanned),
    isUnplanned,
    primarySummary: buildPrimarySummary(week, goalCards, mode, today),
    secondarySummary: buildSecondarySummary(week, mode, today),
    actionButtons: buildActions(mode, week),
    goalCards,
    primaryGoalCards,
    detailGoalCards,
    guardrailWarnings,
    guardrailDetails,
    notesDetail: week.notes.trim() || undefined,
    detailSummary: buildDetailSummary(detailGoalCards, guardrailDetails),
    compactStats,
    progress: buildWeekProgress(week, goalCards, mode, today)
  };
}

function buildWeekProgress(
  week: TrainingWeek,
  goalCards: GoalCardViewModel[],
  mode: WeekMode,
  today: string
): WeekProgressViewModel {
  const completedMiles = completedMileage(week);
  const scheduledMiles =
    mode === "planning"
      ? week.plannedMileage
      : mode === "execution"
        ? remainingPlannedMileage(week, today)
        : 0;
  const projectedMiles = mode === "planning" ? scheduledMiles : completedMiles + scheduledMiles;
  const targetMiles = explicitMileageTarget(week);
  const deltaMiles = targetMiles === null ? null : projectedMiles - targetMiles;

  return {
    completedMiles,
    scheduledMiles,
    projectedMiles,
    targetMiles,
    deltaMiles,
    progressPercent:
      targetMiles && targetMiles > 0
        ? Math.min(100, Math.max(0, (completedMiles / targetMiles) * 100))
        : null,
    completedSessions: completedSessionCount(week),
    scheduledSessions: week.workouts.filter((workout) => workout.sport !== "rest").length
  };
}

function buildGoalCards({
  achievementGoals,
  evaluationsByGoal,
  mode,
  today,
  week
}: {
  achievementGoals: WeekGoal[];
  evaluationsByGoal: Map<string, WeekGoalEvaluation>;
  mode: WeekMode;
  today: string;
  week: TrainingWeek;
}) {
  const cards = achievementGoals.map((goal) =>
    buildGoalCard(goal, evaluationsByGoal.get(goal.id), week, mode, today)
  );

  if (!cards.some((card) => card.id === "long_run") && hasWeekWork(week)) {
    cards.push(buildInformationalLongRunCard(week, mode, today));
  }

  return cards.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority === "primary" ? -1 : 1;
    }
    return goalOrder(a.id) - goalOrder(b.id);
  });
}

function isUnplannedWeek(week: TrainingWeek) {
  return (
    !hasWeekWork(week) &&
    !week.notes.trim() &&
    !hasStructuredPlanContext(week) &&
    week.goals.length === 0
  );
}

function hasWeekWork(week: TrainingWeek) {
  return week.plannedMileage > 0 || week.actualMileage > 0 || week.workouts.length > 0 || week.actualActivities.length > 0 || (week.performedSessions?.some((session) => session.recordings.length > 0) ?? false);
}

function buildGoalCard(
  goal: WeekGoal,
  evaluation: WeekGoalEvaluation | undefined,
  week: TrainingWeek,
  mode: WeekMode,
  today: string
): GoalCardViewModel {
  if (goal.category === "long_run") {
    return buildLongRunGoalCard(goal, evaluation, week, mode, today);
  }

  const status = displayStatusFor(goal, evaluation, mode, week, today);
  const target = goal.targetValue ?? goal.minAcceptable ?? goal.maxAcceptable ?? undefined;
  const derivedActual = actualValueForCategory(goal.category, week);
  const actual = ["mileage", "sessions"].includes(goal.category)
    ? Math.max(evaluation?.actualValue ?? 0, derivedActual)
    : evaluation?.actualValue ?? derivedActual;
  const planned = evaluation?.plannedValue ?? plannedValueForCategory(goal.category, week);
  const projected =
    mode === "planning"
      ? planned
      : mode === "review"
      ? actual
      : actual + (evaluation?.remainingPlannedValue ?? 0);
  return {
    id: goal.category,
    goalId: goal.id,
    label: goalLabel(goal),
    primaryValue: primaryValueForGoal(goal, evaluation, week, mode, today),
    actualValue: goal.category === "mileage" ? actual : undefined,
    projectedValue: goal.category === "mileage" ? projected : undefined,
    targetValue: goal.category === "mileage" ? target : undefined,
    status,
    statusLabel: statusLabel(status, mode),
    explanation: explanationForGoal(goal, evaluation, week, mode, today),
    severity: severityFor(status),
    priority: goal.priority === "primary" ? "primary" : "secondary",
    editable: goal.isEditable
  };
}

function buildLongRunGoalCard(
  goal: WeekGoal,
  evaluation: WeekGoalEvaluation | undefined,
  week: TrainingWeek,
  mode: WeekMode,
  today: string
): GoalCardViewModel {
  const longRun = deriveLongRun(week, mode, today);
  const target = goal.targetValue;
  const status = displayStatusFor(goal, evaluation, mode, week, today);
  const plannedSuffix = mode === "planning" ? " planned" : "";
  const primaryValue =
    target && mode !== "planning"
      ? `${formatNumber(longRun.distance)} / ${formatNumber(target)} mi`
      : `${formatNumber(longRun.distance)} mi${plannedSuffix}`;

  return {
    id: "long_run",
    goalId: goal.id,
    label: "Long run",
    primaryValue,
    status,
    statusLabel: statusLabel(status, mode),
    explanation: longRunExplanation(longRun, goal, status, mode),
    severity: severityFor(status),
    priority: "primary",
    editable: goal.isEditable
  };
}

function buildInformationalLongRunCard(
  week: TrainingWeek,
  mode: WeekMode,
  today: string
): GoalCardViewModel {
  const longRun = deriveLongRun(week, mode, today);
  return {
    id: "long_run",
    label: "Long run",
    primaryValue: longRun.distance > 0 ? `${formatNumber(longRun.distance)} mi` : "Not planned",
    status: "no_goal",
    statusLabel: "No goal",
    explanation: longRun.detail || "No long-run goal set.",
    severity: "info",
    priority: "secondary"
  };
}

function buildGuardrailWarnings(
  guardrailGoals: WeekGoal[],
  evaluationsByGoal: Map<string, WeekGoalEvaluation>
): GuardrailWarningViewModel[] {
  const warnings: GuardrailWarningViewModel[] = [];

  guardrailGoals.forEach((goal) => {
      const evaluation = evaluationsByGoal.get(goal.id);
      if (!evaluation || !["warning", "danger"].includes(evaluation.guardrailStatus ?? "")) {
      return;
      }
    warnings.push({
        id: goal.id,
        label: cleanGoalLabel(goal),
        detail: userFacingExplanation(evaluation.detail || evaluation.summary, goal),
        severity: evaluation.guardrailStatus as "warning" | "danger"
    });
  });

  return warnings;
}

function buildGuardrailDetails(
  guardrailGoals: WeekGoal[],
  evaluationsByGoal: Map<string, WeekGoalEvaluation>
): GuardrailWarningViewModel[] {
  return guardrailGoals.map((goal) => {
    const evaluation = evaluationsByGoal.get(goal.id);
    const severity =
      evaluation?.guardrailStatus === "danger" ? "danger" : evaluation?.guardrailStatus === "warning" ? "warning" : "info";
    return {
      id: goal.id,
      label: cleanGoalLabel(goal),
      detail: userFacingExplanation(evaluation?.detail || evaluation?.summary || goal.description, goal),
      severity
    };
  });
}

function buildDetailSummary(detailGoalCards: GoalCardViewModel[], guardrailDetails: GuardrailWarningViewModel[]) {
  const warnings = guardrailDetails.filter((guardrail) => guardrail.severity !== "info").length;
  const pieces = [];
  if (detailGoalCards.length) {
    pieces.push(`${detailGoalCards.length} more goal${detailGoalCards.length === 1 ? "" : "s"}`);
  }
  if (guardrailDetails.length) {
    pieces.push(warnings ? `${warnings} limit warning${warnings === 1 ? "" : "s"}` : "limits clear");
  }
  return pieces.join(" · ") || "Goal details";
}

function buildCompactStats(
  week: TrainingWeek,
  goalCards: GoalCardViewModel[],
  mode: WeekMode,
  today: string
): CompactWeekStatViewModel[] {
  const mileage = goalCards.find((card) => card.id === "mileage");
  const quality = goalCards.find((card) => card.id === "quality");
  const longRun = goalCards.find((card) => card.id === "long_run");
  const recovery = goalCards.find((card) => card.id === "recovery");

  if (mode === "planning") {
    const hasPlannedSessions = week.workouts.length > 0;
    return [
      {
        label: "Mileage",
        value:
          week.targetMileage !== null
            ? `${formatNumber(week.plannedMileage)} / ${formatNumber(week.targetMileage)} mi planned`
            : mileage?.primaryValue ?? `${formatNumber(week.plannedMileage)} mi planned`,
        severity: mileage?.severity
      },
      {
        label: "Quality",
        value: quality?.primaryValue ?? `${plannedHardDayCount(week)} hard days`,
        detail: quality ? `${quality.statusLabel}: ${quality.explanation}` : undefined,
        severity: quality?.severity
      },
      {
        label: "Long run",
        value: longRun?.primaryValue ?? "Not planned",
        detail: longRun ? `${longRun.statusLabel}: ${longRun.explanation}` : undefined,
        severity: longRun?.severity
      },
      {
        label: "Recovery",
        value: recovery?.primaryValue ?? (hasPlannedSessions ? formatRestDays(plannedRestDays(week), "planned") : "Not planned yet"),
        detail: recovery ? `${recovery.statusLabel}: ${recovery.explanation}` : undefined,
        severity: recovery?.severity
      }
    ];
  }

  if (mode === "execution") {
    const actual = mileage?.actualValue ?? completedMileage(week);
    const projected = mileage?.projectedValue ?? Math.max(actual, week.plannedMileage);
    return [
      {
        label: "Mileage",
        value: `${formatNumber(actual)} / ${formatNumber(projected)} mi`,
        detail: "done / projected",
        severity: mileage?.severity
      },
      {
        label: "Quality",
        value: quality?.statusLabel ?? `${plannedHardDayCount(week)} hard`,
        detail: quality?.explanation,
        severity: quality?.severity
      },
      {
        label: "Long run",
        value: longRun?.primaryValue ?? deriveLongRun(week, mode, today).summary,
        detail: longRun ? `${longRun.statusLabel}: ${longRun.explanation}` : undefined,
        severity: longRun?.severity
      },
      {
        label: "Recovery",
        value: recovery?.statusLabel ?? (week.workouts.length ? formatRestDays(plannedRestDays(week), "planned") : "Not planned yet"),
        detail: recovery?.explanation,
        severity: recovery?.severity
      }
    ];
  }

  return [
    {
      label: "Mileage",
      value: mileage?.primaryValue ?? `${formatNumber(completedMileage(week))} mi`,
      detail: mileage ? `${mileage.statusLabel}: ${mileage.explanation}` : undefined,
      severity: mileage?.severity,
      outcome: reviewOutcomeForGoal(mileage)
    },
    {
      label: "Quality",
      value: quality?.primaryValue ?? `${actualHardDayCount(week)} hard days`,
      detail: quality ? `${quality.statusLabel}: ${quality.explanation}` : undefined,
      severity: quality?.severity,
      outcome: reviewOutcomeForGoal(quality)
    },
    {
      label: "Long run",
      value: longRun?.primaryValue ?? deriveLongRun(week, mode, today).summary,
      detail: longRun ? `${longRun.statusLabel}: ${longRun.explanation}` : undefined,
      severity: longRun?.severity,
      outcome: reviewOutcomeForGoal(longRun)
    },
    {
      label: "Recovery",
      value:
        recovery?.primaryValue ??
        (hasRecordedTraining(week) ? formatRestDays(actualRestDays(week), "completed") : "Not planned"),
      detail: recovery ? `${recovery.statusLabel}: ${recovery.explanation}` : undefined,
      severity: recovery?.severity,
      outcome: reviewOutcomeForGoal(recovery)
    }
  ];
}

function reviewOutcomeForGoal(goal: GoalCardViewModel | undefined): CompactWeekStatViewModel["outcome"] {
  // Nothing was asked of the week (no goal, waived, or not reviewable yet), so show no verdict.
  if (!goal || ["no_goal", "waived", "planned"].includes(goal.status)) {
    return undefined;
  }
  return ["achieved", "on_track"].includes(goal.status) ? "hit" : "missed";
}

// Empty when no purpose exists: the planner has no purpose picker, so "not set" would only nag.
function buildPurposeTag(week: TrainingWeek, isUnplanned: boolean) {
  if (isUnplanned) {
    return "";
  }
  if (typeof week.purpose === "string" && week.purpose.length > 0) {
    return purposeLabel(week);
  }
  if (week.notes.trim()) {
    return "Custom";
  }
  return "";
}

function buildNarrative(
  week: TrainingWeek,
  goalCards: GoalCardViewModel[],
  mode: WeekMode,
  today: string,
  isUnplanned: boolean
) {
  if (isUnplanned) {
    return "Use Plan week to lay out the whole week, starting from scratch or from a recent week.";
  }

  if (week.notes.trim()) {
    return week.notes.trim();
  }

  if (hasStructuredPlanContext(week) && week.purpose !== "custom") {
    if (week.targetMileage === null) {
      return "";
    }

    const pieces = [`${purposeLabel(week)} week around ${formatNumber(week.targetMileage)} miles.`];
    if (week.targetLongRunDistance !== null) {
      pieces.push(`Long run near ${formatNumber(week.targetLongRunDistance)} miles.`);
    }
    return pieces.join(" ");
  }

  const qualityCount = plannedHardDayCount(week);
  const qualitySentence =
    qualityCount === 0
      ? "Keep intensity light"
      : qualityCount === 1
      ? "One quality session"
      : `${qualityCount} quality sessions`;
  const longRun = deriveLongRun(week, mode, today);

  if (mode === "planning") {
    const miles = week.plannedMileage > 0 ? `${formatNumber(week.plannedMileage)} miles` : "Set the weekly load";
    const longRunSentence = longRun.distance > 0 ? `Long run near ${formatNumber(longRun.distance)} miles.` : "Long run is not set yet.";
    return `${miles}. ${qualitySentence}. ${longRunSentence}`;
  }

  if (mode === "execution") {
    const nextKeyWorkout = upcomingKeyWorkout(week, today);
    return nextKeyWorkout
      ? `Next key session: ${nextKeyWorkout.title} on ${formatWeekday(nextKeyWorkout.plannedDate)}.`
      : "No key session remains on the plan.";
  }

  const achieved = goalCards.filter((card) => card.status === "achieved").length;
  const missed = goalCards.filter((card) => ["missed", "exceeded", "at_risk"].includes(card.status));
  const outcome = missed.length
    ? `${missed.map((card) => `${card.label} ${card.statusLabel.toLowerCase()}`).join(". ")}.`
    : "Primary goals were handled.";
  return `${formatNumber(completedMileage(week))} mi completed. ${achieved} / ${goalCards.length} goals achieved. ${outcome}`;
}

function buildPurpose(week: TrainingWeek, goalCards: GoalCardViewModel[]) {
  if (hasStructuredPlanContext(week) && week.purpose !== "custom") {
    return `${purposeLabel(week)} week${week.targetMileage ? ` around ${formatNumber(week.targetMileage)} planned miles` : ""}.`;
  }

  if (week.notes.trim()) {
    return week.notes.trim();
  }

  const mileage = goalCards.find((card) => card.id === "mileage");
  const quality = goalCards.find((card) => card.id === "quality");
  if (mileage && quality) {
    return `Build the week around ${intentValueForCard(mileage)} and ${intentValueForCard(quality)}.`;
  }
  if (mileage) {
    return `Build the week around ${intentValueForCard(mileage)}.`;
  }
  return undefined;
}

function buildPrimarySummary(
  week: TrainingWeek,
  _goalCards: GoalCardViewModel[],
  mode: WeekMode,
  today: string
) {
  const target = explicitMileageTarget(week);
  const targetLabel = target === null ? "no mileage target" : `${formatNumber(target)} mi target`;
  if (mode === "planning") {
    return `${formatNumber(week.plannedMileage)} mi scheduled · ${targetLabel}`;
  }

  if (mode === "execution") {
    const completed = completedMileage(week);
    const remaining = remainingPlannedMileage(week, today);
    const projected = completed + remaining;
    const pending = (week.performedSessions ?? []).some(
      (session) => session.recordings.length > 0 && session.outcome === "unresolved"
    );
    const sessions = completedSessionCount(week);
    return `${formatNumber(completed)} mi completed + ${formatNumber(remaining)} mi remaining = ${formatNumber(projected)} mi projected · ${targetLabel} · ${sessions} completed session${sessions === 1 ? "" : "s"}${pending ? " · pending one workout match" : ""}`;
  }

  return target === null
    ? `${formatNumber(completedMileage(week))} mi completed of ${formatNumber(week.plannedMileage)} mi scheduled`
    : `${formatNumber(completedMileage(week))} mi completed · ${targetLabel}`;
}

/**
 * A mileage target the runner (or their plan) chose. Goals derived from the schedule only restate
 * the schedule, so treating them as a target would always read "On target".
 */
export function explicitMileageTarget(week: Pick<TrainingWeek, "goals" | "targetMileage">): number | null {
  if (week.targetMileage !== null) {
    return week.targetMileage;
  }
  const goal = week.goals.find(
    (candidate) =>
      candidate.isEnabled &&
      candidate.goalType === "achievement" &&
      candidate.category === "mileage" &&
      candidate.source !== "workouts"
  );
  return goal ? goal.targetValue ?? goal.minAcceptable ?? goal.maxAcceptable ?? null : null;
}

function buildSecondarySummary(week: TrainingWeek, mode: WeekMode, today: string) {
  const nextKeyWorkout = upcomingKeyWorkout(week, today);
  if (mode === "planning") {
    return "Week intent sets the target; the board below is the implementation.";
  }
  if (mode === "execution") {
    return nextKeyWorkout
      ? `Next key session: ${nextKeyWorkout.title} on ${formatWeekday(nextKeyWorkout.plannedDate)}.`
      : "No key session remains on the plan.";
  }
  return "Review outcomes against the intent, not just the activity totals.";
}

function buildActions(mode: WeekMode, week: TrainingWeek): WeekActionViewModel[] {
  if (mode === "execution") {
    return week.workouts.length > 0
      ? [{ id: "adjust_rest", label: "Adjust week", variant: "primary", icon: "calendar" }]
      : [{ id: "plan_week", label: "Plan week", variant: "primary", icon: "calendar" }];
  }

  if (mode === "planning") {
    const hasScheduledPlan =
      week.workouts.length > 0 ||
      week.goals.length > 0 ||
      week.notes.trim().length > 0;
    return [
      {
        id: hasScheduledPlan ? "edit_plan" : "plan_week",
        label: hasScheduledPlan ? "Edit plan" : "Plan week",
        variant: "primary",
        icon: "calendar"
      }
    ];
  }

  if (isUnplannedWeek(week)) {
    return week.reviewedAt
      ? [{ id: "review_week", label: "Review week", variant: "primary", icon: "check" }]
      : [{ id: "skip_review", label: "Close empty week", variant: "primary", icon: "check" }];
  }

  return [{ id: "review_week", label: "Review week", variant: "primary", icon: "check" }];
}

function hasStructuredPlanContext(week: TrainingWeek) {
  return week.purposeSource === "plan" || week.targetMileage !== null || week.targetLongRunDistance !== null;
}

function purposeLabel(week: TrainingWeek) {
  const purpose = typeof week.purpose === "string" ? week.purpose : "maintain";
  return weekPurposes.find((option) => option.value === purpose)?.label ?? "Custom";
}

function primaryValueForGoal(
  goal: WeekGoal,
  evaluation: WeekGoalEvaluation | undefined,
  week: TrainingWeek,
  mode: WeekMode,
  today: string
) {
  const target = goal.targetValue ?? goal.minAcceptable ?? goal.maxAcceptable;
  const planned = evaluation?.plannedValue ?? plannedValueForCategory(goal.category, week);
  const derivedActual = actualValueForCategory(goal.category, week);
  const actual = ["mileage", "sessions"].includes(goal.category)
    ? Math.max(evaluation?.actualValue ?? 0, derivedActual)
    : evaluation?.actualValue ?? derivedActual;

  if (goal.category === "mileage") {
    if (mode === "planning") {
      const plannedMileage = planned || week.plannedMileage;
      return week.targetMileage !== null
        ? `${formatNumber(plannedMileage)} / ${formatNumber(week.targetMileage)} mi planned`
        : `${formatNumber(plannedMileage)} mi planned`;
    }
    return `${formatNumber(mode === "review" ? completedMileage(week) : actual)} / ${formatNumber(target || week.plannedMileage)} mi`;
  }

  if (goal.category === "quality") {
    if (mode === "planning") {
      return `${formatNumber(planned)} hard planned`;
    }
    return `${formatNumber(actual)} / ${formatNumber(target || planned)} hard`;
  }

  if (goal.category === "recovery") {
    const restDays = mode === "review" ? actualRestDays(week) : plannedRestDays(week);
    if (mode === "review") {
      return restDays > 0 ? `${restDays} rest day${restDays === 1 ? "" : "s"} completed` : "No rest day";
    }
    return restDays > 0 ? `${restDays} rest day${restDays === 1 ? "" : "s"} planned` : "No rest day";
  }

  if (goal.category === "sessions") {
    if (mode === "planning") {
      return `${formatNumber(planned)} sessions planned`;
    }
    if (mode === "execution") {
      return `${formatNumber(actual)} completed · ${formatNumber(planned)} planned`;
    }
    return `${formatNumber(actual)} / ${formatNumber(target || planned)} sessions`;
  }

  if (goal.category === "strength") {
    if (mode === "planning") {
      return `${formatNumber(planned)} strength planned`;
    }
    return `${formatNumber(actual)} / ${formatNumber(target || planned)} session${(target || planned) === 1 ? "" : "s"}`;
  }

  const value = mode === "planning" ? planned : actual;
  return target ? `${formatNumber(value)} / ${formatNumber(target)}` : statusLabel(displayStatusFor(goal, evaluation, mode, week, today), mode);
}

function explanationForGoal(
  goal: WeekGoal,
  evaluation: WeekGoalEvaluation | undefined,
  week: TrainingWeek,
  mode: WeekMode,
  today: string
) {
  if (goal.category === "mileage") {
    if (mode === "execution" && evaluation?.remainingPlannedValue) {
      return `${formatNumber(evaluation.remainingPlannedValue)} mi still planned.`;
    }
    if (isWithinRange(mode === "review" ? completedMileage(week) : week.plannedMileage, goal)) {
      return "Within target range.";
    }
  }

  if (goal.category === "quality") {
    const keyWorkout = keyWorkoutForGoal(week, today);
    if (mode !== "review" && keyWorkout) {
      return `${keyWorkout.title} on ${formatWeekday(keyWorkout.plannedDate)}.`;
    }
    return actualHardDayCount(week) > 0 ? "Quality work completed." : "No quality session completed.";
  }

  if (goal.category === "sessions") {
    const remaining = evaluation?.remainingPlannedValue ?? 0;
    if (mode === "execution" && remaining > 0) {
      return `${formatNumber(remaining)} sessions still planned.`;
    }
  }

  if (goal.category === "recovery") {
    const restDays = mode === "review" ? actualRestDays(week) : plannedRestDays(week);
    return restDays > 0 ? `${restDays} rest day${restDays === 1 ? "" : "s"} ${mode === "review" ? "completed" : "planned"}.` : "Add at least one rest day.";
  }

  if (goal.category === "strength") {
    const remaining = evaluation?.remainingPlannedValue ?? 0;
    if (mode === "execution" && remaining > 0) {
      return `${formatNumber(remaining)} strength session${remaining === 1 ? "" : "s"} still planned.`;
    }
  }

  return userFacingExplanation(evaluation?.detail || evaluation?.summary || goal.description, goal);
}

function longRunExplanation(
  longRun: ReturnType<typeof deriveLongRun>,
  goal: WeekGoal,
  status: GoalDisplayStatus,
  mode: WeekMode
) {
  if (!longRun.distance) {
    return mode === "planning" ? "Add a long run to support the week." : "No long run found.";
  }
  if (status === "planned") {
    return longRun.detail;
  }
  if (status === "achieved" || status === "on_track") {
    return isWithinRange(longRun.distance, goal) ? "Within target range." : longRun.detail;
  }
  if (status === "exceeded") {
    return "Longest run was above target.";
  }
  if (status === "missed") {
    return "Longest run was below target.";
  }
  return longRun.detail;
}

function displayStatusFor(
  goal: WeekGoal,
  evaluation: WeekGoalEvaluation | undefined,
  mode: WeekMode,
  week?: TrainingWeek,
  today?: string
): GoalDisplayStatus {
  if (goal.status === "waived" || evaluation?.status === "waived") {
    return "waived";
  }

  if (mode === "planning") {
    if (evaluation?.status === "exceeded") {
      return "exceeded";
    }
    if (evaluation?.status === "at_risk" || evaluation?.status === "missed") {
      return "at_risk";
    }
    return "planned";
  }

  if (mode === "execution") {
    if (goal.category === "recovery" && week && today && plannedRestDayDates(week).some((date) => date >= today)) {
      return "planned";
    }
    if (
      evaluation?.remainingPlannedValue &&
      evaluation.remainingPlannedValue > 0 &&
      ["long_run", "quality", "sessions", "strength", "recovery"].includes(goal.category) &&
      !evaluation.actualValue
    ) {
      return "planned";
    }
    if (evaluation?.remainingPlannedValue && evaluation.remainingPlannedValue > 0) {
      return evaluation.status === "exceeded" ? "exceeded" : "on_track";
    }
    if (evaluation?.status === "partially_achieved") {
      return "partial";
    }
    return mapEvaluationStatus(evaluation?.status ?? goal.status);
  }

  return mapEvaluationStatus(evaluation?.status ?? goal.status);
}

function mapEvaluationStatus(status: WeekGoalStatus): GoalDisplayStatus {
  if (status === "not_started") {
    return "planned";
  }
  if (status === "partially_achieved") {
    return "partial";
  }
  return status;
}

function severityFor(status: GoalDisplayStatus): DisplaySeverity {
  if (["achieved", "on_track", "planned"].includes(status)) {
    return status === "planned" ? "info" : "success";
  }
  if (["at_risk", "partial", "exceeded"].includes(status)) {
    return "warning";
  }
  if (status === "missed") {
    return "danger";
  }
  return "neutral";
}

function statusLabel(status: GoalDisplayStatus, mode: WeekMode) {
  if (status === "planned") {
    return mode === "execution" ? "Still planned" : "Planned";
  }
  if (mode === "execution" && status === "achieved") {
    return "Completed";
  }
  const labels: Record<GoalDisplayStatus, string> = {
    planned: "Planned",
    on_track: "On track",
    at_risk: "At risk",
    achieved: "Achieved",
    partial: "Partial",
    missed: "Missed",
    exceeded: "Exceeded",
    waived: "Waived",
    no_goal: "No goal"
  };
  return labels[status];
}

function modeLabel(mode: WeekMode) {
  if (mode === "planning") {
    return "Upcoming";
  }
  if (mode === "execution") {
    return "This week";
  }
  return "Needs review";
}

function intentValueForCard(card: GoalCardViewModel) {
  if (card.id === "mileage") {
    const match = card.primaryValue.match(/(?:\/\s*)?(\d+(\.\d+)?)\s*mi/);
    return match ? `${match[1]} mi` : card.primaryValue.replace(" planned", "");
  }
  if (card.id === "quality") {
    const match = card.primaryValue.match(/(?:\/\s*)?(\d+(\.\d+)?)\s*hard/);
    const value = match ? Number(match[1]) : null;
    if (value !== null) {
      return `${formatNumber(value)} hard day${value === 1 ? "" : "s"}`;
    }
  }
  return card.primaryValue.replace(" planned", "");
}

function goalLabel(goal: WeekGoal) {
  const labels: Record<WeekGoal["category"], string> = {
    mileage: "Mileage",
    sessions: inferSessionLabel(goal),
    long_run: "Long run",
    quality: "Quality",
    recovery: "Recovery",
    strength: goal.label.toLowerCase().includes("mobility") ? "Mobility" : "Strength",
    custom: cleanGoalLabel(goal)
  };
  return labels[goal.category];
}

function inferSessionLabel(goal: WeekGoal) {
  return goal.label.toLowerCase().includes("run") ? "Runs" : "Sessions";
}

function cleanGoalLabel(goal: WeekGoal) {
  return goal.label.replace(/^Complete\s+/i, "").replace(/^Run\s+/i, "").trim();
}

function userFacingExplanation(value: string | undefined | null, goal: WeekGoal) {
  if (!value) {
    return goal.description || "Tracked against weekly intent.";
  }
  return value
    .replace(/\s+against\s+\d+(\.\d+)?\s+custom\.?/gi, "")
    .replace(/\s+against\s+custom\.?/gi, "")
    .replace(/\s+planned ahead\.?/gi, " still planned.")
    .replace(/^0 completed, 0 still planned\.?$/i, "No work recorded.")
    .trim();
}

function deriveLongRun(week: TrainingWeek, mode: WeekMode, today: string) {
  const actual = longestActualRun(week);
  const resolvedWorkoutIds = new Set(
    (week.performedSessions ?? [])
      .filter(
        (session) =>
          session.recordings.length > 0 &&
          session.plannedWorkoutId &&
          session.outcome !== "unresolved"
      )
      .map((session) => session.plannedWorkoutId)
  );
  const plannedUpcoming = longestPlannedRun(
    week,
    (workout) => !resolvedWorkoutIds.has(workout.id) && workout.plannedDate >= today
  );
  const plannedAny = longestPlannedRun(week, () => true);

  if (mode === "review") {
    return actual.distance > 0 ? actual : { ...actual, summary: "No long run", detail: "No completed long run found." };
  }
  if (mode === "execution") {
    if (actual.distance > 0) {
      return actual;
    }
    return plannedUpcoming.distance > 0 ? plannedUpcoming : plannedAny;
  }
  return plannedAny;
}

function longestActualRun(week: TrainingWeek) {
  const sessions = actualPerformedSessions(week);
  const groupedActivityIds = new Set(
    sessions.flatMap((session) => session.recordings.map((recording) => recording.stravaActivityId))
  );
  const workoutsById = new Map(week.workouts.map((workout) => [workout.id, workout]));
  const candidates = [
    ...sessions
      .filter(
        (session) =>
          session.sport === "run" &&
          session.recordings.length > 0 &&
          !["skipped", "missed"].includes(session.outcome) &&
          (session.totalDistanceMeters ?? 0) > 0
      )
      .map((session) => ({
        distance: (session.totalDistanceMeters ?? 0) / 1609.344,
        name: workoutsById.get(session.plannedWorkoutId ?? "")?.title ?? "Completed run",
        activityDate: session.occurredAt.slice(0, 10)
      })),
    ...week.actualActivities
      .filter((activity) => !groupedActivityIds.has(activity.id) && isRunSport(activity.sportType))
      .map((activity) => ({
        distance: activity.distanceMiles,
        name: activity.name,
        activityDate: activity.activityDate
      }))
  ].sort((a, b) => b.distance - a.distance);
  const activity = candidates[0];
  if (!activity) {
    return { distance: 0, summary: "No long run", detail: "No completed long run found." };
  }
  return {
    distance: activity.distance,
    summary: `${formatNumber(activity.distance)} mi`,
    detail: `${activity.name} on ${formatWeekday(activity.activityDate)}.`
  };
}

function longestPlannedRun(week: TrainingWeek, predicate: (workout: Workout) => boolean = () => true) {
  const workout = week.workouts
    .filter(
      (item) =>
        item.sport === "run" &&
        (item.workoutType === "long_run" || item.workoutType === "medium_long") &&
        predicate(item)
    )
    .sort((a, b) => (b.plannedDistance ?? 0) - (a.plannedDistance ?? 0))[0];
  if (!workout) {
    return { distance: 0, summary: "Not planned", detail: "No planned long run found." };
  }
  const distance = workout.plannedDistance ?? 0;
  return {
    distance,
    summary: `${formatNumber(distance)} mi`,
    detail: `${workout.title} on ${formatWeekday(workout.plannedDate)}.`
  };
}

function plannedValueForCategory(category: WeekGoal["category"], week: TrainingWeek) {
  if (category === "mileage") {
    return week.plannedMileage;
  }
  if (category === "quality") {
    return plannedHardDayCount(week);
  }
  if (category === "sessions") {
    return plannedSessionCount(week);
  }
  if (category === "strength") {
    return week.workouts.filter((workout) => workout.sport === "strength" || workout.sport === "mobility").length;
  }
  return 0;
}

function actualValueForCategory(category: WeekGoal["category"], week: TrainingWeek) {
  if (category === "mileage") {
    return completedMileage(week);
  }
  if (category === "quality") {
    return actualHardDayCount(week);
  }
  if (category === "sessions") {
    return completedSessionCount(week);
  }
  if (category === "strength") {
    return actualStrengthSessionCount(week);
  }
  return 0;
}

function plannedSessionCount(week: TrainingWeek) {
  return week.workouts.filter((workout) => workout.sport !== "rest").length;
}

function completedMileage(week: TrainingWeek) {
  return week.actualMileage;
}

function plannedHardDayCount(week: TrainingWeek) {
  return new Set(week.workouts.filter(isQualityWorkout).map((workout) => workout.plannedDate)).size;
}

function actualHardDayCount(week: TrainingWeek) {
  const sessions = actualPerformedSessions(week);
  if (sessions.length === 0) {
    return new Set(
      week.actualActivities
        .filter((activity) => /tempo|threshold|interval|hill|race|workout|reps|repeat|fartlek/i.test(activity.name))
        .map((activity) => activity.activityDate)
    ).size;
  }
  const workoutsById = new Map(week.workouts.map((workout) => [workout.id, workout]));
  return new Set(
    sessions
      .filter((session) => {
        if (session.recordings.length === 0) return false;
        if (["skipped", "missed"].includes(session.outcome)) return false;
        if (session.intensityCategory === "workout" || session.intensityCategory === "race") return true;
        const workout = workoutsById.get(session.plannedWorkoutId ?? "");
        return Boolean(
          workout &&
          ["as_planned", "moved"].includes(session.outcome) &&
          isQualityWorkout(workout)
        );
      })
      .map((session) => session.occurredAt.slice(0, 10))
  ).size;
}

function actualStrengthSessionCount(week: TrainingWeek) {
  const sessions = actualPerformedSessions(week);
  if (sessions.length === 0) {
    return week.actualActivities.filter((activity) =>
      /strength|mobility|workout/i.test(activity.sportType + activity.name)
    ).length;
  }
  return sessions.filter(
    (session) =>
      session.recordings.length > 0 &&
      !["skipped", "missed"].includes(session.outcome) &&
      (session.sport === "strength" ||
        session.sport === "mobility" ||
        session.intensityCategory === "strength")
  ).length;
}

function plannedRestDays(week: TrainingWeek) {
  return 7 - new Set(week.workouts.filter((workout) => workout.sport !== "rest").map((workout) => workout.plannedDate)).size;
}

function plannedRestDayDates(week: TrainingWeek) {
  const activeDates = new Set(week.workouts.filter((workout) => workout.sport !== "rest").map((workout) => workout.plannedDate));
  const dates: string[] = [];
  const cursor = parseDate(week.weekStartDate);
  const end = parseDate(week.weekEndDate);

  while (cursor <= end) {
    const dateValue = toDateInputValue(cursor);
    if (!activeDates.has(dateValue)) {
      dates.push(dateValue);
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return dates;
}

function actualRestDays(week: TrainingWeek) {
  return 7 - new Set(actualTrainingDates(week)).size;
}

function actualTrainingDates(week: TrainingWeek) {
  const sessions = actualPerformedSessions(week);
  const groupedActivityIds = new Set(
    sessions.flatMap((session) => session.recordings.map((recording) => recording.stravaActivityId))
  );
  const sessionDates = sessions
    .filter(
      (session) =>
        ["run", "strength", "mobility"].includes(session.sport) &&
        session.recordings.length > 0 &&
        !["skipped", "missed"].includes(session.outcome)
    )
    .map((session) => session.occurredAt.slice(0, 10));
  const ungroupedActivityDates = week.actualActivities
    .filter(
      (activity) =>
        !groupedActivityIds.has(activity.id) &&
        /run|strength|weight|mobility|workout/i.test(`${activity.sportType} ${activity.name}`)
    )
    .map((activity) => activity.activityDate);
  return [...sessionDates, ...ungroupedActivityDates];
}

function hasRecordedTraining(week: TrainingWeek) {
  return actualTrainingDates(week).length > 0;
}

function formatRestDays(count: number, suffix: "planned" | "completed") {
  if (count <= 0) {
    return suffix === "planned" ? "No rest planned" : "No rest days";
  }
  return `${count} rest day${count === 1 ? "" : "s"} ${suffix}`;
}

function keyWorkoutForGoal(week: TrainingWeek, today: string) {
  return week.workouts.find((workout) => isQualityWorkout(workout) && workout.plannedDate >= today) ?? week.workouts.find(isQualityWorkout);
}

function upcomingKeyWorkout(week: TrainingWeek, today: string) {
  return week.workouts.find((workout) => isQualityWorkout(workout) && workout.plannedDate >= today);
}

function isQualityWorkout(workout: Workout) {
  return workout.intensityCategory === "workout" || workout.intensityCategory === "race" || QUALITY_TYPES.has(workout.workoutType);
}

function isRunSport(sportType: string) {
  return /run/i.test(sportType);
}

function isWithinRange(value: number, goal: WeekGoal) {
  if (goal.minAcceptable !== null && value < goal.minAcceptable) {
    return false;
  }
  if (goal.maxAcceptable !== null && value > goal.maxAcceptable) {
    return false;
  }
  return true;
}

function goalOrder(id: string) {
  return ["mileage", "quality", "long_run", "recovery", "sessions", "strength", "custom"].indexOf(id);
}

function isPrimaryGoalCard(id: string) {
  return ["mileage", "quality", "long_run", "recovery"].includes(id);
}

function formatWeekRange(start: string, end: string) {
  return `${formatShortDate(start)}-${formatShortDate(end)}`;
}

function formatWeekday(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(parseDate(dateValue));
}
