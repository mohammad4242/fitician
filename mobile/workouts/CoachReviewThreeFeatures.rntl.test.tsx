import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "uuid-1" }));
jest.mock("expo-file-system", () => ({
  Directory: jest.fn().mockImplementation(() => ({ create: jest.fn(), delete: jest.fn(), exists: false })),
  File: jest.fn().mockImplementation(() => ({
    create: jest.fn(),
    delete: jest.fn(),
    exists: false,
    move: jest.fn(),
    uri: "file:///cache/review-video.mp4",
    write: jest.fn(),
  })),
  Paths: { cache: "file:///cache" },
}));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock("../auth/MobileAuthProvider", () => ({
  useMobileAuth: jest.fn(),
}));
jest.mock("../platform/connectivity", () => ({
  connectivityMonitor: {
    getSnapshot: () => ({ status: "online" }),
    subscribe: () => () => undefined,
  },
}));
jest.mock("../ui/rtl", () => ({
  RTL_ROW: { flexDirection: "row" },
  RTL_TEXT: { writingDirection: "rtl" },
  getRowDirectionStyle: () => ({ flexDirection: "row" }),
  getTextDirectionStyle: () => ({ writingDirection: "rtl" }),
  languageForDirection: () => "fa",
}));

import * as ImagePicker from "expo-image-picker";
import { useMobileAuth } from "../auth/MobileAuthProvider";
import { ApprovedCoachChangesRow } from "./MemberWorkoutReviewCard";
import { CoachVideoReviewSection } from "./CoachVideoReviewSection";
import { WorkoutCyclePanel } from "./WorkoutCyclePanel";
import type { WorkoutPlan } from "./workoutApi";
import type { WorkoutReviewApi } from "./workoutReviewApi";

const mockLaunchImageLibrary = jest.mocked(ImagePicker.launchImageLibraryAsync);
const mockUseMobileAuth = jest.mocked(useMobileAuth);

const samplePlan: WorkoutPlan = {
  activated_at: "2026-08-01T10:00:00Z",
  coach_review: {
    approved_at: "2026-08-01T12:00:00Z",
    coach_display_name: "مربی سارا",
    coach_note: "حجم تمرین اصلاح شد.",
    state: "coach_approved",
  },
  created_at: "2026-08-01T10:00:00Z",
  days: [
    {
      ai_coach_explanation_fa: null,
      day_number: 1,
      estimated_duration_minutes: 45,
      exercises: [
        {
          alternatives: [],
          estimated_minutes: 8,
          exercise: {
            body_region: "lower_body",
            content_type: "exercise",
            difficulty: "beginner",
            equipment: ["barbell"],
            id: "ex-1",
            labels: [],
            media_path: "/exercises/placeholder.svg",
            media_type: "placeholder",
            muscle_focus: null,
            name_en: "Squat",
            name_fa: "اسکوات",
            primary_muscle: "quadriceps",
            secondary_muscles: [],
            slug: "squat",
          },
          id: "wpe-1",
          load_guidance: "",
          notes_en: null,
          notes_fa: null,
          order_index: 1,
          prescription_mode: "reps",
          progression_rule: "",
          reps_max: 12,
          reps_min: 8,
          rest_seconds: 90,
          rir: 2,
          section: "main",
          sets: 3,
          warmup_sets: 0,
        },
      ],
      focus: "",
      id: "day-1",
      main_exercise_count: 1,
      supplemental_exercise_count: 0,
      title_en: "Lower body",
      title_fa: "پایین‌تنه",
      total_exercise_count: 1,
    },
  ],
  engine_version: "test",
  generation_source: "internal_engine",
  id: "plan-mobile-1",
  is_stale: false,
  plan_duration_weeks: 6,
  primary_goal: "general_fitness",
  ruleset_version: "test",
  safety_status: "clear",
  seed: 1,
  status: "active",
  training_status: "novice",
};

function wrap(node: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
        {node}
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn<() => Promise<{ bytes: Uint8Array; contentType: string }>>().mockResolvedValue({
      bytes: new Uint8Array([0, 0, 0, 24]),
      contentType: "video/mp4",
    }),
    request: jest.fn(),
    upload: jest.fn(),
    user: { id: "member-1" },
  } as never);
});

