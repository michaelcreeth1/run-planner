import { BarChart3, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from "react";
import { Placeholder } from "../../components/shared/Placeholder";
import type { AnalyticsPlanning, AnalyticsWeekSummary } from "../../types/domain";
import { formatNumber, formatShortDate } from "../../lib/formatters";

export function AnalyticsView({
  analytics,
  futureWeeks,
  isLoading,
  lookbackWeeks,
  onSelectWeek,
  setFutureWeeks,
  setLookbackWeeks
}: {
  analytics: AnalyticsPlanning | null;
  futureWeeks: number;
  isLoading: boolean;
  lookbackWeeks: number;
  onSelectWeek: (weekStartDate: string) => void;
  setFutureWeeks: Dispatch<SetStateAction<number>>;
  setLookbackWeeks: Dispatch<SetStateAction<number>>;
}) {
  if (isLoading && !analytics) {
    return <Placeholder title="Trends" icon={<RefreshCw size={22} />} />;
  }

  if (!analytics) {
    return (
      <section className="analytics-view analytics-view--empty">
        <div className="analytics-empty-state">
          <BarChart3 size={24} />
          <div>
            <h2>No mileage history yet</h2>
          </div>
        </div>
      </section>
    );
  }

  const plannedWindowWeeks = analytics.weeks.filter((week) => week.weekStartDate >= analytics.anchorWeekStartDate);
  const recentWeeks = analytics.weeks.filter((week) => week.weekStartDate < analytics.anchorWeekStartDate);
  const visibleWeeks = [...recentWeeks, ...plannedWindowWeeks];

  return (
    <section className="analytics-view" aria-label="Mileage analytics">
      <section className="mileage-chart-panel" aria-label="Weekly mileage chart">
        <header className="mileage-chart-header">
          <h2>Weekly mileage</h2>
          <div className="mileage-chart-controls">
            <SegmentedNumberControl
              label="Past"
              name="Weeks of history"
              options={[8, 12, 16, 24]}
              value={lookbackWeeks}
              onChange={setLookbackWeeks}
            />
            <SegmentedNumberControl
              label="Ahead"
              name="Weeks ahead"
              options={[4, 8, 12]}
              value={futureWeeks}
              onChange={setFutureWeeks}
            />
          </div>
        </header>

        <MileageLineChart
          anchorWeekStartDate={analytics.anchorWeekStartDate}
          baselineMileage={analytics.loadBand.baselineMileage}
          onSelectWeek={onSelectWeek}
          weeks={visibleWeeks}
        />
      </section>
    </section>
  );
}

function SegmentedNumberControl({
  label,
  name,
  onChange,
  options,
  value
}: {
  label: string;
  name: string;
  onChange: Dispatch<SetStateAction<number>>;
  options: number[];
  value: number;
}) {
  return (
    <div className="analytics-segmented-control" role="group" aria-label={name}>
      <span aria-hidden="true">{label}</span>
      <div>
        {options.map((option) => (
          <button
            aria-label={`${option} weeks`}
            aria-pressed={option === value}
            className={option === value ? "active" : ""}
            key={option}
            type="button"
            onClick={() => onChange(option)}
          >
            {option}w
          </button>
        ))}
      </div>
    </div>
  );
}

function MileageLineChart({
  anchorWeekStartDate,
  baselineMileage,
  onSelectWeek,
  weeks
}: {
  anchorWeekStartDate: string;
  baselineMileage: number | null;
  onSelectWeek: (weekStartDate: string) => void;
  weeks: AnalyticsWeekSummary[];
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const graphicRef = useRef<HTMLDivElement>(null);
  const [graphicWidth, setGraphicWidth] = useState(960);
  // Draw at the chart's real width, so labels and dots keep their size on a phone instead of shrinking with it.
  useEffect(() => {
    const element = graphicRef.current;
    if (!element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) {
        setGraphicWidth(Math.round(entry.contentRect.width));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const isCompact = graphicWidth < 600;
  const width = Math.max(280, graphicWidth);
  const height = isCompact ? 240 : 340;
  const padding = isCompact
    ? { bottom: 34, left: 38, right: 16, top: 18 }
    : { bottom: 42, left: 54, right: 28, top: 26 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const maxMileage = Math.max(
    10,
    baselineMileage ?? 0,
    ...weeks.map((week) => Math.max(week.actualMileage, projectedFinish(week), week.targetMileage ?? 0))
  );
  const yStep = niceStep(maxMileage);
  // A little headroom, so the highest week never sits on the top edge.
  const yMax = Math.ceil((maxMileage * 1.05) / yStep) * yStep;
  const actualPoints = weeks
    .filter((week) => week.weekStartDate < anchorWeekStartDate && week.actualMileage > 0)
    .map((week) => ({
      ...chartPoint(week.weekStartDate, week.actualMileage, weeks, yMax, chartWidth, chartHeight, padding),
      mileage: week.actualMileage
    }));
  const currentActualPoint = weeks
    .filter((week) => week.weekStartDate === anchorWeekStartDate && week.actualMileage > 0)
    .map((week) => ({
      ...chartPoint(week.weekStartDate, week.actualMileage, weeks, yMax, chartWidth, chartHeight, padding),
      mileage: week.actualMileage
    }))[0];
  const plannedPoints = weeks
    .filter((week) => week.weekStartDate >= anchorWeekStartDate && projectedFinish(week) > 0)
    .map((week) => ({
      ...chartPoint(week.weekStartDate, projectedFinish(week), weeks, yMax, chartWidth, chartHeight, padding),
      mileage: projectedFinish(week)
    }));
  const targetPoints = weeks
    .filter((week) => week.weekStartDate >= anchorWeekStartDate && week.targetMileage !== null)
    .map((week) => ({
      ...chartPoint(week.weekStartDate, week.targetMileage ?? 0, weeks, yMax, chartWidth, chartHeight, padding),
      mileage: week.targetMileage ?? 0
    }));
  const interactivePoints = [
    ...actualPoints.map((point) => ({ ...point, kind: "actual" as const })),
    ...(currentActualPoint ? [{ ...currentActualPoint, kind: "actual-to-date" as const }] : []),
    ...plannedPoints.map((point) => ({ ...point, kind: "planned" as const })),
    ...targetPoints.map((point) => ({ ...point, kind: "target" as const }))
  ];
  const anchorIndex = Math.max(0, weeks.findIndex((week) => week.weekStartDate === anchorWeekStartDate));
  const anchorX = padding.left + (weeks.length <= 1 ? 0 : (anchorIndex / (weeks.length - 1)) * chartWidth);
  const yTicks = Array.from({ length: yMax / yStep + 1 }, (_, index) => index * yStep);
  // Dates every few weeks, counted from Now so it always gets a label, spaced to fit the width.
  const weekWidth = weeks.length <= 1 ? chartWidth : chartWidth / (weeks.length - 1);
  const xStride = [1, 2, 4, 8, 13].find((stride) => stride * weekWidth >= (isCompact ? 64 : 84)) ?? 13;
  const xTicks = placeDateLabels(
    weeks
      .map((week, index) => ({ index, week }))
      .filter(({ index }) => (((index - anchorIndex) % xStride) + xStride) % xStride === 0)
      .map(({ week }) => {
        const x = chartPoint(week.weekStartDate, 0, weeks, yMax, chartWidth, chartHeight, padding).x;
        // Dates at the edges grow inward rather than past the chart.
        const textAnchor: "start" | "middle" | "end" = x - padding.left < 24 ? "start" : padding.left + chartWidth - x < 24 ? "end" : "middle";
        return { isNow: week.weekStartDate === anchorWeekStartDate, label: week.weekStartDate === anchorWeekStartDate ? "Now" : formatShortDate(week.weekStartDate), textAnchor, week, x };
      })
  );
  const currentWeek = weeks.find((week) => week.weekStartDate === anchorWeekStartDate) ?? null;
  const nextWeek = weeks.find((week) => week.weekStartDate > anchorWeekStartDate) ?? null;
  const hoverWeek = hoverIndex === null ? null : weeks[hoverIndex] ?? null;
  const hoverPoints = hoverWeek ? interactivePoints.filter((point) => point.weekStartDate === hoverWeek.weekStartDate) : [];
  const hoverX = hoverWeek ? chartPoint(hoverWeek.weekStartDate, 0, weeks, yMax, chartWidth, chartHeight, padding).x : 0;
  const hoverTopY = hoverPoints.length ? Math.min(...hoverPoints.map((point) => point.y)) : padding.top + chartHeight / 2;

  // The nearest week to the pointer, so the whole plot answers a hover, not just the small dots.
  function trackPointer(event: PointerEvent<HTMLDivElement>) {
    if (weeks.length === 0) {
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * width;
    if (!Number.isFinite(x)) {
      return;
    }
    const fraction = weeks.length <= 1 ? 0 : (x - padding.left) / chartWidth;
    setHoverIndex(Math.min(weeks.length - 1, Math.max(0, Math.round(fraction * (weeks.length - 1)))));
  }

  return (
    <div className="mileage-line-chart">
      <div className="mileage-line-chart-summary">
        {currentWeek ? (
          <button type="button" onClick={() => onSelectWeek(currentWeek.weekStartDate)}>
            <span>This week</span>
            <strong>{formatNumber(currentWeek.actualMileage)} mi</strong>
            <SummaryDetail
              parts={[
                projectedFinish(currentWeek) > currentWeek.actualMileage + 0.05 ? `Projected ${formatNumber(projectedFinish(currentWeek))} mi` : null,
                currentWeek.targetMileage !== null ? `Target ${formatNumber(currentWeek.targetMileage)} mi` : null
              ]}
            />
          </button>
        ) : null}
        {nextWeek ? (
          <button type="button" onClick={() => onSelectWeek(nextWeek.weekStartDate)}>
            <span>Next week</span>
            <strong>{nextWeek.plannedMileage > 0 ? `${formatNumber(nextWeek.plannedMileage)} mi` : "—"}</strong>
            <SummaryDetail
              parts={[
                nextWeek.plannedMileage > 0 ? "Planned" : "Nothing planned",
                nextWeek.targetMileage !== null ? `Target ${formatNumber(nextWeek.targetMileage)} mi` : null
              ]}
            />
          </button>
        ) : null}
        {baselineMileage !== null ? (
          <div>
            <span>4-week average</span>
            <strong>{formatNumber(baselineMileage)} mi</strong>
          </div>
        ) : null}
      </div>

      <div className="mileage-chart-graphic" ref={graphicRef} onPointerLeave={() => setHoverIndex(null)} onPointerMove={trackPointer}>
        <svg aria-hidden="true" focusable="false" viewBox={`0 0 ${width} ${height}`}>
        {yTicks.map((tick) => {
          const y = mileageY(tick, yMax, chartHeight, padding);
          return (
            <g key={tick}>
              <line className="mileage-chart-grid" x1={padding.left} x2={width - padding.right} y1={y} y2={y} />
              <text className="mileage-chart-y-label" x={padding.left - 12} y={y + 4}>{formatNumber(tick)}</text>
            </g>
          );
        })}
        {baselineMileage !== null ? (
          <line
            className="mileage-chart-baseline"
            x1={padding.left}
            x2={width - padding.right}
            y1={mileageY(baselineMileage, yMax, chartHeight, padding)}
            y2={mileageY(baselineMileage, yMax, chartHeight, padding)}
          />
        ) : null}
        <line className="mileage-chart-anchor" x1={anchorX} x2={anchorX} y1={padding.top} y2={height - padding.bottom} />
        {hoverWeek ? (
          <line className="mileage-chart-hover-line" x1={hoverX} x2={hoverX} y1={padding.top} y2={height - padding.bottom} />
        ) : null}
        <polyline className="mileage-line mileage-line--actual" points={pointsAttribute(actualPoints)} />
        <polyline className="mileage-line mileage-line--planned" points={pointsAttribute(plannedPoints)} />
        <polyline className="mileage-line mileage-line--target" points={pointsAttribute(targetPoints)} />
        {actualPoints.map((point) => (
          <ChartPoint key={`actual-${point.weekStartDate}`} kind="actual" point={point} />
        ))}
        {currentActualPoint ? <ChartPoint kind="actual-to-date" point={currentActualPoint} /> : null}
        {plannedPoints.map((point) => (
          <ChartPoint key={`planned-${point.weekStartDate}`} kind="planned" point={point} />
        ))}
        {targetPoints.map((point) => (
          <ChartPoint key={`target-${point.weekStartDate}`} kind="target" point={point} />
        ))}
        {xTicks.map((tick) => (
          <text className="mileage-chart-x-label" key={tick.week.weekStartDate} style={{ textAnchor: tick.textAnchor }} x={tick.x} y={height - 14}>
            {tick.label}
          </text>
        ))}
        </svg>
        {interactivePoints.map((point) => (
          <button
            aria-label={`Open ${pointKindLabel(point.kind, point.weekStartDate === anchorWeekStartDate)} mileage of ${formatNumber(point.mileage)} miles for week of ${formatShortDate(point.weekStartDate)}`}
            className={`mileage-point-control mileage-point-control--${point.kind}`}
            key={`${point.kind}-${point.weekStartDate}`}
            onBlur={() => setHoverIndex(null)}
            onClick={() => onSelectWeek(point.weekStartDate)}
            onFocus={() => setHoverIndex(weeks.findIndex((week) => week.weekStartDate === point.weekStartDate))}
            style={{ left: `${(point.x / width) * 100}%`, top: `${(point.y / height) * 100}%` }}
            type="button"
          />
        ))}
        {hoverWeek ? (
          <MileageTooltip
            anchorWeekStartDate={anchorWeekStartDate}
            below={hoverTopY / height < 0.3}
            horizontal={hoverX / width < 0.2 ? "start" : hoverX / width > 0.8 ? "end" : "center"}
            left={(hoverX / width) * 100}
            top={(hoverTopY / height) * 100}
            week={hoverWeek}
          />
        ) : null}
      </div>

      <div className="mileage-chart-legend" aria-label="Mileage chart legend">
        <span><i className="actual" /> Actual</span>
        <span><i className="planned" /> Planned</span>
        {targetPoints.length ? <span><i className="target" /> Target</span> : null}
        {baselineMileage !== null ? <span><i className="baseline" /> 4-week average</span> : null}
      </div>
    </div>
  );
}

function MileageTooltip({
  anchorWeekStartDate,
  below,
  horizontal,
  left,
  top,
  week
}: {
  anchorWeekStartDate: string;
  below: boolean;
  horizontal: "start" | "center" | "end";
  left: number;
  top: number;
  week: AnalyticsWeekSummary;
}) {
  const isCurrent = week.weekStartDate === anchorWeekStartDate;
  const isFuture = week.weekStartDate > anchorWeekStartDate;
  const rows: Array<{ kind: string; label: string; mileage: number }> = [];
  if (!isFuture && (week.actualMileage > 0 || !isCurrent)) {
    rows.push({ kind: isCurrent ? "actual-to-date" : "actual", label: isCurrent ? "Completed" : "Actual", mileage: week.actualMileage });
  }
  if (!isCurrent && !isFuture && week.plannedMileage > 0) {
    rows.push({ kind: "planned", label: "Planned", mileage: week.plannedMileage });
  }
  if ((isCurrent || isFuture) && projectedFinish(week) > 0) {
    rows.push({ kind: "planned", label: isCurrent ? "Projected" : "Planned", mileage: projectedFinish(week) });
  }
  if (week.targetMileage !== null) {
    rows.push({ kind: "target", label: "Target", mileage: week.targetMileage });
  }

  return (
    <div
      className={`mileage-chart-tooltip mileage-chart-tooltip--${horizontal}${below ? " mileage-chart-tooltip--below" : ""}`}
      // The point buttons already name each value for screen readers; this is the visual readout.
      aria-hidden="true"
      style={{ left: `${left}%`, top: `${top}%` }}
    >
      <strong>{isCurrent ? "This week" : `Week of ${formatShortDate(week.weekStartDate)}`}</strong>
      {rows.length ? (
        <dl>
          {rows.map((row) => (
            <div key={row.label}>
              <dt><i className={row.kind} aria-hidden="true" />{row.label}</dt>
              <dd>{formatNumber(row.mileage)} mi</dd>
            </div>
          ))}
        </dl>
      ) : (
        <span>{isFuture ? "Nothing planned" : "Nothing logged"}</span>
      )}
    </div>
  );
}

function pointKindLabel(kind: "actual" | "actual-to-date" | "planned" | "target", isCurrentWeek: boolean) {
  if (kind === "actual-to-date") return "completed";
  if (kind === "planned") return isCurrentWeek ? "projected finish" : "planned";
  return kind;
}

function projectedFinish(week: AnalyticsWeekSummary) {
  return week.weekState === "current" ? week.comparisonMileage : week.plannedMileage;
}

function ChartPoint({
  kind,
  point
}: {
  kind: "actual" | "actual-to-date" | "planned" | "target";
  point: { weekStartDate: string; x: number; y: number };
}) {
  return (
    <g>
      <circle className={`mileage-point mileage-point--${kind}`} cx={point.x} cy={point.y} r={kind === "actual" ? 5 : 4} />
    </g>
  );
}

function chartPoint(
  weekStartDate: string,
  mileage: number,
  weeks: AnalyticsWeekSummary[],
  yMax: number,
  chartWidth: number,
  chartHeight: number,
  padding: { bottom: number; left: number; right: number; top: number }
) {
  const index = Math.max(0, weeks.findIndex((week) => week.weekStartDate === weekStartDate));
  const x = padding.left + (weeks.length <= 1 ? 0 : (index / (weeks.length - 1)) * chartWidth);
  return {
    weekStartDate,
    x,
    y: mileageY(mileage, yMax, chartHeight, padding)
  };
}

function mileageY(
  mileage: number,
  yMax: number,
  chartHeight: number,
  padding: { top: number }
) {
  return padding.top + chartHeight - (mileage / yMax) * chartHeight;
}

/** Short facts under a summary number; they sit on one line, or one per line where it is narrow. */
function SummaryDetail({ parts }: { parts: Array<string | null> }) {
  const present = parts.filter((part): part is string => Boolean(part));
  if (!present.length) {
    return null;
  }
  return (
    <small>
      {present.map((part, index) => (
        <span key={part}>
          {index > 0 ? <span className="mileage-summary-separator"> · </span> : null}
          {part}
        </span>
      ))}
    </small>
  );
}

/** Drops dates that would run into Now or the date before them; Now always stays. */
function placeDateLabels<T extends { isNow: boolean; label: string; textAnchor: "start" | "middle" | "end"; x: number }>(ticks: T[]) {
  const span = (tick: T) => {
    const width = tick.label.length * 6.5;
    const left = tick.textAnchor === "start" ? tick.x : tick.textAnchor === "end" ? tick.x - width : tick.x - width / 2;
    return { left, right: left + width };
  };
  const overlaps = (a: T, b: T) => {
    const first = span(a);
    const second = span(b);
    return first.left < second.right + 10 && second.left < first.right + 10;
  };
  const now = ticks.find((tick) => tick.isNow);
  const placed: T[] = [];
  for (const tick of ticks) {
    if (!tick.isNow && ((now && overlaps(tick, now)) || (placed.length && overlaps(tick, placed[placed.length - 1])))) {
      continue;
    }
    placed.push(tick);
  }
  return placed;
}

/** A round gridline step that gives three to five lines up to the highest value. */
function niceStep(maxValue: number) {
  return [5, 10, 20, 25, 50, 100, 200].find((step) => Math.ceil((maxValue * 1.05) / step) <= 4) ?? 500;
}

function pointsAttribute(points: Array<{ x: number; y: number }>) {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}
