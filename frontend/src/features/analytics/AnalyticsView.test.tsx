import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AnalyticsView } from "./AnalyticsView";
import type { AnalyticsPlanning } from "../../types/domain";

const analytics: AnalyticsPlanning = {
  anchorWeekStartDate: "2026-07-13",
  generatedAt: "2026-07-13T12:00:00Z",
  lookbackWeeks: 12,
  futureWeeks: 4,
  primaryRecommendation: { id: "recommendation", title: "Keep steady", detail: "", recommendation: "", riskLevel: "clear", weekStartDate: null, metric: "" },
  insights: [],
  loadBand: { baselineMileage: 20, floorMileage: 16, ceilingMileage: 24, watchCeilingMileage: 26, reviseCeilingMileage: 28, sourceWeeks: 4 },
  weeks: [
    { weekStartDate: "2026-07-06", weekEndDate: "2026-07-12", weekState: "past", plannedMileage: 20, targetMileage: 20, actualMileage: 18, comparisonMileage: 18, hardDays: 1, actualHardDays: 1, restDays: 2, actualRestDays: 2, hasBackToBackHardDays: false, longRunDistance: 8, longRunPercentage: 0.44, loadRisk: "clear", longRunRisk: "clear", intensityRisk: "clear", recoveryRisk: "clear", hasPlan: true, hasActuals: true },
    { weekStartDate: "2026-07-13", weekEndDate: "2026-07-19", weekState: "current", plannedMileage: 22, targetMileage: 28, actualMileage: 0, comparisonMileage: 22, hardDays: 1, actualHardDays: 0, restDays: 2, actualRestDays: 0, hasBackToBackHardDays: false, longRunDistance: 9, longRunPercentage: 0.41, loadRisk: "clear", longRunRisk: "clear", intensityRisk: "clear", recoveryRisk: "clear", hasPlan: true, hasActuals: false }
  ],
  goalReliability: []
};

describe("AnalyticsView chart controls", () => {
  it("marks the chosen timeframe and changes it", async () => {
    const user = userEvent.setup();
    const setLookbackWeeks = vi.fn();
    render(
      <AnalyticsView analytics={analytics} futureWeeks={4} isLoading={false} lookbackWeeks={12} onSelectWeek={vi.fn()} setFutureWeeks={vi.fn()} setLookbackWeeks={setLookbackWeeks} />
    );

    const past = screen.getByRole("group", { name: "Weeks of history" });
    expect(within(past).getByRole("button", { name: "12 weeks" })).toHaveAttribute("aria-pressed", "true");
    expect(within(past).getByRole("button", { name: "24 weeks" })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(past).getByRole("button", { name: "24 weeks" }));
    expect(setLookbackWeeks).toHaveBeenCalledWith(24);
    expect(within(screen.getByRole("group", { name: "Weeks ahead" })).getByRole("button", { name: "4 weeks" })).toHaveAttribute("aria-pressed", "true");
  });

  it("uses native buttons for chart points while keeping the SVG decorative", async () => {
    const user = userEvent.setup();
    const onSelectWeek = vi.fn();
    const { container } = render(
      <AnalyticsView analytics={analytics} futureWeeks={4} isLoading={false} lookbackWeeks={12} onSelectWeek={onSelectWeek} setFutureWeeks={vi.fn()} setLookbackWeeks={vi.fn()} />
    );

    expect(container.querySelector(".mileage-chart-graphic svg")).toHaveAttribute("aria-hidden", "true");
    const actualPoint = screen.getByRole("button", { name: "Open actual mileage of 18 miles for week of Jul 6" });
    await user.click(actualPoint);

    expect(onSelectWeek).toHaveBeenCalledWith("2026-07-06");
    expect(screen.getByRole("button", { name: "This week 0 mi Projected 22 mi · Target 28 mi" })).toBeVisible();
    const summary = container.querySelector(".mileage-line-chart-summary") as HTMLElement;
    expect(within(summary).getByText("4-week average").nextSibling).toHaveTextContent("20 mi");
    expect(screen.queryByText("Next week")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open target mileage of 28 miles for week of Jul 13" })).toBeVisible();
  });

  it("shows a week's mileage when the pointer is over the chart", () => {
    // jsdom has no PointerEvent; a MouseEvent carries the same pointer position.
    if (!("PointerEvent" in window)) {
      Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
    }
    const { container } = render(
      <AnalyticsView analytics={analytics} futureWeeks={4} isLoading={false} lookbackWeeks={12} onSelectWeek={vi.fn()} setFutureWeeks={vi.fn()} setLookbackWeeks={vi.fn()} />
    );
    const graphic = container.querySelector(".mileage-chart-graphic") as HTMLElement;
    graphic.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 360, right: 960, bottom: 360, x: 0, y: 0, toJSON: () => ({}) });

    fireEvent.pointerMove(graphic, { clientX: 60, clientY: 200 });
    const tooltip = container.querySelector(".mileage-chart-tooltip") as HTMLElement;
    expect(within(tooltip).getByText("Week of Jul 6")).toBeInTheDocument();
    expect(within(tooltip).getByText("Actual").nextSibling).toHaveTextContent("18 mi");
    expect(within(tooltip).getByText("Target").nextSibling).toHaveTextContent("20 mi");

    fireEvent.pointerMove(graphic, { clientX: 900, clientY: 200 });
    const current = container.querySelector(".mileage-chart-tooltip") as HTMLElement;
    expect(within(current).getByText("This week")).toBeInTheDocument();
    expect(within(current).getByText("Projected").nextSibling).toHaveTextContent("22 mi");
    expect(within(current).getByText("Target").nextSibling).toHaveTextContent("28 mi");

    fireEvent.pointerLeave(graphic);
    expect(container.querySelector(".mileage-chart-tooltip")).not.toBeInTheDocument();
  });
});
