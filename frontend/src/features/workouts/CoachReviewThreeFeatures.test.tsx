import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import type { WorkoutPlan } from "./types";
import type { WorkoutReviewDetail } from "../workoutReviews/types";

const reviewApi = vi.hoisted(() => ({
  getApprovedPlanReviewSummary: vi.fn(),
  listCoachReviewCheckIns: vi.fn(),
  listCoachReviewVideos: vi.fn(),
  listMemberPlanVideos: vi.fn(),
  uploadMemberPlanVideo: vi.fn(),
  deleteMemberPlanVideo: vi.fn(),
}));
const workoutApi = vi.hoisted(() => ({
  getCurrentWorkoutCycle: vi.fn(),
  getCurrentWeeklyCheckIn: vi.fn(),
  saveCurrentWeeklyCheckIn: vi.fn(),
}));
const commApi = vi.hoisted(() => ({
  conversation: vi.fn(),
  send: vi.fn(),
  readConversation: vi.fn(),
}));

vi.mock("../workoutReviews/api", () => reviewApi);
vi.mock("./api", () => workoutApi);
vi.mock("../communication/api", () => ({ communicationApi: commApi }));
vi.mock("../communication/ConversationPanel", () => ({
  ConversationPanel: () => <section data-testid="mock-conversation">گفت‌وگو درباره برنامه</section>,
}));

import { ApprovedCoachChangesRow } from "../workoutReviews/MemberWorkoutReviewCard";
import { CoachReviewCase } from "../workoutReviews/CoachReviewCase";
import { WeeklyCheckInCard } from "./WeeklyCheckInCard";
import { CoachVideoReviewSection } from "./CoachVideoReviewSection";

const basePlan: WorkoutPlan = {
  id: "plan-approved-1",
  status: "active",
  created_at: "2026-08-01T10:00:00Z",
  activated_at: "2026-08-01T10:00:00Z",
  plan_duration_weeks: 6,
  generation_source: "internal_engine",
  is_stale: false,
  is_preview: false,
  days: [
    {
      id: "day-1",
      day_number: 1,
      title_en: "Lower body",
      title_fa: "پایین‌تنه",
      estimated_duration_minutes: 45,
      exercises: [
        {
          id: "wpe-1",
          order_index: 1,
          sets: 3,
          reps_min: 8,
          reps_max: 12,
          rest_seconds: 90,
          rir: 2,
          estimated_minutes: 8,
          notes_en: null,
          notes_fa: null,
          alternatives: [],
          exercise: {
            id: "ex-1",
            slug: "squat",
            name_en: "Squat",
            name_fa: "اسکوات",
            content_type: "exercise",
            body_region: "lower_body",
            primary_muscle: "quadriceps",
            muscle_focus: null,
            labels: [],
            secondary_muscles: [],
            equipment: ["barbell"],
            difficulty: "beginner",
            media_path: "/exercises/placeholder.svg",
            media_type: "placeholder",
          },
        },
      ],
    },
  ],
  coach_review: {
    state: "coach_approved",
    coach_display_name: "مربی سارا",
    coach_note: "تعداد ست حرکت اول تنظیم شد.",
    approved_at: "2026-08-01T12:00:00Z",
  },
};

const coachDetail: WorkoutReviewDetail = {
  id: "review-1",
  source_plan_id: "plan-src-1",
  user_id: "member-1",
  member_display_name: "علی",
  member_profile_photo_url: null,
  fitness_goal: "build_muscle",
  experience_level: "beginner",
  status: "claimed",
  claimed_by_user_id: "coach-1",
  lease_expires_at: null,
  draft_revision: 1,
  created_at: "2026-08-01T10:00:00Z",
  approved_at: null,
  coach_note: null,
  member_rejection_note: null,
  draft: null,
  source_plan: basePlan as never,
  exercise_options: [],
  template_selection: null,
  profile_summary: null,
};

beforeEach(async () => {
  await i18n.changeLanguage("fa");
  vi.clearAllMocks();
});

