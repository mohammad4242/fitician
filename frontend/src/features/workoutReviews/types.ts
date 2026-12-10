export type {
  CoachTemplateSelection,
  ReviewProfileSummary,
  WorkoutReviewDayDraft,
  WorkoutReviewDetail,
  WorkoutReviewDifferenceEntry,
  WorkoutReviewDraftUpdate,
  WorkoutReviewExerciseDraft,
  WorkoutReviewMemberDetail,
  WorkoutReviewQueueGroup,
  WorkoutReviewQueueItem,
  WorkoutReviewQueueView,
  WorkoutReviewStatus,
} from "@fitician/core/workout-reviews";

import type { WorkoutPlan } from "../workouts/types";
import type { WorkoutReviewDifferenceEntry } from "@fitician/core/workout-reviews";

export type ApprovedWorkoutPlanReviewSummary = {
  review_id: string;
  plan_id: string;
  source_plan_id: string;
  reviewed: true;
  coach_display_name: string | null;
  coach_note: string | null;
  approved_at: string | null;
  source_plan: WorkoutPlan;
  approved_plan: WorkoutPlan;
  difference_summary: WorkoutReviewDifferenceEntry[];
};

export type CoachReviewReplyMessage = {
  id: string;
  body: string;
  created_at: string;
  coach_display_name: string | null;
};

export type CoachReviewWeeklyCheckIn = {
  id: string;
  cycle_id: string;
  workout_plan_id: string;
  week_number: number;
  sessions_completed: number;
  perceived_difficulty: string;
  recovery_rating: string;
  has_pain_or_limitation: boolean;
  pain_exercise_name_fa: string | null;
  pain_exercise_name_en: string | null;
  pain_note: string | null;
  note_optional: string | null;
  submitted_at: string;
  coach_replies: CoachReviewReplyMessage[];
};

export type WorkoutReviewVideoItem = {
  id: string;
  review_id: string;
  plan_id: string;
  workout_plan_exercise_id: string;
  exercise_name_fa: string;
  exercise_name_en: string;
  day_number: number;
  content_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  member_note: string | null;
  status: "pending_review" | "reviewed";
  reviewed_at: string | null;
  created_at: string;
  content_path: string;
  coach_replies: CoachReviewReplyMessage[];
};

export type WorkoutReviewVideoList = {
  review_id: string | null;
  coach_assigned: boolean;
  max_bytes: number;
  max_duration_seconds: number;
  items: WorkoutReviewVideoItem[];
};
