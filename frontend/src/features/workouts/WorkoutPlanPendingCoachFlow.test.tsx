import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { request } from "../../shared/apiClient";
import type { WorkoutPlan, WorkoutPlanVersionSummary } from "./types";

const api = vi.hoisted(() => ({
  deleteWorkoutPlan: vi.fn(),
  getActiveWorkoutPlan: vi.fn(),
  getWorkoutPlanHistory: vi.fn(),
  getWorkoutPlan: vi.fn(),
  getAiConnectivity: vi.fn(),
  generateWorkoutPlan: vi.fn(),
  downloadWorkoutPlanPdf: vi.fn(),
  recordExerciseReplacement: vi.fn(),
  getCurrentWeeklyCheckIn: vi.fn(),
  getCurrentCompletionFeedback: vi.fn(),
  getCurrentWorkoutCycle: vi.fn(),
  getProgramTimelineToday: vi.fn(),
  startWorkoutCycle: vi.fn(),
  completeWorkoutSession: vi.fn(),
  skipWorkoutSession: vi.fn(),
  rescheduleWorkoutSession: vi.fn(),
  saveCurrentWeeklyCheckIn: vi.fn(),
}));
const profileApi = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
}));
const entitlements = vi.hoisted(() => ({
  value: {
    snapshot: null,
    loading: false,
    error: null,
    retry: vi.fn(),
    hasEntitlement: vi.fn((code: string) => code === "training.plan.generate" || code === "training.coach_review"),
    quotaFor: vi.fn(() => null),
  },
}));
const memberReviewApi = vi.hoisted(() => ({
  getCurrentMemberWorkoutReview: vi.fn(),
  acceptMemberWorkoutReview: vi.fn(),
  rejectMemberWorkoutReview: vi.fn(),
  getApprovedPlanReviewSummary: vi.fn(),
  listMemberPlanVideos: vi.fn(),
  uploadMemberPlanVideo: vi.fn(),
  deleteMemberPlanVideo: vi.fn(),
}));

vi.mock("./api", () => api);
vi.mock("../../shared/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared/apiClient")>();
  return { ...actual, request: vi.fn() };
});
vi.mock("../auth/AuthContext", () => ({ useAuthIdentity: () => "member-1", useAuthIsAdmin: () => false }));
vi.mock("../programTimeline/api", () => ({ getProgramTimelineToday: api.getProgramTimelineToday }));
vi.mock("../profile/api", () => profileApi);
vi.mock("../entitlements/EntitlementContext", () => ({ useEntitlements: () => entitlements.value }));
vi.mock("../workoutReviews/api", () => memberReviewApi);
vi.mock("../../shared/AuthenticatedHeader", () => ({ AuthenticatedHeader: () => <header>Fitician</header> }));

import { WorkoutPlanPage } from "./WorkoutPlanPage";

