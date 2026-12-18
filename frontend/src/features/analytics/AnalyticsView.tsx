import { BarChart3, RefreshCw, TrendingUp } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from "react";
import { Placeholder } from "../../components/shared/Placeholder";
import type { AnalyticsPlanning, AnalyticsWeekSummary } from "../../types/domain";
import { formatMileageProgress, formatNumber, formatShortDate } from "../../lib/formatters";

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
    return <Placeholder title="Analytics" icon={<RefreshCw size={22} />} />;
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
        <div>
          <p className="eyebrow">Mileage</p>
          <h1>Weekly mileage trend</h1>
            <span>
              Last {analytics.lookbackWeeks} weeks plus next {analytics.futureWeeks} planned weeks
            </span>
        </div>
        <TrendingUp size={20} />
        <div className="mileage-chart-controls" aria-label="Mileage chart timeframe">
          <SegmentedNumberControl
            label="History"
            options={[8, 12, 16, 24]}
            suffix="w"
            value={lookbackWeeks}
            onChange={setLookbackWeeks}
          />
          <SegmentedNumberControl
            label="Planned"
            options={[4, 8, 12]}
            suffix="w"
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
  onChange,
  options,
  suffix,
  value
}: {
  label: string;
  onChange: Dispatch<SetStateAction<number>>;
  options: number[];
  suffix: string;
  value: number;
}) {
  return (
    <div className="analytics-segmented-control">
      <span>{label}</span>
      <div>
        {options.map((option) => (
          <button
            className={option === value ? "active" : ""}
            key={option}
            type="button"
            onClick={() => onChange(option)}
          >
            {option}
            {suffix}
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
  const yMax = Math.ceil(maxMileage / 10) * 10;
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
  const yTicks = [0, yMax / 2, yMax];
  const xTicks = weeks.filter((_, index) => index === 0 || index === weeks.length - 1 || weeks[index].weekStartDate === anchorWeekStartDate);
  const latestActual = weeks.find((week) => week.weekStartDate === anchorWeekStartDate) ?? [...weeks].reverse().find((week) => week.actualMileage > 0);
  const nextPlanned = weeks.find((week) => week.weekStartDate >= anchorWeekStartDate && (projectedFinish(week) > 0 || week.hasPlan));
  const nextTarget = weeks.find((week) => week.weekStartDate >= anchorWeekStartDate && week.targetMileage !== null);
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
        <button
          type="button"
          disabled={!latestActual}
          onClick={() => latestActual && onSelectWeek(latestActual.weekStartDate)}
        >
          <span>{latestActual?.weekState === "current" ? "This week" : "Latest completed week"}</span>
          <strong>{latestActual ? formatMileageProgress(latestActual.actualMileage, latestActual.targetMileage) : "—"}</strong>
        </button>
        <button
          type="button"
          disabled={!nextPlanned}
          onClick={() => nextPlanned && onSelectWeek(nextPlanned.weekStartDate)}
        >
          <span>{nextPlanned?.weekStartDate === anchorWeekStartDate ? "This week's projected finish" : "Next week's projected finish"}</span>
          <strong>{nextPlanned ? `${formatNumber(projectedFinish(nextPlanned))} mi` : "—"}</strong>
        </button>
        <button
          type="button"
          disabled={!nextTarget}
          onClick={() => nextTarget && onSelectWeek(nextTarget.weekStartDate)}
        >
          <span>{nextTarget?.weekStartDate === anchorWeekStartDate ? "This week target" : "Next target"}</span>
          <strong className={nextTarget ? undefined : "mileage-summary-empty"}>
            {nextTarget ? `${formatNumber(nextTarget.targetMileage ?? 0)} mi` : "None set"}
          </strong>
        </button>
        <div>
          <span>4-week baseline</span>
          <strong>{baselineMileage !== null ? `${formatNumber(baselineMileage)} mi` : "—"}</strong>
        </div>
      </div>

      <div className="mileage-chart-graphic" ref={graphicRef} onPointerLeave={() => setHoverIndex(null)} onPointerMove={trackPointer}>
        <svg aria-hidden="true" focusable="false" viewBox={`0 0 ${width} ${height}`}>
          <rect className="mileage-chart-plot" x={padding.left} y={padding.top} width={chartWidth} height={chartHeight} rx="8" />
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
        {xTicks.map((week, index) => {
          const point = chartPoint(week.weekStartDate, 0, weeks, yMax, chartWidth, chartHeight, padding);
          // The first and last dates hug the edges, so they grow inward rather than past the chart.
          const textAnchor = xTicks.length > 1 && index === 0 ? "start" : index === xTicks.length - 1 && xTicks.length > 1 ? "end" : "middle";
          return (
            <text className="mileage-chart-x-label" key={week.weekStartDate} style={{ textAnchor }} x={point.x} y={height - 14}>
              {week.weekStartDate === anchorWeekStartDate ? "Now" : formatShortDate(week.weekStartDate)}
            </text>
          );
        })}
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
        <span><i className="actual-to-date" /> Completed this week</span>
        <span><i className="planned" /> Projected &amp; planned</span>
        {targetPoints.length ? <span><i className="target" /> Plan target</span> : null}
        {baselineMileage !== null ? <span><i className="baseline" /> Baseline</span> : null}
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

function pointsAttribute(points: Array<{ x: number; y: number }>) {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}
