import { describe, expect, it } from "vitest";
import { addDays } from "../../lib/dates";
import type {
  ActualActivity,
  PerformedSession,
  PlanWeekDraft,
  PlanWeekGoalDraft,
  PlanWeekWorkoutDraft,
  TrainingWeek,
  Workout
} from "../../types/domain";
import {
  buildPlanWeekDraft,
  deriveGoalDraftsFromSchedule,
  draftWorkoutsFromWeek,
  evaluatePlanAlignment,
  goalDraftFromWeekGoal,
  goalLabelFromDraft,
  isUsablePriorWeek,
  planWeekDraftToPayload,
  rebuildPlanWeekDraftForStartingPoint,
  scaleDraftWorkoutsToMileage,
  suggestLoad
} from "./planWeekDrafts";

describe("plan week draft helpers", () => {
  it("keeps a saved goal's metric and limit wording when it becomes a draft", () => {
    const draft = goalDraftFromWeekGoal({
      id: "hard", trainingWeekId: "week-1", athleteAccountId: "athlete-1", weekStartDate: "2026-07-13",
      metricKey: "hard_training_day_count", category: "quality", goalType: "guardrail",
      label: "No more than 2 hard days", description: "", targetValue: 2, minAcceptable: null, maxAcceptable: 2,
      unit: "days", evaluationMode: "at_most", priority: "secondary", status: "not_started", source: "default",
      isEditable: true, isEnabled: true, createdAt: "2026-07-01T00:00:00", updatedAt: "2026-07-01T00:00:00"
    }, "Existing");
    expect(draft.metricKey).toBe("hard_training_day_count");
    expect(goalLabelFromDraft(draft)).toBe("No more than 2 hard days");
    expect(goalLabelFromDraft({ ...draft, goalType: "achievement", label: "" })).toBe("No more than 2 hard days");
  });

  it("suggests conservative load changes by purpose", () => {
    expect(suggestLoad(30, "aerobic_build", []).suggestedMileage).toBe(31.2);
    expect(suggestLoad(30, "down_week", []).suggestedMileage).toBe(24);
    expect(suggestLoad(30, "recovery", []).suggestedMileage).toBe(19.5);
    expect(suggestLoad(null, "custom", [makeDraftWorkout({ plannedDistance: "12" })]).suggestedMileage).toBe(12);
  });

  it("starts a new week blank and copies prior workouts only when requested", () => {
    const priorWeek = makeWeek("2026-06-22", {
      workouts: [
        makeWorkout({
          id: "midweek",
          plannedDate: "2026-06-24",
          title: "Midweek aerobic",
          plannedDistance: 5,
          status: "completed_as_planned",
          version: 3
        })
      ]
    });
    const targetWeek = makeWeek("2026-06-29");

    const draft = buildPlanWeekDraft(targetWeek, {
      [priorWeek.weekStartDate]: priorWeek,
      [targetWeek.weekStartDate]: targetWeek
    });

    expect(draft.startingPoint).toBe("blank");
    expect(draft.workouts).toEqual([]);

    const copiedDraft = rebuildPlanWeekDraftForStartingPoint(draft, "copy_prior", {
      [priorWeek.weekStartDate]: priorWeek,
      [targetWeek.weekStartDate]: targetWeek
    });

    expect(copiedDraft.workouts[0]).toMatchObject({
      plannedDate: "2026-07-01",
      title: "Midweek aerobic",
      plannedDistance: "5",
      status: "planned"
    });
    expect(copiedDraft.workouts[0].id).toBeUndefined();
    expect(copiedDraft.workouts[0].version).toBeUndefined();
    const savedWorkout = planWeekDraftToPayload(copiedDraft).workouts[0];
    expect(savedWorkout).not.toHaveProperty("id");
    expect(savedWorkout.status).toBe("planned");
    expect(priorWeek.workouts[0].status).toBe("completed_as_planned");
  });

  it("treats legacy notes as custom purpose instead of guessing a structured purpose", () => {
    const week = makeWeek("2026-06-29", { notes: "Maintain", purpose: "" });

    const draft = buildPlanWeekDraft(week, { [week.weekStartDate]: week });

    expect(draft.purpose).toBe("custom");
    expect(draft.customPurpose).toBe("Maintain");
    expect(draft.purposeIsSuggested).toBe(false);
  });

  it("keeps an untouched purpose suggestion out of the save payload", () => {
    const week = makeWeek("2026-06-29", { notes: "", purpose: "" });

    const draft = buildPlanWeekDraft(week, { [week.weekStartDate]: week });
    const payload = planWeekDraftToPayload(draft);

    expect(draft.purpose).toBe("maintain");
    expect(draft.purposeIsSuggested).toBe(true);
    expect(payload.purpose).toBeNull();
  });

  it("seeds workout drafts from completed run activities", () => {
    const sourceWeek = makeWeek("2026-06-22", {
      actualActivities: [
        makeActivity({
          activityDate: "2026-06-25",
          distanceMiles: 6.34,
          name: "Morning Run",
          sportType: "Run"
        })
      ],
      actualMileage: 6.34
    });

    const workouts = draftWorkoutsFromWeek(sourceWeek, "2026-06-29");

    expect(workouts[0]).toMatchObject({
      plannedDate: "2026-07-02",
      title: "Morning Run",
      sport: "run",
      plannedDistance: "6.3",
      purpose: "Seeded from completed activity"
    });
  });

  it("ignores legacy manual-only sessions as completed training", () => {
    const sourceWeek = makeWeek("2026-06-22", {
      performedSessions: [makePerformedSession({ recordings: [] })]
    });

    expect(isUsablePriorWeek(sourceWeek)).toBe(false);
    expect(draftWorkoutsFromWeek(sourceWeek, "2026-06-29")).toEqual([]);
  });

  it("scales run mileage while leaving non-run sessions unchanged", () => {
    const strength = makeDraftWorkout({
      sport: "strength",
      workoutType: "strength",
      intensityCategory: "strength",
      plannedDistance: "2"
    });
    const rest = makeDraftWorkout({
      sport: "rest",
      workoutType: "rest",
      intensityCategory: "rest",
      plannedDistance: "0"
    });

    const scaled = scaleDraftWorkoutsToMileage(
      [makeDraftWorkout({ plannedDistance: "5" }), strength, rest],
      10
    );

    expect(scaled[0].plannedDistance).toBe("10");
    expect(scaled[1]).toBe(strength);
    expect(scaled[2]).toBe(rest);
  });

  it("adjusts only remaining editable work using completed actual mileage", () => {
    const completed = makeDraftWorkout({ id: "completed", draftId: "completed", plannedDistance: "5" });
    const remaining = makeDraftWorkout({ id: "remaining", draftId: "remaining", plannedDistance: "5" });
    const missed = makeDraftWorkout({ id: "missed", draftId: "missed", plannedDate: "2026-06-28", plannedDistance: "5" });
    const sourceWeek = makeWeek("2026-06-29", {
      actualMileage: 4,
      performedSessions: [makePerformedSession({
        plannedWorkoutId: "completed", association: "associated", outcome: "as_planned"
      })]
    });
    const scaled = scaleDraftWorkoutsToMileage([completed, remaining, missed], 12, {
      sourceWeek, today: "2026-06-29"
    });
    expect(scaled[0]).toBe(completed);
    expect(scaled[1].plannedDistance).toBe("8");
    expect(scaled[2]).toBe(missed);
  });

  it("saves recorded workouts exactly even when the draft calculated a display pace", () => {
    const original = makeWorkout({ id: "recorded", plannedDuration: 2700, plannedPace: null, plannedElevation: 300 });
    const week = makeWeek("2026-06-29", {
      workouts: [original],
      performedSessions: [makePerformedSession({ plannedWorkoutId: original.id, association: "associated", outcome: "as_planned" })]
    });
    const draft = buildPlanWeekDraft(week, { [week.weekStartDate]: week });
    expect(draft.workouts[0].plannedPace).toBe("9:00");
    const payload = planWeekDraftToPayload(draft, week);
    expect(payload.workouts[0]).toMatchObject({ id: "recorded", plannedPace: null, plannedElevation: 300, plannedDuration: 2700 });
  });

  it("keeps duration prescriptions fixed and adjusts the other remaining runs", () => {
    const timed = makeDraftWorkout({ draftId: "timed", plannedDistance: "3", prescription: {
      blocks: [{ kind: "step", role: "work", extent: "duration", durationSeconds: 1800, supportingTargets: [], notes: "" }]
    } });
    const distance = makeDraftWorkout({ draftId: "distance", plannedDistance: "5" });
    const scaled = scaleDraftWorkoutsToMileage([timed, distance], 10);
    expect(scaled[0]).toBe(timed);
    expect(scaled[1].plannedDistance).toBe("7");
  });

  it("derives schedule goals without duplicating shared plan checks", () => {
    const draft = makeDraft({
      workouts: [
        makeDraftWorkout({ plannedDate: "2026-06-29", plannedDistance: "4" }),
        makeDraftWorkout({
          plannedDate: "2026-07-01",
          title: "Tempo",
          intensityCategory: "workout",
          plannedDistance: "6",
          workoutType: "tempo"
        }),
        makeDraftWorkout({
          plannedDate: "2026-07-02",
          sport: "strength",
          workoutType: "strength",
          intensityCategory: "strength",
          plannedDistance: ""
        }),
        makeDraftWorkout({
          plannedDate: "2026-07-05",
          title: "Long run",
          workoutType: "long_run",
          plannedDistance: "10"
        })
      ]
    });

    const goals = deriveGoalDraftsFromSchedule(draft, "Schedule");
    const achievementCategories = goals
      .filter((goal) => goal.goalType === "achievement")
      .map((goal) => goal.category);
    const guardrailCategories = goals
      .filter((goal) => goal.goalType === "guardrail")
      .map((goal) => goal.category);

    expect(achievementCategories).toEqual(
      expect.arrayContaining(["mileage", "quality", "long_run", "recovery", "sessions", "strength"])
    );
    expect(guardrailCategories).toEqual([]);
  });

  it("evaluates aligned and mismatched plan goals", () => {
    const draft = makeDraft({
      workouts: [
        makeDraftWorkout({ plannedDate: "2026-06-29", plannedDistance: "5" }),
        makeDraftWorkout({
          plannedDate: "2026-07-01",
          intensityCategory: "workout",
          plannedDistance: "4",
          workoutType: "interval"
        }),
        makeDraftWorkout({
          plannedDate: "2026-07-04",
          plannedDistance: "9",
          workoutType: "long_run"
        })
      ],
      goals: [
        makeGoalDraft({
          category: "mileage",
          minAcceptable: "17",
          targetValue: "18",
          maxAcceptable: "19"
        }),
        makeGoalDraft({
          category: "quality",
          minAcceptable: "2",
          targetValue: "2",
          unit: "sessions",
          evaluationMode: "at_least"
        }),
        makeGoalDraft({
          category: "long_run",
          targetValue: "8",
          maxAcceptable: "8"
        }),
        makeGoalDraft({
          category: "recovery",
          minAcceptable: "4",
          targetValue: "4",
          unit: "days",
          evaluationMode: "at_least"
        })
      ]
    });

    const alignmentById = new Map(evaluatePlanAlignment(draft).map((item) => [item.id, item.status]));

    expect(alignmentById.get("mileage")).toBe("aligned");
    expect(alignmentById.get("quality")).toBe("mismatch");
    expect(alignmentById.get("long_run")).toBe("mismatch");
    expect(alignmentById.get("recovery")).toBe("aligned");
  });

  it("builds a save payload without week purpose or draft-only fields", () => {
    const draft = makeDraft({
      purpose: "maintain",
      workouts: [
        makeDraftWorkout({
          plannedDistance: "8",
          plannedDuration: "1:04:00",
          workoutType: "long_run"
        })
      ],
      goals: [
        makeGoalDraft({
          category: "long_run",
          source: "manual",
          sourceLabel: "Edited",
          targetValue: "8",
          minAcceptable: "7",
          maxAcceptable: "9",
          qualityType: "any"
        })
      ]
    });

    const payload = planWeekDraftToPayload(draft);

    expect(payload).toMatchObject({
      purpose: null,
      customPurpose: "",
      targetLongRunDistance: 8
    });
    expect(payload.workouts[0]).toMatchObject({
      plannedDistance: 8,
      plannedDuration: 3840
    });
    expect(payload.workouts[0]).not.toHaveProperty("draftId");
    expect(payload.goals[0]).toMatchObject({
      label: "Long run near 8 miles",
      source: "manual"
    });
    expect(payload.goals[0]).not.toHaveProperty("draftId");
    expect(payload.goals[0]).not.toHaveProperty("sourceLabel");
    expect(payload.goals[0]).not.toHaveProperty("qualityType");
  });

  it("regenerates schedule-owned goals from the final schedule before saving", () => {
    const draft = makeDraft({
      workouts: [makeDraftWorkout({ plannedDistance: "8" })],
      goals: [
        makeGoalDraft({
          category: "mileage",
          label: "Run 5 miles",
          targetValue: "5",
          minAcceptable: "4.7",
          maxAcceptable: "5.3",
          source: "workouts"
        })
      ]
    });

    const payload = planWeekDraftToPayload(draft);
    const mileageGoal = payload.goals.find((goal) => goal.category === "mileage");

    expect(mileageGoal).toMatchObject({
      label: "Run 8 miles",
      targetValue: 8,
      source: "workouts"
    });
  });

  it("preserves workout and goal identities when an existing week is saved", () => {
    const draft = makeDraft({
      hasExistingPlan: true,
      workouts: [makeDraftWorkout({ id: "workout-existing", version: 4 })],
      goals: [
        makeGoalDraft({
          id: "goal-existing",
          source: "manual",
          sourceLabel: "This week",
          targetValue: "5"
        })
      ]
    });

    const payload = planWeekDraftToPayload(draft);

    expect(payload.workouts[0]).toMatchObject({ id: "workout-existing", expectedVersion: 4 });
    expect(payload.goals).toEqual(expect.arrayContaining([expect.objectContaining({ id: "goal-existing" })]));
  });

  it("normalizes a strength workout that carries stale running fields", () => {
    const draft = makeDraft({
      workouts: [
        makeDraftWorkout({
          title: "Strength",
          sport: "run",
          workoutType: "strength",
          intensityCategory: "strength",
          plannedDistance: "6"
        })
      ]
    });

    const goals = deriveGoalDraftsFromSchedule(draft, "Schedule");
    const payload = planWeekDraftToPayload(draft);

    expect(goals.some((goal) => goal.category === "mileage")).toBe(false);
    expect(goals.some((goal) => goal.category === "strength")).toBe(true);
    expect(payload.workouts[0]).toMatchObject({
      sport: "strength",
      workoutType: "strength",
      plannedDistance: null
    });
  });
});