describe("Mobile Feature 1: Post-approval change summary", () => {
  test("opens closed row and distinguishes changes, no-change, and error", async () => {
    const getApprovedPlanSummary = jest.fn<NonNullable<WorkoutReviewApi["getApprovedPlanSummary"]>>();
    const reviewApi: WorkoutReviewApi = {
      accept: jest.fn() as never,
      getApprovedPlanSummary,
      getCurrent: jest.fn() as never,
      reject: jest.fn() as never,
    };

    // 1. With real change
    getApprovedPlanSummary.mockResolvedValueOnce({
      approved_at: "2026-08-01T12:00:00Z",
      approved_plan: samplePlan,
      coach_display_name: "مربی سارا",
      coach_note: "حجم تمرین تنظیم شد.",
      difference_summary: [
        { approved: 3, change_type: "sets_changed", day_number: 1, generated: 4, order_index: 1 },
      ],
      plan_id: samplePlan.id,
      review_id: "rev-1",
      reviewed: true,
      source_plan: samplePlan,
      source_plan_id: "src-1",
    });

    const v1 = wrap(<ApprovedCoachChangesRow planId={samplePlan.id} reviewApi={reviewApi} />);
    const toggle = screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" });
    expect(toggle.props.accessibilityState.expanded).toBe(false);
    fireEvent.press(toggle);
    expect(await screen.findByText("مربی سارا")).toBeTruthy();
    expect(screen.getByText("حجم تمرین تنظیم شد.")).toBeTruthy();
    expect(screen.getByText("تعداد ست")).toBeTruthy();
    expect(screen.queryByText("بررسی شد، بدون تغییر")).toBeNull();
    v1.unmount();

    // 2. Reviewed without changes
    getApprovedPlanSummary.mockResolvedValueOnce({
      approved_at: "2026-08-02T12:00:00Z",
      approved_plan: samplePlan,
      coach_display_name: "مربی رضا",
      coach_note: null,
      difference_summary: [],
      plan_id: "plan-no-change",
      review_id: "rev-2",
      reviewed: true,
      source_plan: samplePlan,
      source_plan_id: "src-2",
    });
    const v2 = wrap(<ApprovedCoachChangesRow planId="plan-no-change" reviewApi={reviewApi} />);
    fireEvent.press(screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" }));
    expect(await screen.findByText("بررسی شد، بدون تغییر")).toBeTruthy();
    v2.unmount();

    // 3. Error -> never shows no-change text
    getApprovedPlanSummary.mockRejectedValueOnce(new Error("failed"));
    wrap(<ApprovedCoachChangesRow planId="plan-err" reviewApi={reviewApi} />);
    fireEvent.press(screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" }));
    expect(await screen.findByRole("button", { name: "تلاش دوباره" })).toBeTruthy();
    expect(screen.queryByText("بررسی شد، بدون تغییر")).toBeNull();
  });
});

describe("Mobile Feature 3: Member video upload section", () => {
  test("blocks upload when unassigned, and picks + uploads clip with coach reply when assigned", async () => {
    const listPlanVideos = jest.fn<NonNullable<WorkoutReviewApi["listPlanVideos"]>>();
    const uploadPlanVideo = jest.fn<NonNullable<WorkoutReviewApi["uploadPlanVideo"]>>();
    const deleteVideo = jest.fn<NonNullable<WorkoutReviewApi["deleteVideo"]>>().mockResolvedValue(undefined);
    const reviewApi: WorkoutReviewApi = {
      accept: jest.fn() as never,
      deleteVideo,
      getCurrent: jest.fn() as never,
      listPlanVideos,
      reject: jest.fn() as never,
      uploadPlanVideo,
    };

    // Unassigned
    listPlanVideos.mockResolvedValue({
      coach_assigned: false,
      items: [],
      max_bytes: 30 * 1024 * 1024,
      max_duration_seconds: 45,
      review_id: "rev-1",
    });
    const v1 = wrap(<CoachVideoReviewSection plan={samplePlan} reviewApi={reviewApi} />);
    fireEvent.press(screen.getByRole("button", { name: "ارسال ویدئو برای بررسی مربی" }));
    expect(
      await screen.findByText("هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی ویدئو بفرستی."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ارسال ویدئو" })).toBeNull();
    v1.unmount();

    // Assigned + upload + reply display
    listPlanVideos.mockResolvedValue({
      coach_assigned: true,
      items: [],
      max_bytes: 30 * 1024 * 1024,
      max_duration_seconds: 45,
      review_id: "rev-1",
    });
    mockLaunchImageLibrary.mockResolvedValue({
      assets: [{ duration: 7000, fileName: "squat.mp4", mimeType: "video/mp4", uri: "file:///tmp/squat.mp4" }] as never,
      canceled: false,
    });
    uploadPlanVideo.mockResolvedValue({
      coach_replies: [
        { body: "کنترل پایین آمدن عالی است.", coach_display_name: "مربی", created_at: "2026-08-05T12:00:00Z", id: "r-1" },
      ],
      content_path: "/api/v1/workout-reviews/videos/vid-m-1/content",
      content_type: "video/mp4",
      created_at: "2026-08-05T11:00:00Z",
      day_number: 1,
      duration_seconds: 7,
      exercise_name_en: "Squat",
      exercise_name_fa: "اسکوات",
      id: "vid-m-1",
      member_note: "تست موبایل",
      plan_id: samplePlan.id,
      review_id: "rev-1",
      reviewed_at: "2026-08-05T12:00:00Z",
      size_bytes: 2048,
      status: "reviewed",
      workout_plan_exercise_id: "wpe-1",
    });

    wrap(<CoachVideoReviewSection plan={samplePlan} reviewApi={reviewApi} />);
    fireEvent.press(screen.getByRole("button", { name: "ارسال ویدئو برای بررسی مربی" }));
    fireEvent.press(await screen.findByRole("button", { name: "انتخاب کلیپ" }));
    expect(await screen.findByText(/پیش‌نمایش فایل: squat\.mp4/)).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "ارسال ویدئو" }));

    expect(await screen.findByTestId("member-video-vid-m-1")).toBeTruthy();
    expect(screen.getByText("پاسخ مربی ثبت شد")).toBeTruthy();
    expect(screen.getByText("کنترل پایین آمدن عالی است.")).toBeTruthy();
    await waitFor(() => expect(uploadPlanVideo).toHaveBeenCalledTimes(1));
  });
});

describe("Mobile Feature 2: Coach reply badge on member weekly check-in", () => {
  test("shows پاسخ مربی badge next to check-in ONLY when a reply exists", async () => {
    const baseCheckIn = {
      affected_exercise_id: null,
      coach_replies: [],
      coach_reply: null,
      created_at: "2026-08-05T10:00:00Z",
      cycle_id: "cycle-1",
      has_pain_or_limitation: false,
      id: "ci-1",
      pain_note: null,
      perceived_difficulty: "hard",
      recovery_rating: "average",
      sessions_completed: 3,
      updated_at: "2026-08-05T10:00:00Z",
      week_number: 2,
    };
    const baseCycle = {
      can_submit_completion_feedback: false,
      completion_feedback: null,
      current_week: 2,
      cycle_id: "cycle-1",
      duration_weeks: 6,
      ended_at: null,
      planned_end_at: "2026-09-12T10:00:00Z",
      sessions_per_week: 4,
      started_at: "2026-08-01T10:00:00Z",
      status: "active",
      workout_plan_id: samplePlan.id,
    };

    let withReply = false;
    const request = jest.fn<(req: { path: string }) => Promise<unknown>>().mockImplementation(async (req) => {
      const checkIn = withReply
        ? {
            ...baseCheckIn,
            coach_replies: [
              {
                body: "هفتهٔ سوم استراحت بین ست‌ها را ۹۰ ثانیه کن.",
                coach_display_name: "مربی سارا",
                created_at: "2026-08-05T12:00:00Z",
                id: "msg-ci-1",
              },
            ],
            coach_reply: {
              body: "هفتهٔ سوم استراحت بین ست‌ها را ۹۰ ثانیه کن.",
              coach_display_name: "مربی سارا",
              created_at: "2026-08-05T12:00:00Z",
              id: "msg-ci-1",
            },
          }
        : baseCheckIn;
      if (req.path.includes("weekly-check-in")) return checkIn;
      return baseCycle;
    });
    mockUseMobileAuth.mockReturnValue({
      download: jest.fn(),
      request,
      upload: jest.fn(),
      user: { id: "member-1" },
    } as never);

    const v1 = wrap(<WorkoutCyclePanel plan={samplePlan} />);
    expect(await screen.findByText(/چک‌این هفتهٔ .*ثبت شده است/)).toBeTruthy();
    expect(screen.queryByText("پاسخ مربی")).toBeNull();
    v1.unmount();

    withReply = true;
    wrap(<WorkoutCyclePanel plan={samplePlan} />);
    expect(await screen.findByText("پاسخ مربی")).toBeTruthy();
    expect(screen.getByText("هفتهٔ سوم استراحت بین ست‌ها را ۹۰ ثانیه کن.")).toBeTruthy();
  });
});
