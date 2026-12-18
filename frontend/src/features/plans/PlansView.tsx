import { ArrowDown, ArrowUp, CalendarDays, CheckCircle, ChevronDown, ChevronRight, Flag, Pencil, Plus, Route, Trash2 } from "lucide-react";
import type { CSSProperties, Dispatch, FormEvent, PointerEvent as ReactPointerEvent, SetStateAction } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Placeholder } from "../../components/shared/Placeholder";
import { StatusBanner } from "../../components/shared/StatusBanner";
import { addDays, daysBetween, parseDate, startOfWeek, toDateInputValue } from "../../lib/dates";
import { fetchJson } from "../../lib/api";
import { formatCompactWeekRange, formatNumber, formatPace, formatShortDate } from "../../lib/formatters";
import {
  queryKeys,
  selectPrimaryPlan,
  useGoalMetricsQuery,
  useGoalRacesQuery,
  usePlanQuery,
  usePlansQuery
} from "../../lib/queries";
import { useProfileId } from "../../lib/profileContext";
import { raceDistanceOptions } from "../../lib/options";
import { GoalListEditor } from "../goals/GoalListEditor";
import type { GoalEditRequest } from "../goals/GoalListEditor";
import type { GoalDraft } from "../goals/goalDrafts";
import { goalDraftError, goalDraftPayload, goalToDraft, metricMap } from "../goals/goalDrafts";
import type {
  GoalMetricDefinition,
  GoalRace,
  MesocyclePhase,
  RaceDistance,
  PlanWeekSummary,
  ScaffoldPreview,
  TrainingPlan,
  TrainingPlanSummary,
  WeekGoalMetric
} from "../../types/domain";

type PlansViewProps = {
  editRequest?: GoalEditRequest | null;
  onPlanApplied: () => void;
  onSelectPlan: (planId: string | null) => void;
  onSelectWeek: (weekStartDate: string) => void;
  requestedPlanId: string | null;
  writesBlocked: boolean;
};

type MesocycleDraft = {
  id?: string;
  orderIndex: number;
  name: string;
  phase: MesocyclePhase;
  startDate: string;
  endDate: string;
  targetMileageStart: string;
  targetMileageEnd: string;
  longRunStart: string;
  longRunEnd: string;
  downWeekCadence: string;
  downWeekReductionPct: string;
  notes: string;
};

type NewRaceDraft = {
  name: string;
  raceDate: string;
  distance: RaceDistance;
};

const NEW_RACE_OPTION = "new";

type PlanEditorState = {
  id?: string;
  mode: "create" | "edit";
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  goalRaceId: string;
  /** A race typed in while planning; saved together with the plan. */
  newRace: NewRaceDraft | null;
  notes: string;
  mesocycles: MesocycleDraft[];
  recurringGoals: GoalDraft[];
};

const phaseOptions: Array<{ value: MesocyclePhase; label: string }> = [
  { value: "base", label: "Base" },
  { value: "build", label: "Build" },
  { value: "specific", label: "Specific" },
  { value: "taper", label: "Taper" },
  { value: "race", label: "Race" },
  { value: "recovery", label: "Recovery" },
  { value: "maintenance", label: "Maintenance" }
];

