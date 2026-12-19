import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { defaultForm, formToPayload } from "../../lib/forms";
import type { PerformedSession, Workout, WorkoutForm } from "../../types/domain";
import { WorkoutEditor } from "./WorkoutEditor";

function EditorHarness({
  error = null,
  isSaving = false,
  initialEditor,
  mode = "scheduled",
  onSave,
  onClose
}: {
  error?: string | null;
  isSaving?: boolean;
  initialEditor?: WorkoutForm;
  mode?: "scheduled" | "template";
  onSave: (form: WorkoutForm) => void;
  onClose: () => void;
}) {
  const [editor, setEditor] = useState(() => initialEditor ?? defaultForm("2026-07-13"));
  return (
    <WorkoutEditor
      editor={editor}
      error={error}
      isSaving={isSaving}
      mode={mode}
      setEditor={setEditor}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(editor);
      }}
    />
  );
}

describe("WorkoutEditor", () => {
  it("reduces an unmatched Strava edit to one plan dropdown with an explicit save", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const session: PerformedSession = {
      id: "session-1",
      athleteAccountId: "athlete-1",
      occurredAt: "2026-07-15T06:00:00",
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
      totalDurationSeconds: 2700
    };
    const workout: Workout = {
      id: "workout-1",
      trainingWeekId: "week-1",
      athleteAccountId: "athlete-1",
      plannedDate: "2026-07-15",
      title: "Easy five",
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
      status: "planned"
    };

    function MatchHarness() {
      const [plannedWorkoutId, setPlannedWorkoutId] = useState("");
      return (
        <WorkoutEditor
          editor={{ ...defaultForm(workout.plannedDate), id: workout.id }}
          error={null}
          isSaving={false}
          stravaMatch={{ session, plannedWorkoutId }}
          stravaMatchOnly
          workouts={[workout]}
          setEditor={vi.fn()}
          setStravaMatch={setPlannedWorkoutId}
          onSaveStravaMatch={onSave}
          onClose={vi.fn()}
          onSubmit={(event) => {
            event.preventDefault();
          }}
        />
      );
    }

    render(<MatchHarness />);

    expect(screen.getByRole("heading", { name: "Edit Strava match" })).toBeVisible();
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    expect(screen.queryByText("Outcome")).not.toBeInTheDocument();
    expect(screen.queryByText("Actual intensity")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save match" })).toBeVisible();
    await user.selectOptions(screen.getByLabelText("Strava match"), workout.id);
    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save match" }));

    expect(onSave).toHaveBeenCalledWith(workout.id);
  });

  it("can explicitly confirm that an imported activity was unplanned", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const session: PerformedSession = {
      id: "session-unplanned",
      athleteAccountId: "athlete-1",
      occurredAt: "2026-07-15T06:00:00",
      sport: "cross_training",
      recordings: [{ stravaActivityId: "activity-ride", contributesToTotals: true }],
      manualDistanceMeters: null,
      manualDurationSeconds: null,
      plannedWorkoutId: null,
      prescriptionRevisionId: null,
      association: "unmatched",
      matchProvenance: null,
      outcome: "unresolved",
      intensityCategory: "moderate",
      evidence: "activity_summary",
      assessmentNote: "",
      evidenceChanged: false,
      version: 1,
      totalDistanceMeters: 2896.82,
      totalDurationSeconds: 1014
    };

    render(
      <WorkoutEditor
        editor={defaultForm("2026-07-15")}
        error={null}
        isSaving={false}
        stravaMatch={{ session, plannedWorkoutId: "" }}
        stravaMatchOnly
        workouts={[]}
        setEditor={vi.fn()}
        setStravaMatch={vi.fn()}
        onSaveStravaMatch={onSave}
        onClose={vi.fn()}
        onSubmit={(event) => event.preventDefault()}
      />
    );

    expect(screen.getByLabelText("Strava match")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save match" }));
    expect(onSave).toHaveBeenCalledWith("");
  });

  it("can save a preselected Strava match without changing the dropdown", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const workout: Workout = {
      id: "workout-preselected",
      trainingWeekId: "week-1",
      athleteAccountId: "athlete-1",
      plannedDate: "2026-07-15",
      title: "Easy five",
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
      status: "planned"
    };
    const session: PerformedSession = {
      id: "session-preselected",
      athleteAccountId: "athlete-1",
      occurredAt: "2026-07-15T06:00:00",
      sport: "run",
      recordings: [{ stravaActivityId: "activity-preselected", contributesToTotals: true }],
      manualDistanceMeters: null,
      manualDurationSeconds: null,
      plannedWorkoutId: workout.id,
      prescriptionRevisionId: null,
      association: "associated",
      matchProvenance: "automatic",
      outcome: "unresolved",
      intensityCategory: "easy",
      evidence: "activity_summary",
      assessmentNote: "",
      evidenceChanged: false,
      version: 1,
      totalDistanceMeters: 8046.72,
      totalDurationSeconds: 2700
    };

    render(
      <WorkoutEditor
        editor={{ ...defaultForm(workout.plannedDate), id: workout.id }}
        error={null}
        isSaving={false}
        stravaMatch={{ session, plannedWorkoutId: workout.id }}
        stravaMatchOnly
        workouts={[workout]}
        setEditor={vi.fn()}
        setStravaMatch={vi.fn()}
        onSaveStravaMatch={onSave}
        onClose={vi.fn()}
        onSubmit={(event) => event.preventDefault()}
      />
    );

    expect(screen.getByLabelText("Strava match")).toHaveValue(workout.id);
    expect(screen.getByText("Wed, Jul 15 · 5 mi")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save match" }));

    expect(onSave).toHaveBeenCalledWith(workout.id);
  });

  it("marks workouts that already have a recording and names the combine before saving", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const workout = { id: "wed-easy", plannedDate: "2026-07-15", title: "Morning Easy", sport: "run" } as Workout;
    const base = {
      athleteAccountId: "athlete-1", sport: "run", manualDistanceMeters: null, manualDurationSeconds: null,
      prescriptionRevisionId: null, matchProvenance: "user_confirmed", intensityCategory: "easy",
      evidence: "activity_summary", assessmentNote: "", evidenceChanged: false, version: 1, totalDurationSeconds: 1800
    } as const;
    const wednesday = { ...base, id: "wed", occurredAt: "2026-07-15T06:00:00", recordings: [], plannedWorkoutId: workout.id, association: "associated", outcome: "as_planned", totalDistanceMeters: 5 * 1609.344 } as PerformedSession;
    const thursday = { ...base, id: "thu", occurredAt: "2026-07-16T06:00:00", recordings: [], plannedWorkoutId: null, association: "unmatched", outcome: "unplanned", totalDistanceMeters: 3 * 1609.344 } as PerformedSession;

    function Harness() {
      const [plannedWorkoutId, setPlannedWorkoutId] = useState("");
      return (
        <WorkoutEditor
          editor={defaultForm("2026-07-16")}
          error={null}
          isSaving={false}
          stravaMatch={{ session: thursday, plannedWorkoutId }}
          stravaMatchOnly
          workouts={[workout]}
          matchedSessionsByWorkout={{ [workout.id]: wednesday }}
          setEditor={vi.fn()}
          setStravaMatch={setPlannedWorkoutId}
          onSaveStravaMatch={onSave}
          onClose={vi.fn()}
          onSubmit={(event) => event.preventDefault()}
        />
      );
    }
    render(<Harness />);

    expect(screen.getByRole("option", { name: /Morning Easy — has a 5 mi recording/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Strava match"), workout.id);

    expect(screen.getByRole("note")).toHaveTextContent("one 8 mi session on Wed, Jul 15");
    await user.click(screen.getByRole("button", { name: "Combine runs" }));
    expect(onSave).toHaveBeenCalledWith(workout.id);
  });

  it("edits and submits a complete workout", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<EditorHarness onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText("Title"), "Tempo intervals");
    await user.selectOptions(screen.getByLabelText("Session type"), "run:tempo");
    await user.type(screen.getByLabelText("Miles"), "7.5");
    await user.type(screen.getByLabelText("Duration (minutes)"), "55");
    await user.click(screen.getByRole("button", { name: /More options/ }));
    await user.type(screen.getByLabelText("Purpose"), "Threshold development");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Tempo intervals",
        workoutType: "tempo",
        intensityCategory: "workout",
        plannedDistance: "7.5",
        plannedDuration: "55",
        plannedPace: "7:20",
        purpose: "Threshold development"
      })
    );
  });

  it("saves a duration-only session using decimal minutes on a phone keyboard", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<EditorHarness onSave={onSave} onClose={vi.fn()} />);
    const duration = screen.getByLabelText("Duration (minutes)");
    expect(duration).toHaveAttribute("inputmode", "decimal");
    expect(duration).not.toHaveAttribute("pattern");
    await user.type(duration, "45.5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(formToPayload(onSave.mock.calls[0][0])).toMatchObject({ plannedDuration: 2730, plannedDistance: null });
  });

  it("displays persisted seconds as minutes and preserves them when untouched", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<EditorHarness initialEditor={{ ...defaultForm("2026-07-13"), plannedDuration: "1:02:03" }} onSave={onSave} onClose={vi.fn()} />);
    expect(screen.getByLabelText("Duration (minutes)")).toHaveValue(62.05);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(formToPayload(onSave.mock.calls[0][0]).plannedDuration).toBe(3723);
  });

  it("derives the sport and intensity from one session type choice", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<EditorHarness onSave={onSave} onClose={vi.fn()} />);

    expect(screen.queryByLabelText("Intensity")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Session type"), "strength:strength");
    await user.type(screen.getByLabelText("Title"), "Gym session");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        sport: "strength",
        workoutType: "strength",
        intensityCategory: "strength"
      })
    );
  });

  it("allows a workout to be submitted without a custom title", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<EditorHarness onSave={onSave} onClose={vi.fn()} />);

    expect(screen.getByLabelText("Title")).not.toBeRequired();
    expect(screen.getByPlaceholderText("Easy run")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledOnce();
  });

  it("does not add helper clutter beneath the workout name", () => {
    render(<EditorHarness mode="template" onSave={vi.fn()} onClose={vi.fn()} />);

    expect(screen.queryByText("Use a short, searchable name.")).not.toBeInTheDocument();
  });

  it("calculates pace from miles and time", async () => {
    const user = userEvent.setup();
    render(<EditorHarness onSave={vi.fn()} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText("Miles"), "6");
    await user.type(screen.getByLabelText("Duration (minutes)"), "48");

    expect(screen.getByText("8:00/mi")).toBeVisible();
    expect(screen.queryByLabelText("Pace (/mi)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /More options/ }));
    expect(screen.getByLabelText("Pace (/mi)")).toHaveValue("8:00");
  });

  it("calculates time from miles and pace", async () => {
    const user = userEvent.setup();
    render(<EditorHarness onSave={vi.fn()} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText("Miles"), "5");
    await user.click(screen.getByRole("button", { name: /More options/ }));
    await user.type(screen.getByLabelText("Pace (/mi)"), "8:30");

    expect(screen.getByLabelText("Duration (minutes)")).toHaveValue(42.5);
  });

  it("calculates miles from time and pace", async () => {
    const user = userEvent.setup();
    render(<EditorHarness onSave={vi.fn()} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText("Duration (minutes)"), "45");
    await user.click(screen.getByRole("button", { name: /More options/ }));
    await user.type(screen.getByLabelText("Pace (/mi)"), "9:00");

    expect(screen.getByLabelText("Miles")).toHaveValue(5);
  });

  it("closes without submitting", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<EditorHarness onSave={onSave} onClose={onClose} />);

    await user.click(screen.getByTitle("Close"));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("disables and relabels submit while saving and shows a save failure", () => {
    render(
      <EditorHarness
        error="Workout save failed."
        isSaving
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByTitle("Close")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Workout save failed.");
  });

  it("keeps a migrated one-step prescription compact until the runner edits it", async () => {
    const user = userEvent.setup();
    render(
      <EditorHarness
        initialEditor={{
          ...defaultForm("2026-07-13"),
          id: "workout-1",
          title: "Easy 10",
          plannedDistance: "10",
          prescription: {
            blocks: [
              {
                kind: "step",
                role: "other",
                extent: "distance",
                distanceMeters: 16093.44,
                displayUnit: "mi",
                supportingTargets: [],
                notes: ""
              }
            ]
          }
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.queryByRole("region", { name: "Workout steps" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Step 1 role")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Miles")).toHaveValue(10);

    await user.click(screen.getByRole("button", { name: "Add intervals" }));

    expect(screen.getByLabelText("Step 1 amount")).toHaveValue(10);
    expect(screen.getByRole("button", { name: "Remove intervals" })).toBeVisible();
  });

  it("shows repeat children, supports nested groups, and omits final-recovery controls", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EditorHarness
        initialEditor={{
          ...defaultForm("2026-07-13"),
          prescription: {
            blocks: [{
              kind: "repeat",
              repetitions: 4,
              recoveryAfterFinal: false,
              notes: "",
              steps: [
                {
                  kind: "step",
                  role: "work",
                  extent: "distance",
                  distanceMeters: 1000,
                  displayUnit: "km",
                  supportingTargets: [],
                  notes: ""
                },
                {
                  kind: "step",
                  role: "recovery",
                  extent: "duration",
                  durationSeconds: 120,
                  displayUnit: "min",
                  supportingTargets: [],
                  notes: ""
                }
              ]
            }]
          }
        }}
        onSave={onSave}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("dialog", { name: "Workout editor" })).toHaveClass("workout-editor-panel");
    expect(screen.queryByLabelText("Miles")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Duration (minutes)")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Pace (/mi)")).not.toBeInTheDocument();
    const totals = screen.getByRole("region", { name: "Totals from workout structure" });
    expect(within(totals).getByText("~3.1 mi")).toBeVisible();
    expect(within(totals).getByText("~28 min")).toBeVisible();

    // The steps are the workout, so they show without opening More options.
    const steps = screen.getByRole("region", { name: "Workout steps" });
    expect(within(steps).getByText(/^4 × 1 km Work/)).toBeVisible();
    await user.click(within(steps).getByRole("button", { name: "Edit" }));

    const repetitions = screen.getByLabelText("Repeat 1 times");
    expect(repetitions).toHaveValue(4);
    expect(screen.getByLabelText("Step 1.1 role")).toHaveValue("work");
    expect(screen.getByLabelText("Step 1.2 role")).toHaveValue("recovery");
    expect(screen.queryByText("Include recovery after final repetition")).not.toBeInTheDocument();

    await user.click(within(screen.getByRole("group", { name: "Repeat 1" })).getAllByRole("button", { name: "Add repeat" })[0]);
    expect(screen.getByLabelText("Repeat 1.3 times")).toHaveValue(5);
    expect(screen.getByLabelText("Step 1.3.1 role")).toHaveValue("work");
    await user.selectOptions(screen.getByLabelText("Step 1.3.1 role"), "cooldown");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const savedRepeat = onSave.mock.calls[0][0].prescription.blocks[0];
    expect(savedRepeat.steps[0]).toMatchObject({ extent: "distance", distanceMeters: 1000, displayUnit: "km" });
    expect(savedRepeat.steps[1]).toMatchObject({ extent: "duration", durationSeconds: 120, displayUnit: "min" });

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      prescription: expect.objectContaining({
        blocks: [expect.objectContaining({
          kind: "repeat",
          steps: expect.arrayContaining([
            expect.objectContaining({
              kind: "repeat",
              recoveryAfterFinal: false,
              steps: expect.arrayContaining([expect.objectContaining({ role: "cooldown" })])
            })
          ])
        })]
      })
    }));
  });

  it("lets a step's amount and a repeat count be cleared and retyped", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EditorHarness
        initialEditor={{
          ...defaultForm("2026-07-13"),
          prescription: {
            blocks: [{
              kind: "repeat",
              repetitions: 4,
              recoveryAfterFinal: false,
              notes: "",
              steps: [{
                kind: "step",
                role: "work",
                extent: "distance",
                distanceMeters: 1609.344,
                displayUnit: "mi",
                supportingTargets: [],
                notes: ""
              }]
            }]
          }
        }}
        onSave={onSave}
        onClose={vi.fn()}
      />
    );

    await user.click(within(screen.getByRole("region", { name: "Workout steps" })).getByRole("button", { name: "Edit" }));
    const repetitions = screen.getByLabelText("Repeat 1 times");
    await user.clear(repetitions);
    expect(repetitions).toHaveValue(null);
    await user.type(repetitions, "6");
    expect(repetitions).toHaveValue(6);

    const amount = screen.getByLabelText("Step 1.1 amount");
    await user.clear(amount);
    await user.type(amount, "0.5");
    expect(amount).toHaveValue(0.5);

    // Picking a unit keeps the number that was typed.
    await user.clear(amount);
    await user.type(amount, "400");
    await user.selectOptions(screen.getByLabelText("Step 1.1 unit"), "m");
    expect(screen.getByLabelText("Step 1.1 amount")).toHaveValue(400);

    await user.click(screen.getByRole("button", { name: "Save" }));
    const savedRepeat = onSave.mock.calls[0][0].prescription.blocks[0];
    expect(savedRepeat.repetitions).toBe(6);
    expect(savedRepeat.steps[0]).toMatchObject({ extent: "distance", distanceMeters: 400, displayUnit: "m" });
  });

  it("reverts an amount left empty to the step's last valid value", async () => {
    const user = userEvent.setup();
    render(
      <EditorHarness
        initialEditor={{
          ...defaultForm("2026-07-13"),
          prescription: {
            blocks: [
              { kind: "step", role: "warmup", extent: "duration", durationSeconds: 600, displayUnit: "min", supportingTargets: [], notes: "" },
              { kind: "step", role: "work", extent: "distance", distanceMeters: 3218.688, displayUnit: "mi", supportingTargets: [], notes: "" }
            ]
          }
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );

    await user.click(within(screen.getByRole("region", { name: "Workout steps" })).getByRole("button", { name: "Edit" }));
    const amount = screen.getByLabelText("Step 1 amount");
    expect(amount).toHaveValue(10);
    await user.clear(amount);
    await user.tab();
    expect(amount).toHaveValue(10);
  });

  it("moves focus to the first step when intervals start and back when they are removed", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<EditorHarness onSave={vi.fn()} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Add intervals" }));
    expect(screen.getByLabelText("Step 1 role")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Remove intervals" }));
    expect(confirm).toHaveBeenCalledWith("Remove all steps from this workout?");
    expect(screen.getByRole("button", { name: "Add intervals" })).toHaveFocus();
    confirm.mockRestore();
  });
});
