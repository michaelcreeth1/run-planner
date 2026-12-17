import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProfileContext } from "../../lib/profileContext";
import type { WorkoutTemplate } from "../../types/domain";
import { WorkoutLibraryView } from "./WorkoutLibraryView";

const templatesState: { data: WorkoutTemplate[] } = { data: [] };

vi.mock("../../lib/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/queries")>()),
  useWorkoutTemplatesQuery: () => ({ data: templatesState.data, isLoading: false, isError: false, error: null }),
  useTrainingPaceEstimateQuery: () => ({ data: undefined })
}));

const template: WorkoutTemplate = {
  id: "template-1",
  athleteAccountId: "athlete-1",
  name: "5K threshold builder",
  workoutType: "threshold",
  tags: ["threshold"],
  prescription: {
    blocks: [{
      kind: "step",
      role: "work",
      extent: "distance",
      distanceMeters: 5000,
      displayUnit: "km",
      durationSeconds: 1200,
      supportingTargets: [],
      notes: ""
    }]
  },
  purpose: "Raise lactate threshold",
  instructions: "Run controlled and even.",
  version: 1,
  createdAt: "2026-07-01T12:00:00Z",
  updatedAt: "2026-07-01T12:00:00Z"
};

function renderLibrary() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileContext.Provider value="profile-1">
        <WorkoutLibraryView writesBlocked={false} onSchedule={vi.fn()} />
      </ProfileContext.Provider>
    </QueryClientProvider>
  );
}

describe("WorkoutLibraryView", () => {
  it("skips the search box while the library is empty", () => {
    templatesState.data = [];
    renderLibrary();
    expect(screen.getByText("Your workout library is empty.")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Search workout library" })).not.toBeInTheDocument();
  });

  it("offers to clear a search that matches nothing", async () => {
    const user = userEvent.setup();
    templatesState.data = [template];
    renderLibrary();

    await user.type(screen.getByRole("textbox", { name: "Search workout library" }), "hill");
    expect(screen.getByText("No workouts match that search.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("textbox", { name: "Search workout library" })).toHaveValue("");
    expect(screen.getByText("5K threshold builder")).toBeVisible();
  });
});
