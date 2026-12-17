import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { fetchJson } from "../../lib/api";
import { addDays, parseDate, startOfWeek, todayDateString } from "../../lib/dates";
import { formatCompactWeekRange } from "../../lib/formatters";
import type { PlanWeekSummary, TrainingWeek } from "../../types/domain";
import type { PlanRule, RuleEvaluation, RuleStatus } from "./ruleEvaluation";
import { savedGoalSentence } from "./goalDrafts";
import { buildPlanRules, evaluateRulesForWeek, inferGoalMetric, ruleStatusLabels, summarizeRuleMatrix } from "./ruleEvaluation";
import { useRuleContext } from "./useRuleContext";

const legendStatuses: RuleStatus[] = ["pass", "warning", "fail", "pending", "override"];
const attentionStatuses = new Set<RuleStatus>(["warning", "fail", "pending"]);
// Pending weeks match every rule, so the row filter only tracks real violations.
const filterStatuses = new Set<RuleStatus>(["warning", "fail"]);

const historyOptions = [0, 4, 8, 12];
const DEFAULT_HISTORY_WEEKS = 8;
// Without a plan the matrix still shows the near future so upcoming weeks read as pending.
const FUTURE_WEEKS_WITHOUT_PLAN = 4;

const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short" });

type MatrixColumn = {
  weekStart: string;
  weekEnd: string;
  summary: PlanWeekSummary | null;
  planWeekNumber: number | null;
  evaluations: RuleEvaluation[];
};

type CellTooltip = {
  evaluation: RuleEvaluation;
  weekLabel: string;
  left: number;
  top: number;
};

