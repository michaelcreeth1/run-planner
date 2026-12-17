import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActivitiesView } from "./ActivitiesView";

describe("ActivitiesView", () => {
  it("shows an actionable empty state without an empty table header", async () => {
    const user = userEvent.setup();
    const onOpenStravaSettings = vi.fn();

    render(
      <ActivitiesView
        activities={[]}
        onOpenStravaSettings={onOpenStravaSettings}
        onOpenActivity={vi.fn()}
      />
    );

    expect(screen.getByText("No activities yet")).toBeVisible();
    expect(screen.queryByText("Avg HR")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Connect Strava" }));

    expect(onOpenStravaSettings).toHaveBeenCalledOnce();
  });

  it("describes a full list as the most recent activities without claiming more exist", () => {
    const activities = Array.from({ length: 100 }, (_, index) => ({
      id: `activity-${index}`,
      stravaActivityId: `strava-${index}`,
      name: `Run ${index + 1}`,
      sportType: "Run",
      startDateLocal: "2026-12-14T07:00:00",
      distanceMiles: 5,
      movingTime: 2700,
      totalElevationGain: null,
      averageHeartrate: null,
      private: false
    }));
    render(<ActivitiesView activities={activities} onOpenStravaSettings={vi.fn()} onOpenActivity={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "100 most recent activities" })).toBeVisible();
  });
});
