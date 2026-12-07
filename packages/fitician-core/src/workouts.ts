import type { ExerciseSummary, PrescriptionMode } from "./exercises.js";
import type { components } from "./generated/api.js";

type MemberWorkoutPlan = Pick<WorkoutPlan, "id" | "is_preview"> & {
  coach_review?: { coach_note?: string | null };
  days: ReadonlyArray<{ day_number: number }>;
};

export function workoutWeek<T extends { weekday?: number | null }>(days: readonly T[], preview: boolean) {
  const firstWeekday = days[0]?.weekday;
  const byWeekday = new Map(days.map((day) => [day.weekday, day]));
  const dated = !preview && typeof firstWeekday === "number"
    && days.every((day) => typeof day.weekday === "number") && byWeekday.size === days.length;
  return Array.from({ length: 7 }, (_, index) => {
    const day = dated ? byWeekday.get((firstWeekday + index) % 7) : days[index];
    return { day, number: index + 1 };
  });
}

export function memberWorkoutPlan<T extends MemberWorkoutPlan>(plan: T, hasFullAccess: boolean): T {
  if (hasFullAccess || plan.is_preview || plan.days.length === 0) return plan;
  return {
    ...plan,
    is_preview: true,
    days: [plan.days[0]!, ...Array.from({ length: 6 }, (_, index) => {
      const dayNumber = index + 2;
      return {
        id: `locked-${plan.id}-${dayNumber}`,
        day_number: dayNumber,
        title_en: `Day ${dayNumber}`,
        title_fa: `روز ${dayNumber}`,
        is_locked: true,
        estimated_duration_minutes: 0,
        exercises: [],
        focus: "legacy",
        main_exercise_count: 0,
        supplemental_exercise_count: 0,
        total_exercise_count: 0,
      };
    })],
    assumptions: [],
    warnings: [],
    validation_report: {},
    aggregate_metrics: {},
    progression_policy: {},
    body_analysis_provenance: {},
    ai_coach_template_slug: null,
    ai_coach_program_explanation_fa: null,
    coach_review: plan.coach_review ? { ...plan.coach_review, coach_note: null } : plan.coach_review,
  };
}

export type WorkoutPlanStatus = "generating" | "pending_review" | "active" | "superseded" | "failed";

export type WorkoutPlanExercise = {
  id: string;
  order_index: number;
  section?: "main" | "core";
  warmup_sets?: number;
  load_guidance?: string;
  progression_rule?: string;
  sets: number;
  prescription_mode?: PrescriptionMode;
  reps_min: number | null;
  reps_max: number | null;
  duration_min_seconds?: number | null;
  duration_max_seconds?: number | null;
  rest_seconds: number;
  rir: number | null;
  estimated_minutes: number;
  superset_group?: string | null;
  notes_en: string | null;
  notes_fa: string | null;
  exercise: ExerciseSummary;
  alternatives: WorkoutPlanExerciseAlternative[];
};

export type WorkoutExerciseReplacementReason =
  | "equipment_unavailable"
  | "uncomfortable"
  | "pain_or_discomfort"
  | "temporary_unavailable"
  | "dislike"
  | "other";

export type WorkoutExerciseReplacementScope = "this_time" | "persistent";

export type WorkoutCyclePerceivedDifficulty =
  | "too_easy"
  | "easy"
  | "appropriate"
  | "hard"
  | "too_hard";

export type WorkoutCycleRecoveryRating = "good" | "average" | "poor";

export type WorkoutCycleCurrent = {
  cycle_id: string;
  workout_plan_id: string;
  started_at: string;
  duration_weeks: 4 | 6 | 8;
  status: "active" | "completed";
  current_week: number;
  has_exact_session_tracking?: boolean;
  completed_sessions?: number;
  total_sessions?: number;
  sessions?: WorkoutCycleSession[];
};

export type WorkoutCycleSession = components["schemas"]["WorkoutCycleSessionResponse"];
export type WorkoutCycleSessionStatus = components["schemas"]["WorkoutCycleSessionStatus"];
export type WorkoutCycleStartRequest = components["schemas"]["WorkoutCycleStartRequest"];
export type WorkoutCycleSessionRescheduleRequest =
  components["schemas"]["WorkoutCycleSessionRescheduleRequest"];

export type WorkoutCycleWeeklyCheckInPainFollowUp = {
  id: string;
  workout_plan_exercise_id: string;
  note_optional: string | null;
  created_at: string;
};

export type WorkoutCycleWeeklyCheckIn = {
  id: string;
  user_id: string;
  cycle_id: string;
  week_number: number;
  sessions_completed: number;
  perceived_difficulty: WorkoutCyclePerceivedDifficulty;
  recovery_rating: WorkoutCycleRecoveryRating;
  has_pain_or_limitation: boolean;
  pain_follow_up: WorkoutCycleWeeklyCheckInPainFollowUp | null;
  note_optional: string | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
};