export function GoalImpactSection({
  dataRevision = 0,
  isActive = true,
  onSelectWeek
}: {
  dataRevision?: number;
  isActive?: boolean;
  onSelectWeek: (weekStartDate: string) => void;
}) {
  const { plan, defaultGoals, isLoading: contextLoading, error: contextError } = useRuleContext();
  const [historyWeeks, setHistoryWeeks] = useState(DEFAULT_HISTORY_WEEKS);
  const [weeks, setWeeks] = useState<Record<string, TrainingWeek>>({});
  const [weeksError, setWeeksError] = useState<string | null>(null);
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<CellTooltip | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ evaluation: RuleEvaluation; weekLabel: string; weekStart: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const weekHeaderRefs = useRef(new Map<string, HTMLElement>());
  const [focusedWeek, setFocusedWeek] = useState(() => startOfWeek(new Date()));
  const [centerRequest, setCenterRequest] = useState(0);
  const requestedStartsRef = useRef(new Set<string>());
  const loadedRevisionRef = useRef(dataRevision);
  const [reloadToken, setReloadToken] = useState(0);
  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);
  // The grid is analysis, not part of editing goals: it stays folded behind its one-line summary.
  const [isOpen, setIsOpen] = useState(false);
  const currentWeekStart = useMemo(() => startOfWeek(new Date()), []);

  const weekStarts = useMemo(() => {
    if (contextLoading) {
      return [];
    }
    const planStarts = plan?.weekSummaries.map((summary) => summary.weekStartDate) ?? [];
    const anchor = planStarts[0] ?? currentWeekStart;
    const history = Array.from({ length: historyWeeks }, (_, index) => addDays(anchor, -7 * (historyWeeks - index)));
    const forward = planStarts.length
      ? planStarts
      : Array.from({ length: FUTURE_WEEKS_WITHOUT_PLAN + 1 }, (_, index) => addDays(anchor, 7 * index));
    return Array.from(new Set([...history, ...forward, currentWeekStart])).sort();
  }, [contextLoading, plan, currentWeekStart, historyWeeks]);

  // Saved weeks changed elsewhere: reload them the next time the matrix is on screen, keeping the old cells until then.
  useEffect(() => {
    if (!isActive || loadedRevisionRef.current === dataRevision) {
      return;
    }
    loadedRevisionRef.current = dataRevision;
    requestedStartsRef.current.clear();
    setReloadToken((current) => current + 1);
  }, [dataRevision, isActive]);

  useEffect(() => {
    const missing = weekStarts.filter((start) => !requestedStartsRef.current.has(start));
    if (!missing.length) {
      return;
    }
    missing.forEach((start) => requestedStartsRef.current.add(start));
    Promise.all(missing.map((start) => fetchJson<TrainingWeek>(`/api/weeks/${start}`)))
      .then((loadedWeeks) => {
        setWeeks((current) => ({
          ...current,
          ...Object.fromEntries(loadedWeeks.map((week) => [week.weekStartDate, week]))
        }));
        setWeeksError(null);
      })
      .catch((error) => {
        missing.forEach((start) => requestedStartsRef.current.delete(start));
        setWeeksError(error instanceof Error ? error.message : "Could not load the timeframe's weeks.");
      });
  }, [weekStarts, reloadToken]);

  const rules = useMemo(() => buildPlanRules({ defaultGoals, plan }), [defaultGoals, plan]);
  // Saved goals the matrix has no row for, so each one is still accounted for on this page.
  const unchartedGoalLabels = useMemo(() => {
    const chartedMetrics = new Set(
      rules
        .filter((rule) => rule.kind !== "long_run_scheduled" && rule.kind !== "down_week_rhythm")
        .map((rule) => rule.metricKey)
    );
    const activeGoals = [...(plan?.recurringGoals.filter((goal) => !goal.mesocyclePhase) ?? []), ...defaultGoals];
    return Array.from(new Set(
      activeGoals
        .filter((goal) => !chartedMetrics.has(inferGoalMetric(goal)))
        .map((goal) => savedGoalSentence(goal))
        .filter(Boolean)
    ));
  }, [defaultGoals, plan, rules]);
  const allLoaded = weekStarts.length > 0 && weekStarts.every((start) => weeks[start]);

  const matrix = useMemo(() => {
    if (!allLoaded) {
      return null;
    }
    const today = todayDateString();
    const summariesByStart = new Map(plan?.weekSummaries.map((summary) => [summary.weekStartDate, summary]) ?? []);
    const planNumberByStart = new Map(
      plan?.weekSummaries.map((summary, index) => [summary.weekStartDate, index + 1]) ?? []
    );
    const mesocyclesById = new Map(plan?.mesocycles.map((mesocycle) => [mesocycle.id, mesocycle]) ?? []);
    const columns: MatrixColumn[] = weekStarts.map((weekStart) => {
      const week = weeks[weekStart];
      const summary = summariesByStart.get(weekStart) ?? null;
      const mesocycle = summary?.mesocycleId ? mesocyclesById.get(summary.mesocycleId) ?? null : null;
      return {
        weekStart,
        weekEnd: week.weekEndDate,
        summary,
        planWeekNumber: planNumberByStart.get(weekStart) ?? null,
        evaluations: evaluateRulesForWeek(rules, { week, summary, mesocycle }, today)
      };
    });
    return { columns, today };
  }, [allLoaded, plan, weekStarts, weeks, rules]);

  useEffect(() => {
    const scroller = scrollRef.current;
    const header = weekHeaderRefs.current.get(focusedWeek);
    if (!scroller || !header) return;
    const left = header.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    const labelWidth = scroller.querySelector<HTMLElement>(".goal-impact-corner")?.offsetWidth ?? 208;
    scroller.scrollTo?.({
      left: Math.max(0, left - labelWidth - (scroller.clientWidth - labelWidth) / 2 + header.offsetWidth / 2),
      behavior: "instant"
    });
  }, [matrix, focusedWeek, centerRequest, isOpen]);

  function focusWeek(weekStart: string) {
    setFocusedWeek(weekStart);
    setCenterRequest((current) => current + 1);
    setSelectedCell(null);
    setTooltip(null);
  }

  const summary = useMemo(
    () => (matrix ? summarizeRuleMatrix(matrix.columns.flatMap((column) => column.evaluations)) : null),
    [matrix]
  );

  // Weeks where the selected rule needs attention; null means no filter active.
  const affectedWeekStarts = useMemo(() => {
    if (!matrix || !selectedRuleId) {
      return null;
    }
    const affected = new Set(
      matrix.columns
        .filter((column) =>
          column.evaluations.some(
            (evaluation) => evaluation.ruleId === selectedRuleId && filterStatuses.has(evaluation.status)
          )
        )
        .map((column) => column.weekStart)
    );
    return affected.size > 0 ? affected : null;
  }, [matrix, selectedRuleId]);

  // The grid is one tab stop; arrows move between cells. Until a cell is visited, the focused week's first check holds it.
  const tabbableCellKey = useMemo(() => {
    if (!matrix) return null;
    const hasCell = (key: string | null) => Boolean(key && matrix.columns.some((column) =>
      column.evaluations.some((evaluation) => cellKey(evaluation.ruleId, column.weekStart) === key)));
    if (hasCell(activeCellKey)) return activeCellKey;
    const column = matrix.columns.find((candidate) => candidate.weekStart === focusedWeek) ?? matrix.columns[0];
    const evaluation = rules.map((rule) => column?.evaluations.find((candidate) => candidate.ruleId === rule.id)).find(Boolean);
    return column && evaluation ? cellKey(evaluation.ruleId, column.weekStart) : null;
  }, [matrix, activeCellKey, focusedWeek, rules]);

  function handleGridKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const cell = event.target as HTMLElement;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (cell.dataset.row === undefined || !matrix) return;
    const lastCol = matrix.columns.length - 1;
    const moves: Record<string, [number, number, number, number]> = {
      ArrowRight: [row, col + 1, 0, 1],
      ArrowLeft: [row, col - 1, 0, -1],
      ArrowDown: [row + 1, col, 1, 0],
      ArrowUp: [row - 1, col, -1, 0],
      Home: [row, 0, 0, 1],
      End: [row, lastCol, 0, -1]
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    let [nextRow, nextCol] = move;
    const [, , rowStep, colStep] = move;
    // Skip cells where a check does not apply (they are not focusable).
    while (nextRow >= 0 && nextRow < rules.length && nextCol >= 0 && nextCol <= lastCol) {
      const target = event.currentTarget.querySelector<HTMLElement>(`[data-row="${nextRow}"][data-col="${nextCol}"]`);
      if (target) {
        target.focus();
        target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        return;
      }
      nextRow += rowStep;
      nextCol += colStep;
    }
  }

  const error = contextError ?? weeksError;
  const isLoading = contextLoading || (!allLoaded && !error);

  return (
    <section className="settings-card goal-impact-card">
      <header className="settings-card-header goals-section-header">
        <div>
          <h2>How weeks measured up</h2>
          <p className="goal-impact-summary">
            {!error && summary ? (
              summary.evaluatedWeeks
                ? <><strong>{summary.healthyWeeks} of {summary.evaluatedWeeks}</strong> week{summary.evaluatedWeeks === 1 ? "" : "s"} met every goal</>
                : "No weeks to measure yet"
            ) : null}
            <button
              type="button"
              className="text-action"
              aria-expanded={isOpen}
              onClick={() => setIsOpen((current) => !current)}
            >
              {isOpen ? "Hide weeks" : "Show weeks"}
            </button>
          </p>
        </div>
        <div className="goal-impact-controls">
          {isOpen ? <>
          <nav className="goal-impact-week-nav" aria-label="Browse goal impact weeks">
            <button type="button" className="icon-button" aria-label="Previous week" title="Previous week" disabled={weekStarts.indexOf(focusedWeek) <= 0} onClick={() => focusWeek(weekStarts[weekStarts.indexOf(focusedWeek) - 1])}><ChevronLeft size={14} /></button>
            <button type="button" className="text-action" title={formatCompactWeekRange(currentWeekStart, addDays(currentWeekStart, 6))} onClick={() => focusWeek(currentWeekStart)}>Current week</button>
            <button type="button" className="icon-button" aria-label="Next week" title="Next week" disabled={weekStarts.indexOf(focusedWeek) >= weekStarts.length - 1} onClick={() => focusWeek(weekStarts[weekStarts.indexOf(focusedWeek) + 1])}><ChevronRight size={14} /></button>
          </nav>
        <div className="analytics-segmented-control goal-impact-history-control" aria-label="Matrix timeframe">
          <span>History</span>
          <div>
            {historyOptions.map((option) => (
              <button
                key={option}
                type="button"
                className={option === historyWeeks ? "active" : ""}
                onClick={() => setHistoryWeeks(option)}
              >
                {option}w
              </button>
            ))}
          </div>
        </div>
          </> : null}
        </div>
      </header>

      {error ? <div className="settings-note settings-note--danger">{error}</div> : null}
      {isOpen && !error && isLoading ? <div className="settings-note">Loading weeks…</div> : null}

      {isOpen && !error && matrix && summary && matrix.columns.length > 0 ? (
        <>
          <div className="goal-impact-scroll" ref={scrollRef}>
            <div
              className="goal-impact-grid"
              role="grid"
              aria-label="Goal status per week"
              onKeyDown={handleGridKeyDown}
              style={{ gridTemplateColumns: `minmax(172px, 208px) repeat(${matrix.columns.length}, minmax(20px, 1fr))`, minWidth: Math.max(540, 208 + matrix.columns.length * 24) }}
            >
              <span className="goal-impact-corner" role="columnheader" aria-label="Goal" />
              {matrix.columns.map((column, index) => {
                const isCurrent = column.weekStart <= matrix.today && matrix.today <= column.weekEnd;
                const monthLabel = monthLabelFor(column.weekStart, matrix.columns[index - 1]?.weekStart ?? null);
                return (
                  <span
                    key={column.weekStart}
                    ref={(node) => { if (node) weekHeaderRefs.current.set(column.weekStart, node); else weekHeaderRefs.current.delete(column.weekStart); }}
                    role="columnheader"
                    className={`goal-impact-week-label${isCurrent ? " goal-impact-week-label--current" : ""}${
                      affectedWeekStarts && !affectedWeekStarts.has(column.weekStart)
                        ? " goal-impact-week-label--dimmed"
                        : ""
                    }`}
                    title={formatCompactWeekRange(column.weekStart, column.weekEnd)}
                  >
                    {monthLabel ?? (isCurrent ? "•" : "")}
                  </span>
                );
              })}

              <span className="goal-impact-plan-caption" role="rowheader">
                Plan
              </span>
              {matrix.columns.map((column) => {
                const active = column.summary !== null;
                const title = active
                  ? [plan?.name, column.summary?.mesocycleName, `Plan week ${column.planWeekNumber}`]
                      .filter(Boolean)
                      .join(" · ")
                  : "No plan this week";
                return (
                  <span
                    key={column.weekStart}
                    role="gridcell"
                    className={`goal-impact-plan-cell${
                      active ? ` goal-impact-plan-cell--active plan-phase--${column.summary?.mesocyclePhase ?? "base"}` : ""
                    }`}
                    title={title}
                    aria-label={title}
                  />
                );
              })}

              {rules.map((rule, ruleIndex) => (
                <RuleRow
                  key={rule.id}
                  rowIndex={ruleIndex}
                  tabbableCellKey={tabbableCellKey}
                  onActivateCell={setActiveCellKey}
                  affectedWeekStarts={affectedWeekStarts}
                  columns={matrix.columns}
                  isSelected={selectedRuleId === rule.id}
                  isDimmed={selectedRuleId !== null && selectedRuleId !== rule.id}
                  rule={rule}
                  onSelectRule={() => setSelectedRuleId((current) => (current === rule.id ? null : rule.id))}
                  onSelectCell={setSelectedCell}
                  onShowTooltip={setTooltip}
                  onHideTooltip={() => setTooltip(null)}
                />
              ))}
            </div>
          </div>

          {selectedCell ? <div className="goal-impact-cell-detail" role="region" aria-label="Selected goal explanation" aria-live="polite">
            <strong>{selectedCell.evaluation.ruleLabel} · {ruleStatusLabels[selectedCell.evaluation.status]}</strong>
            <small>{[selectedCell.weekLabel, selectedCell.evaluation.originLabel].filter(Boolean).join(" · ")}</small>
            <p>{selectedCell.evaluation.reason}</p>
            {selectedCell.evaluation.metrics ? <small>{selectedCell.evaluation.metrics}</small> : null}
            <div><button type="button" className="text-action" onClick={() => onSelectWeek(selectedCell.weekStart)}>View week</button>
            <button type="button" className="text-action" onClick={() => setSelectedCell(null)}>Close</button></div>
          </div> : null}
          <footer className="goal-impact-legend" aria-hidden="true">
            {legendStatuses.map((status) => (
              <span key={status} className="goal-impact-legend-item">
                <span className={`goal-impact-cell goal-impact-cell--legend goal-impact-cell--${status}`} />
                {ruleStatusLabels[status]}
              </span>
            ))}
            <span className="goal-impact-legend-item">
              <span className="goal-impact-plan-cell goal-impact-plan-cell--active goal-impact-plan-cell--legend plan-phase--base" />
              Plan week
            </span>
          </footer>
          {unchartedGoalLabels.length ? (
            <p className="goal-impact-uncharted">
              Also checked each week: {unchartedGoalLabels.join(" · ")}
            </p>
          ) : null}
        </>
      ) : null}

      {tooltip ? <CellPopover tooltip={tooltip} /> : null}
    </section>
  );
}

