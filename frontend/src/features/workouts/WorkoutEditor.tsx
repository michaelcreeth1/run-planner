import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Copy, Library, Plus, Repeat2, Save, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { formatNumber, formatShortDate, formatWeekday } from "../../lib/formatters";
import type { PerformedSession, PrescriptionBlock, PrescriptionStep, TrainingPaceEstimate, Workout, WorkoutForm } from "../../types/domain";
import { sessionTypeForWorkout, sessionTypeGroups, sessionTypes } from "../../lib/options";
import { isStructuredPrescription, prescriptionTotals } from "../../lib/prescriptions";
import { durationMinutesInput, formatDurationSeconds, formatPaceSeconds, recalculateWorkoutMetrics, type WorkoutMetricField } from "../../lib/workoutMetrics";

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
  const paceSampleDescription = trainingPaceEstimate?.sampleSize
    ? `${trainingPaceEstimate.sampleSize} recent ${trainingPaceEstimate.source === "recent_runs" ? "non-workout " : "easy "}run${trainingPaceEstimate.sampleSize === 1 ? "" : "s"}`
    : null;

  useEffect(() => {
    setSavedToLibrary(false);
  }, [editor]);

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

  function structureSummary(blocks: PrescriptionBlock[]) {
    const { steps, repeats } = countStructure(blocks);
    return `${steps} ${steps === 1 ? "segment" : "segments"}${repeats ? ` · ${repeats} repeat ${repeats === 1 ? "set" : "sets"}` : ""}`;
  }

  function countStructure(blocks: PrescriptionBlock[]): { steps: number; repeats: number } {
    return blocks.reduce((total, block) => {
      if (block.kind === "step") return { steps: total.steps + 1, repeats: total.repeats };
      const nested = countStructure(block.steps);
      return { steps: total.steps + nested.steps, repeats: total.repeats + nested.repeats + 1 };
    }, { steps: 0, repeats: 0 });
  }

  function displayValue(step: PrescriptionStep) {
    if (step.extent === "distance") {
      const divisor = step.displayUnit === "km" ? 1000 : step.displayUnit === "m" ? 1 : 1609.344;
      return String(Math.round(((step.distanceMeters ?? 0) / divisor) * 100) / 100);
    }
    if (step.extent === "duration") {
      return String(step.displayUnit === "min" ? (step.durationSeconds ?? 0) / 60 : step.durationSeconds ?? 0);
    }
    return "";
  }

  function setStepExtent(path: number[], step: PrescriptionStep, extent: PrescriptionStep["extent"]) {
    if (extent === "distance") updateStep(path, { extent, distanceMeters: 1609.344, durationSeconds: null, displayUnit: "mi" });
    else if (extent === "duration") updateStep(path, { extent, distanceMeters: null, durationSeconds: 300, displayUnit: "min" });
    else updateStep(path, { extent, distanceMeters: null, durationSeconds: null, displayUnit: null });
  }

  function setStepValue(path: number[], step: PrescriptionStep, value: string) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return;
    if (step.extent === "distance") {
      const multiplier = step.displayUnit === "km" ? 1000 : step.displayUnit === "m" ? 1 : 1609.344;
      updateStep(path, { distanceMeters: number * multiplier });
    } else if (step.extent === "duration") {
      updateStep(path, { durationSeconds: Math.round(number * (step.displayUnit === "min" ? 60 : 1)) });
    }
  }

  function renderBlocks(blocks: PrescriptionBlock[], parentPath: number[] = []) {
    const nested = parentPath.length > 0;
    return (
      <div className={nested ? "workout-repeat__blocks" : "workout-structure__blocks"}>
        {blocks.map((block, index) => {
          const path = [...parentPath, index];
          const number = blockNumber(path);
          if (block.kind === "step") {
            return (
              <article className="workout-step" key={block.id ?? `step-${number}`}>
                <header className="workout-step__header">
                  <strong>Segment {number}</strong>
                  <div className="workout-step__tools">
                    <button aria-label={`Move segment ${number} earlier`} disabled={index === 0} type="button" onClick={() => moveBlock(path, -1)}><ArrowUp size={16} /></button>
                    <button aria-label={`Move segment ${number} later`} disabled={index === blocks.length - 1} type="button" onClick={() => moveBlock(path, 1)}><ArrowDown size={16} /></button>
                    <button aria-label={`Duplicate segment ${number}`} type="button" onClick={() => duplicateBlock(path)}><Copy size={16} /></button>
                    <button className="workout-step__remove" aria-label={`Remove segment ${number}`} type="button" onClick={() => removeBlock(path)}><Trash2 size={16} /></button>
                  </div>
                </header>
                <div className="workout-step__fields">
                  <label><span>Role</span><select aria-label={`Segment ${number} role`} value={block.role} onChange={(event) => updateStep(path, { role: event.target.value as PrescriptionStep["role"] })}>
                    <option value="warmup">Warm-up</option><option value="work">Work</option><option value="recovery">Recovery</option><option value="cooldown">Cool-down</option><option value="other">Other</option>
                  </select></label>
                  <label><span>Extent</span><select aria-label={`Segment ${number} extent`} value={block.extent} onChange={(event) => setStepExtent(path, block, event.target.value as PrescriptionStep["extent"])}>
                    <option value="distance">Distance</option><option value="duration">Duration</option><option value="open">Open-ended</option>
                  </select></label>
                  {block.extent === "open" ? <p className="workout-step__open">No fixed distance or duration.</p> : <label className="workout-step__amount"><span>Amount</span><span className="workout-step__amount-fields">
                    <input aria-label={`Segment ${number} amount`} min="0" step="0.1" type="number" value={displayValue(block)} onChange={(event) => setStepValue(path, block, event.target.value)} />
                    <select aria-label={`Segment ${number} unit`} value={block.displayUnit ?? "mi"} onChange={(event) => updateStep(path, { displayUnit: event.target.value as PrescriptionStep["displayUnit"] })}>
                      {block.extent === "distance" ? <><option value="mi">mi</option><option value="km">km</option><option value="m">m</option></> : <><option value="min">min</option><option value="sec">sec</option></>}
                    </select>
                  </span></label>}
                  <label className="workout-step__guidance"><span>Target or guidance</span><input aria-label={`Segment ${number} guidance`} placeholder="Easy effort, threshold pace, HR ceiling…" value={block.primaryTarget?.guidance ?? ""} onChange={(event) => updateStep(path, { primaryTarget: event.target.value ? { kind: "guidance", guidance: event.target.value } : null })} /></label>
                </div>
              </article>
            );
          }

          return (
            <article className="workout-repeat" key={block.id ?? `repeat-${number}`}>
              <header className="workout-repeat__header">
                <span className="workout-repeat__title">
                  <label className="workout-repeat__badge">
                    <Repeat2 aria-hidden="true" size={16} />
                    <input
                      aria-label={`Repeat set ${number} repetitions`}
                      min="1"
                      max="100"
                      type="number"
                      value={block.repetitions}
                      onChange={(event) => updateBlockAtPath(path, (item) => item.kind === "repeat" ? { ...item, repetitions: Math.max(1, Number(event.target.value)) } : item)}
                    />
                    <span aria-hidden="true">×</span>
                  </label>
                  <strong>Repeat set {number}</strong>
                </span>
                <div className="workout-step__tools">
                  <button aria-label={`Move repeat set ${number} earlier`} disabled={index === 0} type="button" onClick={() => moveBlock(path, -1)}><ArrowUp size={16} /></button>
                  <button aria-label={`Move repeat set ${number} later`} disabled={index === blocks.length - 1} type="button" onClick={() => moveBlock(path, 1)}><ArrowDown size={16} /></button>
                  <button aria-label={`Duplicate repeat set ${number}`} type="button" onClick={() => duplicateBlock(path)}><Copy size={16} /></button>
                  <button className="workout-step__remove" aria-label={`Remove repeat set ${number}`} type="button" onClick={() => removeBlock(path)}><Trash2 size={16} /></button>
                </div>
              </header>
              <div className="workout-repeat__sequence">
                <div className="workout-repeat__sequence-heading">
                  <strong>Repeat these</strong>
                  <span>{block.steps.length} {block.steps.length === 1 ? "part" : "parts"}</span>
                </div>
                {renderBlocks(block.steps, path)}
                <div className="workout-repeat__actions">
                  <button type="button" onClick={() => addBlock(path, newStep())}><Plus size={16} /> Add segment</button>
                  <button type="button" onClick={() => addBlock(path, newRepeatGroup())}><Repeat2 size={16} /> Add repeat set inside</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  const workoutDetails = (
    <div className="workout-details__content">
      {mode === "scheduled" && !hasStructuredPrescription ? (
        <>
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
          <p className="field-help">You can plan by pace instead: enter any two of miles, time, and pace.</p>
        </>
      ) : null}
      <section className={`workout-structure${structureOpen ? " workout-structure--open" : ""}`} aria-label="Workout structure">
        <div className="workout-structure__heading">
          <div>
            <h3>Workout structure</h3>
            <p>Add warm-ups, work intervals, recoveries, and repeat sets.</p>
          </div>
          {editor.prescription ? (
            <button className="workout-structure__toggle" type="button" aria-expanded={structureOpen} onClick={() => setStructureOpen((open) => !open)}>
              {structureOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              {structureOpen ? "Hide" : "Edit"}
            </button>
          ) : (
            <button className="workout-structure__toggle" type="button" onClick={() => {
              setEditor({ ...editor, prescription: { blocks: [newStep("warmup")] } });
              setStructureOpen(true);
            }}>
              <Plus size={16} /> Add intervals
            </button>
          )}
        </div>
        {editor.prescription && !structureOpen ? (
          <p className="workout-structure__summary">{structureSummary(editor.prescription.blocks)}</p>
        ) : null}
        {editor.prescription && structureOpen ? (
          <div className="workout-structure__editor">
            {renderBlocks(editor.prescription.blocks)}
            <div className="workout-structure__actions">
              <button type="button" onClick={() => addBlock([], newStep())}><Plus size={16} /> Add segment</button>
              <button type="button" onClick={() => addBlock([], newRepeatGroup())}><Repeat2 size={16} /> Add repeat set</button>
              <button className="workout-structure__clear" type="button" onClick={() => {
                setEditor({ ...editor, prescription: null });
                setStructureOpen(false);
              }}>Use simple workout</button>
            </div>
          </div>
        ) : null}
      </section>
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
          <strong>This combines two recordings into one session.</strong>
          <span>
            {selectedWorkout.title} already has a {describeRecordingDistance(combiningWith)} recording from{" "}
            {formatSessionDay(combiningWith.occurredAt)}. Saving joins them into{" "}
            one {combinedDistanceLabel(stravaMatch.session, combiningWith)}session on{" "}
            {formatSessionDay(earlierOccurrence(stravaMatch.session, combiningWith))}, and the other day will show no run.
            Only combine files that are parts of the same workout.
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
          <h2>{stravaMatchOnly ? "Edit Strava match" : editor.id ? `Edit ${mode === "template" ? "library workout" : "workout"}` : `New ${mode === "template" ? "library workout" : "workout"}`}</h2>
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
              {combiningWith ? null : (
                <p className="strava-match-confirmation-note">
                  Saving confirms this match, even if it was already selected.
                </p>
              )}
            </>
          ) : <>
          <div className="workout-editor-basics">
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
                <small className="field-help">Separate tags with commas.</small>
              </label>
            ) : null}
            {mode === "scheduled" ? stravaMatchField : null}
          </div>
          {derivedTotals ? (
            <section className="workout-derived-totals" aria-label="Totals from workout structure">
              <header>
                <strong>Estimated workout totals</strong>
                <span>Calculated from every segment.</span>
              </header>
              <div className="workout-derived-totals__grid">
                <div className="workout-derived-total">
                  <span>Distance</span>
                  <strong>{derivedTotals.distanceComplete ? "" : "~"}{Math.round((derivedTotals.estimatedDistance / 1609.344) * 100) / 100} mi</strong>
                  <small>{derivedTotals.distanceComplete ? "Exact from structure" : "Estimated"}</small>
                </div>
                <div className="workout-derived-total">
                  <span>Time</span>
                  <strong>{derivedTotals.durationComplete ? "" : "~"}{formatDurationSeconds(derivedTotals.estimatedDuration)}</strong>
                  <small>{derivedTotals.durationComplete ? "Exact from structure" : "Estimated"}</small>
                </div>
              </div>
              <p>
                Uses {formatPaceSeconds(trainingPaceEstimate?.easyPaceSecondsPerMile ?? 600)}/mi for easy running
                {paceSampleDescription ? ` based on ${paceSampleDescription}` : ""}.
                {derivedTotals.hasOpenEndedExtent ? " Open-ended segments use a role-based duration." : ""}
              </p>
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
                  {editor.plannedPace ? <>Calculated pace <strong>{editor.plannedPace}/mi</strong></> : "Distance or duration is enough; add both to calculate pace."}
                </p>
              ) : <p className="field-help">Distance or duration is enough; add both to calculate pace.</p>}
            </>
          )}
          {mode === "scheduled" ? (
            <section className={`workout-details${detailsOpen ? " workout-details--open" : ""}`}>
              <button className="workout-details__toggle" type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
                <span>
                  <strong>More options</strong>
                  <small>{hasStructuredPrescription ? "Intervals, purpose, instructions, and notes" : "Pace targets, intervals, purpose, instructions, and notes"}</small>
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
                <span>{isSavingToLibrary ? "Saving to library…" : savedToLibrary ? "Saved to workout library" : "Save to workout library"}</span>
              </button>
            ) : null}
            <button className="primary" disabled={isBusy} type="submit">
              <Save size={17} />
              <span>
                {isSaving
                  ? "Saving…"
                  : mode === "template"
                    ? "Save to library"
                    : combiningWith ? "Save and combine runs" : "Save"}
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
