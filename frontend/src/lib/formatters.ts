import type { MileageTrend, PrescriptionBlock, TrainingWeek, Workout } from "../types/domain";
import { addDays, parseDate } from "./dates";
import { workoutTypes } from "./options";
import { prescriptionTotals } from "./prescriptions";

export function formatWeekRange(week: TrainingWeek) {
  return `${formatShortDate(week.weekStartDate)}-${formatShortDate(week.weekEndDate)}`;
}

export function formatWeekRangeFromStart(start: string) {
  return `${formatShortDate(start)}-${formatShortDate(addDays(start, 6))}`;
}

export function formatCompactWeekRangeFromStart(start: string) {
  return formatCompactWeekRange(start, addDays(start, 6));
}

export function formatCompactWeekRange(start: string, end: string) {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  const startLabel = formatShortDate(start);
  const endLabel = startDate.getMonth() === endDate.getMonth() ? String(endDate.getDate()) : formatShortDate(end);
  return `${startLabel}-${endLabel}`;
}

export function formatWeekday(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(parseDate(dateValue));
}

export function formatShortDate(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(parseDate(dateValue));
}

export function formatDateTime(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(dateValue));
}

export function formatPace(seconds: number | null | undefined, miles: number | null | undefined) {
  if (!seconds || !miles) {
    return "-";
  }

  const paceSeconds = Math.round(seconds / miles);
  const minutes = Math.floor(paceSeconds / 60);
  const remainder = String(paceSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainder}/mi`;
}

export function formatWorkoutMeta(workout: Workout) {
  if (workout.sport === "rest" || workout.intensityCategory === "rest") {
    return "Rest";
  }

  // Structured workouts store totals estimated from their steps; mark them so they don't read as instructions.
  const totals = workout.prescription
    ? prescriptionTotals(workout.prescription, { workoutType: workout.workoutType })
    : null;
  const distanceIsEstimate = Boolean(totals && !totals.distanceComplete);
  const timingIsEstimate = Boolean(totals && (!totals.distanceComplete || !totals.durationComplete));
  const pieces = [];
  if (workout.plannedDistance !== null && workout.plannedDistance > 0) {
    pieces.push(`${distanceIsEstimate ? "~" : ""}${formatNumber(workout.plannedDistance)} mi`);
  } else if (workout.plannedDuration) {
    pieces.push(`${formatNumber(workout.plannedDuration / 60)} min`);
  }
  if (workout.plannedPace) {
    pieces.push(`${formatPaceSeconds(workout.plannedPace)}/mi`);
  } else {
    const averagePace = formatPace(workout.plannedDuration, workout.plannedDistance);
    if (averagePace !== "-") {
      pieces.push(totals ? `${timingIsEstimate ? "~" : ""}${averagePace} avg` : averagePace);
    }
  }
  return pieces.join(" · ") || workout.status.replaceAll("_", " ");
}

function formatPaceSeconds(paceSeconds: number) {
  const rounded = Math.round(paceSeconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = String(rounded % 60).padStart(2, "0");
  return `${minutes}:${remainder}`;
}

export function formatNumber(value: number) {
  // Round first so values like 2.9999 read "3", not "3.0".
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

// Estimated workout lengths read as "52 min" or "1 hr 5 min"; seconds would claim precision they don't have.
export function formatApproxDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

export function formatMileageProgress(completed: number, target: number | null) {
  return target === null
    ? `${formatNumber(completed)} mi completed`
    : `${formatNumber(completed)} of ${formatNumber(target)} mi completed`;
}

export function formatMileageGap(projected: number, target: number | null) {
  if (target === null) return null;
  const difference = projected - target;
  if (Math.abs(difference) < 0.05) return "On target";
  return `${formatNumber(Math.abs(difference))} mi ${difference > 0 ? "above" : "below"} target`;
}

export function formatPrescriptionBlock(block: PrescriptionBlock): string {
  if (block.kind === "repeat") {
    const isRecovery = (step: PrescriptionBlock) => step.kind === "step" && step.role === "recovery";
    const work = block.steps.filter((step) => !isRecovery(step));
    const recoveries = block.steps.filter(isRecovery);
    const workText = work.length === 1 ? formatPrescriptionBlock(work[0]) : `(${work.map(formatPrescriptionBlock).join("; ")})`;
    // Say where the recovery falls: totals exclude the one after the final rep unless it is kept.
    const recoveryText = recoveries.length
      ? ` · ${recoveries.map(formatRecoveryStep).join(" + ")} recovery ${block.recoveryAfterFinal ? "after each rep" : "between reps"}`
      : "";
    return `${block.repetitions} × ${workText}${recoveryText}${block.notes ? ` · ${block.notes}` : ""}`;
  }
  // "Other" carries no meaning to a runner, so an unlabeled step reads as its distance or time alone.
  const role = block.role === "warmup" ? "Warm-up"
    : block.role === "cooldown" ? "Cool-down"
      : block.role === "other" ? ""
        : `${block.role[0].toUpperCase()}${block.role.slice(1)}`;
  const guidance = block.primaryTarget?.guidance || block.notes;
  return `${formatStepExtent(block)}${role ? ` ${role}` : ""}${guidance ? ` · ${guidance}` : ""}`;
}

function formatRecoveryStep(step: PrescriptionBlock) {
  if (step.kind !== "step") {
    return formatPrescriptionBlock(step);
  }
  const guidance = step.primaryTarget?.guidance || step.notes;
  return `${formatStepExtent(step)}${guidance ? ` (${guidance})` : ""}`;
}

function formatStepExtent(block: Extract<PrescriptionBlock, { kind: "step" }>) {
  return block.extent === "distance"
    ? block.displayUnit === "km" ? `${formatNumber((block.distanceMeters ?? 0) / 1000)} km`
      : block.displayUnit === "m" ? `${formatNumber(block.distanceMeters ?? 0)} m`
        : `${formatNumber((block.distanceMeters ?? 0) / 1609.344)} mi`
    : block.extent === "duration"
      ? block.displayUnit === "sec" ? `${formatNumber(block.durationSeconds ?? 0)} sec`
        : `${formatNumber((block.durationSeconds ?? 0) / 60)} min`
      : "Open";
}

export function getMileageTrend(current: number | null | undefined, previous: number | null | undefined): MileageTrend | null {
  if (current === null || current === undefined || previous === null || previous === undefined) {
    return null;
  }

  if (current <= 0 && previous <= 0) {
    return null;
  }

  const delta = current - previous;
  const roundedDelta = Math.abs(delta) < 0.05 ? 0 : delta;

  if (roundedDelta === 0) {
    return {
      direction: "same",
      delta: 0
    };
  }

  return {
    direction: roundedDelta > 0 ? "up" : "down",
    delta: roundedDelta
  };
}

export function getCollapsedMileageTrend(week: TrainingWeek | undefined, previousWeek: TrainingWeek | undefined) {
  if (!week || !previousWeek) {
    return null;
  }

  const currentMileage = comparisonMileage(week);
  const previousMileage = comparisonMileage(previousWeek);
  if (currentMileage <= 0 || previousMileage <= 0) {
    return null;
  }

  return getMileageTrend(currentMileage, previousMileage);
}

export function preferredMileage(week: TrainingWeek) {
  return week.actualMileage > 0 ? week.actualMileage : week.plannedMileage;
}

export function comparisonMileage(week: TrainingWeek) {
  if (week.weekState === "future") {
    return week.plannedMileage;
  }
  if (week.weekState === "current") {
    return projectedMileage(week);
  }
  return week.actualMileage > 0 ? week.actualMileage : week.plannedMileage;
}

export function projectedMileage(week: TrainingWeek) {
  const mileageEvaluation = week.goalEvaluations.find((evaluation) => {
    const goal = week.goals.find((candidate) => candidate.id === evaluation.goalId);
    return goal?.category === "mileage";
  });

  if (mileageEvaluation?.actualValue !== null && mileageEvaluation?.actualValue !== undefined) {
    return mileageEvaluation.actualValue + (mileageEvaluation.remainingPlannedValue ?? 0);
  }

  return week.plannedMileage > 0 ? week.plannedMileage : week.actualMileage;
}

export function formatMileageTrendDelta(trend: MileageTrend) {
  if (trend.direction === "same") {
    return "0";
  }

  return formatNumber(Math.abs(trend.delta));
}

export function formatMileageTrendAriaLabel(trend: MileageTrend) {
  if (trend.direction === "same") {
    return "Mileage unchanged from prior week";
  }

  return `Mileage ${trend.direction === "up" ? "increased" : "decreased"} ${formatNumber(Math.abs(trend.delta))} miles from prior week`;
}

export function formatWeekdayShort(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(parseDate(dateValue)).toUpperCase();
}

export function formatDayNumber(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric" }).format(parseDate(dateValue));
}

export function formatHardDays(count: number) {
  return `${count} hard`;
}

export function formatLongRun(distance: number) {
  return distance > 0 ? `LR ${formatNumber(distance)}` : "LR --";
}

export function formatTime(dateValue: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(dateValue));
}

export function labelForWorkoutType(value: Workout["workoutType"]) {
  return workoutTypes.find((type) => type.value === value)?.label ?? value;
}
