import { AlertTriangle, CheckCircle2, ChevronDown, Copy, Plus, Save, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { flushSync } from "react-dom";
import type {
  PlanWeekDraft,
  PlanWeekGoalDraft,
  PlanWeekWorkoutDraft,
  TrainingPlan,
  TrainingWeek,
  WeekGoalCategory,
  Workout
} from "../../types/domain";
import { addDays, todayDateString } from "../../lib/dates";
import { formatCompactWeekRange, formatMileageGap, formatNumber, formatWeekday } from "../../lib/formatters";
import { defaultGoalForm } from "../../lib/forms";
import { sessionTypeForWorkout, sessionTypeGroups, sessionTypes } from "../../lib/options";
import { prescriptionTotals, scalePrescriptionDistance } from "../../lib/prescriptions";
import { actualPerformedSessions } from "../../lib/weekMetrics";
import { useModalDialog } from "../../hooks/useModalDialog";
import { parseDurationSeconds } from "../../lib/workoutMetrics";
import type { ApiErrorPresentation } from "../../lib/api";
import { SessionPicker } from "../workouts/SessionPicker";
import type { AlignmentItem } from "../../types/domain";
import type { PlanRule, RuleEvaluation } from "../goals/ruleEvaluation";
import { buildPlanRules, evaluateRulesForWeek, goalMeasuresRule } from "../goals/ruleEvaluation";
import {
  countDraftHardSessions,
  effectiveWorkoutSport,
  evaluateGoalDraft,
  goalLabelFromDraft,
  newWorkoutDraft,
  rebuildPlanWeekDraftForStartingPoint,
  scaleDraftWorkoutsToMileage,
  canAdjustDraftWorkout,
  sortDraftWorkouts,
  sumDraftRunDistance,
  workoutDraftFromTemplate
} from "./planWeekDrafts";

const DEFAULT_SHARED_RULES = buildPlanRules({ defaultGoals: [], plan: null, fallbackToBuiltInLimits: true });
type WorkoutFocusField = "mileage" | "name";

export function PlanWeekDrawer({
  draft,
  error = null,
  isSaving,
  onClose,
  onEditRule,
  onSave,
  plan = null,
  rules = DEFAULT_SHARED_RULES,
  setDraft,
  startsDirty = false,
  weekStack
}: {
  draft: PlanWeekDraft;
  error?: ApiErrorPresentation | null;
  isSaving: boolean;
  onClose: () => void;
  onEditRule?: (evaluation: RuleEvaluation, hasUnsavedChanges: boolean) => void;
  onSave: (draft: PlanWeekDraft) => void;
  plan?: TrainingPlan | null;
  rules?: PlanRule[];
  setDraft: Dispatch<SetStateAction<PlanWeekDraft | null>>;
  /** True when reopening a draft that was set aside with unsaved edits, so Cancel still asks before discarding. */
  startsDirty?: boolean;
  weekStack: Record<string, TrainingWeek>;
}) {
  const [isCopyWeekMenuOpen, setIsCopyWeekMenuOpen] = useState(false);
  const [libraryDate, setLibraryDate] = useState<string | null>(null);
  const copyWeekMenuRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const workoutFocusRef = useRef<{ draftId: string; field: WorkoutFocusField } | null>(null);
  const startingPointBaselineRef = useRef(startingPointSnapshot(draft));
  const initialDraftSnapshotRef = useRef(startsDirty ? "" : draftSnapshot(draft));
  const ruleRows = draft.goals
    .filter((goal) => goal.isEnabled && goal.source !== "workouts")
    .map((goal) => ({ goal, evaluation: evaluateGoalDraft(draft, goal) }));
  const scheduledMileage = sumDraftRunDistance(draft.workouts);
  const sourceWeek = weekStack[draft.weekStartDate];
  const loggedDates = new Set(
    (sourceWeek ? actualPerformedSessions(sourceWeek) : []).map((session) => session.occurredAt.slice(0, 10))
  );
  const isAdjustingRemainingWeek = draft.weekState === "current" && draft.hasExistingPlan;
  const earlierDays = isAdjustingRemainingWeek
    ? Array.from({ length: 7 }, (_, index) => addDays(draft.weekStartDate, index)).filter((day) => day < todayDateString())
    : [];
  const earlierLoggedMiles = (sourceWeek ? actualPerformedSessions(sourceWeek) : [])
    .filter((session) => session.sport === "run" && session.occurredAt.slice(0, 10) < todayDateString())
    .reduce((total, session) => total + (session.totalDistanceMeters ?? 0) / 1609.344, 0);
  const today = todayDateString();
  // A run recorded today but not yet matched is already in the logged total; let it stand in for
  // today's planned runs so the projection doesn't count the same miles twice.
  const unmatchedMilesToday = (sourceWeek ? actualPerformedSessions(sourceWeek) : [])
    .filter((session) =>
      session.occurredAt.slice(0, 10) === today &&
      session.sport === "run" &&
      !(session.association === "associated" && session.plannedWorkoutId && session.outcome !== "unresolved"))
    .reduce((total, session) => total + (session.totalDistanceMeters ?? 0) / 1609.344, 0);
  const openWorkouts = draft.workouts.filter(
    (workout) => workout.plannedDate >= today && !isCompletedDraftWorkout(workout, sourceWeek)
  );
  const remainingMileage =
    sumDraftRunDistance(openWorkouts.filter((workout) => workout.plannedDate > today)) +
    Math.max(sumDraftRunDistance(openWorkouts.filter((workout) => workout.plannedDate === today)) - unmatchedMilesToday, 0);
  // In the current week the finish is what is already logged plus what is still ahead, planned before or not.
  const countsLoggedMileage = draft.weekState === "current" && Boolean(sourceWeek);
  const loggedMileage = countsLoggedMileage ? sourceWeek?.actualMileage ?? 0 : 0;
  const projectedMileage = countsLoggedMileage ? loggedMileage + remainingMileage : scheduledMileage;
  // Schedule-derived goals restate the schedule; only a chosen target is shown as one.
  const mileageTarget = sourceWeek?.targetMileage ?? goalTarget(
    draft.goals.find(
      (goal) => goal.isEnabled && goal.category === "mileage" && goal.goalType === "achievement" && goal.source !== "workouts"
    )
  );
  const remainingGap = mileageTarget === null ? null : Math.max(mileageTarget - projectedMileage, 0);
  const copyWeekOptions = Array.from({ length: 12 }, (_, index) => {
    const weekStartDate = addDays(draft.weekStartDate, (index + 1) * -7);
    return { weekStartDate, week: weekStack[weekStartDate] ?? null };
  });
  const sharedEvaluations = useMemo(
    () => {
      const summary = plan?.weekSummaries.find((candidate) => candidate.weekStartDate === draft.weekStartDate) ?? null;
      const mesocycle = summary?.mesocycleId
        ? plan?.mesocycles.find((candidate) => candidate.id === summary.mesocycleId) ?? null
        : null;
      return evaluateRulesForWeek(
        rules,
        { week: trainingWeekFromDraft(draft, weekStack[draft.weekStartDate]), summary, mesocycle },
        todayDateString()
      ).filter((evaluation) => evaluation.status !== "not_applicable");
    },
    [draft, plan, rules, weekStack]
  );
  const sharedPendingCount = sharedEvaluations.filter((evaluation) => evaluation.status === "pending").length;
  const sharedRuleIds = new Set(sharedEvaluations.map((evaluation) => evaluation.ruleId));
  const targetIssues = ruleRows.filter(
    ({ goal, evaluation }) =>
      evaluation.status === "mismatch" && !isCoveredBySharedCheck(goal, sharedRuleIds)
  );
  const sharedIssues = sharedEvaluations.filter(
    (evaluation) => evaluation.status === "warning" || evaluation.status === "fail"
  );
  const issueCount = sharedIssues.length + targetIssues.length;
  const drawerTitle = draft.hasExistingPlan ? "Edit week" : "Plan week";

  function hasUnsavedChanges() {
    return draftSnapshot(draft) !== initialDraftSnapshotRef.current;
  }

  function handleClose() {
    if (isSaving) {
      return;
    }
    if (isCopyWeekMenuOpen) {
      setIsCopyWeekMenuOpen(false);
      return;
    }
    if (
      draft.weekState !== "past" &&
      hasUnsavedChanges() &&
      !window.confirm("Discard unsaved week changes?")
    ) {
      return;
    }
    onClose();
  }

  useModalDialog({ dialogRef: drawerRef, onDismiss: handleClose });

  useEffect(() => {
    if (!isCopyWeekMenuOpen) {
      return;
    }

    function closeOnOutsideClick(event: MouseEvent) {
      if (!copyWeekMenuRef.current?.contains(event.target as Node)) {
        setIsCopyWeekMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsCopyWeekMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isCopyWeekMenuOpen]);



  function updateDraft(updater: (current: PlanWeekDraft) => PlanWeekDraft) {
    setDraft((current) => (current ? updater(current) : current));
  }

  function copyWeek(sourceWeekStartDate: string) {
    if (!weekStack[sourceWeekStartDate]) {
      return;
    }
    if (
      startingPointSnapshot(draft) !== startingPointBaselineRef.current &&
      !window.confirm("Replace your unsaved changes with this week?")
    ) {
      return;
    }
    updateDraft((current) => {
      const next = rebuildPlanWeekDraftForStartingPoint(
        { ...current, priorWeekStartDate: sourceWeekStartDate },
        "copy_prior",
        weekStack
      );
      startingPointBaselineRef.current = startingPointSnapshot(next);
      return next;
    });
    setIsCopyWeekMenuOpen(false);
  }

  function updateWorkout(workoutDraftId: string, updates: Partial<PlanWeekWorkoutDraft>) {
    updateDraft((current) => ({
      ...current,
      workouts: current.workouts.map((workout) =>
        workout.draftId === workoutDraftId ? { ...workout, ...updates } : workout
      )
    }));
  }

  function updateWorkoutType(workoutDraftId: string, sessionTypeValue: string) {
    const sessionType = sessionTypes.find((option) => option.value === sessionTypeValue);
    if (!sessionType) {
      return;
    }
    updateDraft((current) => ({
      ...current,
      workouts: current.workouts.map((workout) => {
        if (workout.draftId !== workoutDraftId) {
          return workout;
        }
        const currentSessionType = sessionTypeForWorkout(workout);
        const keepRunMetrics = sessionType.sport === "run" && currentSessionType.sport === "run";
        const titleFollowsType = workout.title === currentSessionType.label;
        return {
          ...workout,
          title: titleFollowsType ? sessionType.label : workout.title,
          sport: sessionType.sport,
          workoutType: sessionType.workoutType,
          intensityCategory: sessionType.intensityCategory,
          plannedDistance: keepRunMetrics ? workout.plannedDistance : "",
          plannedPace: keepRunMetrics ? workout.plannedPace : "",
          prescription: keepRunMetrics ? workout.prescription : null
        };
      })
    }));
  }

  function removeWorkout(workoutDraftId: string) {
    updateDraft((current) => ({
      ...current,
      workouts: current.workouts.filter((workout) => workout.draftId !== workoutDraftId)
    }));
  }

  function addWorkout(dateValue: string) {
    // Focus the new mileage input during the tap so the mobile keyboard can open.
    flushSync(() => insertWorkout(newWorkoutDraft(dateValue), "mileage"));
  }

  function insertWorkout(workout: PlanWeekWorkoutDraft, field: WorkoutFocusField) {
    const dateValue = workout.plannedDate;
    workoutFocusRef.current = { draftId: workout.draftId, field };
    updateDraft((current) => {
      const workouts = current.workouts.filter(
        (workout) => workout.plannedDate !== dateValue || effectiveWorkoutSport(workout) !== "rest"
      );
      const insertionIndex = workouts.reduce(
        (lastIndex, workout, index) => (workout.plannedDate === dateValue ? index + 1 : lastIndex),
        0
      );
      const index = insertionIndex > 0
        ? insertionIndex
        : workouts.findIndex((workout) => workout.plannedDate > dateValue);
      const target = index >= 0 ? index : workouts.length;
      return {
        ...current,
        workouts: [...workouts.slice(0, target), workout, ...workouts.slice(target)]
      };
    });
    setLibraryDate(null);
  }

  function focusNewWorkoutField(input: HTMLInputElement | null, draftId: string, field: WorkoutFocusField) {
    const focus = workoutFocusRef.current;
    if (input && focus?.draftId === draftId && focus.field === field) {
      workoutFocusRef.current = null;
      input.focus();
    }
  }

  function updateTargetToSchedule(category: WeekGoalCategory) {
    updateDraft((current) => {
      const scheduleValue = goalValueFromSchedule(current, category);
      return {
        ...current,
        goals: current.goals.map((goal) => {
          if (goal.goalType !== "achievement" || goal.category !== category) {
            return goal;
          }

          return {
            ...goal,
            targetValue: String(scheduleValue),
            minAcceptable: goal.evaluationMode === "at_most" ? "" : String(scheduleValue),
            maxAcceptable: goal.evaluationMode === "at_least" ? "" : String(scheduleValue),
            manuallyEdited: true,
            source: "workouts",
            sourceLabel: "Schedule"
          };
        })
      };
    });
  }

  function adjustScheduleToTarget(category: WeekGoalCategory) {
    updateDraft((current) => {
      const goal = current.goals.find(
        (candidate) => candidate.goalType === "achievement" && candidate.category === category
      );
      const target = goalTarget(goal);
      if (target === null || target <= 0) {
        return current;
      }

      if (category === "mileage") {
        return {
          ...current,
          workouts: scaleDraftWorkoutsToMileage(current.workouts, target,
            isAdjustingRemainingWeek && sourceWeek
              ? { sourceWeek, today: todayDateString() }
              : undefined
          ).sort(sortDraftWorkouts)
        };
      }

      if (category === "long_run") {
        const longestRun = current.workouts
          .filter((workout) => effectiveWorkoutSport(workout) === "run")
          .filter((workout) => !isAdjustingRemainingWeek || canAdjustDraftWorkout(workout, sourceWeek, todayDateString()))
          .filter((workout) => !workout.prescription || prescriptionTotals(workout.prescription).distanceComplete)
          .sort((left, right) => Number(right.plannedDistance || 0) - Number(left.plannedDistance || 0))[0];
        if (!longestRun) {
          return current;
        }
        return {
          ...current,
          workouts: current.workouts.map((workout) =>
            workout.draftId === longestRun.draftId ? {
              ...workout,
              plannedDistance: String(target),
              prescription: scalePrescriptionDistance(workout.prescription, target)
            } : workout
          )
        };
      }

      return current;
    });
  }

  function acknowledgeException(evaluation: RuleEvaluation) {
    const rule = rules.find((candidate) => candidate.id === evaluation.ruleId);
    const category = rule?.category;
    if (!rule || !category) {
      return;
    }
    updateDraft((current) => {
      const existing =
        current.goals.find((goal) => goal.metricKey && goal.metricKey === rule.metricKey) ??
        current.goals.find((goal) => goalMeasuresRule(goal, rule));
      if (existing) {
        return {
          ...current,
          goals: current.goals.map((goal) =>
            goal.draftId === existing.draftId
              ? { ...goal, status: "waived", source: "manual", sourceLabel: "This week" }
              : goal
          )
        };
      }
      const unit = rule.kind === "long_run_percent" ? "percent" : "days";
      const evaluationMode = rule.kind === "rest_days" ? "at_least" : "at_most";
      const threshold = rule.threshold === null ? "" : String(rule.threshold);
      return {
        ...current,
        goals: [
          ...current.goals,
          {
            ...defaultGoalForm(current.weekId),
            draftId: `exception-${rule.id}`,
            metricKey: rule.metricKey,
            category,
            goalType: rule.goalType,
            label: rule.label,
            targetValue: threshold,
            minAcceptable: evaluationMode === "at_least" ? threshold : "",
            maxAcceptable: evaluationMode === "at_most" ? threshold : "",
            unit,
            evaluationMode,
            priority: rule.goalType === "guardrail" ? "guardrail" : "secondary",
            status: "waived",
            source: "manual",
            sourceLabel: "This week"
          }
        ]
      };
    });
  }

  return (
    <div className="editor-backdrop">
      <aside aria-label={drawerTitle} aria-modal="true" className="editor-panel plan-week-panel" ref={drawerRef} role="dialog" tabIndex={-1}>
        <header>
          <div>
            <h2>{drawerTitle}</h2>
            <span>{formatCompactWeekRange(draft.weekStartDate, draft.weekEndDate)}</span>
          </div>
          <button type="button" title="Close" onClick={handleClose}>
            <X size={18} />
          </button>
        </header>

        <div className="plan-week-body">
          <section className="plan-week-section schedule-section">
            <div className="section-heading section-heading--split schedule-section-heading">
              <div>
                <h3>Schedule</h3>
              </div>
              <div className="copy-week-control" ref={copyWeekMenuRef}>
                <button
                  aria-expanded={isCopyWeekMenuOpen}
                  aria-haspopup="menu"
                  className="copy-week-button"
                  title="Copy sessions from one of the last 12 weeks"
                  type="button"
                  onClick={() => setIsCopyWeekMenuOpen((current) => !current)}
                >
                  <Copy size={15} />
                  <span>Copy week</span>
                  <ChevronDown aria-hidden="true" size={14} />
                </button>
                {isCopyWeekMenuOpen ? (
                  <div aria-label="Choose a week to copy" className="copy-week-menu" role="menu">
                    {copyWeekOptions.map(({ weekStartDate, week }) => {
                      const rangeLabel = formatCompactWeekRange(weekStartDate, addDays(weekStartDate, 6));
                      const source = week ? copySourceSummary(week) : null;
                      return (
                        <button
                          aria-label={
                            source
                              ? `Copy ${rangeLabel}: ${source.primary}${source.secondary ? `, ${source.secondary}` : ""}`
                              : `${rangeLabel}, loading mileage`
                          }
                          className={`copy-week-option${source?.primary === "Empty" ? " copy-week-option--empty" : ""}`}
                          disabled={!source || source.primary === "Empty"}
                          key={weekStartDate}
                          role="menuitem"
                          type="button"
                          onClick={() => copyWeek(weekStartDate)}
                        >
                          <span>{rangeLabel}</span>
                          <span className="copy-week-option-source">
                            <strong>{source ? source.primary : "Loading..."}</strong>
                            {source?.secondary ? <small>{source.secondary}</small> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="schedule-draft">
              {Array.from({ length: 7 }, (_, index) => addDays(draft.weekStartDate, index)).map((dateValue) => {
                const weekday = formatWeekday(dateValue);
                const dayWorkouts = draft.workouts.filter(
                  (workout) => workout.plannedDate === dateValue && effectiveWorkoutSport(workout) !== "rest"
                );
                const visibleDayWorkouts = isAdjustingRemainingWeek
                  ? dayWorkouts.filter(
                      (workout) => canAdjustDraftWorkout(workout, sourceWeek, todayDateString())
                    )
                  : dayWorkouts;
                const isEarlierDay = isAdjustingRemainingWeek && dateValue < todayDateString();
                // Days already behind you can't change, so they fold into one line with what was logged.
                if (isEarlierDay) {
                  return dateValue === earlierDays[0] ? (
                    <div className="schedule-draft-day schedule-draft-day--earlier" key="earlier-days">
                      <div className="schedule-day-heading">
                        <strong>
                          {earlierDays.length === 1
                            ? weekday
                            : `${formatWeekday(earlierDays[0])}–${formatWeekday(earlierDays[earlierDays.length - 1])}`}
                        </strong>
                      </div>
                      <div className="schedule-draft-sessions">
                        <div className="schedule-fixed-row">
                          <CheckCircle2 aria-hidden="true" size={15} />
                          <span>{earlierLoggedMiles > 0 ? `${formatNumber(earlierLoggedMiles)} mi logged` : "Nothing logged"}</span>
                        </div>
                      </div>
                    </div>
                  ) : null;
                }
                const hasFixedSession = isAdjustingRemainingWeek && dayWorkouts.length > visibleDayWorkouts.length;
                const isLibraryOpen = libraryDate === dateValue;
                const libraryId = `saved-workouts-${dateValue}`;
                return (
                  <div className="schedule-draft-day" key={dateValue}>
                    <div className="schedule-day-heading">
                      <strong>{weekday}</strong>
                      {loggedDates.has(dateValue) ? (
                        <span className="schedule-rest schedule-rest--logged">Logged</span>
                      ) : null}
                    </div>
                    <div
                      className="schedule-draft-sessions"
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && isLibraryOpen && !isSaving) {
                          event.preventDefault();
                          event.stopPropagation();
                          setLibraryDate(null);
                          event.currentTarget.querySelector<HTMLButtonElement>(".schedule-day-library")?.focus();
                        }
                      }}
                    >
                      {visibleDayWorkouts.length ? (
                        visibleDayWorkouts.map((workout, workoutIndex) => {
                          const sessionType = sessionTypeForWorkout(workout);
                          const distanceIsEditable =
                            !workout.prescription || prescriptionTotals(workout.prescription).distanceComplete;
                          const fieldPrefix = `${weekday} session ${workoutIndex + 1}`;
                          return (
                            <div className="schedule-draft-workout" key={workout.draftId}>
                              <select
                                aria-label={`${fieldPrefix} type`}
                                className="session-type-select"
                                value={sessionType.value}
                                onChange={(event) => updateWorkoutType(workout.draftId, event.target.value)}
                              >
                                {sessionTypeGroups.map((group) => (
                                  <optgroup key={group.label} label={group.label}>
                                    {group.options
                                      .filter((option) => option.sport !== "rest")
                                      .map((option) => (
                                        <option key={option.value} value={option.value}>
                                          {option.label}
                                        </option>
                                      ))}
                                  </optgroup>
                                ))}
                              </select>
                              <input
                                aria-label={`${fieldPrefix} name`}
                                className="session-name-input"
                                placeholder="Optional name"
                                ref={(input) => focusNewWorkoutField(input, workout.draftId, "name")}
                                value={workout.title}
                                onChange={(event) => updateWorkout(workout.draftId, { title: event.target.value })}
                              />
                              {sessionType.sport === "run" ? (
                                <label
                                  className={`session-mileage-field${durationPlaceholder(workout) ? " session-mileage-field--timed" : ""}`}
                                  title={durationPlaceholder(workout) ? `${durationPlaceholder(workout)} planned by time; add miles to count it toward mileage` : "Session mileage"}
                                >
                                  <input
                                    aria-label={`${fieldPrefix} mileage`}
                                    disabled={!distanceIsEditable}
                                    inputMode="decimal"
                                    min="0.1"
                                    placeholder={durationPlaceholder(workout) ?? undefined}
                                    ref={(input) => focusNewWorkoutField(input, workout.draftId, "mileage")}
                                    step="0.1"
                                    title={distanceIsEditable ? "Session mileage" : "Edit the workout to change a duration-based prescription"}
                                    type="number"
                                    value={workout.plannedDistance}
                                    onChange={(event) => {
                                      const plannedDistance = event.target.value;
                                      updateWorkout(workout.draftId, {
                                        plannedDistance,
                                        prescription: scalePrescriptionDistance(
                                          workout.prescription,
                                          Number(plannedDistance)
                                        ) ?? null
                                      });
                                    }}
                                  />
                                  <span>mi</span>
                                </label>
                              ) : (
                                <span className="session-mileage-not-applicable">—</span>
                              )}
                              <button
                                aria-label={`Remove ${fieldPrefix}`}
                                className="session-remove"
                                title={`Remove ${workout.title || fieldPrefix}`}
                                type="button"
                                onClick={() => removeWorkout(workout.draftId)}
                              >
                                <X size={15} />
                              </button>
                            </div>
                          );
                        })
                      ) : hasFixedSession ? (
                        <div className="schedule-fixed-row">
                          <CheckCircle2 aria-hidden="true" size={15} />
                          <span>Completed today</span>
                        </div>
                      ) : null}
                      {(
                        <div className="schedule-day-actions">
                          <button
                            aria-label={`Add workout to ${weekday}`}
                            className="schedule-day-add"
                            disabled={isSaving}
                            type="button"
                            onClick={() => addWorkout(dateValue)}
                          >
                            <Plus size={14} aria-hidden="true" /> Add
                          </button>
                          <button
                            aria-controls={isLibraryOpen ? libraryId : undefined}
                            aria-expanded={isLibraryOpen}
                            aria-label={`Use saved workout on ${weekday}`}
                            className="schedule-day-library"
                            disabled={isSaving}
                            type="button"
                            onClick={() => setLibraryDate(isLibraryOpen ? null : dateValue)}
                          >
                            Saved workout
                          </button>
                        </div>
                      )}
                      {isLibraryOpen ? (
                        <SessionPicker
                          date={dateValue}
                          disabled={isSaving}
                          id={libraryId}
                          onSelect={(template, pace) => insertWorkout(workoutDraftFromTemplate(template, dateValue, pace), "name")}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="plan-week-section plan-check-section">
            <div className="section-heading section-heading--split">
              <h3>Goals</h3>
              {issueCount ? (
                <span className="rules-status rules-status--attention">
                  {issueCount} {issueCount === 1 ? "adjustment" : "adjustments"}
                </span>
              ) : null}
            </div>
            {issueCount ? (
              <div className="rule-list">
                {targetIssues.map(({ goal, evaluation }) => {
                  const canAdjustSchedule =
                    ["mileage", "long_run"].includes(goal.category) &&
                    (goalTarget(goal) ?? 0) > 0 &&
                    draft.workouts.some((workout) => effectiveWorkoutSport(workout) === "run");
                  return (
                    <TargetIssueRow
                      evaluation={evaluation}
                      goal={goal}
                      key={goal.draftId}
                      onMatchTarget={canAdjustSchedule ? () => adjustScheduleToTarget(goal.category) : null}
                      onUseSchedule={
                        goal.category !== "custom" ? () => updateTargetToSchedule(goal.category) : null
                      }
                    />
                  );
                })}
                {sharedIssues.map((evaluation) => (
                  <SharedPlanIssueRow
                    evaluation={evaluation}
                    key={evaluation.ruleId}
                    onAcknowledge={() => acknowledgeException(evaluation)}
                    onEditRule={onEditRule ? () => onEditRule(evaluation, hasUnsavedChanges()) : undefined}
                  />
                ))}
              </div>
            ) : (
              <div className={`plan-check-clear${remainingGap ? " plan-check-clear--short" : ""}`}>
                {remainingGap ? (
                  <AlertTriangle className="rule-status-icon" size={17} />
                ) : (
                  <CheckCircle2 className="rule-status-icon" size={17} />
                )}
                <div>
                  <strong>
                    {remainingGap
                      ? "Short of this week's target"
                      : sharedPendingCount
                        ? "On track so far"
                        : "All met"}
                  </strong>
                  {remainingGap ? (
                    <small>Add {formatNumber(remainingGap)} mi to reach it.</small>
                  ) : null}
                </div>
              </div>
            )}
          </section>
        </div>

        <footer className="plan-week-footer">
          <SaveErrorNotice error={error} />
          <div className="plan-week-live-total" role="status" aria-live="polite" aria-label="Live projected finish">
            <strong>Projected finish {formatNumber(projectedMileage)} mi</strong>
            {mileageTarget !== null ? <span>{`${formatNumber(mileageTarget)} mi target · ${formatMileageGap(projectedMileage, mileageTarget)}`}</span> : null}
          </div>
          <div className="editor-actions plan-week-actions">
            <button type="button" onClick={handleClose}>
              <X size={17} />
              <span>Cancel</span>
            </button>
            <button className="primary" disabled={isSaving} type="button" onClick={() => onSave(draft)}>
              <Save size={17} />
              <span>{isSaving ? "Saving" : draft.hasExistingPlan ? "Save changes" : "Save plan"}</span>
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

/** A time-based run has no mileage; show its duration so the empty field doesn't read as missing data. */
function durationPlaceholder(workout: PlanWeekWorkoutDraft) {
  if (workout.plannedDistance) {
    return null;
  }
  const seconds = parseDurationSeconds(workout.plannedDuration ?? "");
  return seconds ? `${formatNumber(Math.round(seconds / 60))} min` : null;
}

function SaveErrorNotice({ error }: { error: ApiErrorPresentation | null }) {
  if (!error) {
    return null;
  }
  return (
    <div className="plan-week-save-error" role="alert">
      <AlertTriangle size={17} />
      <div>
        <strong>{error.title}</strong>
        <span>{error.detail} Your changes are still here, so you can try again.</span>
      </div>
    </div>
  );
}

/** Describes what copying a week brings over: its scheduled sessions, or its logged activity when nothing was scheduled. */
function copySourceSummary(week: TrainingWeek): { primary: string; secondary: string | null } {
  if (week.workouts.length) {
    const sessions = `${week.workouts.length} session${week.workouts.length === 1 ? "" : "s"}`;
    return {
      primary: week.plannedMileage > 0 ? `${formatNumber(week.plannedMileage)} mi scheduled` : sessions,
      secondary: week.weekState !== "future" && week.actualMileage > 0
        ? `${formatNumber(week.actualMileage)} mi completed`
        : week.plannedMileage > 0 ? sessions : null
    };
  }
  if (week.actualMileage > 0 || week.actualActivities.length) {
    return { primary: `${formatNumber(week.actualMileage)} mi logged`, secondary: "No schedule; copies activity" };
  }
  return { primary: "Empty", secondary: null };
}

function TargetIssueRow({
  evaluation,
  goal,
  onMatchTarget,
  onUseSchedule
}: {
  evaluation: AlignmentItem;
  goal: PlanWeekGoalDraft;
  onMatchTarget: (() => void) | null;
  onUseSchedule: (() => void) | null;
}) {
  return (
    <div className="rule-row rule-row--readonly rule-row--mismatch">
      <AlertTriangle className="rule-status-icon" size={15} />
      <div className="rule-copy">
        <strong>{goalLabelFromDraft(goal)}</strong>
        <small>{evaluation.detail}</small>
      </div>
      <div className="rule-actions">
        {onMatchTarget ? <button type="button" onClick={onMatchTarget}>Match target</button> : null}
        {onUseSchedule ? <button type="button" onClick={onUseSchedule}>Use schedule</button> : null}
      </div>
    </div>
  );
}

function SharedPlanIssueRow({
  evaluation,
  onAcknowledge,
  onEditRule
}: {
  evaluation: RuleEvaluation;
  onAcknowledge: () => void;
  onEditRule?: () => void;
}) {
  return (
    <div className="rule-row rule-row--readonly rule-row--mismatch">
      <AlertTriangle className="rule-status-icon" size={15} />
      <div className="rule-copy">
        <strong>{evaluation.ruleLabel}</strong>
        <small>{evaluation.reason}</small>
        {evaluation.originLabel ? <small>{evaluation.originLabel}</small> : null}
      </div>
      <div className="rule-actions">
        {onEditRule ? <button type="button" onClick={onEditRule}>Edit goal</button> : null}
        <button type="button" onClick={onAcknowledge}>Allow this week</button>
      </div>
    </div>
  );
}

function isCoveredBySharedCheck(goal: PlanWeekGoalDraft, sharedRuleIds: Set<string>) {
  const hasRule = (baseId: string, scopedPrefix: string) =>
    sharedRuleIds.has(baseId) || Array.from(sharedRuleIds).some((ruleId) => ruleId.startsWith(scopedPrefix));
  if (goal.category === "recovery" && hasRule("rest-days", "rest_days-")) {
    return true;
  }
  if (
    goal.goalType === "guardrail" &&
    goal.category === "quality" &&
    hasRule("hard-days", "hard_days-")
  ) {
    return true;
  }
  return (
    goal.goalType === "guardrail" &&
    goal.category === "long_run" &&
    goal.unit === "percent" &&
    hasRule("long-run-percent", "long_run_percent-")
  );
}

function startingPointSnapshot(draft: PlanWeekDraft) {
  return JSON.stringify({
    workouts: draft.workouts.map(({ draftId: _draftId, ...workout }) => workout),
    goals: draft.goals.map(({ draftId: _draftId, ...goal }) => goal)
  });
}

function draftSnapshot(draft: PlanWeekDraft) {
  return JSON.stringify(draft);
}

function isCompletedDraftWorkout(workout: PlanWeekWorkoutDraft, sourceWeek: TrainingWeek | undefined) {
  const sourceWorkout = sourceWeek?.workouts.find((candidate) => candidate.id === workout.id);
  if (!sourceWorkout) {
    return false;
  }
  const sessions = sourceWeek?.performedSessions ?? [];
  return sessions.some(
    (session) =>
      session.recordings.length > 0 &&
      session.association === "associated" &&
      session.plannedWorkoutId === sourceWorkout.id &&
      session.outcome !== "unresolved"
  );
}

function draftWorkoutTitle(workout: PlanWeekWorkoutDraft) {
  return workout.title.trim() || sessionTypeForWorkout(workout).label;
}

function trainingWeekFromDraft(draft: PlanWeekDraft, sourceWeek?: TrainingWeek): TrainingWeek {
  const workouts: Workout[] = draft.workouts.map((workout) => ({
    id: workout.id ?? workout.draftId,
    trainingWeekId: draft.weekId,
    athleteAccountId: sourceWeek?.workouts[0]?.athleteAccountId ?? "draft",
    plannedDate: workout.plannedDate,
    title: draftWorkoutTitle(workout),
    sport: workout.sport,
    workoutType: workout.workoutType,
    intensityCategory: workout.intensityCategory,
    plannedDistance: optionalDraftNumber(workout.plannedDistance),
    plannedDuration: null,
    plannedPace: null,
    plannedElevation: null,
    plannedTss: null,
    purpose: workout.purpose,
    instructions: workout.instructions,
    notes: workout.notes,
    status: workout.status
  }));
  const plannedMileage = workouts.reduce(
    (total, workout) => total + (workout.sport === "run" ? workout.plannedDistance ?? 0 : 0),
    0
  );
  return {
    id: draft.weekId,
    weekStartDate: draft.weekStartDate,
    weekEndDate: draft.weekEndDate,
    plannedMileage,
    actualMileage: sourceWeek?.actualMileage ?? 0,
    plannedTime: null,
    actualTime: sourceWeek?.actualTime ?? null,
    mesocycleId: sourceWeek?.mesocycleId ?? null,
    purpose: draft.purposeIsSuggested ? sourceWeek?.purpose ?? "" : draft.purpose,
    purposeSource: sourceWeek?.purposeSource ?? "manual",
    targetMileage: sourceWeek?.targetMileage ?? null,
    targetMileageSource: sourceWeek?.targetMileageSource ?? "manual",
    targetLongRunDistance: sourceWeek?.targetLongRunDistance ?? null,
    targetLongRunSource: sourceWeek?.targetLongRunSource ?? "manual",
    isDownWeek: sourceWeek?.isDownWeek ?? false,
    notes: sourceWeek?.notes ?? "",
    reviewedAt: sourceWeek?.reviewedAt ?? null,
    workouts,
    actualActivities: sourceWeek?.actualActivities ?? [],
    performedSessions: sourceWeek?.performedSessions ?? [],
    goals: draft.goals.map((goal) => ({
      id: goal.id ?? goal.draftId,
      trainingWeekId: draft.weekId,
      athleteAccountId: sourceWeek?.goals[0]?.athleteAccountId ?? "draft",
      weekStartDate: draft.weekStartDate,
      metricKey: goal.metricKey,
      category: goal.category,
      goalType: goal.goalType,
      label: goal.label,
      description: goal.description,
      targetValue: optionalDraftNumber(goal.targetValue),
      minAcceptable: optionalDraftNumber(goal.minAcceptable),
      maxAcceptable: optionalDraftNumber(goal.maxAcceptable),
      unit: goal.unit,
      evaluationMode: goal.evaluationMode,
      priority: goal.priority,
      status: goal.status,
      source: goal.source,
      isEditable: true,
      isEnabled: goal.isEnabled,
      createdAt: "",
      updatedAt: ""
    })),
    goalEvaluations: [],
    weekState: draft.weekState,
    goalReviewSummary: "",
    hardDays: countDraftHardSessions(draft.workouts),
    longRunDistance: Math.max(
      ...workouts
        .filter((workout) => workout.workoutType === "long_run" || workout.workoutType === "medium_long")
        .map((workout) => workout.plannedDistance ?? 0),
      0
    ),
    longRunPercentage: 0
  };
}

function optionalDraftNumber(value: string) {
  if (!value.trim()) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function goalValueFromSchedule(draft: PlanWeekDraft, category: WeekGoalCategory) {
  if (category === "mileage") {
    return sumDraftRunDistance(draft.workouts);
  }
  if (category === "quality") {
    return countDraftHardSessions(draft.workouts);
  }
  if (category === "long_run") {
    return Math.max(
      ...draft.workouts
        .filter((workout) => effectiveWorkoutSport(workout) === "run")
        .map((workout) => Number(workout.plannedDistance || 0)),
      0
    );
  }
  if (category === "recovery") {
    const trainingDays = new Set(
      draft.workouts
        .filter((workout) => effectiveWorkoutSport(workout) !== "rest")
        .map((workout) => workout.plannedDate)
    );
    return Array.from({ length: 7 }, (_, index) => addDays(draft.weekStartDate, index)).filter(
      (dateValue) => !trainingDays.has(dateValue)
    ).length;
  }
  if (category === "sessions") {
    return draft.workouts.filter((workout) => effectiveWorkoutSport(workout) !== "rest").length;
  }
  if (category === "strength") {
    return draft.workouts.filter((workout) => effectiveWorkoutSport(workout) === "strength").length;
  }
  return 0;
}

function goalTarget(goal: PlanWeekGoalDraft | undefined) {
  if (!goal) {
    return null;
  }
  const rawValue = goal.targetValue || goal.minAcceptable || goal.maxAcceptable;
  if (!rawValue) {
    return null;
  }
  const value = Number(rawValue);
  return Number.isFinite(value) ? value : null;
}

