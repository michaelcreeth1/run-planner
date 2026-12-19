import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Copy, Library, Pencil, Plus, Repeat2, Save, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes } from "react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { formatApproxDuration, formatNumber, formatPrescriptionBlock, formatShortDate, formatWeekday } from "../../lib/formatters";
import type { PerformedSession, PrescriptionBlock, PrescriptionStep, TrainingPaceEstimate, Workout, WorkoutForm } from "../../types/domain";
import { sessionTypeForWorkout, sessionTypeGroups, sessionTypes } from "../../lib/options";
import { isStructuredPrescription, prescriptionTotals } from "../../lib/prescriptions";
import { durationMinutesInput, recalculateWorkoutMetrics, type WorkoutMetricField } from "../../lib/workoutMetrics";

export function WorkoutEditor({
  editor,
  error,
  isSaving,
  isSavingToLibrary = false,
  stravaMatch = null,
  stravaMatchOnly = false,
  workouts = [],
  matchedSessionsByWorkout = {},
  mode = "scheduled",
  trainingPaceEstimate,
  templateTags = [],
  setTemplateTags,
  setEditor,
  setStravaMatch,
  onSaveStravaMatch,
  onSaveToLibrary,
  onSubmit,
  onClose
}: {
  editor: WorkoutForm;
  error: string | null;
  isSaving: boolean;
  isSavingToLibrary?: boolean;
  stravaMatch?: { session: PerformedSession; plannedWorkoutId: string } | null;
  stravaMatchOnly?: boolean;
  workouts?: Workout[];
  matchedSessionsByWorkout?: Record<string, PerformedSession>;
  mode?: "scheduled" | "template";
  trainingPaceEstimate?: TrainingPaceEstimate;
  templateTags?: string[];
  setTemplateTags?: (tags: string[]) => void;
  setEditor: (editor: WorkoutForm) => void;
  setStravaMatch?: (plannedWorkoutId: string) => void;
  onSaveStravaMatch?: (plannedWorkoutId: string) => void;
  onSaveToLibrary?: () => Promise<boolean>;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}) {
  const selectedSessionType = sessionTypeForWorkout(editor);
  const drawerRef = useRef<HTMLElement | null>(null);
  const initialEditorSnapshotRef = useRef(JSON.stringify(editor));
  const initialStravaMatchRef = useRef(stravaMatch?.plannedWorkoutId ?? "");
  const [structureOpen, setStructureOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(mode === "template");
  const [savedToLibrary, setSavedToLibrary] = useState(false);
  const [tagInput, setTagInput] = useState(() => templateTags.join(", "));
  const isBusy = isSaving || isSavingToLibrary;
  const hasStructuredPrescription = isStructuredPrescription(editor.prescription);
  const derivedTotals = hasStructuredPrescription && editor.prescription
    ? prescriptionTotals(editor.prescription, {
      easyPaceSecondsPerMile: trainingPaceEstimate?.easyPaceSecondsPerMile,
      workoutType: editor.workoutType
    })
    : null;

  useEffect(() => {
    setSavedToLibrary(false);
  }, [editor]);

  // Starting or removing intervals swaps the control that was clicked, so put focus where the work continues.
  const pendingFocusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingFocusRef.current) return;
    drawerRef.current?.querySelector<HTMLElement>(pendingFocusRef.current)?.focus();
    pendingFocusRef.current = null;
  });

  function handleClose() {
    if (isBusy) {
      return;
    }
    const matchChanged = (stravaMatch?.plannedWorkoutId ?? "") !== initialStravaMatchRef.current;
    if (
      (JSON.stringify(editor) !== initialEditorSnapshotRef.current || matchChanged) &&
      !window.confirm("Discard unsaved changes?")
    ) {
      return;
    }
    onClose();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (stravaMatchOnly) {
      event.preventDefault();
      saveStravaMatch();
      return;
    }
    onSubmit(event);
  }

  function saveStravaMatch() {
    if (isBusy) {
      return;
    }
    onSaveStravaMatch?.(stravaMatch?.plannedWorkoutId ?? "");
  }

  useModalDialog({ dialogRef: drawerRef, onDismiss: handleClose });

  async function saveToLibrary() {
    if (!onSaveToLibrary || isBusy) return;
    if (await onSaveToLibrary()) {
      setSavedToLibrary(true);
    }
  }

  function setMetric(field: WorkoutMetricField, value: string) {
    setEditor(recalculateWorkoutMetrics({ ...editor, [field]: value }, field));
  }

  function newStep(role: PrescriptionStep["role"] = "other"): PrescriptionStep {
    return {
      kind: "step",
      role,
      extent: "distance",
      distanceMeters: role === "recovery" ? 400 : 1609.344,
      displayUnit: "mi",
      supportingTargets: [],
      notes: ""
    };
  }

  function newRepeatGroup(): PrescriptionBlock {
    return {
      kind: "repeat",
      repetitions: 5,
      recoveryAfterFinal: false,
      notes: "",
      steps: [
        newStep("work"),
        {
          ...newStep("recovery"),
          extent: "duration",
          distanceMeters: null,
          durationSeconds: 120,
          displayUnit: "min"
        }
      ]
    };
  }

  function updateBlocks(updater: (blocks: PrescriptionBlock[]) => PrescriptionBlock[]) {
    setEditor({ ...editor, prescription: { blocks: updater(editor.prescription?.blocks ?? []) } });
  }

  function transformBlocksAtPath(
    blocks: PrescriptionBlock[],
    parentPath: number[],
    updater: (children: PrescriptionBlock[]) => PrescriptionBlock[]
  ): PrescriptionBlock[] {
    if (!parentPath.length) {
      return updater(blocks);
    }
    const [parentIndex, ...remainingPath] = parentPath;
    return blocks.map((block, index) =>
      index === parentIndex && block.kind === "repeat"
        ? { ...block, steps: transformBlocksAtPath(block.steps, remainingPath, updater) }
        : block
    );
  }

  function updateBlocksAtPath(
    parentPath: number[],
    updater: (children: PrescriptionBlock[]) => PrescriptionBlock[]
  ) {
    updateBlocks((blocks) => transformBlocksAtPath(blocks, parentPath, updater));
  }

  function updateBlockAtPath(
    path: number[],
    updater: (block: PrescriptionBlock) => PrescriptionBlock
  ) {
    const parentPath = path.slice(0, -1);
    const blockIndex = path.at(-1);
    if (blockIndex === undefined) return;
    updateBlocksAtPath(parentPath, (blocks) =>
      blocks.map((block, index) => index === blockIndex ? updater(block) : block)
    );
  }

  function updateStep(path: number[], updates: Partial<PrescriptionStep>) {
    updateBlockAtPath(path, (block) => block.kind === "step" ? { ...block, ...updates } : block);
  }

  function moveBlock(path: number[], direction: -1 | 1) {
    const parentPath = path.slice(0, -1);
    const blockIndex = path.at(-1);
    if (blockIndex === undefined) return;
    updateBlocksAtPath(parentPath, (blocks) => {
      const index = blockIndex;
      const target = index + direction;
      if (target < 0 || target >= blocks.length) return blocks;
      const next = [...blocks];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function duplicateBlock(path: number[]) {
    const parentPath = path.slice(0, -1);
    const blockIndex = path.at(-1);
    if (blockIndex === undefined) return;
    updateBlocksAtPath(parentPath, (blocks) => [
      ...blocks.slice(0, blockIndex + 1),
      structuredClone(blocks[blockIndex]),
      ...blocks.slice(blockIndex + 1)
    ]);
  }

  function removeBlock(path: number[]) {
    const parentPath = path.slice(0, -1);
    const blockIndex = path.at(-1);
    if (blockIndex === undefined) return;
    updateBlocksAtPath(parentPath, (blocks) => blocks.filter((_, index) => index !== blockIndex));
  }

  function addBlock(parentPath: number[], block: PrescriptionBlock) {
    updateBlocksAtPath(parentPath, (blocks) => [...blocks, block]);
  }

  function blockNumber(path: number[]) {
    return path.map((index) => index + 1).join(".");
  }

  function setStepAmount(path: number[], step: PrescriptionStep, amount: number) {
    if (step.extent === "distance") {
      updateStep(path, { distanceMeters: amount * metersPerUnit(step.displayUnit) });
    } else if (step.extent === "duration") {
      updateStep(path, { durationSeconds: Math.round(amount * (step.displayUnit === "sec" ? 1 : 60)) });
    }
  }

  // The number a runner typed stays put when they pick its unit: "400" then "m" means 400 m.
  function setStepUnit(path: number[], step: PrescriptionStep, unit: StepUnit) {
    if (unit === "open") {
      updateStep(path, { extent: "open", distanceMeters: null, durationSeconds: null, displayUnit: null });
      return;
    }
    const typed = step.extent === "open" ? 0 : stepAmount(step);
    const amount = typed > 0 ? typed : defaultAmountForUnit[unit];
    if (unit === "min" || unit === "sec") {
      updateStep(path, { extent: "duration", displayUnit: unit, distanceMeters: null, durationSeconds: Math.round(amount * (unit === "sec" ? 1 : 60)) });
    } else {
      updateStep(path, { extent: "distance", displayUnit: unit, durationSeconds: null, distanceMeters: amount * metersPerUnit(unit) });
    }
  }

  function stepTools(path: number[], index: number, count: number, label: string) {
    return (
      <div className="workout-step__tools">
        <button aria-label={`Move ${label} up`} disabled={index === 0} type="button" onClick={() => moveBlock(path, -1)}><ArrowUp size={15} /></button>
        <button aria-label={`Move ${label} down`} disabled={index === count - 1} type="button" onClick={() => moveBlock(path, 1)}><ArrowDown size={15} /></button>
        <button aria-label={`Duplicate ${label}`} type="button" onClick={() => duplicateBlock(path)}><Copy size={15} /></button>
        <button className="workout-step__remove" aria-label={`Remove ${label}`} type="button" onClick={() => removeBlock(path)}><Trash2 size={15} /></button>
      </div>
    );
  }

  function renderBlocks(blocks: PrescriptionBlock[], parentPath: number[] = []) {
    const nested = parentPath.length > 0;
    return (
      <div className={nested ? "workout-repeat__blocks" : "workout-structure__blocks"}>
        {blocks.map((block, index) => {
          const path = [...parentPath, index];
          const number = blockNumber(path);
          if (block.kind === "step") {
            const label = `step ${number}`;
            const unit: StepUnit = block.extent === "open" ? "open" : block.displayUnit ?? (block.extent === "duration" ? "min" : "mi");
            return (
              <div className="workout-step" key={block.id ?? `step-${number}`} role="group" aria-label={`Step ${number}`}>
                <select className="workout-step__role" aria-label={`Step ${number} role`} value={block.role} onChange={(event) => updateStep(path, { role: event.target.value as PrescriptionStep["role"] })}>
                  <option value="warmup">Warm-up</option><option value="work">Work</option><option value="recovery">Recovery</option><option value="cooldown">Cool-down</option><option value="other">Other</option>
                </select>
                <span className={`workout-step__amount${block.extent === "open" ? " workout-step__amount--open" : ""}`}>
                  {block.extent === "open" ? null : (
                    <DraftNumberInput aria-label={`Step ${number} amount`} value={stepAmount(block)} onCommit={(amount) => setStepAmount(path, block, amount)} />
                  )}
                  <select aria-label={`Step ${number} unit`} value={unit} onChange={(event) => setStepUnit(path, block, event.target.value as StepUnit)}>
                    <option value="mi">mi</option><option value="km">km</option><option value="m">m</option><option value="min">min</option><option value="sec">sec</option><option value="open">Open-ended</option>
                  </select>
                </span>
                <input className="workout-step__guidance" aria-label={`Step ${number} target`} placeholder="Target (optional)" value={block.primaryTarget?.guidance ?? ""} onChange={(event) => updateStep(path, { primaryTarget: event.target.value ? { kind: "guidance", guidance: event.target.value } : null })} />
                {stepTools(path, index, blocks.length, label)}
              </div>
            );
          }

          return (
            <div className="workout-repeat" key={block.id ?? `repeat-${number}`} role="group" aria-label={`Repeat ${number}`}>
              <div className="workout-repeat__header">
                <label className="workout-repeat__count">
                  <span>Repeat</span>
                  <DraftNumberInput
                    aria-label={`Repeat ${number} times`}
                    integer
                    max={100}
                    value={block.repetitions}
                    onCommit={(repetitions) => updateBlockAtPath(path, (item) => item.kind === "repeat" ? { ...item, repetitions } : item)}
                  />
                  <span>times</span>
                </label>
                {stepTools(path, index, blocks.length, `repeat ${number}`)}
              </div>
              <div className="workout-repeat__sequence">
                {renderBlocks(block.steps, path)}
                <div className="workout-repeat__actions">
                  <button type="button" onClick={() => addBlock(path, newStep())}><Plus size={15} /> Add step</button>
                  <button type="button" onClick={() => addBlock(path, newRepeatGroup())}><Repeat2 size={15} /> Add repeat</button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function startIntervals() {
    if (!editor.prescription?.blocks.length) {
      setEditor({ ...editor, prescription: { blocks: [newStep("warmup")] } });
    }
    setStructureOpen(true);
    pendingFocusRef.current = ".workout-step__role";
  }

  function removeIntervals() {
    if (hasStructuredPrescription && !window.confirm("Remove all steps from this workout?")) return;
    setEditor({ ...editor, prescription: null });
    setStructureOpen(false);
    pendingFocusRef.current = ".workout-add-intervals";
  }

  const showStructure = Boolean(editor.prescription?.blocks.length) && (hasStructuredPrescription || structureOpen);
  const structureSection = showStructure && editor.prescription ? (
    <section className="workout-structure" aria-label="Workout steps">
      <div className="workout-structure__heading">
        <h3>Steps</h3>
        <button className="workout-structure__toggle" type="button" aria-expanded={structureOpen} onClick={() => setStructureOpen((open) => !open)}>
          {structureOpen ? <ChevronUp size={16} /> : <Pencil size={14} />}
          {structureOpen ? "Done" : "Edit"}
        </button>
      </div>
      {structureOpen ? (
        <div className="workout-structure__editor">
          {renderBlocks(editor.prescription.blocks)}
          <div className="workout-structure__actions">
            <button type="button" onClick={() => addBlock([], newStep())}><Plus size={15} /> Add step</button>
            <button type="button" onClick={() => addBlock([], newRepeatGroup())}><Repeat2 size={15} /> Add repeat</button>
            <button className="workout-structure__clear" type="button" onClick={removeIntervals}>Remove intervals</button>
          </div>
        </div>
      ) : (
        <ol className="workout-structure__summary">
          {editor.prescription.blocks.map((block, index) => <li key={block.id ?? index}>{formatPrescriptionBlock(block)}</li>)}
        </ol>
      )}
    </section>
  ) : (
    <button className="workout-add-intervals" type="button" onClick={startIntervals}><Plus size={15} /> Add intervals</button>
  );

  const workoutDetails = (
    <div className={`workout-details__content${mode === "template" ? " workout-details__content--flat" : ""}`}>
      {mode === "scheduled" && !hasStructuredPrescription ? (
        <label className="workout-details__pace">
          <span>Pace (/mi)</span>
          <input
            pattern="[0-9]+(:[0-5][0-9])?"
            placeholder="8:30"
            title="Enter pace as minutes:seconds per mile"
            value={editor.plannedPace}
            onChange={(event) => setMetric("plannedPace", event.target.value)}
          />
        </label>
      ) : null}
      <label>
        <span>Purpose</span>
        <input
          value={editor.purpose}
          onChange={(event) => setEditor({ ...editor, purpose: event.target.value })}
        />
      </label>
      <label>
        <span>Instructions</span>
        <textarea
          rows={4}
          value={editor.instructions}
          onChange={(event) => setEditor({ ...editor, instructions: event.target.value })}
        />
      </label>
      {mode === "scheduled" ? <label>
        <span>Notes</span>
        <textarea
          rows={3}
          value={editor.notes}
          onChange={(event) => setEditor({ ...editor, notes: event.target.value })}
        />
      </label> : null}
    </div>
  );

  const selectedWorkout = stravaMatch ? workouts.find((workout) => workout.id === stravaMatch.plannedWorkoutId) ?? null : null;
  const combiningWith = stravaMatch && stravaMatch.plannedWorkoutId ? matchedSessionsByWorkout[stravaMatch.plannedWorkoutId] ?? null : null;
  const stravaMatchField = stravaMatch && setStravaMatch ? (
    <div className="strava-match-field">
      <p className="strava-match-recording">
        <span>Recording</span>
        <strong>{describeRecording(stravaMatch.session)}</strong>
      </p>
      <label>
        <span>Matched workout</span>
        <select
          aria-label="Strava match"
          disabled={isBusy}
          value={stravaMatch.plannedWorkoutId}
          onChange={(event) => setStravaMatch(event.target.value)}
        >
          <option value="">Unplanned</option>
          {workouts.map((workout) => {
            const occupant = matchedSessionsByWorkout[workout.id];
            return (
              <option key={workout.id} value={workout.id}>
                {formatWeekday(workout.plannedDate)} {formatShortDate(workout.plannedDate)} · {workout.title}
                {occupant ? ` — has a ${describeRecordingDistance(occupant)} recording` : ""}
              </option>
            );
          })}
        </select>
      </label>
      {combiningWith && selectedWorkout ? (
        <div className="settings-note settings-note--warning strava-match-combine" role="note">
          <strong>Combines two recordings</strong>
          <span>
            {selectedWorkout.title} already has a {describeRecordingDistance(combiningWith)} recording from{" "}
            {formatSessionDay(combiningWith.occurredAt)}. Saving joins them into{" "}
            one {combinedDistanceLabel(stravaMatch.session, combiningWith)}session on{" "}
            {formatSessionDay(earlierOccurrence(stravaMatch.session, combiningWith))}, and the other day will show no run.
          </span>
        </div>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="editor-backdrop">
      <aside
        aria-label="Workout editor"
        aria-modal="true"
        className={`editor-panel workout-editor-panel${stravaMatchOnly ? " workout-editor-panel--match-only" : ""}`}
        ref={drawerRef}
        role="dialog"
        tabIndex={-1}
      >
        <header>
          <h2>{stravaMatchOnly ? "Edit Strava match" : `${editor.id ? "Edit" : "New"} ${mode === "template" ? "workout" : "session"}`}</h2>
          <div className="workout-editor-header-actions">
            {stravaMatchOnly ? (
              <button
                className="workout-editor-match-save"
                disabled={isBusy}
                type="button"
                onClick={saveStravaMatch}
              >
                <Save size={16} />
                <span>{isSaving ? "Saving…" : combiningWith ? "Combine runs" : "Save match"}</span>
              </button>
            ) : null}
            <button type="button" title="Close" disabled={isBusy} onClick={handleClose}>
              <X size={18} />
            </button>
          </div>
        </header>
        <form aria-busy={isBusy} onSubmit={handleSubmit}>
          {error ? <div className="settings-note settings-note--danger" role="alert">{error}</div> : null}
          {stravaMatchOnly ? (
            <>
              <div className="workout-editor-basics">{stravaMatchField}</div>
            </>
          ) : <>
          <div className={`workout-editor-basics${mode === "template" ? " workout-editor-basics--template" : ""}`}>
            {mode === "scheduled" ? <label>
              <span>Date</span>
              <input
                type="date"
                value={editor.plannedDate}
                onChange={(event) => setEditor({ ...editor, plannedDate: event.target.value })}
              />
            </label> : null}
            <label>
              <span>{mode === "template" ? "Name" : "Title"}</span>
              <input
                aria-label="Title"
                placeholder={selectedSessionType.label}
                value={editor.title}
                onChange={(event) => setEditor({ ...editor, title: event.target.value })}
              />
            </label>
            <label>
              <span>Session type</span>
              <select
                value={selectedSessionType.value}
                onChange={(event) => {
                  const sessionType = sessionTypes.find((option) => option.value === event.target.value);
                  if (sessionType) {
                    setEditor({
                      ...editor,
                      sport: sessionType.sport,
                      workoutType: sessionType.workoutType,
                      intensityCategory: sessionType.intensityCategory
                    });
                  }
                }}
              >
                {sessionTypeGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {mode === "template" ? (
              <label>
                <span>Tags</span>
                <input
                  aria-label="Workout tags"
                  placeholder="threshold, track, marathon"
                  value={tagInput}
                  onChange={(event) => {
                    setTagInput(event.target.value);
                    setTemplateTags?.(
                      event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean)
                    );
                  }}
                />
              </label>
            ) : null}
            {mode === "scheduled" ? stravaMatchField : null}
          </div>
          {derivedTotals ? (
            <section className="workout-derived-totals" aria-label="Totals from workout structure">
              <div>
                <span>Distance</span>
                <strong>{derivedTotals.distanceComplete ? "" : "~"}{formatNumber(derivedTotals.estimatedDistance / 1609.344)} mi</strong>
              </div>
              <div>
                <span>Time</span>
                <strong>{derivedTotals.durationComplete ? "" : "~"}{formatApproxDuration(derivedTotals.estimatedDuration)}</strong>
              </div>
            </section>
          ) : (
            <>
              <div className={`form-grid workout-metrics-grid${mode === "template" ? " form-grid--three" : " workout-metrics-grid--simple"}`}>
                <label>
                  <span>Miles</span>
                  <input
                    min="0"
                    step="0.01"
                    type="number"
                    value={editor.plannedDistance}
                    onChange={(event) => setMetric("plannedDistance", event.target.value)}
                  />
                </label>
                <label>
                  <span>Duration (minutes)</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.016667"
                    step="any"
                    placeholder="45"
                    value={durationMinutesInput(editor.plannedDuration)}
                    onChange={(event) => setMetric("plannedDuration", event.target.value)}
                  />
                </label>
                {mode === "template" ? <label>
                  <span>Pace (/mi)</span>
                  <input
                    pattern="[0-9]+(:[0-5][0-9])?"
                    placeholder="8:30"
                    title="Enter pace as minutes:seconds per mile"
                    value={editor.plannedPace}
                    onChange={(event) => setMetric("plannedPace", event.target.value)}
                  />
                </label> : null}
              </div>
              {mode === "scheduled" ? (
                <p className="workout-metrics-summary">
                  {editor.plannedPace ? <>Calculated pace <strong>{editor.plannedPace}/mi</strong></> : null}
                </p>
              ) : null}
            </>
          )}
          {structureSection}
          {mode === "scheduled" ? (
            <section className={`workout-details${detailsOpen ? " workout-details--open" : ""}`}>
              <button className="workout-details__toggle" type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
                <span>
                  <strong>More options</strong>
                  <small>{hasStructuredPrescription ? "Purpose, instructions, notes" : "Pace, purpose, notes"}</small>
                </span>
                {detailsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {detailsOpen ? workoutDetails : null}
            </section>
          ) : workoutDetails}
          </>}
          {!stravaMatchOnly ? <div className="editor-actions">
            {mode === "scheduled" && editor.id && onSaveToLibrary ? (
              <button className="secondary" disabled={isBusy || savedToLibrary} type="button" onClick={saveToLibrary}>
                {savedToLibrary ? <Check size={17} /> : <Library size={17} />}
                <span>{isSavingToLibrary ? "Saving to library…" : savedToLibrary ? "Saved to library" : "Save to library"}</span>
              </button>
            ) : null}
            <button className="primary" disabled={isBusy} type="submit">
              <Save size={17} />
              <span>
                {isSaving ? "Saving…" : combiningWith ? "Save and combine runs" : "Save"}
              </span>
            </button>
          </div> : null}
        </form>
      </aside>
    </div>
  );
}

function sessionMiles(session: PerformedSession) {
  return session.totalDistanceMeters ? session.totalDistanceMeters / 1609.344 : null;
}

function describeRecordingDistance(session: PerformedSession) {
  const miles = sessionMiles(session);
  return miles ? `${formatNumber(Math.round(miles * 10) / 10)} mi` : session.sport;
}

function formatSessionDay(occurredAt: string) {
  const date = occurredAt.slice(0, 10);
  return `${formatWeekday(date)}, ${formatShortDate(date)}`;
}

function describeRecording(session: PerformedSession) {
  return `${formatSessionDay(session.occurredAt)} · ${describeRecordingDistance(session)}`;
}

function earlierOccurrence(left: PerformedSession, right: PerformedSession) {
  return left.occurredAt <= right.occurredAt ? left.occurredAt : right.occurredAt;
}

function combinedDistanceLabel(left: PerformedSession, right: PerformedSession) {
  const leftMiles = sessionMiles(left);
  const rightMiles = sessionMiles(right);
  return leftMiles && rightMiles ? `${formatNumber(Math.round((leftMiles + rightMiles) * 10) / 10)} mi ` : "";
}

type StepUnit = "mi" | "km" | "m" | "min" | "sec" | "open";

const defaultAmountForUnit: Record<Exclude<StepUnit, "open">, number> = { mi: 1, km: 1, m: 400, min: 5, sec: 30 };

function metersPerUnit(unit: PrescriptionStep["displayUnit"]) {
  return unit === "km" ? 1000 : unit === "m" ? 1 : 1609.344;
}

function stepAmount(step: PrescriptionStep) {
  if (step.extent === "distance") {
    return Math.round(((step.distanceMeters ?? 0) / metersPerUnit(step.displayUnit)) * 100) / 100;
  }
  if (step.extent === "duration") {
    return step.displayUnit === "sec" ? step.durationSeconds ?? 0 : Math.round(((step.durationSeconds ?? 0) / 60) * 100) / 100;
  }
  return 0;
}

// Keeps what the runner is typing (an empty field, "0.") while only valid numbers reach the workout.
function DraftNumberInput({ integer = false, max, value, onCommit, onBlur, ...props }: {
  integer?: boolean;
  max?: number;
  value: number;
  onCommit: (value: number) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "max">) {
  const [text, setText] = useState(String(value));
  const [committed, setCommitted] = useState(value);
  if (committed !== value) {
    setCommitted(value);
    if (Number(text) !== value) setText(String(value));
  }
  return (
    <input
      {...props}
      inputMode={integer ? "numeric" : "decimal"}
      max={max}
      min={integer ? 1 : 0}
      step={integer ? 1 : "any"}
      type="number"
      value={text}
      onBlur={(event) => {
        setText(String(value));
        onBlur?.(event);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const number = Number(next);
        if (next.trim() && Number.isFinite(number) && number > 0 && (!integer || Number.isInteger(number)) && (max === undefined || number <= max)) {
          onCommit(number);
        }
      }}
    />
  );
}