function makeWeek(
  weekStartDate: string,
  overrides: Partial<TrainingWeek> = {}
): TrainingWeek {
  const workouts = overrides.workouts ?? [];
  const actualActivities = overrides.actualActivities ?? [];
  const plannedMileage =
    overrides.plannedMileage ??
    workouts.reduce((sum, workout) => sum + (workout.sport === "run" ? workout.plannedDistance ?? 0 : 0), 0);
  const actualMileage =
    overrides.actualMileage ??
    actualActivities.reduce((sum, activity) => sum + activity.distanceMiles, 0);

  return {
    id: `week-${weekStartDate}`,
    weekStartDate,
    weekEndDate: addDays(weekStartDate, 6),
    plannedMileage,
    actualMileage,
    plannedTime: null,
    actualTime: null,
    mesocycleId: null,
    purpose: "maintain",
    purposeSource: "manual",
    targetMileage: null,
    targetMileageSource: "manual",
    targetLongRunDistance: null,
    targetLongRunSource: "manual",
    isDownWeek: false,
    notes: "",
    reviewedAt: null,
    workouts,
    actualActivities,
    goals: [],
    goalEvaluations: [],
    weekState: "past",
    goalReviewSummary: "",
    hardDays: 0,
    longRunDistance: 0,
    longRunPercentage: 0,
    ...overrides
  };
}