function makePlan(id: string, status: WorkoutPlan["status"], overrides: Partial<WorkoutPlan> = {}): WorkoutPlan {
  const pending = status === "pending_review";
  return {
    id,
    status,
    created_at: "2026-08-01T10:00:00Z",
    activated_at: status === "active" ? "2026-08-01T10:00:00Z" : null,
    plan_duration_weeks: 6,
    generation_source: "internal_engine",
    is_stale: false,
    is_preview: false,
    days: [
      {
        id: `${id}-day-1`,
        day_number: 1,
        title_en: "Full body",
        title_fa: "تمام بدن",
        estimated_duration_minutes: 45,
        exercises: [
          {
            id: `${id}-ex-1`,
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
              id: `${id}-base-ex`,
              slug: `${id}-squat`,
              name_en: "Squat",
              name_fa: status === "active" ? "پرس سینه فعال" : "اسکوات جدید",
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
    coach_review: pending
      ? { state: "pending_coach_review", coach_display_name: null, coach_note: null, approved_at: null }
      : { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    ...overrides,
  };
}

function makeVersion(plan: WorkoutPlan): WorkoutPlanVersionSummary {
  return {
    id: plan.id,
    status: plan.status,
    created_at: plan.created_at,
    activated_at: plan.activated_at,
    is_active: plan.status === "active",
    coach_review: plan.coach_review ?? { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("fa");
  vi.clearAllMocks();
  entitlements.value.loading = false;
  entitlements.value.hasEntitlement.mockImplementation(
    (code: string) => code === "training.plan.generate" || code === "training.coach_review",
  );
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.getWorkoutPlanHistory.mockResolvedValue([]);
  api.getWorkoutPlan.mockResolvedValue(null);
  api.getCurrentWorkoutCycle.mockResolvedValue(null);
  api.getProgramTimelineToday.mockResolvedValue(undefined);
  api.getCurrentWeeklyCheckIn.mockResolvedValue(null);
  api.getCurrentCompletionFeedback.mockResolvedValue(null);
  profileApi.getProfile.mockResolvedValue({ workout_generation_method: "fitician_coach" });
  memberReviewApi.getCurrentMemberWorkoutReview.mockResolvedValue(null);
  memberReviewApi.listMemberPlanVideos.mockResolvedValue({
    review_id: null,
    coach_assigned: false,
    max_bytes: 30 * 1024 * 1024,
    max_duration_seconds: 45,
    items: [],
  });
});

describe("Web pending coach review card and live conversation flow", () => {
  it("handles first plan pending review, refresh recovery, coach claim, and sending a test message before approval", async () => {
    const pending = makePlan("pending-first-1", "pending_review");
    let claimed = false;
    const messages: Array<{ id: string; body: string; sender_id: string; created_at: string }> = [];

    api.getActiveWorkoutPlan.mockResolvedValue(null);
    api.getWorkoutPlanHistory
      .mockResolvedValueOnce([])
      .mockResolvedValue([makeVersion(pending)]);
    api.getWorkoutPlan.mockResolvedValue(pending);
    api.generateWorkoutPlan.mockResolvedValue({ plan: pending, reused: false });

    vi.mocked(request).mockImplementation(async (path, options) => {
      if (path === `/api/v1/program-conversations/workout/by-plan/${pending.id}` || path === "/api/v1/program-conversations/workout/review-pending-1") {
        if (options?.method === "POST") {
          const parsed = JSON.parse(String(options.body));
          const created = { id: "msg-1", body: parsed.body, sender_id: "member-1", created_at: "2026-08-01T12:00:00Z" };
          messages.push(created);
          return created as never;
        }
        return {
          review_id: "review-pending-1",
          available: claimed,
          viewer_id: "member-1",
          messages,
          unread_count: 0,
        } as never;
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    const user = userEvent.setup();
    const view = render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={6} /></MemoryRouter>);

    await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));

    const card = await screen.findByTestId("pending-coach-review-card");
    expect(within(card).getByText("برنامهٔ جدید: در انتظار تأیید مربی")).toBeInTheDocument();
    expect(
      await within(card).findByText("هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی همین‌جا پیام بدی."),
    ).toBeInTheDocument();
    expect(within(card).queryByLabelText("متن پیام")).not.toBeInTheDocument();
    expect(screen.queryByText("برنامه آماده اجراست")).not.toBeInTheDocument();

    // Simulate page refresh before coach claims -> state recovers from server history.
    view.unmount();
    const refreshed = render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={6} /></MemoryRouter>);
    const refreshedCard = await screen.findByTestId("pending-coach-review-card");
    expect(
      await within(refreshedCard).findByText("هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی همین‌جا پیام بدی."),
    ).toBeInTheDocument();
    expect(screen.queryByText("برنامه آماده اجراست")).not.toBeInTheDocument();

    // Coach claims the review (still pending_review, not approved yet). Refresh recovers open chat.
    claimed = true;
    refreshed.unmount();
    render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={6} /></MemoryRouter>);

    const claimedCard = await screen.findByTestId("pending-coach-review-card");
    const textarea = await within(claimedCard).findByLabelText("متن پیام");
    expect(textarea).not.toBeDisabled();
    fireEvent.change(textarea, { target: { value: "پیام تست برای مربی" } });
    fireEvent.click(within(claimedCard).getByRole("button", { name: "ارسال" }));

    expect(await within(claimedCard).findByText("پیام تست برای مربی")).toBeInTheDocument();
    expect(screen.queryByText("برنامه آماده اجراست")).not.toBeInTheDocument();
  });

  it("keeps the previous active plan unlocked and isolates pending, historical, and active plan conversations", async () => {
    const oldActive = makePlan("active-old-1", "active", {
      coach_review: { state: "coach_approved", coach_display_name: "مربی قبلی", coach_note: null, approved_at: "2026-07-01T10:00:00Z" },
    });
    const archived = makePlan("archived-old-0", "superseded");
    const newPending = makePlan("pending-new-2", "pending_review");

    api.getActiveWorkoutPlan.mockResolvedValue(oldActive);
    api.getWorkoutPlanHistory.mockResolvedValue([
      makeVersion(newPending),
      makeVersion(oldActive),
      makeVersion(archived),
    ]);
    api.getWorkoutPlan.mockImplementation(async (id: string) => (
      id === newPending.id ? newPending : id === archived.id ? archived : oldActive
    ));

    vi.mocked(request).mockImplementation(async (path) => {
      if (path === `/api/v1/program-conversations/workout/by-plan/${newPending.id}`) {
        return {
          review_id: "review-new-2",
          available: true,
          viewer_id: "member-1",
          messages: [{ id: "m-new", body: "پیام نسخه جدید", sender_id: "coach-2", created_at: "2026-08-01T12:00:00Z" }],
          unread_count: 0,
        } as never;
      }
      if (path === `/api/v1/program-conversations/workout/by-plan/${oldActive.id}`) {
        return {
          review_id: "review-old-1",
          available: true,
          viewer_id: "member-1",
          messages: [{ id: "m-old", body: "پیام نسخه قبلی", sender_id: "coach-1", created_at: "2026-07-02T12:00:00Z" }],
          unread_count: 0,
        } as never;
      }
      throw new Error(`Unexpected conversation request: ${path}`);
    });

    const user = userEvent.setup();
    render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={6} /></MemoryRouter>);

    // Old active plan stays visible and unlocked.
    expect(await screen.findByTestId(`workout-plan-overview-${oldActive.id}`)).toBeInTheDocument();
    expect(screen.getByText("پرس سینه فعال")).toBeInTheDocument();

    // Pending card connects strictly to newPending.id.
    const pendingCard = screen.getByTestId("pending-coach-review-card");
    expect(within(pendingCard).getByText("برنامهٔ جدید: در انتظار تأیید مربی")).toBeInTheDocument();
    expect(await within(pendingCard).findByText("پیام نسخه جدید")).toBeInTheDocument();
    expect(within(pendingCard).queryByText("پیام نسخه قبلی")).not.toBeInTheDocument();

    // Active plan's independent conversation remains accessible at the bottom and drafts don't mix.
    const allToggles = screen.getAllByRole("button", { name: "گفت‌وگو درباره برنامه" });
    expect(allToggles).toHaveLength(2);
    const activeToggle = allToggles.find((btn) => !pendingCard.contains(btn))!;
    await user.click(activeToggle);
    expect(await screen.findByText("پیام نسخه قبلی")).toBeInTheDocument();

    const textareas = screen.getAllByLabelText("متن پیام");
    expect(textareas).toHaveLength(2);
    fireEvent.change(textareas[0]!, { target: { value: "پیش‌نویس جدید" } });
    fireEvent.change(textareas[1]!, { target: { value: "پیش‌نویس قبلی" } });
    expect(textareas[0]).toHaveValue("پیش‌نویس جدید");
    expect(textareas[1]).toHaveValue("پیش‌نویس قبلی");

    // Opening an archived version from history must NOT rebind the pending review conversation.
    const historyToggle = screen.getByRole("button", { name: /برنامه شماره ۱/ });
    await user.click(historyToggle);
    await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));
    expect(await screen.findByTestId(`workout-plan-overview-${archived.id}`)).toBeInTheDocument();
    expect(within(screen.getByTestId("pending-coach-review-card")).getByText("پیام نسخه جدید")).toBeInTheDocument();
    expect(vi.mocked(request).mock.calls.some(([path]) => String(path).includes(archived.id))).toBe(false);
  });

  it("never mistakes loading or history error for ready-to-train and never shows pending card for free preview or non-coach plans", async () => {
    // 1. History error with coach entitlement -> does NOT say ready to train.
    const active = makePlan("active-err-1", "active");
    api.getActiveWorkoutPlan.mockResolvedValue(active);
    api.getWorkoutPlanHistory.mockRejectedValueOnce(new Error("history unavailable"));
    vi.mocked(request).mockResolvedValue({
      review_id: null,
      available: false,
      viewer_id: "member-1",
      messages: [],
      unread_count: 0,
    } as never);

    const errView = render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);
    expect(await screen.findByText("وضعیت تأیید برنامه فعلاً در دسترس نیست.")).toBeInTheDocument();
    expect(screen.queryByText("برنامه آماده اجراست")).not.toBeInTheDocument();
    errView.unmount();

    // 2. Free preview plan -> no pending review card.
    entitlements.value.hasEntitlement.mockReturnValue(false);
    const preview = makePlan("preview-1", "active", { is_preview: true });
    api.getActiveWorkoutPlan.mockResolvedValue(preview);
    api.getWorkoutPlanHistory.mockResolvedValue([makeVersion(preview)]);
    const previewView = render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);
    expect(await screen.findByTestId(`workout-plan-overview-${preview.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId("pending-coach-review-card")).not.toBeInTheDocument();
    previewView.unmount();

    // 3. Paid non-coach plan -> no pending review card.
    entitlements.value.hasEntitlement.mockImplementation((code: string) => code === "training.plan.generate");
    const nonCoach = makePlan("non-coach-1", "active");
    api.getActiveWorkoutPlan.mockResolvedValue(nonCoach);
    api.getWorkoutPlanHistory.mockResolvedValue([makeVersion(nonCoach)]);
    render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);
    expect(await screen.findByTestId(`workout-plan-overview-${nonCoach.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId("pending-coach-review-card")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("برنامه آماده اجراست")).toBeInTheDocument());
  });
});
