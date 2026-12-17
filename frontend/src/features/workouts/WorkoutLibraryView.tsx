import { AlertTriangle, CalendarPlus, Copy, Library, Pencil, Plus, Search, Trash2 } from "lucide-react";
import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Placeholder } from "../../components/shared/Placeholder";
import { StatusBanner } from "../../components/shared/StatusBanner";
import { fetchJson, toApiErrorPresentation } from "../../lib/api";
import { todayDateString } from "../../lib/dates";
import { defaultForm } from "../../lib/forms";
import { formatNumber } from "../../lib/formatters";
import { prescriptionTotals, templateToWorkoutForm, workoutTemplatePayload } from "../../lib/prescriptions";
import { queryKeys, useTrainingPaceEstimateQuery, useWorkoutTemplatesQuery } from "../../lib/queries";
import { useProfileId } from "../../lib/profileContext";
import { formatDurationSeconds } from "../../lib/workoutMetrics";
import type { TrainingPaceEstimate, WorkoutForm, WorkoutTemplate } from "../../types/domain";
import { WorkoutEditor } from "./WorkoutEditor";
import { TemplatePreviewDialog } from "./ScheduleTemplateDialog";

export function WorkoutLibraryView({ writesBlocked, onSchedule }: { writesBlocked: boolean; onSchedule: (template: WorkoutTemplate) => void }) {
  const profileId = useProfileId();
  const queryClient = useQueryClient();
  const templatesQuery = useWorkoutTemplatesQuery(profileId);
  const trainingPaceEstimateQuery = useTrainingPaceEstimateQuery(profileId);
  const templates = useMemo(() => templatesQuery.data ?? [], [templatesQuery.data]);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<WorkoutForm | null>(null);
  const [preview, setPreview] = useState<WorkoutTemplate | null>(null);
  const [editorTags, setEditorTags] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const queryError = templatesQuery.isError
    ? toApiErrorPresentation(templatesQuery.error, "Could not load the workout library.").detail
    : null;

  const visibleTemplates = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return templates;
    return templates.filter((template) =>
      [template.name, template.workoutType, template.purpose, ...template.tags]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [search, templates]);

  function openNew() {
    setError(null);
    setEditorTags([]);
    setEditor({ ...defaultForm(todayDateString()), title: "", prescription: null });
  }

  function openEdit(template: WorkoutTemplate) {
    setPreview(null);
    setError(null);
    setEditorTags(template.tags);
    setEditor(templateToWorkoutForm(template, todayDateString()));
  }

  async function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    setIsSaving(true);
    setError(null);
    try {
      const payload = workoutTemplatePayload(editor, editorTags);
      await fetchJson(editor.id ? `/api/workout-templates/${editor.id}` : "/api/workout-templates", {
        method: editor.id ? "PATCH" : "POST",
        body: JSON.stringify(payload)
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.workoutTemplates(profileId) });
      setEditor(null);
    } catch (caught) {
      setError(toApiErrorPresentation(caught, "Could not save the library workout.").detail);
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteTemplate(template: WorkoutTemplate) {
    if (!window.confirm(`Delete “${template.name}” from your workout library?`)) return;
    try {
      await fetchJson(`/api/workout-templates/${template.id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: queryKeys.workoutTemplates(profileId) });
    } catch (caught) {
      setError(toApiErrorPresentation(caught, "Could not delete the library workout.").detail);
    }
  }

  async function duplicateTemplate(template: WorkoutTemplate) {
    setError(null);
    try {
      await fetchJson("/api/workout-templates", {
        method: "POST",
        body: JSON.stringify({
          name: `${template.name} copy`,
          workoutType: template.workoutType,
          tags: template.tags,
          prescription: structuredClone(template.prescription),
          purpose: template.purpose,
          instructions: template.instructions
        })
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.workoutTemplates(profileId) });
    } catch (caught) {
      setError(toApiErrorPresentation(caught, "Could not duplicate the library workout.").detail);
    }
  }

  return (
    <section className="workout-library-view">
      <header className="workout-library-header">
        <div>
          <p className="eyebrow">Workout library</p>
          <h2>Reusable workouts</h2>
          <p>Define a workout once, then schedule an independent copy while planning any week.</p>
        </div>
        <button className="primary-button" disabled={writesBlocked} type="button" onClick={openNew}>
          <Plus size={17} /> New workout
        </button>
      </header>

      {error || queryError ? <StatusBanner tone="danger" icon={<AlertTriangle size={18} />} title="Workout library error" detail={error ?? queryError ?? "Could not load the workout library."} /> : null}

      {templatesQuery.data?.length || search ? (
        <label className="workout-library-search">
          <Search size={17} aria-hidden="true" />
          <input aria-label="Search workout library" placeholder="Search by name, type, purpose, or tag" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
      ) : null}

      {templatesQuery.isLoading ? <Placeholder compact icon={<Library size={22} />} title="Loading workout library…" detail="" /> : null}
      {!templatesQuery.isLoading && !templatesQuery.isError && !visibleTemplates.length ? (
        <Placeholder
          compact
          icon={<Library size={22} />}
          title={search ? "No workouts match that search." : "Your workout library is empty."}
          detail={search ? "Try another name, type, purpose, or tag." : "Add your first reusable workout to schedule it from any week."}
          action={search ? (
            <button className="ghost-button ghost-button--compact" type="button" onClick={() => setSearch("")}>Clear search</button>
          ) : null}
        />
      ) : null}
      <div className="workout-library-grid">
        {visibleTemplates.map((template) => (
          <WorkoutTemplateCard
            key={template.id}
            template={template}
            trainingPaceEstimate={trainingPaceEstimateQuery.data}
            onDelete={() => deleteTemplate(template)}
            onDuplicate={() => duplicateTemplate(template)}
            onEdit={() => openEdit(template)}
            onPreview={() => setPreview(template)}
            onSchedule={() => onSchedule(template)}
            writesBlocked={writesBlocked}
          />
        ))}
      </div>

      {preview ? <TemplatePreviewDialog template={preview} writesBlocked={writesBlocked} onClose={() => setPreview(null)} onEdit={() => openEdit(preview)} onSchedule={() => { setPreview(null); onSchedule(preview); }} /> : null}
      {editor ? (
        <WorkoutEditor
          editor={editor}
          error={error}
          isSaving={isSaving}
          mode="template"
          trainingPaceEstimate={trainingPaceEstimateQuery.data}
          setEditor={setEditor}
          templateTags={editorTags}
          setTemplateTags={setEditorTags}
          onSubmit={saveTemplate}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </section>
  );
}

function WorkoutTemplateCard({
  onDelete,
  onDuplicate,
  onEdit,
  onPreview,
  onSchedule,
  template,
  trainingPaceEstimate,
  writesBlocked
}: {
  onDelete: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onPreview: () => void;
  onSchedule: () => void;
  template: WorkoutTemplate;
  trainingPaceEstimate?: TrainingPaceEstimate;
  writesBlocked: boolean;
}) {
  const totals = prescriptionTotals(template.prescription, {
    easyPaceSecondsPerMile: trainingPaceEstimate?.easyPaceSecondsPerMile,
    workoutType: template.workoutType
  });
  return (
    <article className="workout-template-card">
      <div className="workout-template-card__content">
        <div className="workout-template-card__heading">
          <div><h3><button className="workout-template-preview-trigger" aria-label={`View ${template.name}`} type="button" onClick={onPreview}>{template.name}</button></h3><span>{template.workoutType.replaceAll("_", " ")}</span></div>
          <div className="workout-template-card__actions">
            <button aria-label={`Edit ${template.name}`} disabled={writesBlocked} type="button" onClick={onEdit}><Pencil size={15} /></button>
            <button aria-label={`Duplicate ${template.name}`} disabled={writesBlocked} type="button" onClick={onDuplicate}><Copy size={15} /></button>
            <button aria-label={`Delete ${template.name}`} disabled={writesBlocked} type="button" onClick={onDelete}><Trash2 size={15} /></button>
          </div>
        </div>
        {template.purpose ? <p>{template.purpose}</p> : null}
        <div className="workout-template-card__meta">
          <span>{totals.distanceComplete ? "" : "~"}{formatNumber(totals.estimatedDistance / 1609.344)} mi</span>
          <span>{totals.durationComplete ? "" : "~"}{formatDurationSeconds(totals.estimatedDuration)}</span>
          <span>{template.prescription.blocks.length} workout {template.prescription.blocks.length === 1 ? "section" : "sections"}</span>
        </div>
        {template.tags.length ? <div className="workout-template-tags">{template.tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
        <button className="workout-template-schedule" aria-label={`Schedule ${template.name}`} disabled={writesBlocked} type="button" onClick={onSchedule}><CalendarPlus size={14} aria-hidden="true" />Schedule</button>
      </div>
    </article>
  );
}