describe("Web Feature 1: Post-approval change summary", () => {
  it("opens closed row and renders coach name, note, and real diffs", async () => {
    reviewApi.getApprovedPlanReviewSummary.mockResolvedValue({
      review_id: "rev-1",
      plan_id: basePlan.id,
      source_plan_id: "plan-src-1",
      reviewed: true,
      coach_display_name: "مربی سارا",
      coach_note: "حجم تمرین تنظیم شد.",
      approved_at: "2026-08-01T12:00:00Z",
      source_plan: basePlan,
      approved_plan: basePlan,
      difference_summary: [
        { change_type: "sets_changed", day_number: 1, order_index: 1, generated: 4, approved: 3 },
      ],
    });
    const user = userEvent.setup();
    render(<ApprovedCoachChangesRow planId={basePlan.id} isEnglish={false} />);

    const toggle = screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(reviewApi.getApprovedPlanReviewSummary).not.toHaveBeenCalled();

    await user.click(toggle);
    expect(await screen.findByText("مربی سارا")).toBeInTheDocument();
    expect(screen.getByText("حجم تمرین تنظیم شد.")).toBeInTheDocument();
    expect(screen.getByText("تعداد ست")).toBeInTheDocument();
    expect(screen.queryByText("بررسی شد، بدون تغییر")).not.toBeInTheDocument();
  });

  it("shows reviewed-no-changes ONLY when reviewed is true and diff is empty, never on error", async () => {
    const user = userEvent.setup();
    reviewApi.getApprovedPlanReviewSummary.mockRejectedValueOnce(new Error("server down"));
    const errView = render(<ApprovedCoachChangesRow planId="plan-err" isEnglish={false} />);
    await user.click(screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" }));
    expect(await screen.findByRole("button", { name: "تلاش دوباره" })).toBeInTheDocument();
    expect(screen.queryByText("بررسی شد، بدون تغییر")).not.toBeInTheDocument();
    errView.unmount();

    reviewApi.getApprovedPlanReviewSummary.mockResolvedValueOnce({
      review_id: "rev-2",
      plan_id: "plan-empty",
      source_plan_id: "plan-src-2",
      reviewed: true,
      coach_display_name: "مربی رضا",
      coach_note: null,
      approved_at: "2026-08-02T12:00:00Z",
      source_plan: basePlan,
      approved_plan: basePlan,
      difference_summary: [],
    });
    render(<ApprovedCoachChangesRow planId="plan-empty" isEnglish={false} />);
    await user.click(screen.getByRole("button", { name: "مربی چه تغییراتی داد؟" }));
    expect(await screen.findByText("بررسی شد، بدون تغییر")).toBeInTheDocument();
  });
});

describe("Web Feature 2: Coach reply to weekly check-in", () => {
  it("shows coach reply badge next to check-in ONLY when a reply exists", async () => {
    workoutApi.getCurrentWorkoutCycle.mockResolvedValue({
      cycle_id: "cycle-1",
      workout_plan_id: basePlan.id,
      status: "active",
      current_week: 2,
    });
    workoutApi.getCurrentWeeklyCheckIn.mockResolvedValueOnce({
      id: "ci-1",
      user_id: "member-1",
      cycle_id: "cycle-1",
      week_number: 2,
      sessions_completed: 3,
      perceived_difficulty: "hard",
      recovery_rating: "average",
      has_pain_or_limitation: false,
      pain_follow_up: null,
      note_optional: null,
      submitted_at: "2026-08-05T10:00:00Z",
      created_at: "2026-08-05T10:00:00Z",
      updated_at: "2026-08-05T10:00:00Z",
      coach_reply: null,
      coach_replies: [],
    });
    const noReplyView = render(<WeeklyCheckInCard plan={basePlan} />);
    await screen.findByText(/گزارش این هفته‌ات ثبت شد/);
    expect(screen.queryByText("پاسخ مربی")).not.toBeInTheDocument();
    noReplyView.unmount();

    workoutApi.getCurrentWeeklyCheckIn.mockResolvedValueOnce({
      id: "ci-1",
      user_id: "member-1",
      cycle_id: "cycle-1",
      week_number: 2,
      sessions_completed: 3,
      perceived_difficulty: "hard",
      recovery_rating: "average",
      has_pain_or_limitation: false,
      pain_follow_up: null,
      note_optional: null,
      submitted_at: "2026-08-05T10:00:00Z",
      created_at: "2026-08-05T10:00:00Z",
      updated_at: "2026-08-05T10:00:00Z",
      coach_reply: {
        id: "reply-1",
        body: "این هفته فشار را ۱۰ درصد کمتر کن.",
        created_at: "2026-08-05T12:00:00Z",
        coach_display_name: "مربی سارا",
      },
      coach_replies: [
        {
          id: "reply-1",
          body: "این هفته فشار را ۱۰ درصد کمتر کن.",
          created_at: "2026-08-05T12:00:00Z",
          coach_display_name: "مربی سارا",
        },
      ],
    });
    render(<WeeklyCheckInCard plan={basePlan} />);
    expect(await screen.findByText("پاسخ مربی")).toBeInTheDocument();
    expect(screen.getByText("این هفته فشار را ۱۰ درصد کمتر کن.")).toBeInTheDocument();
  });

  it("lets coach reply to a check-in with explicit checkInId and to a submitted video with videoSubmissionId", async () => {
    reviewApi.listCoachReviewCheckIns.mockResolvedValue([
      {
        id: "ci-99",
        cycle_id: "cycle-1",
        workout_plan_id: basePlan.id,
        week_number: 2,
        sessions_completed: 3,
        perceived_difficulty: "hard",
        recovery_rating: "average",
        has_pain_or_limitation: false,
        pain_exercise_name_fa: null,
        pain_exercise_name_en: null,
        pain_note: null,
        note_optional: "کمی خسته بودم",
        submitted_at: "2026-08-05T10:00:00Z",
        coach_replies: [],
      },
    ]);
    reviewApi.listCoachReviewVideos.mockResolvedValue([
      {
        id: "vid-77",
        review_id: coachDetail.id,
        plan_id: basePlan.id,
        workout_plan_exercise_id: "wpe-1",
        exercise_name_fa: "اسکوات",
        exercise_name_en: "Squat",
        day_number: 1,
        content_type: "video/mp4",
        size_bytes: 1024,
        duration_seconds: 8,
        member_note: "عمق اسکوات چطور است؟",
        status: "pending_review",
        reviewed_at: null,
        created_at: "2026-08-05T11:00:00Z",
        content_path: "/api/v1/workout-reviews/videos/vid-77/content",
        coach_replies: [],
      },
    ]);
    commApi.send.mockResolvedValue({ id: "msg-1" });

    const user = userEvent.setup();
    render(
      <CoachReviewCase
        busy={false}
        coachNote=""
        draft={[]}
        error={null}
        fa
        onAddDay={vi.fn()}
        onAddExercise={vi.fn()}
        onApprove={vi.fn()}
        onBack={vi.fn()}
        onCoachNoteChange={vi.fn()}
        onMoveDay={vi.fn()}
        onMoveExercise={vi.fn()}
        onReject={vi.fn()}
        onRemoveDay={vi.fn()}
        onRemoveExercise={vi.fn()}
        onSaveDraft={vi.fn()}
        onUpdateDay={vi.fn()}
        onUpdateExercise={vi.fn()}
        selected={coachDetail}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "بازخورد و سوابق" }));
    const checkInCard = await screen.findByTestId("coach-checkin-ci-99");
    fireEvent.change(within(checkInCard).getByLabelText(/پاسخ به چک‌این/), {
      target: { value: "وزنه را کمی سبک‌تر کن." },
    });
    await user.click(within(checkInCard).getByRole("button", { name: "ثبت پاسخ" }));
    await waitFor(() => expect(commApi.send).toHaveBeenCalledWith(
      "workout",
      coachDetail.id,
      "وزنه را کمی سبک‌تر کن.",
      expect.any(String),
      { checkInId: "ci-99" },
    ));

    const videoCard = await screen.findByTestId("coach-video-vid-77");
    fireEvent.change(within(videoCard).getByLabelText(/پاسخ به ویدئوی اسکوات/), {
      target: { value: "عمق اسکوات عالی است، زانو را ثابت نگه دار." },
    });
    await user.click(within(videoCard).getByRole("button", { name: "ثبت پاسخ" }));
    await waitFor(() => expect(commApi.send).toHaveBeenCalledWith(
      "workout",
      coachDetail.id,
      "عمق اسکوات عالی است، زانو را ثابت نگه دار.",
      expect.any(String),
      { videoSubmissionId: "vid-77" },
    ));
  });
});

