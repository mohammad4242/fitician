import { ApiError, formatPrescriptionTarget } from "@fitician/core";

import type {
  WorkoutPlan,
  WorkoutPlanExercise,
  WorkoutPlanVersionSummary,
} from "./workoutApi";
import type { WorkoutCycleCurrent } from "./workoutCycleApi";

export type WorkoutGenerationErrorKind = "cooldown" | "failed" | "in_progress" | "quota" | "unsupported";
export type WorkoutPlanSummaryStatus = "active" | "pending" | "inactive";

export type WorkoutCycleWeekDisplay = {
  readonly currentWeek: number;
  readonly durationWeeks: number;
  readonly isAtEnd: boolean;
};

export function workoutCycleWeekDisplay(cycle: WorkoutCycleCurrent): WorkoutCycleWeekDisplay {
  return {
    currentWeek: cycle.current_week,
    durationWeeks: cycle.duration_weeks,
    isAtEnd: cycle.current_week >= cycle.duration_weeks,
  };
}

export function classifyWorkoutGenerationError(error: unknown): WorkoutGenerationErrorKind {
  if (!(error instanceof ApiError)) return "failed";
  if (error.code === "ENTITLEMENT_QUOTA_EXCEEDED") return "quota";
  if (error.status === 429) return "cooldown";
  if (error.status === 409) return "in_progress";
  if (error.status === 422 || error.code !== null) return "unsupported";
  return "failed";
}

export function getWorkoutPlanSummaryStatus(
  plan: WorkoutPlan,
  historical = false,
): WorkoutPlanSummaryStatus {
  if (historical) return "inactive";
  if (plan.status === "pending_review" || plan.coach_review?.state === "pending_coach_review") {
    return "pending";
  }
  return plan.status === "active" ? "active" : "inactive";
}

export function isWorkoutPlanExecutable(plan: WorkoutPlan, historical = false): boolean {
  return !historical
    && plan.status === "active"
    && plan.coach_review?.state !== "pending_coach_review";
}

export function findPendingWorkoutPlanId(
  history: readonly WorkoutPlanVersionSummary[],
): string | null {
  return history.find((version) => version.status === "pending_review")?.id ?? null;
}

export function workoutPlanAverageDuration(plan: WorkoutPlan): number | null {
  const visible = plan.days.filter((day) => !day.is_locked);
  if (visible.length === 0) return null;
  const total = visible.reduce((sum, day) => sum + day.estimated_duration_minutes, 0);
  return Math.round(total / visible.length);
}

const userVisibleWorkoutWarnings: Readonly<Record<string, string>> = {
  SESSION_DURATION_EXTENDED_TO_PRESERVE_CORE:
    "برای حفظ اثربخشی برنامه، لطفاً زمان تمرین خود را کمی افزایش دهید.",
};

export function getUserVisibleWorkoutWarnings(warnings: readonly string[] | undefined): string[] {
  return (warnings ?? [])
    .map((warning) => userVisibleWorkoutWarnings[warning])
    .filter((warning): warning is string => warning !== undefined);
}

export function formatWorkoutPrescription(
  exercise: WorkoutPlanExercise,
  language: "fa" | "en" = "fa",
): string {
  return formatPrescriptionTarget(
    exercise as Parameters<typeof formatPrescriptionTarget>[0],
    language,
  );
}

export function workoutPlanPdfFilename(planId: string): string {
  const safeId = planId.replace(/[^A-Za-z0-9_-]/gu, "-").replace(/-+/gu, "-");
  return `fitician-workout-plan-${safeId || "plan"}.pdf`;
}