export function PlansView({
  editRequest = null,
  onPlanApplied,
  onSelectPlan,
  onSelectWeek,
  requestedPlanId,
  writesBlocked
}: PlansViewProps) {
  const profileId = useProfileId();
  const queryClient = useQueryClient();
  const plansQuery = usePlansQuery(profileId);
  const goalRacesQuery = useGoalRacesQuery(profileId);
  const goalMetricsQuery = useGoalMetricsQuery();
  const goalMetrics = useMemo(() => goalMetricsQuery.data ?? [], [goalMetricsQuery.data]);
  const goalMetricsByKey = useMemo(() => metricMap(goalMetrics), [goalMetrics]);
  const plans = useMemo(() => plansQuery.data ?? [], [plansQuery.data]);
  const goalRaces = goalRacesQuery.data ?? [];
  const [error, setError] = useState<string | null>(null);
  const [planEditor, setPlanEditor] = useState<PlanEditorState | null>(null);
  const [planEditorBaseline, setPlanEditorBaseline] = useState<string | null>(null);
  const [planDetailsOpen, setPlanDetailsOpen] = useState(false);
  const [descriptionEditorOpen, setDescriptionEditorOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedMesocycleIndex, setSelectedMesocycleIndex] = useState(0);
  const [success, setSuccess] = useState<string | null>(null);
  const handledGoalEditRequestRef = useRef<number | null>(null);

  const plansByStartDate = useMemo(
    () =>
      [...plans].sort(
        (left, right) => left.startDate.localeCompare(right.startDate) || left.name.localeCompare(right.name)
      ),
    [plans]
  );
  const primaryPlan = useMemo(
    () => plans.find((plan) => plan.id === requestedPlanId) ?? selectPrimaryPlan(plans) ?? plans[0],
    [plans, requestedPlanId]
  );
  const selectedPlanQuery = usePlanQuery(profileId, primaryPlan?.id ?? null);
  const selectedPlan = selectedPlanQuery.data ?? null;
  const selectedPlanMesocyclesById = useMemo(
    () => new Map((selectedPlan?.mesocycles ?? []).map((mesocycle) => [mesocycle.id, mesocycle])),
    [selectedPlan]
  );
  const planEditorGoalRace: { name: string; raceDate: string } | null = planEditor?.newRace
    ? { name: planEditor.newRace.name || "New race", raceDate: planEditor.newRace.raceDate }
    : planEditor
      ? goalRaces.find((goalRace) => goalRace.id === planEditor.goalRaceId) ?? null
      : null;
  const hasActiveEditor = Boolean(planEditor);
  const planEditorOverlaps = planEditor ? overlappedPlans(plans, planEditor) : [];
  // An untouched new-plan form has nothing to lose, so it closes without a discard prompt.
  const hasUnsavedPlanChanges = Boolean(
    planEditor && serializePlanEditor(planEditor) !== planEditorBaseline
  );
  const today = toDateInputValue(new Date());

  useEffect(() => {
    if (
      !editRequest ||
      !selectedPlan ||
      selectedPlan.status === "archived" ||
      handledGoalEditRequestRef.current === editRequest.requestId
    ) {
      return;
    }
    const requestedGoal =
      (editRequest.goalId
        ? selectedPlan.recurringGoals.find((goal) => goal.id === editRequest.goalId)
        : undefined) ??
      (editRequest.metricKey
        ? selectedPlan.recurringGoals.find((goal) => goal.metricKey === editRequest.metricKey)
        : undefined);
    if (!requestedGoal && !editRequest.createIfMissing) {
      return;
    }
    const editor = planToEditor(selectedPlan);
    const requestedPhase = requestedGoal?.mesocyclePhase;
    const phaseIndex = requestedPhase
      ? editor.mesocycles.findIndex((mesocycle) => mesocycle.phase === requestedPhase)
      : 0;
    handledGoalEditRequestRef.current = editRequest.requestId;
    setSuccess(null);
    setSelectedMesocycleIndex(Math.max(phaseIndex, 0));
    setPlanDetailsOpen(false);
    setDescriptionEditorOpen(Boolean(selectedPlan.description));
    setPlanEditor(editor);
    setPlanEditorBaseline(serializePlanEditor(editor));
  }, [editRequest, selectedPlan]);

  useEffect(() => {
    if (!hasUnsavedPlanChanges) {
      return;
    }

    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [hasUnsavedPlanChanges]);

  function showPlanEditor(editor: PlanEditorState) {
    setPlanEditor(editor);
    setPlanEditorBaseline(serializePlanEditor(editor));
  }

  function closePlanEditor() {
    setPlanEditor(null);
    setPlanEditorBaseline(null);
  }

  function cancelPlanEditor() {
    if (
      hasUnsavedPlanChanges &&
      !window.confirm("Discard unsaved changes?")
    ) {
      return;
    }
    closePlanEditor();
  }

  function openCreatePlan() {
    setSuccess(null);
    setSelectedMesocycleIndex(0);
    setPlanDetailsOpen(true);
    setDescriptionEditorOpen(false);
    showPlanEditor(buildDefaultPlanEditor(null));
  }

  function openEditPlan(plan: TrainingPlan) {
    setSuccess(null);
    setSelectedMesocycleIndex(0);
    setPlanDetailsOpen(false);
    setDescriptionEditorOpen(Boolean(plan.description));
    showPlanEditor(planToEditor(plan));
  }

  function setRecurringGoals(recurringGoals: GoalDraft[]) {
    setPlanEditor((current) => (current ? { ...current, recurringGoals } : current));
  }

  function changePlanRace(value: string) {
    setSelectedMesocycleIndex(0);
    if (value === NEW_RACE_OPTION) {
      setPlanEditor((current) => {
        if (!current) {
          return current;
        }
        const newRace: NewRaceDraft = { name: "", raceDate: current.endDate, distance: "half_marathon" };
        return { ...changeEditorRace(current, { raceDate: newRace.raceDate }), newRace };
      });
      return;
    }
    const goalRace = goalRaces.find((race) => race.id === value) ?? null;
    setPlanEditor((current) => (current ? { ...changeEditorRace(current, goalRace), newRace: null } : current));
  }

  function updateNewRace(updates: Partial<NewRaceDraft>) {
    setPlanEditor((current) => {
      if (!current?.newRace) {
        return current;
      }
      const newRace = { ...current.newRace, ...updates };
      const resized = updates.raceDate && updates.raceDate !== current.newRace.raceDate
        ? changeEditorRace(current, { raceDate: updates.raceDate })
        : current;
      return { ...resized, newRace };
    });
  }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!planEditor || writesBlocked) {
      return;
    }
    if (planEditor.recurringGoals.some((goal) => goalDraftError(goal, goalMetricsByKey) !== null)) {
      setError("Finish every goal to save changes.");
      setSuccess(null);
      return;
    }
    const endedPlans = overlappedPlans(plans, planEditor);
    setIsSaving(true);
    try {
      setSuccess(null);
      setError(null);
      const endpoint =
        planEditor.mode === "edit" && planEditor.id ? `/api/plans/${planEditor.id}` : "/api/plans";
      const method = planEditor.mode === "edit" ? "PUT" : "POST";
      const saved = await fetchJson<TrainingPlan>(endpoint, {
        method,
        body: JSON.stringify(planPayload(planEditor, goalMetricsByKey))
      });
      onSelectPlan(saved.id);
      queryClient.setQueryData(queryKeys.plan(profileId, saved.id), saved);
      closePlanEditor();
      setSuccess(
        [
          `${saved.name} was ${planEditor.mode === "edit" ? "updated" : "created"}.`,
          ...endedPlans.map(({ plan, replaced }) =>
            replaced
              ? `${plan.name} was replaced.`
              : `${plan.name} now ends ${formatShortDate(addDays(saved.startDate, -1))}.`
          )
        ].join(" ")
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.profile(profileId) });
      onPlanApplied();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not save the plan.");
      setSuccess(null);
    } finally {
      setIsSaving(false);
    }
  }

  async function deletePlan(planId: string) {
    if (
      writesBlocked ||
      !window.confirm("Delete this plan? Its weeks and workouts stay.")
    ) {
      return;
    }
    try {
      setSuccess(null);
      await fetchJson(`/api/plans/${planId}?clearScaffolding=false`, { method: "DELETE" });
      onSelectPlan(null);
      closePlanEditor();
      await queryClient.invalidateQueries({ queryKey: queryKeys.profile(profileId) });
      onPlanApplied();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete the plan.");
    }
  }

  if (plansQuery.isLoading || goalRacesQuery.isLoading) {
    return <Placeholder title="Plan" detail="Loading training plans." icon={<Route size={22} />} />;
  }

  return (
    <section className="plans-view">
      {error || plansQuery.error || goalRacesQuery.error || selectedPlanQuery.error ? (
        <StatusBanner tone="warning" icon={<Flag size={16} />} title="Plan issue" detail={error ?? "Could not load training plans."} />
      ) : null}
      {success ? <StatusBanner tone="success" icon={<CheckCircle size={16} />} title="Saved" detail={success} /> : null}

      <header className="plans-toolbar">
        <div>
          <h1>Plan overview</h1>
        </div>
        {hasActiveEditor ? null : (
          <div className="plans-toolbar-actions">
            <button
              type="button"
              className={selectedPlan ? "ghost-button" : "primary-button"}
              onClick={openCreatePlan}
              disabled={writesBlocked || isSaving}
            >
              <Plus size={16} />
              New plan
            </button>
          </div>
        )}
      </header>

      {planEditor ? (
        <form className="plan-card plan-form" onSubmit={savePlan}>
          <div className="plan-form-header">
            <div>
              <strong>
                {planEditor.mode === "edit" ? "Edit plan" : "New plan"}
                {planEditorGoalRace ? ` for ${planEditorGoalRace.name}` : ""}
              </strong>
              {planEditorGoalRace ? <span>{formatShortDate(planEditorGoalRace.raceDate)}</span> : null}
              {planEditorOverlaps.length > 0 ? (
                <p className="plan-form-consequence">{describeOverlaps(planEditorOverlaps, planEditor.startDate)}</p>
              ) : null}
            </div>
            <div className="plan-form-header-actions">
              <span
                className={`plan-form-save-state ${hasUnsavedPlanChanges ? "plan-form-save-state--dirty" : ""}`}
                role="status"
                aria-live="polite"
              >
                {hasUnsavedPlanChanges ? "Unsaved changes" : ""}
              </span>
              <div className="plan-form-action-buttons" role="group" aria-label="Plan editor actions">
                {planEditor.mode === "edit" && planEditor.id ? (
                  <button
                    type="button"
                    className="ghost-button ghost-button--danger ghost-button--compact plan-form-delete"
                    disabled={writesBlocked || isSaving}
                    onClick={() => deletePlan(planEditor.id as string)}
                  >
                    <Trash2 size={15} />
                    <span className="plan-form-delete-label">Delete plan</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ghost-button ghost-button--compact"
                  onClick={cancelPlanEditor}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button" disabled={isSaving || writesBlocked}>
                  {isSaving
                    ? planEditor.mode === "edit" ? "Saving changes…" : "Creating plan…"
                    : planEditor.mode === "edit" ? "Save changes" : "Create plan"}
                </button>
              </div>
            </div>
          </div>
          <details
            className="plan-details-disclosure"
            open={planDetailsOpen}
            onToggle={(event) => setPlanDetailsOpen(event.currentTarget.open)}
          >
            <summary>
              {!planDetailsOpen ? (
                <>
                  <div className="plan-details-summary-primary">
                    <span>Plan</span>
                    <strong>{planEditor.name || "Untitled training plan"}</strong>
                  </div>
                  <div className="plan-details-summary-item">
                    <span>Race</span>
                    <strong>{planEditorGoalRace?.name ?? "No race"}</strong>
                  </div>
                  <div className="plan-details-summary-item">
                    <span>Dates</span>
                    <strong>{formatCompactWeekRange(planEditor.startDate, planEditor.endDate)}</strong>
                  </div>
                </>
              ) : null}
              <span className="plan-details-summary-action">
                {!planDetailsOpen ? <Pencil size={15} aria-hidden="true" /> : null}
                {planDetailsOpen ? "Hide plan details" : "Edit plan details"}
                <ChevronDown className="plan-details-chevron" size={15} aria-hidden="true" />
              </span>
            </summary>
            <div className="plan-details-fields">
              <div className="plan-form-grid plan-form-grid--plan-details">
                <label>
                  <span>Name</span>
                  <input
                    value={planEditor.name}
                    onChange={(event) => setPlanEditor((current) => current ? { ...current, name: event.target.value } : current)}
                    onInvalid={() => setPlanDetailsOpen(true)}
                    required
                  />
                </label>
                <div className="mesocycle-field-group">
                  <span>Race</span>
                  <div className="plan-race-row">
                    <select
                      aria-label="Race"
                      value={planEditor.newRace ? NEW_RACE_OPTION : planEditor.goalRaceId}
                      onChange={(event) => changePlanRace(event.target.value)}
                    >
                      <option value="">No race</option>
                      {goalRaces.map((goalRace) => (
                        <option key={goalRace.id} value={goalRace.id}>
                          {goalRace.name} · {formatShortDate(goalRace.raceDate)}
                        </option>
                      ))}
                      <option value={NEW_RACE_OPTION}>New race…</option>
                    </select>
                  </div>
                </div>
                {planEditor.newRace ? (
                  <div className="plan-new-race plan-form-grid-span">
                    <label>
                      <span>Race name</span>
                      <input
                        autoFocus
                        value={planEditor.newRace.name}
                        onChange={(event) => updateNewRace({ name: event.target.value })}
                        onInvalid={() => setPlanDetailsOpen(true)}
                        required
                      />
                    </label>
                    <label>
                      <span>Race day</span>
                      <input
                        type="date"
                        value={planEditor.newRace.raceDate}
                        onChange={(event) => event.target.value && updateNewRace({ raceDate: event.target.value })}
                        onInvalid={() => setPlanDetailsOpen(true)}
                        required
                      />
                    </label>
                    <label>
                      <span>Distance</span>
                      <select
                        value={planEditor.newRace.distance}
                        onChange={(event) => updateNewRace({ distance: event.target.value as RaceDistance })}
                      >
                        {raceDistanceOptions.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : null}
                <label>
                  <span>Start date</span>
                  <input
                    type="date"
                    value={planEditor.startDate}
                    onChange={(event) => updatePlanStartDate(setPlanEditor, event.target.value)}
                    onInvalid={() => setPlanDetailsOpen(true)}
                    required
                  />
                </label>
                {/* With a race, race day is the end of the plan. */}
                {hasRace(planEditor) ? null : (
                  <label>
                    <span>End date</span>
                    <input
                      type="date"
                      value={planEditor.endDate}
                      onChange={(event) => updatePlanEndDate(setPlanEditor, event.target.value)}
                      onInvalid={() => setPlanDetailsOpen(true)}
                      required
                    />
                  </label>
                )}
                {planEditor.description || descriptionEditorOpen ? (
                  <label className="plan-form-grid-span">
                    <span>Description</span>
                    <textarea
                      value={planEditor.description}
                      onChange={(event) => setPlanEditor((current) => current ? { ...current, description: event.target.value } : current)}
                      rows={2}
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    className="plan-description-action"
                    onClick={() => setDescriptionEditorOpen(true)}
                  >
                    <Plus size={15} aria-hidden="true" />
                    Add description
                  </button>
                )}
              </div>
            </div>
          </details>

          <div className="plan-form-section">
            <div className="plan-form-section-header">
              <div className="section-title-row">
                <strong>Training phases</strong>
                <span>
                  {planEditor.mesocycles.length} {planEditor.mesocycles.length === 1 ? "phase" : "phases"}
                  {planEditorGoalRace ? ` · race ${formatShortDate(planEditorGoalRace.raceDate)}` : ""}
                </span>
              </div>
              <button
                type="button"
                className="ghost-button"
                disabled={!canAddMesocycle(planEditor)}
                onClick={() => {
                  addMesocycle(setPlanEditor);
                  setSelectedMesocycleIndex(planEditor.mesocycles.length);
                }}
              >
                <Plus size={16} />
                Add phase
              </button>
            </div>
            <MesocycleTimelineEditor
              editor={planEditor}
              selectedIndex={selectedMesocycleIndex}
              setEditor={setPlanEditor}
              onSelectIndex={setSelectedMesocycleIndex}
            />
            <MesocycleInspector
              editor={planEditor}
              selectedIndex={selectedMesocycleIndex}
              setEditor={setPlanEditor}
              onSelectIndex={setSelectedMesocycleIndex}
            />
          </div>

          <div className="plan-form-section">
            <div className="plan-form-section-header">
              <div className="section-title-row">
                <strong>Goals</strong>
                <span>
                  {planEditor.recurringGoals.length}{" "}
                  {planEditor.recurringGoals.length === 1 ? "goal" : "goals"}
                </span>
              </div>
            </div>
            <GoalListEditor
              addButtonLabel="Add goal"
              disabled={isSaving || writesBlocked}
              drafts={planEditor.recurringGoals}
              editRequest={editRequest}
              metrics={goalMetrics}
              onDraftsChange={setRecurringGoals}
              scopeImpact={(draft) => formatAffectedWeeks(affectedWeekStarts(planEditor, draft))}
              scopeOptions={recurringGoalScopeOptions(planEditor)}
            />
          </div>

        </form>
      ) : null}

      {plans.length === 0 && !hasActiveEditor ? (
        <Placeholder
          title="No training plan yet"
          icon={<CalendarDays size={22} />}
        />
      ) : null}

      {!hasActiveEditor && selectedPlan ? (
        <article className="plan-card plan-hero">
          {plansByStartDate.length > 1 ? (
            <nav className="plan-switcher" aria-label="Switch plan">
              {plansByStartDate.map((plan) => (
                <button
                  key={plan.id}
                  type="button"
                  className={`plan-switcher-pill ${selectedPlan.id === plan.id ? "plan-switcher-pill--active" : ""}`}
                  onClick={() => {
                    onSelectPlan(plan.id);
                  }}
                >
                  {plan.name}
                  {plan.status === "archived" ? " (Archived)" : ""}
                </button>
              ))}
            </nav>
          ) : null}
          <div className="plan-hero-header">
            <div>
              <p className="eyebrow">{selectedPlan.status.replaceAll("_", " ")}</p>
              <h2>{selectedPlan.name}</h2>
              {selectedPlan.description ? <p>{selectedPlan.description}</p> : null}
            </div>
            <div className="plans-toolbar-actions">
              {selectedPlan.status !== "archived" ? (
                <>
                  <button type="button" className="ghost-button" onClick={() => openEditPlan(selectedPlan)} disabled={writesBlocked || isSaving}>
                    <Pencil size={16} />
                    Edit plan
                  </button>
                </>
              ) : null}
            </div>
          </div>
          {selectedPlan.status === "archived" ? null : (
            <PlanCurrentFocus plan={selectedPlan} today={today} onSelectWeek={onSelectWeek} />
          )}
          <details className="plan-full-timeline">
            <summary>
              <span>
                <strong>Full plan timeline</strong>
                <small>{selectedPlan.weekSummaries.length} {selectedPlan.weekSummaries.length === 1 ? "week" : "weeks"} across {selectedPlan.mesocycles.length} {selectedPlan.mesocycles.length === 1 ? "phase" : "phases"}</small>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="plan-hero-metrics">
              <div>
                <span>Range</span>
                <strong>{formatCompactWeekRange(selectedPlan.startDate, selectedPlan.endDate)}</strong>
              </div>
              <div>
                <span>Race</span>
                <strong>{selectedPlan.goalRace?.name ?? "No race"}</strong>
              </div>
              <div>
                <span>Target pace</span>
                <strong>{selectedPlan.goalRace?.targetPaceSecondsPerMile ? formatPace(selectedPlan.goalRace.targetPaceSecondsPerMile, 1) : "-"}</strong>
              </div>
            </div>
            <PlanShape
              weeks={selectedPlan.weekSummaries}
              startDate={selectedPlan.startDate}
              endDate={selectedPlan.endDate}
              onSelectWeek={onSelectWeek}
            />
            <div className="plan-timeline">
            {groupWeeksByMesocycle(selectedPlan.weekSummaries).map((group, groupIndex) => {
              const mesocycle = group.mesocycleId
                ? selectedPlanMesocyclesById.get(group.mesocycleId)
                : null;
              return (
                <section key={`${group.mesocycleId ?? "none"}-${groupIndex}`} className="plan-timeline-group">
                <header className={`plan-timeline-group-header plan-phase--${group.phase ?? "base"}`}>
                  <div className="plan-timeline-group-title">
                    <span className="plan-phase-dot" aria-hidden="true" />
                    <strong>{group.name ?? (group.phase ? phaseLabel(group.phase) : "Weeks")}</strong>
                    <span>
                      {formatCompactWeekRange(
                        mesocycle?.startDate ?? group.weeks[0].week.weekStartDate,
                        mesocycle?.endDate ?? group.weeks[group.weeks.length - 1].week.weekEndDate
                      )}
                      {" · "}
                      {group.weeks.length} {group.weeks.length === 1 ? "week" : "weeks"}
                    </span>
                  </div>
                </header>
                <div className="plan-timeline-weeks">
                  {group.weeks.map(({ week, index }) => {
                    const isCurrentWeek = week.weekStartDate <= today && today <= week.weekEndDate;
                    return (
                      <button
                        key={week.weekStartDate}
                        type="button"
                        className={`plan-week-bar ${isEditedWeek(week) ? "plan-week-bar--manual" : ""} ${isCurrentWeek ? "plan-week-bar--current" : ""}`}
                        onClick={() => onSelectWeek(week.weekStartDate)}
                      >
                        <span className="plan-week-bar-label">
                          <span className="plan-week-bar-date">
                            W{index + 1} · {formatShortDate(week.weekStartDate)}
                          </span>
                          {week.isDownWeek ? <em className="plan-week-bar-flag">Down</em> : null}
                          {isEditedWeek(week) ? <em className="plan-week-bar-flag plan-week-bar-flag--edited">Edited</em> : null}
                        </span>
                        <strong>{formatTargetMileage(week.targetMileage)}</strong>
                      </button>
                    );
                  })}
                </div>
              </section>
              );
            })}
            </div>
          </details>
        </article>
      ) : null}
    </section>
  );
}

function PlanCurrentFocus({
  onSelectWeek,
  plan,
  today
}: {
  onSelectWeek: (weekStartDate: string) => void;
  plan: TrainingPlan;
  today: string;
}) {
  const currentWeek = plan.weekSummaries.find(
    (week) => week.weekStartDate <= today && today <= week.weekEndDate
  ) ?? plan.weekSummaries.find((week) => week.weekStartDate > today) ?? null;
  const nextUnplanned = plan.weekSummaries.find(
    (week) => week.weekEndDate >= today && week.plannedMileage <= 0
  ) ?? null;
  const phase = currentWeek?.mesocycleId
    ? plan.mesocycles.find((mesocycle) => mesocycle.id === currentWeek.mesocycleId) ?? null
    : null;

  return (
    <section className="plan-current-focus" aria-label="Current plan focus">
      <div>
        <span>Active phase</span>
        <strong>{phase?.name ?? currentWeek?.mesocycleName ?? "Between phases"}</strong>
        {currentWeek ? (
          <small>
            Week {currentWeek.weekIndexInMesocycle ?? "–"} of {currentWeek.mesocycleWeekCount ?? "–"}
            {plan.goalRace ? ` · ${daysBetween(today, plan.goalRace.raceDate)} days to ${plan.goalRace.name}` : ""}
          </small>
        ) : null}
      </div>
      <div>
        <span>This week's target</span>
        <strong>{formatTargetMileage(currentWeek?.targetMileage ?? null)}</strong>
        {currentWeek ? <small>{currentWeek.purpose.replaceAll("_", " ")}</small> : null}
      </div>
      <div className="plan-next-action">
        <span>Next action</span>
        {nextUnplanned ? (
          <button type="button" onClick={() => onSelectWeek(nextUnplanned.weekStartDate)}>
            <strong>Plan week of {formatShortDate(nextUnplanned.weekStartDate)}</strong>
            <small>{formatTargetMileage(nextUnplanned.targetMileage)} target</small>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <strong>Upcoming weeks are planned</strong>
        )}
      </div>
    </section>
  );
}

function recurringGoalScopeOptions(editor: PlanEditorState) {
  return [
    {
      value: "" as const,
      label: `Whole plan · ${enumerateWeeks(editor.startDate, editor.endDate).length} weeks`,
      affectedWeekStarts: affectedWeekStarts(editor, { mesocyclePhase: "" })
    },
    ...phaseOptions
      .filter((option) => editor.mesocycles.some((mesocycle) => mesocycle.phase === option.value))
      .map((option) => {
        const weekStarts = affectedWeekStarts(editor, { mesocyclePhase: option.value });
        return {
          value: option.value,
          label: `${option.label} phase · ${weekStarts.length} weeks`,
          affectedWeekStarts: weekStarts
        };
      })
  ];
}

function affectedWeekStarts(
  editor: PlanEditorState,
  goal: Pick<GoalDraft, "mesocyclePhase">
) {
  const phase = goal.mesocyclePhase || null;
  const starts = phase
    ? editor.mesocycles
        .filter((mesocycle) => mesocycle.phase === phase)
        .flatMap((mesocycle) => enumerateWeeks(mesocycle.startDate, mesocycle.endDate))
    : enumerateWeeks(editor.startDate, editor.endDate);
  return Array.from(new Set(starts)).sort();
}

function formatAffectedWeeks(weekStarts: string[]) {
  if (weekStarts.length === 0) {
    return "No weeks in the plan dates.";
  }
  return `Affects ${weekStarts.length} ${weekStarts.length === 1 ? "week" : "weeks"}: ${weekStarts
    .map(formatShortDate)
    .join(", ")}.`;
}

function MesocycleTimelineEditor({
  editor,
  onSelectIndex,
  selectedIndex,
  setEditor
}: {
  editor: PlanEditorState;
  onSelectIndex: (index: number) => void;
  selectedIndex: number;
  setEditor: Dispatch<SetStateAction<PlanEditorState | null>>;
}) {
  const [drag, setDrag] = useState<{ boundaryIndex: number; pointerId: number; rect: DOMRect } | null>(null);
  const scaleRef = useRef<HTMLDivElement>(null);
  const [scaleWidth, setScaleWidth] = useState(640);
  const weekStarts = enumerateWeeks(editor.startDate, editor.endDate);
  const totalWeeks = Math.max(weeksBetween(editor.startDate, addDays(editor.endDate, 1)), 1);
  const labelStep = scaleLabelStep(scaleWidth, totalWeeks);

  useEffect(() => {
    const element = scaleRef.current;
    if (!element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) {
        setScaleWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const boundaryPositions = mesocycleBoundaryPositions(editor);
  const draggableBoundaries = boundaryPositions
    .map((boundaryWeek, boundaryIndex) => ({ boundaryIndex, boundaryWeek }))
    .filter(({ boundaryIndex }) => boundaryIndex > 0 && boundaryIndex < editor.mesocycles.length);

  useEffect(() => {
    if (!drag) {
      return;
    }
    const activeDrag = drag;

    function moveBoundary(event: PointerEvent) {
      if (event.pointerId !== activeDrag.pointerId) {
        return;
      }
      event.preventDefault();
      const weekIndex = weekIndexFromClientX(event.clientX, activeDrag.rect, totalWeeks);
      setEditor((current) => (current ? applyBoundaryDrag(current, activeDrag.boundaryIndex, weekIndex) : current));
    }

    function endBoundaryDrag(event: PointerEvent) {
      if (event.pointerId === activeDrag.pointerId) {
        setDrag(null);
      }
    }

    window.addEventListener("pointermove", moveBoundary);
    window.addEventListener("pointerup", endBoundaryDrag);
    window.addEventListener("pointercancel", endBoundaryDrag);
    return () => {
      window.removeEventListener("pointermove", moveBoundary);
      window.removeEventListener("pointerup", endBoundaryDrag);
      window.removeEventListener("pointercancel", endBoundaryDrag);
    };
  }, [drag, setEditor, totalWeeks]);

  function beginBoundaryDrag(event: ReactPointerEvent<HTMLButtonElement>, boundaryIndex: number) {
    const track = event.currentTarget.closest(".mesocycle-timeline-track");
    if (!(track instanceof HTMLElement)) {
      return;
    }
    event.preventDefault();
    const rect = track.getBoundingClientRect();
    const weekIndex = weekIndexFromClientX(event.clientX, rect, totalWeeks);
    setDrag({ boundaryIndex, pointerId: event.pointerId, rect });
    setEditor((current) => (current ? applyBoundaryDrag(current, boundaryIndex, weekIndex) : current));
  }

  return (
    <div className="mesocycle-timeline-editor">
      <div className="mesocycle-timeline-scale" ref={scaleRef}>
        {weekStarts.map((weekStart, index) => {
          if (index % labelStep !== 0) {
            return null;
          }
          const position = index / totalWeeks;
          // Keep the outer labels inside the track instead of centring them on its edges.
          const anchor = position < 0.08 ? "start" : position > 0.85 ? "end" : null;
          return (
            <span
              key={weekStart}
              className={anchor ? `mesocycle-timeline-scale-${anchor}` : undefined}
              style={{ left: `${position * 100}%` }}
            >
              {formatShortDate(weekStart)}
            </span>
          );
        })}
      </div>
      <div className="mesocycle-timeline-track" style={{ "--week-count": totalWeeks } as CSSProperties}>
        {editor.mesocycles.map((mesocycle, index) => {
          const startWeek = boundaryPositions[index] ?? weeksBetween(editor.startDate, mesocycle.startDate);
          const endWeek = boundaryPositions[index + 1] ?? totalWeeks;
          return (
            <button
              key={`${mesocycle.id ?? "draft"}-${index}`}
              type="button"
              className={[
                "mesocycle-timeline-bar",
                `mesocycle-timeline-bar--${mesocycle.phase}`,
                index === 0 ? "first" : "",
                index === editor.mesocycles.length - 1 ? "last" : "",
                selectedIndex === index ? "selected" : ""
              ].filter(Boolean).join(" ")}
              style={{
                left: `${(startWeek / totalWeeks) * 100}%`,
                right: `${Math.max(0, ((totalWeeks - endWeek) / totalWeeks) * 100)}%`
              }}
              aria-label={`${mesocycle.name || phaseLabel(mesocycle.phase)} phase`}
              aria-pressed={selectedIndex === index}
              onClick={() => onSelectIndex(index)}
            >
              <strong>{mesocycle.name || phaseLabel(mesocycle.phase)}</strong>
              <span>{formatCompactWeekRange(mesocycle.startDate, mesocycle.endDate)}</span>
            </button>
          );
        })}
        {draggableBoundaries.map(({ boundaryWeek, boundaryIndex }) => (
          <button
            key={`boundary-${boundaryIndex}`}
            type="button"
            className={[
              "mesocycle-boundary-handle",
              drag?.boundaryIndex === boundaryIndex ? "dragging" : ""
            ].filter(Boolean).join(" ")}
            style={{ left: `${(boundaryWeek / totalWeeks) * 100}%` }}
            title="Drag to resize phases"
            aria-label="Drag to resize phase boundary"
            onPointerDown={(event) => beginBoundaryDrag(event, boundaryIndex)}
          />
        ))}
      </div>
    </div>
  );
}

function MesocycleInspector({
  editor,
  onSelectIndex,
  selectedIndex,
  setEditor
}: {
  editor: PlanEditorState;
  onSelectIndex: (index: number) => void;
  selectedIndex: number;
  setEditor: Dispatch<SetStateAction<PlanEditorState | null>>;
}) {
  const [preview, setPreview] = useState<ScaffoldPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const previewRequestId = useRef(0);
  const previewEndpoint =
    editor.mode === "edit" && editor.id
      ? `/api/plans/${editor.id}/preview`
      : "/api/plans/preview";
  const previewRequestBody = JSON.stringify(planPreviewPayload(editor));

  useEffect(() => {
    if (editor.mesocycles.length === 0) {
      return;
    }

    const controller = new AbortController();
    const requestId = ++previewRequestId.current;
    let cancelled = false;

    setPreview(null);
    setIsPreviewLoading(true);
    setPreviewError(null);
    void fetchJson<ScaffoldPreview>(previewEndpoint, {
      method: "POST",
      body: previewRequestBody,
      signal: controller.signal
    })
      .then((nextPreview) => {
        if (!cancelled && requestId === previewRequestId.current) {
          setPreview(nextPreview);
        }
      })
      .catch((previewRequestError) => {
        if (controller.signal.aborted || cancelled || requestId !== previewRequestId.current) {
          return;
        }
        setPreview(null);
        setPreviewError(
          previewRequestError instanceof Error
            ? previewRequestError.message
            : "Could not refresh the generated weeks."
        );
      })
      .finally(() => {
        if (!cancelled && requestId === previewRequestId.current) {
          setIsPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [editor.mesocycles.length, previewEndpoint, previewRequestBody]);

  const selected = editor.mesocycles[Math.min(selectedIndex, editor.mesocycles.length - 1)];
  const index = Math.max(0, Math.min(selectedIndex, editor.mesocycles.length - 1));
  if (!selected) {
    return null;
  }
  const selectedWeekCount = Math.max(1, weeksBetween(selected.startDate, addDays(selected.endDate, 1)));
  const longRunStartAuto = autoLongRun(selected.targetMileageStart);
  const longRunEndAuto = autoLongRun(selected.targetMileageEnd);
  const selectedPreviewWeeks = (preview?.weekSummaries ?? [])
    .map((week, globalIndex) => ({ globalIndex, week }))
    .filter(
      ({ week }) => selected.startDate <= week.weekStartDate && week.weekStartDate <= selected.endDate
    );

  return (
    <article className="mesocycle-inspector" aria-label="Selected phase settings">
      <header className="mesocycle-editor-card-header">
        <div>
          <span className={`mesocycle-inspector-heading plan-phase--${selected.phase}`}>
            <span className="plan-phase-dot" aria-hidden="true" />
            <strong>{selected.name || phaseLabel(selected.phase)}</strong>
          </span>
          <span className="mesocycle-inspector-dates">
            {formatCompactWeekRange(selected.startDate, selected.endDate)}
          </span>
        </div>
        <div className="mesocycle-editor-actions">
          <button
            type="button"
            className="icon-button"
            title="Move phase earlier"
            aria-label="Move phase earlier"
            disabled={index === 0}
            onClick={() => {
              moveMesocycle(setEditor, index, -1);
              onSelectIndex(index - 1);
            }}
          >
            <ArrowUp size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Move phase later"
            aria-label="Move phase later"
            disabled={index === editor.mesocycles.length - 1}
            onClick={() => {
              moveMesocycle(setEditor, index, 1);
              onSelectIndex(index + 1);
            }}
          >
            <ArrowDown size={16} />
          </button>
          <button
            type="button"
            className="icon-button icon-button--danger"
            title="Delete phase"
            aria-label="Delete phase"
            disabled={editor.mesocycles.length <= 1}
            onClick={() => {
              removeMesocycle(setEditor, index);
              onSelectIndex(Math.max(index - 1, 0));
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </header>
      <div className="mesocycle-editor-grid">
        <label>
          <span>Phase</span>
          <select
            value={selected.phase}
            onChange={(event) => {
              const nextPhase = event.target.value as MesocyclePhase;
              updateMesocycle(setEditor, index, {
                phase: nextPhase,
                name:
                  !selected.name || selected.name === phaseLabel(selected.phase)
                    ? phaseLabel(nextPhase)
                    : selected.name
              });
            }}
          >
            {phaseOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Length (weeks)</span>
          <input
            type="number"
            min={1}
            value={selectedWeekCount}
            onChange={(event) => {
              const weekCount = Number(event.target.value);
              if (Number.isFinite(weekCount) && weekCount >= 1) {
                resizeMesocycleLength(setEditor, index, Math.round(weekCount));
              }
            }}
          />
        </label>
        <div className="mesocycle-field-group">
          <span>Weekly mileage</span>
          <div className="mesocycle-mileage-inputs">
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              aria-label="Mileage at phase start"
              value={selected.targetMileageStart}
              onChange={(event) => updateMesocycle(setEditor, index, { targetMileageStart: event.target.value })}
            />
            <span aria-hidden="true">→</span>
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              aria-label="Mileage at phase end"
              value={selected.targetMileageEnd}
              onChange={(event) => updateMesocycle(setEditor, index, { targetMileageEnd: event.target.value })}
            />
            <span>mi</span>
          </div>
        </div>
        <label>
          <span>Down weeks</span>
          <select
            value={selected.downWeekCadence}
            onChange={(event) => updateMesocycle(setEditor, index, { downWeekCadence: event.target.value })}
          >
            {cadenceOptions(selected.downWeekCadence).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="mesocycle-advanced">
        <summary>
          <ChevronDown size={14} />
          Advanced
        </summary>
        <div className="mesocycle-editor-grid">
          <label>
            <span>Name</span>
            <input value={selected.name} onChange={(event) => updateMesocycle(setEditor, index, { name: event.target.value })} />
          </label>
          <label>
            <span>Long run start (mi)</span>
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              placeholder={longRunStartAuto !== null ? `Auto: ${longRunStartAuto}` : "Auto"}
              value={selected.longRunStart}
              onChange={(event) => updateMesocycle(setEditor, index, { longRunStart: event.target.value })}
            />
          </label>
          <label>
            <span>Long run end (mi)</span>
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              placeholder={longRunEndAuto !== null ? `Auto: ${longRunEndAuto}` : "Auto"}
              value={selected.longRunEnd}
              onChange={(event) => updateMesocycle(setEditor, index, { longRunEnd: event.target.value })}
            />
          </label>
          <label>
            <span>Down week reduction %</span>
            <input
              type="number"
              min={0}
              max={100}
              step="any"
              inputMode="decimal"
              value={selected.downWeekReductionPct}
              onChange={(event) => updateMesocycle(setEditor, index, { downWeekReductionPct: event.target.value })}
            />
          </label>
          <label className="plan-form-grid-span">
            <span>Notes</span>
            <textarea value={selected.notes} onChange={(event) => updateMesocycle(setEditor, index, { notes: event.target.value })} rows={2} />
          </label>
        </div>
      </details>
      <section
        className="mesocycle-week-preview"
        aria-label="Generated week preview"
        aria-busy={isPreviewLoading}
      >
        <header className="mesocycle-week-preview-header">
          <div>
            <strong>Generated weeks</strong>
            {selectedPreviewWeeks.length > 0 ? (
              <span>
                {selectedPreviewWeeks.length} {selectedPreviewWeeks.length === 1 ? "week" : "weeks"} in this phase
              </span>
            ) : null}
          </div>
        </header>
        {previewError ? (
          <p className="mesocycle-week-preview-message mesocycle-week-preview-message--error" role="status">
            Could not refresh the preview. {previewError}
          </p>
        ) : null}
        {selectedPreviewWeeks.length > 0 ? (
          <ol
            className="mesocycle-week-preview-list"
            start={(selectedPreviewWeeks[0]?.globalIndex ?? 0) + 1}
          >
            {selectedPreviewWeeks.map(({ globalIndex, week }) => (
              <li
                className={`mesocycle-week-preview-card ${week.isDownWeek ? "mesocycle-week-preview-card--down" : ""}`}
                data-week-start={week.weekStartDate}
                key={week.weekStartDate}
              >
                <div className="mesocycle-week-preview-card-heading">
                  <span>W{globalIndex + 1} · {formatShortDate(week.weekStartDate)}</span>
                  {week.isDownWeek ? <em className="plan-week-bar-flag">Down</em> : null}
                  {isEditedWeek(week) ? <em className="plan-week-bar-flag plan-week-bar-flag--edited">Edited</em> : null}
                </div>
                <dl className="mesocycle-week-preview-targets">
                  <div className={editedMileage(week) ? "mesocycle-week-preview-target--edited" : undefined}>
                    <dt>Mileage</dt>
                    <dd>{formatTargetMileage(week.targetMileage)}</dd>
                  </div>
                  {week.targetLongRunDistance !== null ? (
                    <div className={editedLongRun(week) ? "mesocycle-week-preview-target--edited" : undefined}>
                      <dt>Long run</dt>
                      <dd>{formatTargetMileage(week.targetLongRunDistance)}</dd>
                    </div>
                  ) : null}
                </dl>
              </li>
            ))}
          </ol>
        ) : isPreviewLoading ? (
          <p className="mesocycle-week-preview-message" role="status">Generating weekly targets…</p>
        ) : previewError ? null : (
          <p className="mesocycle-week-preview-message">No weeks in this phase.</p>
        )}
      </section>
    </article>
  );
}

type PlanWeekGroup = {
  mesocycleId: string | null;
  phase: MesocyclePhase | null;
  name: string | null;
  weeks: Array<{ week: PlanWeekSummary; index: number }>;
};

/**
 * The live plans a new plan overlaps. Saving it ends each one the Sunday before it starts, or
 * replaces it outright if it would not have begun yet (end_overlapping_plans on the server).
 */
function overlappedPlans(plans: TrainingPlanSummary[], editor: PlanEditorState) {
  if (editor.mode !== "create") {
    return [];
  }
  return plans
    .filter(
      (plan) =>
        plan.status !== "archived" && plan.startDate <= editor.endDate && plan.endDate >= editor.startDate
    )
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
    .map((plan) => ({ plan, replaced: plan.startDate >= editor.startDate }));
}

function describeOverlaps(overlaps: ReturnType<typeof overlappedPlans>, startDate: string) {
  const ended = overlaps
    .filter(({ replaced }) => !replaced)
    .map(({ plan }) => `Ends ${plan.name} on ${formatShortDate(addDays(startDate, -1))}`);
  const replacedNames = overlaps.filter(({ replaced }) => replaced).map(({ plan }) => plan.name);
  const replaced = replacedNames.length
    ? [`Replaces ${[replacedNames.slice(0, -1).join(", "), replacedNames.at(-1)].filter(Boolean).join(" and ")}`]
    : [];
  return [...ended, ...replaced].join(" · ");
}

// A target set on the week itself, which the plan keeps instead of its own.
function editedMileage(week: PlanWeekSummary) {
  return week.targetMileageSource === "manual" && week.targetMileage !== null;
}

function editedLongRun(week: PlanWeekSummary) {
  return week.targetLongRunSource === "manual" && week.targetLongRunDistance !== null;
}

function isEditedWeek(week: PlanWeekSummary) {
  return editedMileage(week) || editedLongRun(week);
}

function groupWeeksByMesocycle(weeks: PlanWeekSummary[]): PlanWeekGroup[] {
  const groups: PlanWeekGroup[] = [];
  weeks.forEach((week, index) => {
    const last = groups[groups.length - 1];
    if (last && last.mesocycleId === week.mesocycleId && last.phase === week.mesocyclePhase) {
      last.weeks.push({ week, index });
    } else {
      groups.push({
        mesocycleId: week.mesocycleId,
        phase: week.mesocyclePhase,
        name: week.mesocycleName,
        weeks: [{ week, index }]
      });
    }
  });
  return groups;
}

function peakWeekMileage(weeks: PlanWeekSummary[]) {
  return Math.max(0, ...weeks.map((week) => week.targetMileage ?? 0));
}

function formatTargetMileage(value: number | null) {
  return value === null ? "--" : `${formatNumber(value)} mi`;
}

function currentWeekMarker(weeks: PlanWeekSummary[]): { index: number; label: string } | null {
  const today = toDateInputValue(new Date());
  const currentIndex = weeks.findIndex((week) => week.weekStartDate <= today && today <= week.weekEndDate);
  if (currentIndex >= 0) {
    return { index: currentIndex, label: "Now" };
  }
  if (weeks.length > 0 && today < weeks[0].weekStartDate) {
    return { index: 0, label: "Next" };
  }
  return null;
}

function PlanShape({
  endDate,
  onSelectWeek,
  startDate,
  weeks
}: {
  endDate: string;
  onSelectWeek: (weekStartDate: string) => void;
  startDate: string;
  weeks: PlanWeekSummary[];
}) {
  const maxMileage = peakWeekMileage(weeks);
  if (weeks.length < 2 || maxMileage <= 0) {
    return null;
  }
  const marker = currentWeekMarker(weeks);
  return (
    <div className="plan-shape">
      <div className="plan-shape-peak">
        <span>Peak {formatNumber(maxMileage)} mi/wk</span>
      </div>
      <div className="plan-shape-bars">
        {weeks.map((week, index) => {
          const target = week.targetMileage ?? 0;
          const detail = target ? `${formatNumber(target)} mi target` : "no target";
          const label = `Week ${index + 1}, ${formatShortDate(week.weekStartDate)}: ${detail}${week.isDownWeek ? ", down week" : ""}`;
          return (
            <button
              key={week.weekStartDate}
              type="button"
              className={`plan-shape-bar plan-phase--${week.mesocyclePhase ?? "base"} ${week.isDownWeek ? "plan-shape-bar--down" : ""}`}
              style={{ height: `${Math.max((target / maxMileage) * 100, 4)}%` }}
              title={label}
              aria-label={label}
              onClick={() => onSelectWeek(week.weekStartDate)}
            />
          );
        })}
        {marker ? (
          <div
            className="plan-shape-now"
            style={{ left: `${((marker.index + 0.5) / weeks.length) * 100}%` }}
            aria-hidden="true"
          >
            <span>{marker.label}</span>
          </div>
        ) : null}
      </div>
      <div className="plan-shape-phases" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
        {groupWeeksByMesocycle(weeks).map((group, groupIndex) => (
          <span
            key={`${group.mesocycleId ?? "none"}-${groupIndex}`}
            className={`plan-phase--${group.phase ?? "base"}`}
            style={{ gridColumn: `span ${group.weeks.length}` }}
            title={group.name ?? (group.phase ? phaseLabel(group.phase) : "")}
          >
            {group.name ?? (group.phase ? phaseLabel(group.phase) : "")}
          </span>
        ))}
      </div>
      <div className="plan-shape-axis">
        <span>{formatShortDate(startDate)}</span>
        <span>{formatShortDate(endDate)}</span>
      </div>
    </div>
  );
}

function ordinalWeek(cadence: number) {
  return cadence === 2 ? "2nd" : cadence === 3 ? "3rd" : `${cadence}th`;
}

function buildDefaultPlanEditor(goalRace: GoalRace | null): PlanEditorState {
  const defaultStartDate = normalizeToMonday(addDays(toDateInputValue(new Date()), 7));
  const startDate =
    goalRace && goalRace.raceDate < defaultStartDate
      ? normalizeToMonday(goalRace.raceDate)
      : defaultStartDate;
  const raceEndDate = goalRace?.raceDate ?? null;
  const fallbackEndDate = normalizeToSunday(addDays(startDate, 7 * 11));
  const endDate = raceEndDate ?? fallbackEndDate;
  return {
    id: undefined,
    mode: "create",
    name: goalRace ? `${goalRace.name} plan` : "New training plan",
    description: "",
    startDate,
    endDate,
    goalRaceId: goalRace?.id ?? "",
    newRace: null,
    notes: "",
    mesocycles: generateMesocycles(startDate, endDate, goalRace),
    recurringGoals: []
  };
}

function hasRace(editor: PlanEditorState) {
  return Boolean(editor.goalRaceId || editor.newRace);
}

function changeEditorRace(
  editor: PlanEditorState,
  goalRace: { id?: string; raceDate: string } | null
): PlanEditorState {
  const goalRaceId = goalRace?.id ?? "";
  const endDate = goalRace?.raceDate ?? normalizeToSunday(editor.endDate);
  const startDate = endDate < editor.startDate ? normalizeToMonday(endDate) : editor.startDate;
  return resizePlanToDateRange(
    { ...editor, goalRaceId, startDate, endDate },
    startDate,
    endDate
  );
}

function planToEditor(plan: TrainingPlan): PlanEditorState {
  return {
    id: plan.id,
    mode: "edit",
    name: plan.name,
    description: plan.description,
    startDate: plan.startDate,
    endDate: plan.endDate,
    goalRaceId: plan.goalRaceId ?? "",
    newRace: null,
    notes: plan.notes,
    mesocycles: plan.mesocycles.map((mesocycle) => ({
      id: mesocycle.id,
      orderIndex: mesocycle.orderIndex,
      name: mesocycle.name,
      phase: mesocycle.phase,
      startDate: mesocycle.startDate,
      endDate: mesocycle.endDate,
      targetMileageStart: toInputNumber(mesocycle.targetMileageStart),
      targetMileageEnd: toInputNumber(mesocycle.targetMileageEnd),
      longRunStart:
        mesocycle.longRunStart === autoLongRun(mesocycle.targetMileageStart)
          ? ""
          : toInputNumber(mesocycle.longRunStart),
      longRunEnd:
        mesocycle.longRunEnd === autoLongRun(mesocycle.targetMileageEnd)
          ? ""
          : toInputNumber(mesocycle.longRunEnd),
      downWeekCadence: toInputNumber(mesocycle.downWeekCadence),
      downWeekReductionPct: toInputNumber(mesocycle.downWeekReductionPct) || "20",
      notes: mesocycle.notes
    })),
    recurringGoals: plan.recurringGoals.map(goalToDraft)
  };
}

function generateMesocycles(startDate: string, endDate: string, goalRace: GoalRace | null): MesocycleDraft[] {
  const weeks = enumerateWeeks(startDate, endDate);
  const totalWeeks = weeks.length;

  // Allocate from the race backward so the recipe can never claim more weeks
  // than the date range contains; base absorbs whatever remains.
  let remaining = totalWeeks;
  const take = (count: number) => {
    const taken = Math.min(Math.max(count, 0), remaining);
    remaining -= taken;
    return taken;
  };

  let recipe: Array<{ phase: MesocyclePhase; count: number }>;
  if (goalRace) {
    const taperWeeks = take(totalWeeks >= 10 ? 2 : totalWeeks >= 6 ? 1 : 0);
    const specificWeeks = take(totalWeeks >= 8 ? 3 : totalWeeks >= 5 ? 2 : 1);
    const buildWeeks = take(totalWeeks >= 6 ? 2 : 0);
    const baseWeeks = take(remaining);
    recipe = [
      { phase: "base" as const, count: baseWeeks },
      { phase: "build" as const, count: buildWeeks },
      { phase: "specific" as const, count: specificWeeks },
      { phase: "taper" as const, count: taperWeeks }
    ];
  } else {
    const maintenanceWeeks = take(totalWeeks >= 3 ? 1 : 0);
    const buildWeeks = take(Math.floor(totalWeeks / 3));
    const baseWeeks = take(remaining);
    recipe = [
      { phase: "base" as const, count: baseWeeks },
      { phase: "build" as const, count: buildWeeks },
      { phase: "maintenance" as const, count: maintenanceWeeks }
    ];
  }
  recipe = recipe.filter((item) => item.count > 0);

  const baseline = suggestedBaseline(goalRace);
  const peak = suggestedPeak(goalRace);
  let cursorIndex = 0;
  return recipe.map((item, orderIndex) => {
    const firstWeek = weeks[cursorIndex];
    const lastWeek = weeks[cursorIndex + item.count - 1];
    cursorIndex += item.count;
    const startMileage = mileageRangeForPhase(item.phase, baseline, peak)[0];
    const endMileage = mileageRangeForPhase(item.phase, baseline, peak)[1];
    return {
      orderIndex,
      name: phaseLabel(item.phase),
      phase: item.phase,
      startDate: firstWeek,
      endDate: orderIndex === recipe.length - 1 ? endDate : addDays(lastWeek, 6),
      targetMileageStart: toInputNumber(startMileage),
      targetMileageEnd: toInputNumber(endMileage),
      longRunStart: "",
      longRunEnd: "",
      downWeekCadence: item.phase === "taper" ? "" : "4",
      downWeekReductionPct: "20",
      notes: ""
    };
  });
}

function planPayload(
  editor: PlanEditorState,
  metricsByKey: Map<WeekGoalMetric, GoalMetricDefinition>
) {
  return {
    name: editor.name,
    description: editor.description,
    goalRaceId: editor.newRace ? null : editor.goalRaceId || null,
    goalRace: editor.newRace,
    startDate: editor.startDate,
    endDate: editor.endDate,
    status: "active",
    notes: editor.notes,
    mesocycles: normalizeMesocycleOrder(editor.mesocycles).map((mesocycle) => ({
      id: mesocycle.id,
      orderIndex: mesocycle.orderIndex,
      name: mesocycle.name,
      phase: mesocycle.phase,
      startDate: mesocycle.startDate,
      endDate: mesocycle.endDate,
      targetMileageStart: optionalNumber(mesocycle.targetMileageStart),
      targetMileageEnd: optionalNumber(mesocycle.targetMileageEnd),
      longRunStart: optionalNumber(mesocycle.longRunStart) ?? autoLongRun(mesocycle.targetMileageStart),
      longRunEnd: optionalNumber(mesocycle.longRunEnd) ?? autoLongRun(mesocycle.targetMileageEnd),
      downWeekCadence: optionalNumber(mesocycle.downWeekCadence),
      downWeekReductionPct: optionalNumber(mesocycle.downWeekReductionPct) ?? 20,
      notes: mesocycle.notes
    })),
    recurringGoals: editor.recurringGoals.map((goal) => goalDraftPayload(goal, metricsByKey))
  };
}

function planPreviewPayload(editor: PlanEditorState) {
  // The preview only cares about the week scaffold, so recurring goals are
  // stripped before the payload is built.
  const payload = planPayload({ ...editor, recurringGoals: [] }, new Map());
  return {
    ...payload,
    // Only the race day shapes the preview, so an unnamed new race still previews.
    goalRace: payload.goalRace ? { ...payload.goalRace, name: payload.goalRace.name || "Race" } : null,
    name: "Training plan preview",
    description: "",
    notes: "",
    mesocycles: payload.mesocycles.map((mesocycle) => ({
      orderIndex: mesocycle.orderIndex,
      name: "",
      phase: mesocycle.phase,
      startDate: mesocycle.startDate,
      endDate: mesocycle.endDate,
      targetMileageStart: mesocycle.targetMileageStart,
      targetMileageEnd: mesocycle.targetMileageEnd,
      longRunStart: mesocycle.longRunStart,
      longRunEnd: mesocycle.longRunEnd,
      downWeekCadence: mesocycle.downWeekCadence,
      downWeekReductionPct: mesocycle.downWeekReductionPct,
      notes: ""
    })),
    recurringGoals: []
  };
}

function mesocycleBoundaryPositions(editor: PlanEditorState) {
  return [
    0,
    ...editor.mesocycles.map((mesocycle) => weeksBetween(editor.startDate, addDays(mesocycle.endDate, 1)))
  ];
}

function applyBoundaryDrag(
  editor: PlanEditorState,
  boundaryIndex: number,
  requestedWeekIndex: number
) {
  const boundaries = mesocycleBoundaryPositions(editor);
  if (boundaryIndex === editor.mesocycles.length) {
    return resizePlanEndToWeekCount(editor, requestedWeekIndex);
  }

  const minWeek = boundaryIndex === 0 ? Math.min(0, requestedWeekIndex) : boundaries[boundaryIndex - 1] + 1;
  const maxWeek = boundaries[boundaryIndex + 1] - 1;
  const weekIndex = Math.round(clamp(requestedWeekIndex, minWeek, maxWeek));
  const nextMesocycles = [...editor.mesocycles];

  if (boundaryIndex === 0) {
    const nextStartDate = addDays(editor.startDate, weekIndex * 7);
    nextMesocycles[0] = {
      ...nextMesocycles[0],
      startDate: nextStartDate
    };
    return {
      ...editor,
      startDate: nextStartDate,
      mesocycles: normalizeMesocycleOrder(nextMesocycles)
    };
  }

  const leftIndex = boundaryIndex - 1;
  const rightIndex = boundaryIndex;
  nextMesocycles[leftIndex] = {
    ...nextMesocycles[leftIndex],
    endDate: addDays(editor.startDate, weekIndex * 7 - 1)
  };
  nextMesocycles[rightIndex] = {
    ...nextMesocycles[rightIndex],
    startDate: addDays(editor.startDate, weekIndex * 7)
  };
  return {
    ...editor,
    mesocycles: normalizeMesocycleOrder(nextMesocycles)
  };
}

function resizeMesocycleLength(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  index: number,
  weekCount: number
) {
  setPlanEditor((current) => {
    if (!current || !current.mesocycles[index]) {
      return current;
    }
    const nextWeekCount = Math.max(1, weekCount);
    if (index === current.mesocycles.length - 1) {
      if (hasRace(current)) {
        if (current.mesocycles.length === 1) {
          const startDate = addDays(normalizeToMonday(current.endDate), -(nextWeekCount - 1) * 7);
          return {
            ...current,
            startDate,
            mesocycles: [{ ...current.mesocycles[0], startDate, endDate: current.endDate }]
          };
        }
        const totalWeeks = weeksBetween(current.startDate, addDays(current.endDate, 1));
        return applyBoundaryDrag(current, index, totalWeeks - nextWeekCount);
      }
      const mesocycle = current.mesocycles[index];
      const endDate = addDays(mesocycle.startDate, nextWeekCount * 7 - 1);
      const nextMesocycles = [...current.mesocycles];
      nextMesocycles[index] = { ...mesocycle, endDate };
      return {
        ...current,
        endDate,
        mesocycles: normalizeMesocycleOrder(nextMesocycles)
      };
    }
    const boundaries = mesocycleBoundaryPositions(current);
    return applyBoundaryDrag(current, index + 1, boundaries[index] + nextWeekCount);
  });
}

function autoLongRun(mileage: string | number | null | undefined) {
  const value = optionalNumber(mileage);
  return value === null ? null : Math.max(Math.round(value * 0.28), 6);
}

function cadenceOptions(currentValue: string) {
  const options = [
    { value: "", label: "Off" },
    { value: "3", label: "Every 3rd week" },
    { value: "4", label: "Every 4th week" }
  ];
  if (currentValue && !options.some((option) => option.value === currentValue)) {
    options.push({ value: currentValue, label: `Every ${ordinalWeek(Number(currentValue))} week` });
  }
  return options;
}

function updatePlanEndDate(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  rawEndDate: string
) {
  const endDate = normalizeToSunday(rawEndDate);
  setPlanEditor((current) => {
    if (!current) {
      return current;
    }
    if (hasRace(current)) {
      return current;
    }
    if (current.mesocycles.length === 0) {
      return { ...current, endDate };
    }
    return resizePlanEndToWeekCount(current, weeksBetween(current.startDate, addDays(endDate, 1)));
  });
}

function updatePlanStartDate(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  rawStartDate: string
) {
  const requestedStartDate = normalizeToMonday(rawStartDate);
  setPlanEditor((current) => {
    if (!current) {
      return current;
    }
    const startDate =
      hasRace(current) && requestedStartDate > current.endDate
        ? normalizeToMonday(current.endDate)
        : requestedStartDate;
    if (hasRace(current)) {
      return resizePlanToDateRange(current, startDate, current.endDate);
    }
    if (current.mesocycles.length === 0) {
      const requestedWeekCount = weeksBetween(startDate, addDays(current.endDate, 1));
      const weekCount = Math.max(1, Math.round(requestedWeekCount));
      return { ...current, startDate, endDate: addDays(startDate, weekCount * 7 - 1) };
    }
    return resizePlanStartToWeekCount(current, startDate, weeksBetween(startDate, addDays(current.endDate, 1)));
  });
}

function resizePlanEndToWeekCount(editor: PlanEditorState, requestedWeekCount: number) {
  const roundedRequestedWeekCount = Math.round(requestedWeekCount);
  if (!Number.isFinite(roundedRequestedWeekCount)) {
    return editor;
  }

  if (editor.mesocycles.length === 0) {
    const weekCount = Math.max(1, roundedRequestedWeekCount);
    return {
      ...editor,
      endDate: addDays(editor.startDate, weekCount * 7 - 1)
    };
  }

  const weekCounts = rebalanceMesocycleWeekCounts(
    editor,
    roundedRequestedWeekCount,
    editor.mesocycles.length - 1,
    [...editor.mesocycles.keys()].reverse()
  );

  return reflowMesocycles(editor, editor.startDate, weekCounts);
}

function resizePlanToDateRange(
  editor: PlanEditorState,
  startDate: string,
  endDate: string
): PlanEditorState {
  const targetWeekCount = Math.max(1, weeksBetween(startDate, addDays(endDate, 1)));
  let mesocycles = editor.mesocycles;
  if (mesocycles.length > targetWeekCount) {
    mesocycles =
      targetWeekCount === 1
        ? [mesocycles[mesocycles.length - 1]]
        : [
            mesocycles[0],
            ...mesocycles.slice(-(targetWeekCount - 1))
          ];
  }
  const resizedEditor = {
    ...editor,
    startDate,
    endDate,
    mesocycles: normalizeMesocycleOrder(mesocycles)
  };
  if (resizedEditor.mesocycles.length === 0) {
    return resizedEditor;
  }
  const weekCounts = rebalanceMesocycleWeekCounts(
    resizedEditor,
    targetWeekCount,
    resizedEditor.mesocycles.length - 1,
    [...resizedEditor.mesocycles.keys()].reverse()
  );
  return reflowMesocycles(resizedEditor, startDate, weekCounts, endDate);
}

function resizePlanStartToWeekCount(
  editor: PlanEditorState,
  startDate: string,
  requestedWeekCount: number
) {
  const roundedRequestedWeekCount = Math.round(requestedWeekCount);
  if (!Number.isFinite(roundedRequestedWeekCount)) {
    return editor;
  }

  const weekCounts = rebalanceMesocycleWeekCounts(
    editor,
    roundedRequestedWeekCount,
    0,
    [...editor.mesocycles.keys()]
  );

  return reflowMesocycles(editor, startDate, weekCounts);
}

function rebalanceMesocycleWeekCounts(
  editor: PlanEditorState,
  requestedWeekCount: number,
  growthIndex: number,
  shrinkOrder: number[]
) {
  const weekCounts = editor.mesocycles.map((mesocycle) =>
    Math.max(1, weeksBetween(mesocycle.startDate, addDays(mesocycle.endDate, 1)))
  );
  const currentWeekCount = weekCounts.reduce((sum, weekCount) => sum + weekCount, 0);
  const targetWeekCount = Math.max(weekCounts.length, requestedWeekCount);
  let weeksToRemove = Math.max(0, currentWeekCount - targetWeekCount);

  for (const index of shrinkOrder) {
    if (weeksToRemove <= 0) {
      break;
    }
    const removableWeeks = Math.min(weekCounts[index] - 1, weeksToRemove);
    weekCounts[index] -= removableWeeks;
    weeksToRemove -= removableWeeks;
  }

  if (targetWeekCount > currentWeekCount) {
    weekCounts[growthIndex] += targetWeekCount - currentWeekCount;
  }

  return weekCounts;
}

function reflowMesocycles(
  editor: PlanEditorState,
  startDate: string,
  weekCounts: number[],
  fixedEndDate: string | null = hasRace(editor) ? editor.endDate : null
) {
  let cursor = startDate;
  const nextMesocycles = editor.mesocycles.map((mesocycle, index) => {
    const nextStartDate = cursor;
    const nextEndDate =
      fixedEndDate && index === editor.mesocycles.length - 1
        ? fixedEndDate
        : addDays(nextStartDate, weekCounts[index] * 7 - 1);
    cursor = addDays(nextEndDate, 1);
    return {
      ...mesocycle,
      startDate: nextStartDate,
      endDate: nextEndDate
    };
  });

  return {
    ...editor,
    startDate,
    endDate: fixedEndDate ?? nextMesocycles.at(-1)?.endDate ?? editor.endDate,
    mesocycles: normalizeMesocycleOrder(nextMesocycles)
  };
}

function updateMesocycle(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  index: number,
  updates: Partial<MesocycleDraft>
) {
  setPlanEditor((current) => {
    if (!current) {
      return current;
    }
    return {
      ...current,
      mesocycles: normalizeMesocycleOrder(
        current.mesocycles.map((mesocycle, mesocycleIndex) =>
          mesocycleIndex === index ? { ...mesocycle, ...updates } : mesocycle
        )
      )
    };
  });
}

function addMesocycle(setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>) {
  setPlanEditor((current) => {
    if (!current) {
      return current;
    }
    if (hasRace(current)) {
      const reversedSplitIndex = [...current.mesocycles].reverse().findIndex(
        (mesocycle) => weeksBetween(mesocycle.startDate, addDays(mesocycle.endDate, 1)) > 1
      );
      const splitIndex =
        reversedSplitIndex < 0 ? -1 : current.mesocycles.length - reversedSplitIndex - 1;
      if (splitIndex < 0) {
        return current;
      }
      const splitMesocycle = current.mesocycles[splitIndex];
      const splitWeekCount = weeksBetween(
        splitMesocycle.startDate,
        addDays(splitMesocycle.endDate, 1)
      );
      const nextStart = addDays(splitMesocycle.startDate, (splitWeekCount - 1) * 7);
      const previousMileage = optionalNumber(splitMesocycle.targetMileageEnd) ?? 30;
      const nextPhase: MesocycleDraft = {
        orderIndex: splitIndex + 1,
        name: "Maintenance",
        phase: "maintenance",
        startDate: nextStart,
        endDate: splitMesocycle.endDate,
        targetMileageStart: toInputNumber(previousMileage),
        targetMileageEnd: toInputNumber(previousMileage),
        longRunStart: "",
        longRunEnd: "",
        downWeekCadence: "",
        downWeekReductionPct: "20",
        notes: ""
      };
      const nextMesocycles = [...current.mesocycles];
      nextMesocycles[splitIndex] = {
        ...splitMesocycle,
        endDate: addDays(nextStart, -1)
      };
      nextMesocycles.splice(splitIndex + 1, 0, nextPhase);
      return {
        ...current,
        mesocycles: normalizeMesocycleOrder(nextMesocycles)
      };
    }
    const last = current.mesocycles.at(-1);
    const nextStart = last ? normalizeToMonday(addDays(last.endDate, 1)) : normalizeToMonday(current.startDate);
    const nextEnd = addDays(nextStart, 6);
    const previousMileage = optionalNumber(last?.targetMileageEnd) ?? 30;
    const nextPhase: MesocycleDraft = {
      orderIndex: current.mesocycles.length,
      name: "Maintenance",
      phase: "maintenance",
      startDate: nextStart,
      endDate: nextEnd,
      targetMileageStart: toInputNumber(previousMileage),
      targetMileageEnd: toInputNumber(previousMileage),
      longRunStart: "",
      longRunEnd: "",
      downWeekCadence: "",
      downWeekReductionPct: "20",
      notes: ""
    };
    return {
      ...current,
      endDate: nextEnd > current.endDate ? nextEnd : current.endDate,
      mesocycles: normalizeMesocycleOrder([...current.mesocycles, nextPhase])
    };
  });
}

function canAddMesocycle(editor: PlanEditorState) {
  return (
    !hasRace(editor) ||
    editor.mesocycles.some(
      (mesocycle) => weeksBetween(mesocycle.startDate, addDays(mesocycle.endDate, 1)) > 1
    )
  );
}

function removeMesocycle(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  index: number
) {
  setPlanEditor((current) => {
    if (!current || current.mesocycles.length <= 1) {
      return current;
    }
    const removed = current.mesocycles[index];
    const nextMesocycles = current.mesocycles.filter((_, mesocycleIndex) => mesocycleIndex !== index);
    if (nextMesocycles[index]) {
      nextMesocycles[index] = {
        ...nextMesocycles[index],
        startDate: removed.startDate
      };
    } else if (nextMesocycles.length) {
      nextMesocycles[nextMesocycles.length - 1] = {
        ...nextMesocycles[nextMesocycles.length - 1],
        endDate: removed.endDate
      };
    }
    return {
      ...current,
      mesocycles: normalizeMesocycleOrder(nextMesocycles)
    };
  });
}

function moveMesocycle(
  setPlanEditor: Dispatch<SetStateAction<PlanEditorState | null>>,
  index: number,
  direction: -1 | 1
) {
  setPlanEditor((current) => {
    if (!current) {
      return current;
    }
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= current.mesocycles.length) {
      return current;
    }
    const nextMesocycles = [...current.mesocycles];
    const sourceContent = mesocycleContent(nextMesocycles[index]);
    const targetContent = mesocycleContent(nextMesocycles[targetIndex]);
    nextMesocycles[index] = { ...nextMesocycles[index], ...targetContent };
    nextMesocycles[targetIndex] = { ...nextMesocycles[targetIndex], ...sourceContent };
    return {
      ...current,
      mesocycles: normalizeMesocycleOrder(nextMesocycles)
    };
  });
}

function mesocycleContent(mesocycle: MesocycleDraft) {
  return {
    name: mesocycle.name,
    phase: mesocycle.phase,
    targetMileageStart: mesocycle.targetMileageStart,
    targetMileageEnd: mesocycle.targetMileageEnd,
    longRunStart: mesocycle.longRunStart,
    longRunEnd: mesocycle.longRunEnd,
    downWeekCadence: mesocycle.downWeekCadence,
    downWeekReductionPct: mesocycle.downWeekReductionPct,
    notes: mesocycle.notes
  };
}

function normalizeMesocycleOrder(mesocycles: MesocycleDraft[]) {
  return mesocycles.map((mesocycle, index) => ({
    ...mesocycle,
    orderIndex: index
  }));
}

function enumerateWeeks(startDate: string, endDate: string) {
  const starts: string[] = [];
  for (let cursor = startDate; cursor <= endDate; cursor = addDays(cursor, 7)) {
    starts.push(cursor);
  }
  return starts;
}

function weeksBetween(startDate: string, endDate: string) {
  return Math.ceil(daysBetween(startDate, endDate) / 7);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

// Every week, or every 2nd, 4th… so date labels (about 45px wide, the outer ones flush with an edge) never touch.
function scaleLabelStep(width: number, totalWeeks: number) {
  const weekWidth = width / Math.max(totalWeeks, 1);
  let step = 1;
  while (weekWidth * step < 72 && step < totalWeeks) {
    step *= 2;
  }
  return step;
}

function weekIndexFromClientX(clientX: number, rect: DOMRect, totalWeeks: number) {
  const ratio = (clientX - rect.left) / rect.width;
  return Math.round(clamp(ratio, 0, 1) * totalWeeks);
}

function normalizeToMonday(value: string) {
  return startOfWeek(parseDate(value));
}

function normalizeToSunday(value: string) {
  return addDays(normalizeToMonday(value), 6);
}

function suggestedBaseline(goalRace: GoalRace | null) {
  if (!goalRace) {
    return 28;
  }
  if (goalRace.distance === "marathon") {
    return 38;
  }
  if (goalRace.distance === "half_marathon") {
    return 30;
  }
  return 24;
}

function suggestedPeak(goalRace: GoalRace | null) {
  if (!goalRace) {
    return 34;
  }
  if (goalRace.distance === "marathon") {
    return 52;
  }
  if (goalRace.distance === "half_marathon") {
    return 40;
  }
  return 32;
}

function mileageRangeForPhase(phase: MesocyclePhase, baseline: number, peak: number): [number, number] {
  if (phase === "base") {
    return [baseline, baseline + 4];
  }
  if (phase === "build") {
    return [baseline + 4, peak - 2];
  }
  if (phase === "specific") {
    return [peak - 2, peak];
  }
  if (phase === "taper") {
    return [Math.round(peak * 0.82), Math.round(peak * 0.65)];
  }
  if (phase === "race") {
    return [Math.round(peak * 0.6), Math.round(peak * 0.45)];
  }
  if (phase === "recovery") {
    return [Math.round(baseline * 0.65), Math.round(baseline * 0.55)];
  }
  return [baseline, baseline];
}

function phaseLabel(phase: MesocyclePhase) {
  return phaseOptions.find((option) => option.value === phase)?.label ?? phase;
}

function optionalNumber(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toInputNumber(value: number | null | undefined) {
  return value === null || value === undefined ? "" : String(value);
}

function serializePlanEditor(editor: PlanEditorState) {
  return JSON.stringify(editor);
}