export type WorkoutCycleWeeklyCheckInInput = {
  sessions_completed: number;
  perceived_difficulty: WorkoutCyclePerceivedDifficulty;
  recovery_rating: WorkoutCycleRecoveryRating;
  has_pain_or_limitation: boolean;
  pain_follow_up: {
    workout_plan_exercise_id: string;
    note_optional: string | null;
  } | null;
  note_optional: string | null;
};

export type WorkoutCycleCompletionFeedbackInput = {
  overall_difficulty: WorkoutCyclePerceivedDifficulty | null;
  overall_recovery: WorkoutCycleRecoveryRating | null;
  overall_satisfaction: "very_dissatisfied" | "dissatisfied" | "neutral" | "satisfied" | "very_satisfied" | null;
  strength_progress: "declined" | "unchanged" | "improved" | null;
  muscle_progress: "declined" | "unchanged" | "improved" | null;
  endurance_progress: "declined" | "unchanged" | "improved" | null;
  energy_progress: "declined" | "unchanged" | "improved" | null;
  performance_changes: string | null;
  pain_or_limitation_feedback: string | null;
  note_optional: string | null;
};

export type WorkoutCycleCompletionFeedbackContext = {
  cycle_id: string;
  status: "active" | "completed";
  duration_weeks: 4 | 6 | 8;
  current_week: number;
  is_due: boolean;
  feedback_id: string | null;
  feedback: WorkoutCycleCompletionFeedbackInput | null;
  submitted_at: string | null;
};

export type WorkoutExerciseReplacement = {
  id: string;
  user_id: string;
  cycle_id: string;
  workout_plan_exercise_id: string;
  original_exercise_id: string;
  replacement_exercise_id: string;
  reason: WorkoutExerciseReplacementReason;
  scope: WorkoutExerciseReplacementScope;
  week_number: number;
  created_at: string;
};

export type WorkoutPlanExerciseAlternative = {
  reason_en: string;
  reason_fa: string;
  exercise: ExerciseSummary;
};

export type WorkoutDay = {
  is_locked?: boolean;
  id?: string;
  day_number: number;
  title_en: string;
  title_fa: string;
  estimated_duration_minutes: number;
  cardio?: Record<string, unknown> | null;
  weekday?: number | null;
  exercises: WorkoutPlanExercise[];
  ai_coach_explanation_fa?: string | null;
};

export type WorkoutPlan = {
  is_preview?: boolean;
  id: string;
  status: WorkoutPlanStatus;
  created_at: string;
  activated_at: string | null;
  plan_duration_weeks: 4 | 6 | 8;
  generation_source: "internal_engine" | "ai" | null;
  is_stale: boolean;
  days: WorkoutDay[];
  warnings?: string[];
  body_analysis_provenance?: Record<string, unknown>;
  ai_coach_template_slug?: string | null;
  ai_coach_program_explanation_fa?: string | null;
  coach_review?: {
    state: "pending_coach_review" | "initial_generated" | "coach_approved" | "coach_rejected" | "none";
    coach_display_name: string | null;
    coach_note: string | null;
    approved_at: string | null;
  };
};

export type WorkoutPlanGeneration = {
  plan: WorkoutPlan;
  reused: boolean;
  notice_code?: string | null;
};

export type WorkoutPlanVersionSummary = {
  id: string;
  status: WorkoutPlanStatus;
  created_at: string;
  activated_at: string | null;
  is_active: boolean;
  coach_review: NonNullable<WorkoutPlan["coach_review"]>;
};

export {
  GENERATION_FAILURE_STAGE_COPY,
  WORKOUT_GENERATION_COMPLETE_COPY,
  WORKOUT_GENERATION_FOOTNOTE_COPY,
  WORKOUT_GENERATION_STAGE_COPY,
  formatGenerationPercent as formatWorkoutGenerationPercent,
  generationCompletionHoldMs,
  generationFinishStepDelayMs,
  generationRingColor as workoutGenerationRingColor,
  generationStageConfig,
  generationStageMessageForKind,
  generationStepDelayMsForKind,
  type GenerationProductKind,
  type GenerationStageConfig,
  type GenerationStageCopy,
} from "./generation-progress.js";

import {
  generationStageMessageForKind,
  generationStepDelayMsForKind,
} from "./generation-progress.js";

export function workoutGenerationStageMessage(percent: number, language: "fa" | "en" = "fa"): string {
  return generationStageMessageForKind("workout", percent, language);
}

export function workoutGenerationStepDelayMs(currentPercent: number): number {
  return generationStepDelayMsForKind("workout", currentPercent);
}

export {
  hasGeneratedWorkoutPlan,
  isWorkoutGenerationTimeoutError,
  isWorkoutPlanPendingReview,
  resolveSharedWorkoutGenerationFeedback,
  safeWorkoutTrackingId,
  type WorkoutGenerationAction,
  type WorkoutGenerationActionKind,
  type WorkoutGenerationFeedback,
  type WorkoutGenerationFeedbackKind,
  type WorkoutGenerationPlanShape,
  type WorkoutGenerationResultShape,
  type WorkoutProfileTargetSection,
} from "./workout-generation-feedback.js";
