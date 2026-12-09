import { File } from "expo-file-system";
import { ApiError, type components, type MultipartPart, type MultipartUploadRequest, type TransportRequest } from "@fitician/core";

import type { WorkoutPlan } from "./workoutApi";

export type MemberWorkoutReview = components["schemas"]["WorkoutReviewMemberDetailResponse"];

export type ApprovedWorkoutPlanSummary = {
  readonly review_id: string;
  readonly plan_id: string;
  readonly source_plan_id: string;
  readonly reviewed: true;
  readonly coach_display_name: string | null;
  readonly coach_note: string | null;
  readonly approved_at: string | null;
  readonly source_plan: WorkoutPlan;
  readonly approved_plan: WorkoutPlan;
  readonly difference_summary: readonly Record<string, unknown>[];
};

export type WorkoutReviewReplyMessage = {
  readonly id: string;
  readonly body: string;
  readonly created_at: string;
  readonly coach_display_name: string | null;
};

export type WorkoutReviewVideoItem = {
  readonly id: string;
  readonly review_id: string;
  readonly plan_id: string;
  readonly workout_plan_exercise_id: string;
  readonly exercise_name_fa: string;
  readonly exercise_name_en: string;
  readonly day_number: number;
  readonly content_type: string;
  readonly size_bytes: number;
  readonly duration_seconds: number | null;
  readonly member_note: string | null;
  readonly status: "pending_review" | "reviewed";
  readonly reviewed_at: string | null;
  readonly created_at: string;
  readonly content_path: string;
  readonly coach_replies: readonly WorkoutReviewReplyMessage[];
};

export type WorkoutReviewVideoList = {
  readonly review_id: string | null;
  readonly coach_assigned: boolean;
  readonly max_bytes: number;
  readonly max_duration_seconds: number;
  readonly items: readonly WorkoutReviewVideoItem[];
};

export type AuthenticatedWorkoutReviewRequest = <TResponse>(
  request: TransportRequest,
) => Promise<TResponse>;

export type AuthenticatedWorkoutReviewUpload = <TResponse>(
  request: MultipartUploadRequest,
) => Promise<TResponse>;

export interface WorkoutReviewApi {
  accept(reviewId: string, expectedRevision: number): Promise<MemberWorkoutReview>;
  deleteVideo?(videoId: string): Promise<void>;
  getApprovedPlanSummary?(planId: string): Promise<ApprovedWorkoutPlanSummary>;
  getCurrent(): Promise<MemberWorkoutReview | null>;
  listPlanVideos?(planId: string): Promise<WorkoutReviewVideoList>;
  reject(reviewId: string, expectedRevision: number, explanation: string): Promise<MemberWorkoutReview>;
  uploadPlanVideo?(
    planId: string,
    input: {
      readonly file: { readonly name: string; readonly type: string; readonly uri: string };
      readonly workoutPlanExerciseId: string;
      readonly requestId: string;
      readonly durationSeconds?: number | null;
      readonly memberNote?: string | null;
    },
  ): Promise<WorkoutReviewVideoItem>;
}

const reviewPath = "/api/v1/workout-reviews";

function jsonBody(value: object): TransportRequest["body"] {
  return value as TransportRequest["body"];
}

function detailPath(reviewId: string): string {
  return `${reviewPath}/${encodeURIComponent(reviewId)}`;
}

export function createWorkoutReviewApi(
  request: AuthenticatedWorkoutReviewRequest,
  upload?: AuthenticatedWorkoutReviewUpload,
): WorkoutReviewApi {
  return {
    accept: (reviewId, expectedRevision) => request<MemberWorkoutReview>({
      body: jsonBody({ expected_revision: expectedRevision }),
      method: "POST",
      path: `${detailPath(reviewId)}/accept`,
    }),
    deleteVideo: (videoId) => request<void>({
      method: "DELETE",
      path: `${reviewPath}/videos/${encodeURIComponent(videoId)}`,
    }),
    getApprovedPlanSummary: (planId) => request<ApprovedWorkoutPlanSummary>({
      method: "GET",
      path: `${reviewPath}/by-plan/${encodeURIComponent(planId)}/summary`,
    }),
    async getCurrent() {
      try {
        return await request<MemberWorkoutReview>({
          method: "GET",
          path: `${reviewPath}/current`,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    listPlanVideos: (planId) => request<WorkoutReviewVideoList>({
      method: "GET",
      path: `${reviewPath}/by-plan/${encodeURIComponent(planId)}/videos`,
    }),
    reject: (reviewId, expectedRevision, explanation) => request<MemberWorkoutReview>({
      body: jsonBody({ expected_revision: expectedRevision, explanation }),
      method: "POST",
      path: `${detailPath(reviewId)}/reject`,
    }),
    uploadPlanVideo: async (planId, input) => {
      if (!upload) {
        throw new Error("Upload transport is not configured.");
      }
      const file = new File(input.file.uri);
      if (!file.exists) {
        throw new Error("فایل ویدئو در دسترس نیست.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        throw new Error("فایل ویدئو خالی است.");
      }
      const parts: MultipartPart[] = [
        {
          bytes,
          contentType: input.file.type || "video/mp4",
          filename: input.file.name || "clip.mp4",
          name: "file",
        },
        { name: "workout_plan_exercise_id", value: input.workoutPlanExerciseId },
        { name: "request_id", value: input.requestId },
      ];
      if (input.durationSeconds !== undefined && input.durationSeconds !== null) {
        parts.push({ name: "duration_seconds", value: String(Math.round(input.durationSeconds)) });
      }
      if (input.memberNote && input.memberNote.trim()) {
        parts.push({ name: "member_note", value: input.memberNote.trim() });
      }
      return upload<WorkoutReviewVideoItem>({
        method: "POST",
        parts,
        path: `${reviewPath}/by-plan/${encodeURIComponent(planId)}/videos`,
      });
    },
  };
}
