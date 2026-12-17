import { describe, expect, it } from "vitest";
import type { TrainingWeek, Workout } from "../types/domain";
import { formatPrescriptionBlock, formatWorkoutMeta, getCollapsedMileageTrend } from "./formatters";

describe("getCollapsedMileageTrend", () => {
  it("hides a decrease when the current week is not planned", () => {
    expect(getCollapsedMileageTrend(makeWeek(0), makeWeek(29))).toBeNull();
  });

  it("hides an increase when the comparison week has no mileage", () => {
    expect(getCollapsedMileageTrend(makeWeek(22), makeWeek(0))).toBeNull();
  });

  it("compares weeks that both have meaningful mileage", () => {
    expect(getCollapsedMileageTrend(makeWeek(29), makeWeek(22))).toEqual({ direction: "up", delta: 7 });
  });
});

describe("formatWorkoutMeta", () => {
  const step = (role: "warmup" | "work" | "recovery", extent: "distance" | "duration", amount: number) => ({
    kind: "step" as const, role, extent, supportingTargets: [], notes: "",
    ...(extent === "distance" ? { distanceMeters: amount * 1609.344, displayUnit: "mi" as const } : { durationSeconds: amount, displayUnit: "min" as const })
  });
  const intervals = {
    blocks: [
      step("warmup", "distance", 1),
      { kind: "repeat" as const, repetitions: 5, recoveryAfterFinal: false, notes: "", steps: [step("work", "distance", 1), step("recovery", "duration", 120)] }
    ]
  };

  it("marks distance and average pace estimated from a structure as estimates", () => {
    expect(
      formatWorkoutMeta({
        sport: "run", intensityCategory: "workout", workoutType: "interval",
        plannedDistance: 6.8, plannedDuration: 3330, plannedPace: null, status: "planned", prescription: intervals
      } as unknown as Workout)
    ).toBe("~6.8 mi · ~8:10/mi avg");
  });

  it("shows a time-only run by its duration", () => {
    expect(
      formatWorkoutMeta({
        sport: "run", intensityCategory: "easy", plannedDistance: null, plannedDuration: 2700, plannedPace: null, status: "planned"
      } as Workout)
    ).toBe("45 min");
  });

  it("shows an unlabeled step by its distance alone", () => {
    expect(formatPrescriptionBlock({ kind: "step", role: "other", extent: "distance", distanceMeters: 10 * 1609.344, displayUnit: "mi", supportingTargets: [], notes: "" }))
      .toBe("10 mi");
  });

  it("states that repeat recoveries fall between reps", () => {
    expect(formatPrescriptionBlock(intervals.blocks[1])).toBe("5 × 1 mi Work · 2 min recovery between reps");
    expect(formatPrescriptionBlock({ ...intervals.blocks[1], recoveryAfterFinal: true } as typeof intervals.blocks[1]))
      .toBe("5 × 1 mi Work · 2 min recovery after each rep");
  });

  it("shows a persisted pace even without distance or duration", () => {
    expect(
      formatWorkoutMeta({
        sport: "run",
        intensityCategory: "easy",
        plannedDistance: null,
        plannedDuration: null,
        plannedPace: 510,
        status: "planned"
      } as Workout)
    ).toBe("8:30/mi");
  });
});

function makeWeek(plannedMileage: number): TrainingWeek {
  return {
    plannedMileage,
    actualMileage: 0,
    weekState: "future",
    goals: [],
    goalEvaluations: []
  } as unknown as TrainingWeek;
}