describe("Web Feature 3: Member video upload section", () => {
  it("blocks upload when coach is unassigned and uploads clip with status and reply when assigned", async () => {
    const user = userEvent.setup();
    reviewApi.listMemberPlanVideos.mockResolvedValue({
      review_id: "rev-1",
      coach_assigned: false,
      max_bytes: 30 * 1024 * 1024,
      max_duration_seconds: 45,
      items: [],
    });

    const unassigned = render(<CoachVideoReviewSection isEnglish={false} plan={basePlan} />);
    await user.click(screen.getByRole("button", { name: "ارسال ویدئو برای بررسی مربی" }));
    expect(
      await screen.findByText("هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی ویدئو بفرستی."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ارسال ویدئو" })).not.toBeInTheDocument();
    unassigned.unmount();

    reviewApi.listMemberPlanVideos.mockResolvedValue({
      review_id: "rev-1",
      coach_assigned: true,
      max_bytes: 30 * 1024 * 1024,
      max_duration_seconds: 45,
      items: [],
    });
    reviewApi.uploadMemberPlanVideo.mockResolvedValue({
      id: "vid-1",
      review_id: "rev-1",
      plan_id: basePlan.id,
      workout_plan_exercise_id: "wpe-1",
      exercise_name_fa: "اسکوات",
      exercise_name_en: "Squat",
      day_number: 1,
      content_type: "video/mp4",
      size_bytes: 512,
      duration_seconds: 6,
      member_note: "تست فرم",
      status: "reviewed",
      reviewed_at: "2026-08-05T12:00:00Z",
      created_at: "2026-08-05T11:00:00Z",
      content_path: "/api/v1/workout-reviews/videos/vid-1/content",
      coach_replies: [
        { id: "r-1", body: "فرم کمرت خیلی خوب است.", created_at: "2026-08-05T12:00:00Z", coach_display_name: "مربی" },
      ],
    });

    render(<CoachVideoReviewSection isEnglish={false} plan={basePlan} />);
    await user.click(screen.getByRole("button", { name: "ارسال ویدئو برای بررسی مربی" }));
    const file = new File(["fake-mp4"], "squat.mp4", { type: "video/mp4" });
    fireEvent.change(await screen.findByLabelText("انتخاب کلیپ"), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText("توضیح کوتاه"), { target: { value: "تست فرم" } });
    await user.click(screen.getByRole("button", { name: "ارسال ویدئو" }));

    expect(await screen.findByTestId("member-video-vid-1")).toBeInTheDocument();
    expect(screen.getByText("پاسخ مربی ثبت شد")).toBeInTheDocument();
    expect(screen.getByText("فرم کمرت خیلی خوب است.")).toBeInTheDocument();
    expect(reviewApi.uploadMemberPlanVideo).toHaveBeenCalledWith(
      basePlan.id,
      expect.objectContaining({
        workoutPlanExerciseId: "wpe-1",
        memberNote: "تست فرم",
      }),
    );
  });
});
