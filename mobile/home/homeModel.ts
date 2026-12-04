import { nutritionIntakeToTargetRatio } from "@fitician/core";
import { dailyNutritionGoals, recordedNutritionCalories } from "@fitician/core/nutrition";
import type { TimelineNutrition, TimelineWorkout, TimelineWorkoutSession } from "@fitician/core/program-timeline";
import type { NutritionDailyTracking } from "../nutrition/nutritionTrackingApi";
import type { NutritionEstimate } from "../nutrition/nutritionApi";
import type { WeeklyPlan } from "../nutrition/nutritionPlanApi";

export type HomeNutritionStatus = "empty" | "pending" | "ready" | "on_plan" | "off_plan";

export type HomeNutritionSummary = {
  readonly carbohydrate: number | null;
  readonly consumedCalories: number | null;
  readonly fat: number | null;
  readonly protein: number | null;
  readonly progress: number;
  readonly status: HomeNutritionStatus;
  readonly targetCalories: number | null;
  readonly estimatedDailyExpenditureCalories: number | null;
};

export type HomeWorkoutTimelineState =
  | "completed"
  | "legacy"
  | "none"
  | "overdue"
  | "ready"
  | "rest"
  | "scheduled"
  | "today";

export type HomeWorkoutSummary = {
  readonly focusedSession: TimelineWorkoutSession | null;
  readonly nextSession: TimelineWorkoutSession | null;
  readonly state: HomeWorkoutTimelineState;
};

export function homeWorkoutSummary(
  timeline: TimelineWorkout | null | undefined,
): HomeWorkoutSummary {
  if (timeline === null || timeline === undefined || timeline.state === "no_plan") {
    return { focusedSession: null, nextSession: null, state: "none" };
  }
  if (timeline.state === "ready_to_start") {
    return { focusedSession: null, nextSession: timeline.next_session ?? null, state: "ready" };
  }
  if (timeline.state === "scheduled_start") {
    return { focusedSession: null, nextSession: timeline.next_session ?? null, state: "scheduled" };
  }
  if (timeline.state === "workout_today") {
    return { focusedSession: timeline.today_session ?? null, nextSession: timeline.next_session ?? null, state: "today" };
  }
  if (timeline.state === "overdue") {
    return { focusedSession: timeline.overdue_session ?? null, nextSession: timeline.next_session ?? null, state: "overdue" };
  }
  if (timeline.state === "completed_today") {
    return { focusedSession: timeline.today_session ?? null, nextSession: timeline.next_session ?? null, state: "completed" };
  }
  if (timeline.state === "legacy_cycle") {
    return { focusedSession: null, nextSession: null, state: "legacy" };
  }
  if (timeline.state === "rest_day") {
    return { focusedSession: null, nextSession: timeline.next_session ?? null, state: "rest" };
  }
  return { focusedSession: null, nextSession: timeline.next_session ?? null, state: "completed" };
}

export function nutritionSummary(
  plan: Pick<WeeklyPlan, "days" | "lifecycle_status" | "is_preview" | "locked_day_indexes" | "physician_approved" | "physician_review_required"> | null | undefined,
  estimate: Pick<NutritionEstimate, "targets" | "status" | "is_stale"> | null | undefined,
  tracking: Pick<NutritionDailyTracking, "actual_totals" | "check_in_status" | "entry_date"> | null | undefined,
  date: string,
  timeline?: TimelineNutrition | null,
  hasFullAccess = true,
): HomeNutritionSummary {
  const goals = dailyNutritionGoals({ date, estimate, latestPlan: plan, timeline, hasFullAccess });
  const targetCalories = goals.energy_kcal;
  const todayTracking = tracking?.entry_date !== undefined && tracking.entry_date !== date ? null : tracking;
  const consumedCalories = recordedNutritionCalories(todayTracking?.actual_totals);
  const status = plan !== null && plan !== undefined && plan.physician_review_required === true && !plan.physician_approved
    ? "pending"
    : targetCalories === null
      ? "empty"
      : todayTracking?.check_in_status === "on_plan"
        ? "on_plan"
        : todayTracking?.check_in_status === "off_plan"
          ? "off_plan"
          : "ready";

  return {
    carbohydrate: goals.carbohydrate_g,
    consumedCalories,
    fat: goals.total_fat_g,
    protein: goals.protein_g,
    progress: nutritionIntakeToTargetRatio(consumedCalories, targetCalories),
    status,
    targetCalories,
    estimatedDailyExpenditureCalories: goals.estimatedDailyExpenditureCalories,
  };
}