function makeWorkout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "workout-1",
    trainingWeekId: "week-1",
    athleteAccountId: "athlete-1",
    plannedDate: "2026-06-29",
    title: "Easy run",
    sport: "run",
    workoutType: "easy",
    intensityCategory: "easy",
    plannedDistance: 5,
    plannedDuration: null,
    plannedPace: null,
    plannedElevation: null,
    plannedTss: null,
    purpose: "",
    instructions: "",
    notes: "",
    status: "planned",
    ...overrides
  };
}

function makeActivity(overrides: Partial<ActualActivity> = {}): ActualActivity {
  return {
    id: "activity-1",
    stravaActivityId: "strava-1",
    name: "Morning Run",
    sportType: "Run",
    startDateLocal: "2026-06-25T07:00:00",
    activityDate: "2026-06-25",
    distance: 10200,
    distanceMiles: 6.34,
    movingTime: 3000,
    averageHeartrate: null,
    ...overrides
  };
}

function makePerformedSession(overrides: Partial<PerformedSession> = {}): PerformedSession {
  return {
    id: "session-1",
    athleteAccountId: "athlete-1",
    occurredAt: "2026-06-25T07:00:00",
    sport: "run",
    recordings: [{ stravaActivityId: "activity-1", contributesToTotals: true }],
    manualDistanceMeters: null,
    manualDurationSeconds: null,
    plannedWorkoutId: null,
    prescriptionRevisionId: null,
    association: "unmatched",
    matchProvenance: null,
    outcome: "unresolved",
    intensityCategory: "easy",
    evidence: "activity_summary",
    assessmentNote: "",
    evidenceChanged: false,
    version: 1,
    totalDistanceMeters: 8046.72,
    totalDurationSeconds: 2700,
    ...overrides
  };
}

