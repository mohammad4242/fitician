import type { components, TransportRequest } from "@fitician/core";
import type { WorkoutReviewReplyMessage, WorkoutReviewVideoItem } from "../workouts/workoutReviewApi";

export type CoachWorkoutReviewQueueItem = components["schemas"]["WorkoutReviewQueueItemResponse"];
export type CoachWorkoutReviewDetail = components["schemas"]["WorkoutReviewDetailResponse"];
export type CoachWorkoutReviewDraft = components["schemas"]["WorkoutReviewDraftUpdate"];
export type CoachWorkoutReviewView = components["schemas"]["WorkoutReviewQueueView"];

export type CoachReviewWeeklyCheckIn = {
  readonly id: string;
  readonly cycle_id: string;
  readonly workout_plan_id: string;
  readonly week_number: number;
  readonly sessions_completed: number;
  readonly perceived_difficulty: string;
  readonly recovery_rating: string;
  readonly has_pain_or_limitation: boolean;
  readonly pain_exercise_name_fa: string | null;
  readonly pain_exercise_name_en: string | null;
  readonly pain_note: string | null;
  readonly note_optional: string | null;
  readonly submitted_at: string;
  readonly coach_replies: readonly WorkoutReviewReplyMessage[];
};

export type AuthenticatedCoachRequest = <TResponse>(
  request: TransportRequest,
) => Promise<TResponse>;

export interface CoachWorkoutReviewApi {
  claim(reviewId: string): Promise<CoachWorkoutReviewDetail>;
  get(reviewId: string): Promise<CoachWorkoutReviewDetail>;
  getAccess(): Promise<components["schemas"]["WorkoutReviewAccessResponse"]>;
  list(view: CoachWorkoutReviewView): Promise<CoachWorkoutReviewQueueItem[]>;
  listCheckIns?(reviewId: string): Promise<CoachReviewWeeklyCheckIn[]>;
  listVideos?(reviewId: string): Promise<WorkoutReviewVideoItem[]>;
  reject(reviewId: string, expectedRevision: number, explanation: string): Promise<CoachWorkoutReviewDetail>;
  renew(reviewId: string): Promise<CoachWorkoutReviewDetail>;
  saveDraft(reviewId: string, draft: CoachWorkoutReviewDraft): Promise<CoachWorkoutReviewDetail>;
  submitForMember(reviewId: string, expectedRevision: number): Promise<CoachWorkoutReviewDetail>;
}

const reviewPath = "/api/v1/coach/workout-reviews";

function jsonBody(value: object): TransportRequest["body"] {
  return value as TransportRequest["body"];
}

function detailPath(reviewId: string): string {
  return `${reviewPath}/${encodeURIComponent(reviewId)}`;
}

export function createCoachWorkoutReviewApi(
  request: AuthenticatedCoachRequest,
): CoachWorkoutReviewApi {
  return {
    submitForMember: (reviewId, expectedRevision) => request<CoachWorkoutReviewDetail>({
      body: jsonBody({ expected_revision: expectedRevision }),
      method: "POST",
      path: `${detailPath(reviewId)}/submit`,
    }),
    claim: (reviewId) => request<CoachWorkoutReviewDetail>({
      method: "POST",
      path: `${detailPath(reviewId)}/claim`,
    }),
    get: (reviewId) => request<CoachWorkoutReviewDetail>({
      method: "GET",
      path: detailPath(reviewId),
    }),
    getAccess: () => request<components["schemas"]["WorkoutReviewAccessResponse"]>({
      method: "GET",
      path: `${reviewPath}/access`,
    }),
    list: (view) => request<CoachWorkoutReviewQueueItem[]>({
      method: "GET",
      path: `${reviewPath}?view=${encodeURIComponent(view)}`,
    }),
    listCheckIns: (reviewId) => request<CoachReviewWeeklyCheckIn[]>({
      method: "GET",
      path: `${detailPath(reviewId)}/check-ins`,
    }),
    listVideos: (reviewId) => request<WorkoutReviewVideoItem[]>({
      method: "GET",
      path: `${detailPath(reviewId)}/videos`,
    }),
    reject: (reviewId, expectedRevision, explanation) => request<CoachWorkoutReviewDetail>({
      body: jsonBody({ expected_revision: expectedRevision, explanation }),
      method: "POST",
      path: `${detailPath(reviewId)}/reject`,
    }),
    renew: (reviewId) => request<CoachWorkoutReviewDetail>({
      method: "POST",
      path: `${detailPath(reviewId)}/renew`,
    }),
    saveDraft: (reviewId, draft) => request<CoachWorkoutReviewDetail>({
      body: jsonBody(draft),
      method: "PUT",
      path: `${detailPath(reviewId)}/draft`,
    }),
  };
}
