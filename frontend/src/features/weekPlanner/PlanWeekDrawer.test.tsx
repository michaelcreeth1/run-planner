import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, startOfWeek, todayDateString } from "../../lib/dates";
import { server } from "../../test/server";
import type { PlanWeekDraft, TrainingWeek, WorkoutTemplate } from "../../types/domain";
import type { ApiErrorPresentation } from "../../lib/api";
import type { RuleEvaluation } from "../goals/ruleEvaluation";
import { PlanWeekDrawer } from "./PlanWeekDrawer";
import { planWeekDraftToPayload } from "./planWeekDrafts";

function PlannerHarness({
  error = null,
  initialDraft = mismatchedDraft(),
  onEditRule,
  onSave,
  startsDirty = false,
  weekStack = {}
}: {
  error?: ApiErrorPresentation | null;
  initialDraft?: PlanWeekDraft;
  onEditRule?: (evaluation: RuleEvaluation, hasUnsavedChanges: boolean) => void;
  onSave: (draft: PlanWeekDraft) => void;
  startsDirty?: boolean;
  weekStack?: Record<string, TrainingWeek>;
}) {
  const [draft, setDraft] = useState<PlanWeekDraft | null>(() => initialDraft);

  return draft ? (
    <PlanWeekDrawer
      draft={draft}
      error={error}
      isSaving={false}
      onClose={vi.fn()}
      onCompleteReview={vi.fn()}
      onEditRule={onEditRule}
      onSave={onSave}
      setDraft={setDraft}
      startsDirty={startsDirty}
      weekStack={weekStack}
    />
  ) : null;
}