function RuleRow({
  affectedWeekStarts,
  columns,
  isDimmed,
  isSelected,
  onHideTooltip,
  onSelectRule,
  onSelectCell,
  onShowTooltip,
  onActivateCell,
  rowIndex,
  rule,
  tabbableCellKey
}: {
  onActivateCell: (key: string) => void;
  rowIndex: number;
  tabbableCellKey: string | null;
  affectedWeekStarts: Set<string> | null;
  columns: MatrixColumn[];
  isDimmed: boolean;
  isSelected: boolean;
  onHideTooltip: () => void;
  onSelectRule: () => void;
  onSelectCell: (cell: { evaluation: RuleEvaluation; weekLabel: string; weekStart: string }) => void;
  onShowTooltip: (tooltip: CellTooltip) => void;
  rule: PlanRule;
}) {
  return (
    <>
      <button
        type="button"
        role="rowheader"
        className={`goal-impact-rule-label${isSelected ? " goal-impact-rule-label--selected" : ""}${
          isDimmed ? " goal-impact-rule-label--dimmed" : ""
        }`}
        title={isSelected ? "Clear highlight" : `Highlight weeks affected by "${rule.label}"`}
        aria-pressed={isSelected}
        onClick={onSelectRule}
      >
        {rule.label}
      </button>
      {columns.map((column, columnIndex) => {
        const evaluation = column.evaluations.find((candidate) => candidate.ruleId === rule.id);
        if (!evaluation) {
          return <span key={column.weekStart} className="goal-impact-cell goal-impact-cell--not_applicable" />;
        }
        const range = formatCompactWeekRange(column.weekStart, column.weekEnd);
        const weekLabel = column.planWeekNumber ? `Plan week ${column.planWeekNumber} · ${range}` : range;
        const dimCell = affectedWeekStarts !== null && !affectedWeekStarts.has(column.weekStart);
        return (
          <button
            key={column.weekStart}
            type="button"
            role="gridcell"
            data-row={rowIndex}
            data-col={columnIndex}
            tabIndex={cellKey(rule.id, column.weekStart) === tabbableCellKey ? 0 : -1}
            className={`goal-impact-cell goal-impact-cell--${evaluation.status}${dimCell ? " goal-impact-cell--dimmed" : ""}`}
            aria-label={`${rule.label}, ${weekLabel}: ${ruleStatusLabels[evaluation.status]}. ${evaluation.reason}`}
            onMouseEnter={(event) => onShowTooltip(buildTooltip(evaluation, weekLabel, event.currentTarget))}
            onFocus={(event) => {
              onActivateCell(cellKey(rule.id, column.weekStart));
              onShowTooltip(buildTooltip(evaluation, weekLabel, event.currentTarget));
            }}
            onMouseLeave={onHideTooltip}
            onBlur={onHideTooltip}
            onClick={() => { onHideTooltip(); onSelectCell({ evaluation, weekLabel, weekStart: column.weekStart }); }}
          />
        );
      })}
    </>
  );
}

