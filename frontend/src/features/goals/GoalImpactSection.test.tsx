import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { RecurringGoal, TrainingWeek, PlanWeekSummary, TrainingPlan } from "../../types/domain";
import { ProfileProvider } from "../../lib/profile";
import { addDays, startOfWeek } from "../../lib/dates";
import { server } from "../../test/server";
import { GoalImpactSection } from "./GoalImpactSection";
import { useRuleContext } from "./useRuleContext";

vi.mock("./useRuleContext", () => ({ useRuleContext: vi.fn() }));
const apiUrl = (path: string) => new URL(path, window.location.origin).toString();
const currentStart = startOfWeek(new Date());

function renderView(view: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ProfileProvider profileId="profile-1">{view}</ProfileProvider></QueryClientProvider>);
}

function makeWeek(overrides: Partial<TrainingWeek>): TrainingWeek {
  return {
    id: "week-1",
    weekStartDate: "2026-07-06",
    weekEndDate: "2026-07-12",
    plannedMileage: 0,
    actualMileage: 0,
    plannedTime: null,
    actualTime: null,
    mesocycleId: null,
    purpose: "aerobic_build",
    purposeSource: "plan",
    targetMileage: null,
    targetMileageSource: "plan",
    targetLongRunDistance: null,
    targetLongRunSource: "plan",
    isDownWeek: false,
    notes: "",
    reviewedAt: null,
    workouts: [],
    actualActivities: [],
    goals: [],
    goalEvaluations: [],
    weekState: "current",
    goalReviewSummary: "",
    hardDays: 0,
    longRunDistance: 0,
    longRunPercentage: 0,
    ...overrides
  };
}


function makeSummary(overrides: Partial<PlanWeekSummary>): PlanWeekSummary {
  return {
    weekStartDate: "2026-07-06",
    weekEndDate: "2026-07-12",
    mesocycleId: "meso-1",
    mesocycleName: "Build",
    mesocyclePhase: "build",
    weekIndexInMesocycle: 1,
    mesocycleWeekCount: 4,
    plannedMileage: 0,
    actualMileage: 0,
    targetMileage: 40,
    targetLongRunDistance: 12,
    purpose: "aerobic_build",
    purposeSource: "plan",
    targetMileageSource: "plan",
    targetLongRunSource: "plan",
    isDownWeek: false,
    hasManualOverride: false,
    warning: null,
    ...overrides
  };
}


const restGoal: RecurringGoal = {
  id: "rest", trainingPlanId: null, athleteAccountId: "athlete-1", metricKey: "rest_day_count", mesocyclePhase: null,
  category: "recovery", goalType: "guardrail", label: "At least 1 rest day", description: "", targetValue: 1,
  minAcceptable: 1, maxAcceptable: null, unit: "days", evaluationMode: "at_least", priority: "guardrail", notes: "",
  createdAt: "", updatedAt: ""
};

describe("compact goal heatmap", () => {
  it("shows the heatmap when opened, centers this week, and explains a tapped cell before navigation", async () => {
    const user = userEvent.setup();
    const onSelectWeek = vi.fn();
    const starts: string[] = [];
    // The plan started months ago; the initial matrix must still center on today.
    const plan = { name: "Autumn", recurringGoals: [], mesocycles: [], weekSummaries: Array.from({ length: 16 }, (_, index) => makeSummary({ weekStartDate: addDays(currentStart, (index - 12) * 7), weekEndDate: addDays(currentStart, (index - 12) * 7 + 6) })) } as unknown as TrainingPlan;
    vi.mocked(useRuleContext).mockReturnValue({ plan, defaultGoals: [restGoal], isLoading: false, error: null });
    server.use(http.get(apiUrl("/api/weeks/:start"), ({ params }) => {
      const start = String(params.start);
      starts.push(start);
      return HttpResponse.json(makeWeek({ weekStartDate: start, weekEndDate: addDays(start, 6) }));
    }));
    renderView(<GoalImpactSection onSelectWeek={onSelectWeek} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show weeks" }));
    const grid = await screen.findByRole("grid", { name: "Goal status per week" });
    expect(screen.queryByText("See impact across weeks")).not.toBeInTheDocument();
    expect(screen.queryByText("Effective goals this week")).not.toBeInTheDocument();
    expect(starts).toContain(currentStart);
    expect(grid).toHaveStyle({ gridTemplateColumns: "minmax(172px, 208px) repeat(24, minmax(20px, 1fr))" });
    await waitFor(() => expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" })));
    const cells = within(grid).getAllByRole("gridcell");
    const currentCell = cells.find((cell) => cell.getAttribute("aria-label")?.includes("Pending") && cell.getAttribute("aria-label")?.includes("Plan week 13"))!;
    await user.click(currentCell);
    expect(onSelectWeek).not.toHaveBeenCalled();
    const explanation = screen.getByRole("region", { name: "Selected goal explanation" });
    expect(explanation).toHaveTextContent("Plan week 13");
    await user.click(within(explanation).getByRole("button", { name: "View week" }));
    expect(onSelectWeek).toHaveBeenCalledWith(currentStart);
    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.queryByRole("region", { name: "Selected goal explanation" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Current week" })).toBeVisible();
  });

  it("keeps the grid to one tab stop and reloads saved weeks once it is back on screen", async () => {
    let requests = 0;
    vi.mocked(useRuleContext).mockReturnValue({ plan: null, defaultGoals: [restGoal], isLoading: false, error: null });
    server.use(http.get(apiUrl("/api/weeks/:start"), ({ params }) => {
      requests += 1;
      const start = String(params.start);
      return HttpResponse.json(makeWeek({ weekStartDate: start, weekEndDate: addDays(start, 6) }));
    }));
    const view = renderView(<GoalImpactSection dataRevision={0} isActive onSelectWeek={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show weeks" }));
    const grid = await screen.findByRole("grid", { name: "Goal status per week" });
    const focusable = within(grid).getAllByRole("gridcell").filter((cell) => cell.tabIndex === 0);
    expect(focusable).toHaveLength(1);
    focusable[0].focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).not.toBe(focusable[0]);
    expect(document.activeElement).toHaveAttribute("role", "gridcell");
    expect(within(grid).getAllByRole("gridcell").filter((cell) => cell.tabIndex === 0)).toEqual([document.activeElement]);
    const initialRequests = requests;
    expect(initialRequests).toBeGreaterThan(0);

    view.rerender(<QueryClientProvider client={new QueryClient()}><ProfileProvider profileId="profile-1"><GoalImpactSection dataRevision={1} isActive={false} onSelectWeek={vi.fn()} /></ProfileProvider></QueryClientProvider>);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toBe(initialRequests);

    view.rerender(<QueryClientProvider client={new QueryClient()}><ProfileProvider profileId="profile-1"><GoalImpactSection dataRevision={1} isActive onSelectWeek={vi.fn()} /></ProfileProvider></QueryClientProvider>);
    await waitFor(() => expect(requests).toBe(initialRequests * 2));
  });
});