describe("PlanWeekDrawer", () => {
  beforeEach(() => {
    server.use(
      http.get(new URL("/api/workout-templates", window.location.origin).toString(), () => HttpResponse.json([])),
      http.get(new URL("/api/training-pace-estimate", window.location.origin).toString(), () => HttpResponse.json({ easyPaceSecondsPerMile: 600, source: "default", sampleSize: 0 }))
    );
  });
  it("matches a current-week target while preserving completed work in the save payload", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const today = todayDateString();
    const weekStartDate = startOfWeek(new Date());
    const base = mismatchedDraft();
    const draft: PlanWeekDraft = {
      ...base, weekStartDate, weekEndDate: addDays(weekStartDate, 6),
      weekState: "current", hasExistingPlan: true,
      workouts: [
        { ...base.workouts[0], id: "completed", draftId: "completed", title: "Completed run", plannedDate: today },
        { ...base.workouts[0], id: "remaining", draftId: "remaining", title: "Remaining run", plannedDate: today }
      ],
      goals: [{ ...base.goals[0], targetValue: "12", minAcceptable: "12", maxAcceptable: "12" }]
    };
    const week: TrainingWeek = {
      ...priorTrainingWeek(weekStartDate, 10), id: draft.weekId, weekState: "current", actualMileage: 5,
      targetMileage: 12,
      workouts: draft.workouts.map((workout) => ({
        ...priorTrainingWeek().workouts[0], id: workout.id!, title: workout.title,
        plannedDate: today, plannedDistance: 5
      })),
      performedSessions: [{
        id: "session", athleteAccountId: "athlete-1", occurredAt: `${today}T07:00:00`, sport: "run",
        recordings: [{ stravaActivityId: "recording", contributesToTotals: true }],
        plannedWorkoutId: "completed", prescriptionRevisionId: null, association: "associated",
        matchProvenance: "automatic", outcome: "as_planned", intensityCategory: "easy",
        evidence: "activity_summary", assessmentNote: "", evidenceChanged: false, version: 1,
        totalDistanceMeters: 8046.72, totalDurationSeconds: 2700,
        manualDistanceMeters: null, manualDurationSeconds: null
      }]
    };
    render(<PlannerHarness initialDraft={draft} onSave={onSave} weekStack={{ [weekStartDate]: week }} />);
    await user.click(screen.getByRole("button", { name: "Match target" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const saved = onSave.mock.calls[0][0] as PlanWeekDraft;
    expect(saved.workouts.find((workout) => workout.id === "completed")?.plannedDistance).toBe("5");
    expect(saved.workouts.find((workout) => workout.id === "remaining")?.plannedDistance).toBe("7");
    expect(planWeekDraftToPayload(saved, week).workouts.map((workout) => workout.plannedDistance)).toEqual([5, 7]);
  });
  it("matches its title to unplanned and already-planned current weeks", () => {
    const draft = { ...mismatchedDraft(), weekState: "current" as const, hasExistingPlan: false };
    const props = {
      isSaving: false,
      onClose: vi.fn(),
      onCompleteReview: vi.fn(),
      onSave: vi.fn(),
      setDraft: vi.fn(),
      weekStack: {}
    };
    const { rerender } = render(<PlanWeekDrawer {...props} draft={draft} />);

    expect(screen.getByRole("heading", { name: "Plan week" })).toBeVisible();

    rerender(<PlanWeekDrawer {...props} draft={{ ...draft, hasExistingPlan: true }} />);

    expect(screen.getByRole("heading", { name: "Adjust week" })).toBeVisible();
  });

  it("does not hide a workout completed only by legacy status", () => {
    const weekStartDate = startOfWeek(new Date());
    const workoutId = "status-only-workout";
    const draft = {
      ...mismatchedDraft(),
      weekStartDate,
      weekEndDate: addDays(weekStartDate, 6),
      weekState: "current" as const,
      hasExistingPlan: true,
      workouts: [{
        ...mismatchedDraft().workouts[0],
        id: workoutId,
        plannedDate: todayDateString(),
        title: "Status-only run",
        status: "completed_as_planned" as const
      }]
    };
    const sourceWeek = priorTrainingWeek(weekStartDate, 5, "Status-only run");
    sourceWeek.weekState = "current";
    sourceWeek.workouts[0] = {
      ...sourceWeek.workouts[0],
      id: workoutId,
      plannedDate: todayDateString(),
      status: "completed_as_planned"
    };
    sourceWeek.performedSessions = [];

    render(
      <PlannerHarness
        initialDraft={draft}
        onSave={vi.fn()}
        weekStack={{ [weekStartDate]: sourceWeek }}
      />
    );

    expect(screen.getByDisplayValue("Status-only run")).toBeVisible();
  });

  it("allows a plan to be saved when its schedule does not meet its goals", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<PlannerHarness onSave={onSave} />);

    expect(screen.getByRole("heading", { name: "Week plan" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Plan check" })).toBeVisible();
    expect(screen.getByText("1 adjustment")).toBeInTheDocument();
    expect(screen.getByText("5 planned, target range 10-12")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Goals" })).not.toBeInTheDocument();
    expect(screen.queryByText("Week-specific targets")).not.toBeInTheDocument();
    expect(screen.queryByText(/goals are advisory and never prevent you from saving/i)).not.toBeInTheDocument();

    const saveButton = screen.getByRole("button", { name: "Save plan" });
    expect(saveButton).toBeEnabled();
    await user.click(saveButton);

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ weekId: "week-target" }));
  });

  it("completes a past-week review without exposing or saving a plan draft", async () => {
    const user = userEvent.setup();
    const onCompleteReview = vi.fn();
    const onSave = vi.fn();
    render(
      <PlanWeekDrawer
        draft={{ ...mismatchedDraft(), weekState: "past" }}
        isSaving={false}
        onClose={vi.fn()}
        onCompleteReview={onCompleteReview}
        onSave={onSave}
        setDraft={vi.fn()}
        weekStack={{}}
      />
    );

    expect(screen.getByText(/review is read-only/i)).toBeInTheDocument();
    expect(screen.queryByText("Starting point")).not.toBeInTheDocument();
    expect(screen.queryByText("Purpose")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Complete review" }));

    expect(onCompleteReview).toHaveBeenCalledWith("week-target");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("lists unresolved matches in a past-week review and lets each be resolved", async () => {
    const user = userEvent.setup();
    const onResolveMatch = vi.fn();
    const draft = { ...mismatchedDraft(), weekState: "past" as const };
    const session = {
      id: "pending", athleteAccountId: "athlete-1", occurredAt: `${draft.weekStartDate}T07:00:00`, sport: "run" as const,
      recordings: [{ stravaActivityId: "activity-1", contributesToTotals: true }],
      plannedWorkoutId: null, prescriptionRevisionId: null, association: "suggested" as const,
      matchProvenance: "automatic" as const, outcome: "unresolved" as const, intensityCategory: "easy" as const,
      evidence: "activity_summary" as const, assessmentNote: "", evidenceChanged: false, version: 1,
      totalDistanceMeters: 8046.72, totalDurationSeconds: 2700,
      manualDistanceMeters: null, manualDurationSeconds: null
    };
    const week: TrainingWeek = {
      ...priorTrainingWeek(draft.weekStartDate, 5),
      weekState: "past",
      actualActivities: [{ ...priorTrainingWeek().actualActivities[0], id: "activity-1", name: "Lunchtime run" }],
      performedSessions: [session]
    };
    render(
      <PlanWeekDrawer
        draft={draft}
        isSaving={false}
        onClose={vi.fn()}
        onCompleteReview={vi.fn()}
        onResolveMatch={onResolveMatch}
        onSave={vi.fn()}
        setDraft={vi.fn()}
        weekStack={{ [draft.weekStartDate]: week }}
      />
    );

    expect(screen.getByText("1 activity needs a match")).toBeInTheDocument();
    expect(screen.getByText("Lunchtime run")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Complete with 1 unmatched" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Review match" }));
    expect(onResolveMatch).toHaveBeenCalledWith(session);
  });

  it("offers the last 12 weeks with date ranges and mileage totals", async () => {
    const user = userEvent.setup();
    const weeks = copyableWeeks();
    render(
      <PlannerHarness
        onSave={vi.fn()}
        weekStack={weeks}
      />
    );

    expect(screen.queryByLabelText("Starting point")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Purpose")).not.toBeInTheDocument();
    expect(screen.queryByText("Week direction")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy week" }));

    expect(screen.getAllByRole("menuitem")).toHaveLength(12);
    expect(screen.getByRole("menuitem", { name: /^Copy Jul 6-12: 7 mi scheduled/ })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: /^Copy Apr 20-26: 18 mi scheduled/ })).toBeEnabled();
  });

  it("closes the copy menu before dismissing the week drawer with Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <PlanWeekDrawer
        draft={mismatchedDraft()}
        isSaving={false}
        onClose={onClose}
        onCompleteReview={vi.fn()}
        onSave={vi.fn()}
        setDraft={vi.fn()}
        weekStack={{}}
      />
    );

    await user.click(screen.getByRole("button", { name: "Copy week" }));
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("copies any selected week into matching weekdays", async () => {
    const user = userEvent.setup();
    const weeks = copyableWeeks();
    render(
      <PlannerHarness
        onSave={vi.fn()}
        weekStack={weeks}
      />
    );

    await user.click(screen.getByRole("button", { name: "Copy week" }));
    await user.click(screen.getByRole("menuitem", { name: /^Copy Jun 22-28: 9 mi scheduled/ }));

    expect(screen.queryByLabelText("Mon session 1 name")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Wed session 1 name")).toHaveValue("Aerobic run 3");
    expect(screen.getByLabelText("Wed session 1 mileage")).toHaveValue(9);
  });

  it("confirms before copying over unsaved draft edits", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const weeks = copyableWeeks();
    render(
      <PlannerHarness
        onSave={vi.fn()}
        weekStack={weeks}
      />
    );

    await user.click(screen.getByRole("button", { name: "Add workout to Tue" }));
    expect(screen.getByLabelText("Tue session 1 name")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy week" }));
    await user.click(screen.getByRole("menuitem", { name: /^Copy Jul 6-12: 7 mi scheduled/ }));

    expect(confirm).toHaveBeenCalledWith(
      "Copy this week? Your unsaved schedule and target edits will be discarded."
    );
    expect(screen.getByLabelText("Tue session 1 name")).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("keeps session names in sync with the selected type until renamed", async () => {
    const user = userEvent.setup();
    const draft = mismatchedDraft();
    draft.workouts.push({
      ...draft.workouts[0],
      draftId: "workout-2",
      title: "Strength session",
      sport: "run",
      workoutType: "strength",
      intensityCategory: "strength",
      plannedDistance: "3"
    });
    render(<PlannerHarness initialDraft={draft} onSave={vi.fn()} />);

    expect(screen.getByLabelText("Mon session 1 mileage")).toHaveValue(5);
    expect(screen.getByLabelText("Mon session 2 type")).toHaveValue("strength:strength");
    expect(screen.queryByLabelText("Mon session 2 mileage")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rest" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Mon session 1 type"), "run:threshold");
    expect(screen.getByLabelText("Mon session 1 name")).toHaveValue("Threshold workout");

    const nameInput = screen.getByLabelText("Mon session 2 name");
    await user.clear(nameInput);
    await user.type(nameInput, "Gym work");
    await user.selectOptions(screen.getByLabelText("Mon session 2 type"), "run:easy");

    expect(nameInput).toHaveValue("Gym work");
    expect(screen.getByLabelText("Mon session 2 mileage")).toHaveValue(null);

    await user.click(screen.getByRole("button", { name: "Remove Mon session 2" }));

    expect(screen.queryByDisplayValue("Gym work")).not.toBeInTheDocument();
  });

  it("adds an easy run and focuses mileage in one click, then restores Rest when removed", async () => {
    const user = userEvent.setup();
    render(<PlannerHarness onSave={vi.fn()} />);

    const addButton = screen.getByRole("button", { name: "Add workout to Tue" });
    const day = within(addButton.closest(".schedule-draft-day") as HTMLElement);
    expect(day.getByText("Rest")).toBeVisible();
    await user.click(addButton);

    expect(day.queryByText("Rest")).not.toBeInTheDocument();
    expect(day.queryByRole("button", { name: /Quick session/ })).not.toBeInTheDocument();
    expect(day.getByLabelText("Tue session 1 name")).toHaveValue("");
    expect(day.getByLabelText("Tue session 1 type")).toHaveValue("run:easy");
    const mileage = day.getByLabelText("Tue session 1 mileage");
    expect(mileage).toHaveValue(null);
    expect(mileage).toHaveFocus();
    await user.keyboard("5");
    expect(mileage).toHaveValue(5);

    await user.click(addButton);
    expect(day.getByLabelText("Tue session 2 mileage")).toHaveFocus();
    expect(mileage).toHaveValue(5);
    await user.click(day.getByRole("button", { name: "Remove Tue session 2" }));
    await user.click(day.getByRole("button", { name: "Remove Tue session 1" }));

    expect(day.queryByLabelText("Tue session 1 name")).not.toBeInTheDocument();
    expect(day.getByText("Rest")).toBeVisible();
  });

  it.each([
    ["Strength", "strength:strength", "strength", "strength"],
    ["Mobility", "mobility:mobility", "mobility", "easy"],
    ["Cross-training", "cross_training:other", "cross_training", "moderate"],
    ["Other", "other:other", "other", "moderate"]
  ])("plans %s through the same inline type field", async (label, type, sport, intensityCategory) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<PlannerHarness onSave={onSave} />);

    await user.click(screen.getByRole("button", { name: "Add workout to Tue" }));
    await user.selectOptions(screen.getByLabelText("Tue session 1 type"), type);

    expect(screen.getByLabelText("Tue session 1 name")).toHaveValue("");
    expect(screen.queryByLabelText("Tue session 1 mileage")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save plan" }));
    const saved = onSave.mock.calls[0][0] as PlanWeekDraft;
    expect(planWeekDraftToPayload(saved).workouts).toContainEqual(expect.objectContaining({
      plannedDate: "2026-07-14", title: label, sport, intensityCategory, plannedDistance: null
    }));
  });

  it.each([1, 7])("adds an independent copy from a library of %i saved workouts", async (librarySize) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const template: WorkoutTemplate = {
      id: "template-1",
      athleteAccountId: "athlete-1",
      name: "5K threshold builder",
      workoutType: "threshold",
      tags: ["threshold"],
      prescription: {
        blocks: [{
          kind: "step",
          role: "work",
          extent: "distance",
          distanceMeters: 5000,
          displayUnit: "km",
          durationSeconds: 1200,
          supportingTargets: [],
          notes: ""
        }]
      },
      purpose: "Raise lactate threshold",
      instructions: "Run controlled and even.",
      version: 1,
      createdAt: "2026-07-01T12:00:00Z",
      updatedAt: "2026-07-01T12:00:00Z"
    };
    const templates = [template, ...Array.from({ length: librarySize - 1 }, (_, index) => ({
      ...template,
      id: `easy-${index}`,
      name: `Easy workout ${index + 1}`,
      workoutType: "easy"
    }))];
    server.use(
      http.get(new URL("/api/workout-templates", window.location.origin).toString(), () =>
        HttpResponse.json(templates)
      ),
      http.get(new URL("/api/training-pace-estimate", window.location.origin).toString(), () =>
        HttpResponse.json({
          easyPaceSecondsPerMile: 600,
          source: "default",
          sampleSize: 0
        })
      )
    );
    render(<PlannerHarness onSave={onSave} />);

    const useSaved = screen.getByRole("button", { name: "Use saved workout on Tue" });
    await user.click(useSaved);
    const picker = screen.getByRole("region", { name: "Saved workouts for Tue, Jul 14" });
    expect(useSaved.closest(".schedule-draft-day")).toContainElement(picker);
    expect(useSaved).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(picker).not.toBeInTheDocument();
    expect(useSaved).toHaveFocus();
    await user.click(useSaved);
    expect(await screen.findByText("Threshold · 3.1 mi")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Quick session/ })).not.toBeInTheDocument();
    if (librarySize === 1) {
      expect(screen.queryByLabelText("Search saved workouts")).not.toBeInTheDocument();
    } else {
      await user.type(screen.getByLabelText("Search saved workouts"), "builder");
      expect(screen.queryByRole("button", { name: /Easy workout 1/ })).not.toBeInTheDocument();
    }
    await user.click(await screen.findByRole("button", { name: /5K threshold builder/i }));

    expect(useSaved).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Tue session 1 name")).toHaveValue("5K threshold builder");
    expect(screen.getByLabelText("Tue session 1 name")).toHaveFocus();
    expect(screen.getByLabelText("Tue session 1 type")).toHaveValue("run:threshold");
    expect(screen.getByLabelText("Tue session 1 mileage")).toHaveValue(3.1);

    await user.click(screen.getByRole("button", { name: "Save plan" }));
    const savedDraft = onSave.mock.calls[0][0] as PlanWeekDraft;
    const scheduled = savedDraft.workouts.find((workout) => workout.title === template.name);
    expect(scheduled).toMatchObject({
      plannedDate: "2026-07-14",
      purpose: "Raise lactate threshold",
      instructions: "Run controlled and even."
    });
    expect(scheduled?.prescription).toEqual(template.prescription);
    expect(scheduled?.prescription).not.toBe(template.prescription);
  });

  it("offers contextual fixes on the failing rule and clears them once met", async () => {
    const user = userEvent.setup();
    render(<PlannerHarness onSave={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Match target" }));

    expect(screen.getByLabelText("Mon session 1 mileage")).toHaveValue(10);
    expect(screen.getByText("Schedule looks good so far")).toBeInTheDocument();
    expect(screen.queryByText("5 planned, target range 10-12")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use schedule" })).not.toBeInTheDocument();
  });

  it("can update a mismatched target from the current schedule", async () => {
    const user = userEvent.setup();
    render(<PlannerHarness onSave={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Use schedule" }));

    expect(screen.getByText("Schedule looks good so far")).toBeInTheDocument();
  });

  it("shows one plan check when stored and inherited guardrails overlap", () => {
    const draft = mismatchedDraft();
    draft.goals = [];
    draft.workouts = Array.from({ length: 3 }, (_, index) => ({
      ...draft.workouts[0],
      draftId: `hard-${index}`,
      plannedDate: addDays(draft.weekStartDate, index),
      title: "Threshold workout",
      workoutType: "threshold" as const,
      intensityCategory: "workout" as const
    }));
    draft.workouts.push({
      ...draft.workouts[0],
      draftId: "long-run",
      plannedDate: addDays(draft.weekStartDate, 3),
      title: "Long run",
      workoutType: "long_run",
      intensityCategory: "easy"
    });
    draft.goals.push({
      ...mismatchedDraft().goals[0],
      draftId: "guardrail-1",
      category: "quality",
      goalType: "guardrail",
      label: "No more than 2 hard days",
      targetValue: "2",
      minAcceptable: "",
      maxAcceptable: "2",
      unit: "days",
      evaluationMode: "at_most",
      priority: "guardrail"
    });
    render(<PlannerHarness initialDraft={draft} onSave={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "Plan check" })).toBeVisible();
    expect(screen.getByText("1 adjustment")).toBeInTheDocument();
    expect(screen.getAllByText("No more than 2 hard days")).toHaveLength(1);
    expect(screen.queryByText("Week-specific targets")).not.toBeInTheDocument();
  });

  it("acknowledges an intentional exception for only this week", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const draft = mismatchedDraft();
    draft.goals = [];
    draft.workouts = Array.from({ length: 7 }, (_, index) => ({
      ...draft.workouts[0],
      draftId: `daily-${index}`,
      plannedDate: addDays(draft.weekStartDate, index),
      title: index === 6 ? "Long run" : "Easy run",
      workoutType: index === 6 ? "long_run" as const : "easy" as const,
      intensityCategory: "easy" as const,
      plannedDistance: index === 6 ? "10" : "5"
    }));
    render(<PlannerHarness initialDraft={draft} onSave={onSave} />);

    expect(screen.getByText("No rest day planned this week.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Allow this week" }));
    expect(screen.queryByRole("button", { name: "Allow this week" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save plan" }));
    const saved = onSave.mock.calls[0][0] as PlanWeekDraft;
    expect(saved.goals).toEqual(expect.arrayContaining([
      expect.objectContaining({ metricKey: "rest_day_count", source: "manual", status: "waived" })
    ]));
  });

  it.each([
    ["distance goal first", ["distance", "share"]],
    ["share goal first", ["share", "distance"]]
  ] as const)("waives only the long-run share limit when its goals share a category (%s)", async (_label, order) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const draft = mismatchedDraft();
    const base = draft.goals[0];
    const goals = {
      distance: {
        ...base, draftId: "goal-distance", id: "distance", category: "long_run" as const, goalType: "achievement" as const,
        label: "Long run 10 mi", targetValue: "10", minAcceptable: "10", maxAcceptable: "", unit: "mi" as const,
        evaluationMode: "at_least" as const
      },
      share: {
        ...base, draftId: "goal-share", id: "share", category: "long_run" as const, goalType: "guardrail" as const,
        label: "Long run at most 30%", targetValue: "30", minAcceptable: "", maxAcceptable: "30", unit: "percent" as const,
        evaluationMode: "at_most" as const
      }
    };
    draft.goals = order.map((key) => goals[key]);
    draft.workouts = [0, 1, 2].map((index) => ({
      ...draft.workouts[0],
      draftId: `run-${index}`,
      plannedDate: addDays(draft.weekStartDate, index),
      workoutType: index === 2 ? "long_run" as const : "easy" as const,
      plannedDistance: index === 2 ? "10" : "4"
    }));
    render(<PlannerHarness initialDraft={draft} onSave={onSave} />);

    const shareRow = screen.getByText(/Long run no more than 30% of week/).closest(".rule-row") as HTMLElement;
    await user.click(within(shareRow).getByRole("button", { name: "Allow this week" }));
    await user.click(screen.getByRole("button", { name: "Save plan" }));

    const saved = onSave.mock.calls[0][0] as PlanWeekDraft;
    expect(saved.goals.find((goal) => goal.id === "share")?.status).toBe("waived");
    expect(saved.goals.find((goal) => goal.id === "distance")?.status).not.toBe("waived");
  });

  it("labels untouched days Unplanned until training is scheduled, and logged days as Logged", () => {
    const empty = { ...mismatchedDraft(), goals: [], workouts: [] };
    const { unmount } = render(<PlannerHarness initialDraft={empty} onSave={vi.fn()} />);
    expect(screen.getAllByText("Unplanned")).toHaveLength(7);
    expect(screen.queryByText("Rest")).not.toBeInTheDocument();
    expect(within(screen.getByLabelText("Week plan summary")).getByText("Not planned")).toBeInTheDocument();
    unmount();

    const week: TrainingWeek = {
      ...priorTrainingWeek(empty.weekStartDate, 5),
      workouts: [],
      performedSessions: [{
        id: "logged", athleteAccountId: "athlete-1", occurredAt: `${empty.weekStartDate}T07:00:00`, sport: "run",
        recordings: [{ stravaActivityId: "recording", contributesToTotals: true }],
        plannedWorkoutId: null, prescriptionRevisionId: null, association: "unmatched",
        matchProvenance: "automatic", outcome: "unplanned", intensityCategory: "easy",
        evidence: "activity_summary", assessmentNote: "", evidenceChanged: false, version: 1,
        totalDistanceMeters: 8046.72, totalDurationSeconds: 2700,
        manualDistanceMeters: null, manualDurationSeconds: null
      }]
    };
    render(<PlannerHarness initialDraft={empty} onSave={vi.fn()} weekStack={{ [empty.weekStartDate]: week }} />);
    expect(screen.getByText("Logged")).toBeInTheDocument();
    expect(screen.getAllByText("Rest")).toHaveLength(6);
    expect(within(screen.getByLabelText("Week plan summary")).getByText("6 rest days")).toBeInTheDocument();
  });

  it("counts logged miles in a first-time plan for the current week", () => {
    const today = todayDateString();
    const weekStartDate = startOfWeek(new Date());
    const base = mismatchedDraft();
    const draft: PlanWeekDraft = {
      ...base, weekStartDate, weekEndDate: addDays(weekStartDate, 6), weekState: "current", hasExistingPlan: false,
      goals: [],
      workouts: [{ ...base.workouts[0], draftId: "new", plannedDate: today, plannedDistance: "4" }]
    };
    // Log the run on a day other than today, so today's planned run is still open.
    const loggedDay = today === weekStartDate ? addDays(weekStartDate, 1) : weekStartDate;
    const week: TrainingWeek = {
      ...priorTrainingWeek(weekStartDate, 0), id: draft.weekId, weekState: "current", workouts: [],
      plannedMileage: 0, actualMileage: 5, targetMileage: null,
      performedSessions: [{
        id: "logged", athleteAccountId: "athlete-1", occurredAt: `${loggedDay}T07:00:00`, sport: "run",
        recordings: [{ stravaActivityId: "recording", contributesToTotals: true }],
        plannedWorkoutId: null, prescriptionRevisionId: null, association: "unmatched",
        matchProvenance: "automatic", outcome: "unplanned", intensityCategory: "easy",
        evidence: "activity_summary", assessmentNote: "", evidenceChanged: false, version: 1,
        totalDistanceMeters: 8046.72, totalDurationSeconds: 2700,
        manualDistanceMeters: null, manualDurationSeconds: null
      }]
    };
    render(<PlannerHarness initialDraft={draft} onSave={vi.fn()} weekStack={{ [weekStartDate]: week }} />);

    expect(screen.getByLabelText("Live projected finish")).toHaveTextContent("Projected finish 9 mi");
    expect(within(screen.getByLabelText("Week plan summary")).getByText(/5 mi completed \+ 4 mi remaining/)).toBeInTheDocument();
  });

  it("does not count an unmatched run from today twice against today's planned run", () => {
    const today = todayDateString();
    const weekStartDate = startOfWeek(new Date());
    const base = mismatchedDraft();
    const draft: PlanWeekDraft = {
      ...base, weekStartDate, weekEndDate: addDays(weekStartDate, 6), weekState: "current", hasExistingPlan: false,
      goals: [],
      workouts: [{ ...base.workouts[0], draftId: "today-run", plannedDate: today, plannedDistance: "5" }]
    };
    const week: TrainingWeek = {
      ...priorTrainingWeek(weekStartDate, 0), id: draft.weekId, weekState: "current", workouts: [],
      plannedMileage: 0, actualMileage: 5, targetMileage: null,
      performedSessions: [{
        id: "logged-today", athleteAccountId: "athlete-1", occurredAt: `${today}T07:00:00`, sport: "run",
        recordings: [{ stravaActivityId: "recording", contributesToTotals: true }],
        plannedWorkoutId: null, prescriptionRevisionId: null, association: "unmatched",
        matchProvenance: "automatic", outcome: "unresolved", intensityCategory: "easy",
        evidence: "activity_summary", assessmentNote: "", evidenceChanged: false, version: 1,
        totalDistanceMeters: 8046.72, totalDurationSeconds: 2700,
        manualDistanceMeters: null, manualDurationSeconds: null
      }]
    };
    render(<PlannerHarness initialDraft={draft} onSave={vi.fn()} weekStack={{ [weekStartDate]: week }} />);

    expect(screen.getByLabelText("Live projected finish")).toHaveTextContent("Projected finish 5 mi");
  });

  it("shows a failed save inside the drawer and keeps the draft for retry", () => {
    render(
      <PlannerHarness
        error={{ kind: "response", title: "Could not save the week plan.", detail: "This week changed elsewhere." }}
        onSave={vi.fn()}
      />
    );

    const dialog = screen.getByRole("dialog");
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent("Could not save the week plan.");
    expect(alert).toHaveTextContent("Your changes are still here");
    expect(within(dialog).getByRole("button", { name: "Save plan" })).toBeEnabled();
  });

  it("tells Edit rule whether the week has unsaved changes", async () => {
    const user = userEvent.setup();
    const onEditRule = vi.fn();
    const draft = mismatchedDraft();
    draft.goals = [];
    draft.workouts = Array.from({ length: 7 }, (_, index) => ({
      ...draft.workouts[0],
      draftId: `daily-${index}`,
      plannedDate: addDays(draft.weekStartDate, index),
      intensityCategory: "easy" as const,
      plannedDistance: "5"
    }));
    const { unmount } = render(<PlannerHarness initialDraft={draft} onEditRule={onEditRule} onSave={vi.fn()} />);
    await user.click(screen.getAllByRole("button", { name: "Edit rule" })[0]);
    expect(onEditRule).toHaveBeenLastCalledWith(expect.anything(), false);
    unmount();

    render(<PlannerHarness initialDraft={draft} onEditRule={onEditRule} onSave={vi.fn()} startsDirty />);
    await user.click(screen.getAllByRole("button", { name: "Edit rule" })[0]);
    expect(onEditRule).toHaveBeenLastCalledWith(expect.anything(), true);
  });

  it("shows detailed week metrics with a live projected finish beside Save", () => {
    render(<PlannerHarness onSave={vi.fn()} />);

    const summary = screen.getByLabelText("Week plan summary");
    expect(within(summary).getByText("Projected finish")).toBeInTheDocument();
    expect(within(summary).getAllByText("5 mi")).toHaveLength(2);
    expect(within(summary).getByText("0 hard days")).toBeInTheDocument();
    expect(within(summary).getByText("6 rest days")).toBeInTheDocument();
    expect(screen.queryByText("Suggested")).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Live projected finish" })).toHaveTextContent("Projected finish 5 mi10 mi target · 5 mi below target");
  });
});

function mismatchedDraft(): PlanWeekDraft {
  return {
    weekId: "week-target",
    weekStartDate: "2026-07-13",
    weekEndDate: "2026-07-19",
    weekState: "future",
    startingPoint: "blank",
    purpose: "maintain",
    customPurpose: "",
    priorWeekStartDate: "2026-07-06",
    noPriorUsableWeek: false,
    load: {
      priorMileage: 5,
      suggestedMileage: 5,
      reason: "Maintain the current load."
    },
    workouts: [
      {
        draftId: "workout-1",
        plannedDate: "2026-07-13",
        title: "Easy run",
        sport: "run",
        workoutType: "easy",
        intensityCategory: "easy",
        plannedDistance: "5",
        plannedDuration: "",
        plannedPace: "",
        purpose: "Aerobic maintenance",
        instructions: "",
        notes: "",
        status: "planned"
      }
    ],
    goals: [
      {
        draftId: "goal-1",
        weekId: "week-target",
        category: "mileage",
        goalType: "achievement",
        label: "Run 10 miles",
        description: "",
        targetValue: "10",
        minAcceptable: "10",
        maxAcceptable: "12",
        unit: "mi",
        evaluationMode: "range",
        priority: "primary",
        status: "not_started",
        isEnabled: true,
        source: "manual",
        sourceLabel: "Edited"
      }
    ],
    hasExistingPlan: false
  };
}

function copyableWeeks() {
  return Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => {
      const weekStartDate = addDays("2026-07-13", (index + 1) * -7);
      const mileage = index + 7;
      const week = priorTrainingWeek(weekStartDate, mileage, `Aerobic run ${index + 1}`);
      return [weekStartDate, week];
    })
  );
}

function priorTrainingWeek(
  weekStartDate = "2026-07-06",
  mileage = 7,
  title = "Prior aerobic run"
): TrainingWeek {
  return {
    id: `week-${weekStartDate}`,
    weekStartDate,
    weekEndDate: addDays(weekStartDate, 6),
    plannedMileage: mileage,
    actualMileage: 0,
    plannedTime: null,
    actualTime: null,
    mesocycleId: null,
    purpose: "maintain",
    purposeSource: "plan",
    targetMileage: mileage,
    targetMileageSource: "plan",
    targetLongRunDistance: null,
    targetLongRunSource: "manual",
    isDownWeek: false,
    notes: "",
    reviewedAt: null,
    workouts: [
      {
        id: `workout-${weekStartDate}`,
        trainingWeekId: `week-${weekStartDate}`,
        athleteAccountId: "athlete-1",
        plannedDate: addDays(weekStartDate, 2),
        title,
        sport: "run",
        workoutType: "easy",
        intensityCategory: "easy",
        plannedDistance: mileage,
        plannedDuration: null,
        plannedPace: null,
        plannedElevation: null,
        plannedTss: null,
        purpose: "Aerobic maintenance",
        instructions: "",
        notes: "",
        status: "planned"
      }
    ],
    actualActivities: [],
    goals: [],
    goalEvaluations: [],
    weekState: "past",
    goalReviewSummary: "",
    hardDays: 0,
    longRunDistance: 0,
    longRunPercentage: 0
  };
}