function cellKey(ruleId: string, weekStart: string) {
  return `${ruleId}|${weekStart}`;
}

function monthLabelFor(weekStart: string, previousWeekStart: string | null) {
  const month = parseDate(weekStart).getMonth();
  if (previousWeekStart === null || parseDate(previousWeekStart).getMonth() !== month) {
    return monthFormatter.format(parseDate(weekStart));
  }
  return null;
}

function buildTooltip(evaluation: RuleEvaluation, weekLabel: string, cell: HTMLElement): CellTooltip {
  const rect = cell.getBoundingClientRect();
  const halfWidth = Math.min(280, window.innerWidth - 32) / 2;
  return {
    evaluation,
    weekLabel,
    left: Math.min(window.innerWidth - halfWidth - 16, Math.max(halfWidth + 16, rect.left + rect.width / 2)),
    top: rect.top - 8
  };
}

function CellPopover({ tooltip }: { tooltip: CellTooltip }) {
  const { evaluation, weekLabel } = tooltip;
  return (
    <div className="goal-impact-popover" role="tooltip" style={{ left: tooltip.left, top: tooltip.top }}>
      <div className="goal-impact-popover-header">
        <strong>{evaluation.ruleLabel}</strong>
        <span className={`goal-impact-status-pill goal-impact-status-pill--${evaluation.status}`}>
          {ruleStatusLabels[evaluation.status]}
        </span>
      </div>
      <span className="goal-impact-popover-week">{weekLabel}</span>
      {evaluation.originLabel ? <small>{evaluation.originLabel}</small> : null}
      <p>{evaluation.reason}</p>
      {evaluation.metrics ? <small>{evaluation.metrics}</small> : null}
      {attentionStatuses.has(evaluation.status) ? <small className="goal-impact-popover-hint">Select to open the week.</small> : null}
    </div>
  );
}