function makeDraft(overrides: Partial<PlanWeekDraft> = {}): PlanWeekDraft {
  return {
    weekId: "week-target",
    weekStartDate: "2026-06-29",
    weekEndDate: "2026-07-05",
    weekState: "future",
    startingPoint: "blank",
    purpose: "maintain",
    customPurpose: "",
    priorWeekStartDate: null,
    noPriorUsableWeek: false,
    load: {
      priorMileage: null,
      suggestedMileage: 0,
      reason: ""
    },
    workouts: [],
    goals: [],
    hasExistingPlan: false,
    ...overrides
  };
}

function makeDraftWorkout(overrides: Partial<PlanWeekWorkoutDraft> = {}): PlanWeekWorkoutDraft {
  return {
    draftId: "draft-workout-1",
    plannedDate: "2026-06-29",
    title: "Easy run",
    sport: "run",
    workoutType: "easy",
    intensityCategory: "easy",
    plannedDistance: "5",
    plannedDuration: "",
    plannedPace: "",
    purpose: "",
    instructions: "",
    notes: "",
    status: "planned",
    ...overrides
  };
}

function makeGoalDraft(overrides: Partial<PlanWeekGoalDraft> = {}): PlanWeekGoalDraft {
  const category = overrides.category ?? "mileage";
  const purpose = category === "quality" ? "Complete quality" : "Weekly goal";

  return {
    draftId: `draft-goal-${category}`,
    weekId: "week-target",
    category,
    goalType: "achievement",
    label: purpose,
    description: "",
    targetValue: "",
    minAcceptable: "",
    maxAcceptable: "",
    unit: category === "mileage" || category === "long_run" ? "mi" : "custom",
    evaluationMode: "range",
    priority: "primary",
    status: "not_started",
    isEnabled: true,
    source: "workouts",
    sourceLabel: "Schedule",
    ...overrides
  };
}
