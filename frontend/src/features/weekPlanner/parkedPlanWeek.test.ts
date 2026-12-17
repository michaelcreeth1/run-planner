import { describe, expect, it } from "vitest";
import type { PlanWeekDraft, TrainingWeek, Workout } from "../../types/domain";
import { parkPlanWeek, parkedWeekChanged } from "./parkedPlanWeek";

function week(workouts: Array<Partial<Workout>>, sessions: Array<{ id: string; version: number }> = []) {
  return { workouts, performedSessions: sessions } as unknown as TrainingWeek;
}

const easy = { id: "w1", version: 1, plannedDate: "2026-12-21", plannedDistance: 5, title: "Easy run" };
const draft = { weekStartDate: "2026-12-21" } as PlanWeekDraft;

describe("parked plan-week drafts", () => {
  it("treats an untouched week as unchanged", () => {
    const parked = parkPlanWeek(draft, week([easy]));
    expect(parkedWeekChanged(parked, week([{ ...easy }]))).toBe(false);
  });

  it("notices a moved, edited, added, or removed workout", () => {
    const parked = parkPlanWeek(draft, week([easy]));
    expect(parkedWeekChanged(parked, week([{ ...easy, plannedDate: "2026-12-22", version: 2 }]))).toBe(true);
    expect(parkedWeekChanged(parked, week([{ ...easy, version: 2 }]))).toBe(true);
    expect(parkedWeekChanged(parked, week([easy, { ...easy, id: "w2" }]))).toBe(true);
    expect(parkedWeekChanged(parked, week([]))).toBe(true);
  });

  it("notices a recording match that changed", () => {
    const parked = parkPlanWeek(draft, week([easy], [{ id: "s1", version: 1 }]));
    expect(parkedWeekChanged(parked, week([easy], [{ id: "s1", version: 2 }]))).toBe(true);
  });

  it("cannot compare when the week is not loaded, so it does not block resuming", () => {
    const parked = parkPlanWeek(draft, week([easy]));
    expect(parkedWeekChanged(parked, undefined)).toBe(false);
  });
});
