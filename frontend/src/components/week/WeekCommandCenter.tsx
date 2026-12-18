import {
  CalendarDays,
  CheckCircle2,
  Copy,
  Target,
  Trash2
} from "lucide-react";
import type {
  WeekActionViewModel,
  WeekCommandCenterViewModel,
  WeekMode,
  WeekProgressViewModel
} from "../../features/weekGoals/buildWeekCommandCenterViewModel";
import { formatMileageGap, formatMileageProgress, formatNumber } from "../../lib/formatters";

type WeekCommandCenterProps = {
  viewModel: WeekCommandCenterViewModel;
  onAction: (actionId: string) => void;
};

export function WeekCommandCenter({ onAction, viewModel }: WeekCommandCenterProps) {
  const header = (
    <header className="week-command-header">
      <div className="week-command-title">
        <div className="week-command-meta">
          {viewModel.purposeTag ? <p className="eyebrow">{viewModel.purposeTag}</p> : null}
          {viewModel.modeLabel ? <span className="week-command-mode">{viewModel.modeLabel}</span> : null}
        </div>
        <h1>{viewModel.title}</h1>
      </div>
      {viewModel.actionButtons.length ? (
        <div className="week-command-actions" aria-label="Week actions">
          {viewModel.actionButtons.map((action) => (
            <WeekActionButton action={action} key={action.id} onAction={onAction} />
          ))}
        </div>
      ) : null}
    </header>
  );

  if (viewModel.isUnplanned) {
    return (
      <section className={`week-command-center week-command-center--${viewModel.mode} week-command-center--unplanned`} aria-label="Week slate">
        {header}
        <div className="week-empty-planning-state">
          <strong>{viewModel.mode === "review" ? "Nothing logged." : "Nothing planned yet."}</strong>
        </div>
      </section>
    );
  }

  // The week's goals sit in their own card right below, so the header keeps to the week's progress.
  return (
    <section className={`week-command-center week-command-center--${viewModel.mode}`} aria-label="Week slate summary">
      {header}
      {viewModel.narrative ? (
        <div className="week-slate-context">
          <span>Notes</span>
          <strong>{viewModel.narrative}</strong>
        </div>
      ) : null}
      <WeekProgress mode={viewModel.mode} progress={viewModel.progress} />
    </section>
  );
}

function WeekProgress({
  mode,
  progress
}: {
  mode: WeekMode;
  progress: WeekProgressViewModel;
}) {
  const targetMiles = progress.targetMiles ?? 0;
  // An upcoming week without a chosen target is described by what is scheduled, not by 0 completed.
  const leadsWithSchedule = mode === "planning" && progress.targetMiles === null && progress.completedMiles === 0;
  // With no runs scheduled, count the sessions instead of headlining "0 mi".
  const primaryValue = leadsWithSchedule
    ? progress.scheduledMiles > 0 || progress.scheduledSessions === 0
      ? `${formatNumber(progress.scheduledMiles)} mi scheduled`
      : `${progress.scheduledSessions} session${progress.scheduledSessions === 1 ? "" : "s"} scheduled`
    : formatMileageProgress(progress.completedMiles, progress.targetMiles);
  const showScheduled =
    mode !== "review" && progress.scheduledMiles > 0 && !leadsWithSchedule;
  // With nothing left to run, the finish is just what is done; saying it twice adds nothing.
  const showProjected = showScheduled;
  const deltaLabel = formatMileageGap(progress.projectedMiles, progress.targetMiles);
  const deltaClass =
    progress.deltaMiles === null || Math.abs(progress.deltaMiles) < 0.05
      ? "neutral"
        : progress.deltaMiles > 0
        ? "above"
        : "below";
  const completedSessionsLabel = `${progress.completedSessions} session${progress.completedSessions === 1 ? "" : "s"}`;
  const showDetails = showScheduled || showProjected || Boolean(deltaLabel);

  return (
    <section className="week-progress" aria-label="Week progress">
      <div className="week-progress-heading">
        <p>
          <strong>{primaryValue}</strong>
          {mode !== "planning" ? (
            <span className="week-progress-session-count">{completedSessionsLabel}</span>
          ) : null}
        </p>
      </div>
      {progress.progressPercent !== null ? (
        <div
          aria-label={`${formatNumber(progress.completedMiles)} of ${formatNumber(targetMiles)} target miles completed`}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(progress.progressPercent)}
          className="week-progress-track"
          role="progressbar"
        >
          <span style={{ width: `${progress.progressPercent}%` }} />
        </div>
      ) : null}
      {showDetails ? (
        <div className="week-progress-details">
          {showScheduled ? <span>{formatNumber(progress.scheduledMiles)} mi to go</span> : null}
          {showProjected ? <span>Projected finish {formatNumber(progress.projectedMiles)} mi</span> : null}
          {deltaLabel ? <span className={`week-progress-delta week-progress-delta--${deltaClass}`}>{deltaLabel}</span> : null}
        </div>
      ) : null}
    </section>
  );
}

function WeekActionButton({
  action,
  onAction
}: {
  action: WeekActionViewModel;
  onAction: (actionId: string) => void;
}) {
  const Icon = iconForAction(action.icon);
  return (
    <button
      className={`week-action-button week-action-button--${action.variant}`}
      disabled={action.disabled}
      title={action.tooltip ?? action.label}
      type="button"
      onClick={() => onAction(action.id)}
    >
      <Icon size={15} />
      <span>{action.label}</span>
    </button>
  );
}

function iconForAction(icon?: string) {
  if (icon === "copy") {
    return Copy;
  }
  if (icon === "calendar") {
    return CalendarDays;
  }
  if (icon === "trash") {
    return Trash2;
  }
  if (icon === "check") {
    return CheckCircle2;
  }
  return Target;
}
