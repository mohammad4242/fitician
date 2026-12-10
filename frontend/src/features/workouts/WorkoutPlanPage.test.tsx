import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { ApiError } from "../../shared/apiClient";
import {
  TransportError,
  workoutExecutionGuidance,
  formatPersianDate,
  formatPersianDateWithWeekday,
  formatTehranDateTimeForLocale,
} from "@fitician/core";
import { resolvedIanaTimeZone } from "@fitician/core/local-date";
import {
  GENERATION_FAILURE_STAGE_COPY,
  WORKOUT_GENERATION_COMPLETE_COPY,
  WORKOUT_GENERATION_STAGE_COPY,
} from "@fitician/core/workouts";
import type { WorkoutPlan } from "./types";
import type { WorkoutReviewMemberDetail } from "../workoutReviews/types";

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
    hasEntitlement: vi.fn(() => true),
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

vi.mock("../communication/ConversationPanel", () => ({
  ConversationPanel: ({ planId }: { planId: string }) => <section data-testid="workout-conversation" data-plan-id={planId}>گفت‌وگو درباره برنامه</section>,
}));
vi.mock("./api", () => api);
vi.mock("../auth/AuthContext", () => ({ useAuthIdentity: () => "member-1", useAuthIsAdmin: () => false }));
vi.mock("../programTimeline/api", () => ({
  getProgramTimelineToday: api.getProgramTimelineToday,
}));
vi.mock("../profile/api", () => profileApi);
vi.mock("../entitlements/EntitlementContext", () => ({
  useEntitlements: () => entitlements.value,
}));
vi.mock("../workoutReviews/api", () => memberReviewApi);
vi.mock("../../shared/AuthenticatedHeader", () => ({
  AuthenticatedHeader: () => <header>Fitician</header>,
}));

import { WorkoutPlanPage } from "./WorkoutPlanPage";

const plan: WorkoutPlan = {
  id: "018f0000-0000-7000-8000-000000000001",
  status: "active",
  created_at: "2026-07-28T10:00:00Z",
  activated_at: "2026-07-28T10:00:00Z",
  plan_duration_weeks: 4,
  generation_source: "internal_engine",
  is_stale: false,
  days: [
    {
      id: "day-1",
      day_number: 1,
      title_en: "Full body",
      title_fa: "تمام بدن",
      estimated_duration_minutes: 45,
      exercises: [
        {
          id: "018f0000-0000-7000-8000-000000000011",
          order_index: 1,
          sets: 3,
          reps_min: 8,
          reps_max: 12,
          rest_seconds: 90,
          rir: 2,
          estimated_minutes: 8,
          notes_en: null,
          notes_fa: "کنترل‌شده حرکت کن.",
          alternatives: [
            {
              reason_en: "A no-equipment alternative.",
              reason_fa: "جایگزین بدون تجهیزات.",
              exercise: {
                id: "018f0000-0000-7000-8000-000000000003",
                slug: "push-up",
                name_en: "Push-Up",
                name_fa: "شنا سوئدی",
                content_type: "exercise",
                body_region: "upper_body",
                primary_muscle: "chest",
                muscle_focus: "mid_chest",
                labels: [],
                secondary_muscles: ["triceps"],
                equipment: ["bodyweight"],
                difficulty: "beginner",
                media_path: "/media/exercises/push-up.gif",
                media_type: "gif",
              },
            },
          ],
          exercise: {
            id: "018f0000-0000-7000-8000-000000000002",
            slug: "dumbbell-bench-press",
            name_en: "Dumbbell Bench Press",
            name_fa: "پرس سینه دمبل",
            content_type: "exercise",
            body_region: "upper_body",
            primary_muscle: "chest",
            muscle_focus: "mid_chest",
            labels: [],
            secondary_muscles: ["triceps"],
            equipment: ["dumbbell", "bench"],
            difficulty: "beginner",
            media_path: "/media/bench.gif",
            media_type: "gif",
          },
        },
      ],
    },
  ],
};

const pendingVersion = {
  id: "018f0000-0000-7000-8000-000000000099",
  status: "pending_review" as const,
  created_at: "2026-08-10T10:00:00Z",
  activated_at: null,
  is_active: false,
  coach_review: {
    state: "pending_coach_review" as const,
    coach_display_name: null,
    coach_note: null,
    approved_at: null,
  },
};

const pendingPlan: WorkoutPlan = {
  ...plan,
  id: pendingVersion.id,
  status: "pending_review",
  activated_at: null,
  ai_coach_program_explanation_fa: "توضیح هوش مصنوعی نسخه جدید",
  days: plan.days.map((day) => ({
    ...day,
    title_fa: "برنامه در انتظار تأیید",
    exercises: day.exercises.map((item) => ({
      ...item,
      exercise: {
        ...item.exercise,
        name_fa: "اسکوات در انتظار تأیید",
        slug: "pending-squat",
      },
    })),
  })),
  coach_review: {
    state: "pending_coach_review",
    coach_display_name: null,
    coach_note: null,
    approved_at: null,
  },
};

const memberReview: WorkoutReviewMemberDetail = {
  id: "review-1",
  source_plan_id: plan.id,
  status: "awaiting_member_acceptance",
  draft_revision: 3,
  coach_note: "تعداد ست روز اول را افزایش دادم.",
  member_rejection_note: null,
  source_plan: plan,
  proposed_plan: pendingPlan,
  difference_summary: [{
    change_type: "sets_changed",
    day_number: 1,
    order_index: 1,
    generated: 3,
    approved: 4,
    generated_exercise_id: plan.days[0]?.exercises[0]?.exercise.id ?? null,
    approved_exercise_id: pendingPlan.days[0]?.exercises[0]?.exercise.id ?? null,
    provenance: {},
  }],
  coach_display_name: "مربی سارا",
};

beforeEach(async () => {
  await i18n.changeLanguage("fa");
  api.deleteWorkoutPlan.mockReset();
  api.getActiveWorkoutPlan.mockReset();
  api.getWorkoutPlanHistory.mockReset();
  api.getWorkoutPlan.mockReset();
  api.getAiConnectivity.mockReset();
  api.generateWorkoutPlan.mockReset();
  api.downloadWorkoutPlanPdf.mockReset();
  api.recordExerciseReplacement.mockReset();
  api.getCurrentWeeklyCheckIn.mockReset();
  api.getCurrentCompletionFeedback.mockReset();
  api.getCurrentWorkoutCycle.mockReset();
  api.getProgramTimelineToday.mockReset();
  api.startWorkoutCycle.mockReset();
  api.completeWorkoutSession.mockReset();
  api.skipWorkoutSession.mockReset();
  api.rescheduleWorkoutSession.mockReset();
  api.saveCurrentWeeklyCheckIn.mockReset();
  profileApi.getProfile.mockReset();
  profileApi.updateProfile.mockReset();
  memberReviewApi.getCurrentMemberWorkoutReview.mockReset();
  memberReviewApi.acceptMemberWorkoutReview.mockReset();
  memberReviewApi.rejectMemberWorkoutReview.mockReset();
  entitlements.value.hasEntitlement.mockReset();
  entitlements.value.hasEntitlement.mockReturnValue(true);
  api.getWorkoutPlanHistory.mockResolvedValue([]);
  api.deleteWorkoutPlan.mockResolvedValue(undefined);
  api.generateWorkoutPlan.mockResolvedValue({ plan, reused: false });
  api.downloadWorkoutPlanPdf.mockResolvedValue(
    new Blob(["%PDF-test"], { type: "application/pdf" }),
  );
  api.recordExerciseReplacement.mockResolvedValue({
    id: "018f0000-0000-7000-8000-000000000021",
    user_id: "018f0000-0000-7000-8000-000000000031",
    cycle_id: "018f0000-0000-7000-8000-000000000041",
    workout_plan_exercise_id: "018f0000-0000-7000-8000-000000000011",
    original_exercise_id: "018f0000-0000-7000-8000-000000000002",
    replacement_exercise_id: "018f0000-0000-7000-8000-000000000003",
    reason: "equipment_unavailable",
    scope: "this_time",
    week_number: 1,
    created_at: "2026-08-18T10:00:00Z",
  });
  api.getCurrentWeeklyCheckIn.mockResolvedValue(null);
  api.getCurrentCompletionFeedback.mockResolvedValue(null);
  api.getCurrentWorkoutCycle.mockResolvedValue({
    cycle_id: "018f0000-0000-7000-8000-000000000041",
    workout_plan_id: plan.id,
    started_at: "2026-08-18T10:00:00Z",
    duration_weeks: 4,
    status: "active",
    current_week: 1,
  });
  api.getProgramTimelineToday.mockResolvedValue(undefined);
  api.startWorkoutCycle.mockResolvedValue({});
  api.completeWorkoutSession.mockResolvedValue({});
  api.skipWorkoutSession.mockResolvedValue({});
  api.rescheduleWorkoutSession.mockResolvedValue({});
  api.saveCurrentWeeklyCheckIn.mockResolvedValue(null);
  profileApi.getProfile.mockResolvedValue({ workout_generation_method: "fitician_coach" });
  memberReviewApi.listMemberPlanVideos.mockResolvedValue({
    review_id: null,
    coach_assigned: false,
    max_bytes: 30 * 1024 * 1024,
    max_duration_seconds: 45,
    items: [],
  });
  profileApi.updateProfile.mockResolvedValue({ workout_generation_method: "ai" });
  memberReviewApi.getCurrentMemberWorkoutReview.mockResolvedValue(null);
  memberReviewApi.acceptMemberWorkoutReview.mockResolvedValue({ ...memberReview, status: "approved" });
  memberReviewApi.rejectMemberWorkoutReview.mockResolvedValue({ ...memberReview, status: "member_changes_requested", member_rejection_note: "اصلاح لازم است." });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const timelineSession = (overrides: Record<string, unknown> = {}) => ({
  id: "session-1",
  workout_day_id: "day-1",
  week_number: 1,
  session_number: 1,
  scheduled_date: "2026-09-13",
  status: "scheduled",
  day_number: 1,
  title_fa: "روز اول",
  title_en: "Day one",
  estimated_duration_minutes: 45,
  ...overrides,
});

function workoutTimeline(workout: Record<string, unknown>) {
  return {
    local_date: "2026-09-13",
    timezone: resolvedIanaTimeZone(),
    workout: workout,
    nutrition: { state: "no_plan" },
  };
}

function mockBrowserDownload() {
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:plan");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  return { click, createObjectURL, revokeObjectURL };
}

it("lets the member approve coach changes and refreshes the current plan", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  memberReviewApi.getCurrentMemberWorkoutReview
    .mockResolvedValueOnce(memberReview)
    .mockResolvedValueOnce(null);
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "تغییرات پیشنهادی مربی" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "تأیید تغییرات مربی" }));

  await waitFor(() => expect(memberReviewApi.acceptMemberWorkoutReview).toHaveBeenCalledWith("review-1", 3));
  await waitFor(() => expect(memberReviewApi.getCurrentMemberWorkoutReview).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("heading", { name: "تغییرات پیشنهادی مربی" })).not.toBeInTheDocument();
  expect(screen.getByRole("list", { name: "روزهای تمرین تو" })).toHaveTextContent("پرس سینه دمبل");
});

it("lets the member return a coach proposal with an explanation while keeping the active plan", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  memberReviewApi.getCurrentMemberWorkoutReview
    .mockResolvedValueOnce(memberReview)
    .mockResolvedValueOnce({ ...memberReview, status: "member_changes_requested", member_rejection_note: "اصلاح لازم است." });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const explanation = await screen.findByRole("textbox", { name: "دلیل درخواست اصلاح" });
  await user.type(explanation, "حرکت پیشنهادی برای زانویم مناسب نیست.");
  await user.click(screen.getByRole("button", { name: "درخواست اصلاح" }));

  await waitFor(() => expect(memberReviewApi.rejectMemberWorkoutReview).toHaveBeenCalledWith(
    "review-1",
    3,
    "حرکت پیشنهادی برای زانویم مناسب نیست.",
  ));
  expect(await screen.findByText("درخواست اصلاح ثبت شد؛ پیشنهاد به مربی برگشت.")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "روزهای تمرین تو" })).toHaveTextContent("پرس سینه دمبل");
});

it("does not label the first plan day as the next session without timeline evidence", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await screen.findByRole("list", { name: "روزهای تمرین تو" });
  expect(screen.queryByText("جلسه بعد")).not.toBeInTheDocument();
});

it("shows an explicit start card for an active plan without a cycle", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "ready_to_start",
    workout_plan_id: plan.id,
  }));
  api.startWorkoutCycle.mockResolvedValue({ cycle_id: "cycle-1" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("برنامه‌ات آماده شروع است")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "تاریخ شروع" })).toHaveTextContent(formatPersianDate("2026-09-13"));
  expect(screen.getByRole("button", { name: "شروع برنامه" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "شروع برنامه" }));
  await waitFor(() => expect(api.startWorkoutCycle).toHaveBeenCalledWith({
    workout_plan_id: plan.id,
    start_date: "2026-09-13",
    timezone: resolvedIanaTimeZone(),
  }));
});

it("focuses the actual rest-day next session rather than the first array item", async () => {
  const twoDayPlan: WorkoutPlan = {
    ...plan,
    days: [
      { ...plan.days[0]!, id: "day-1" },
      { ...plan.days[0]!, id: "day-2", day_number: 2, title_fa: "روز دوم", title_en: "Day two" },
    ],
  };
  api.getActiveWorkoutPlan.mockResolvedValue(twoDayPlan);
  api.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "rest_day",
    workout_plan_id: plan.id,
    cycle_id: "cycle-1",
    today_session: null,
    next_session: timelineSession({
      id: "session-2",
      workout_day_id: "day-2",
      session_number: 2,
      scheduled_date: "2026-09-15",
      day_number: 2,
      title_fa: "روز دوم",
    }),
  }));

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("روز استراحت")).toBeInTheDocument();
  expect(screen.getAllByText("جلسه بعد").length).toBeGreaterThan(0);
  const restCard = screen.getByText("روز استراحت").closest(".workout-timeline-card");
  expect(restCard).toHaveTextContent("روز دوم");
  expect(restCard).toHaveTextContent(formatPersianDateWithWeekday("2026-09-15"));
  expect(document.querySelector('[data-workout-day-id="day-2"]')).toHaveClass("workout-day--next");
  expect(document.querySelector('[data-workout-day-id="day-1"]')).not.toHaveClass("workout-day--next");
});

it("focuses today's actual session and refreshes timeline after completion", async () => {
  const twoDayPlan: WorkoutPlan = {
    ...plan,
    days: [
      { ...plan.days[0]!, id: "day-1" },
      { ...plan.days[0]!, id: "day-2", day_number: 2, title_fa: "روز دوم", title_en: "Day two" },
    ],
  };
  api.getActiveWorkoutPlan.mockResolvedValue(twoDayPlan);
  api.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "workout_today",
    workout_plan_id: plan.id,
    cycle_id: "cycle-1",
    today_session: timelineSession({ workout_day_id: "day-2", day_number: 2, title_fa: "روز دوم" }),
  }));
  api.completeWorkoutSession.mockResolvedValue({ status: "completed" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "تمرین امروز" })).toBeInTheDocument();
  expect(document.querySelector('[data-workout-day-id="day-2"]')).toHaveClass("workout-day--focus");
  expect(document.querySelector('[data-workout-day-id="day-1"]')).not.toHaveClass("workout-day--focus");
  await user.click(screen.getByRole("button", { name: "ثبت تکمیل تمرین" }));
  await waitFor(() => expect(api.completeWorkoutSession).toHaveBeenCalledWith("session-1"));
  expect(api.getProgramTimelineToday).toHaveBeenCalledTimes(2);
});

it("focuses an overdue session and sends Do today to reschedule", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "overdue",
    workout_plan_id: plan.id,
    cycle_id: "cycle-1",
    overdue_session: timelineSession({ scheduled_date: "2026-09-10" }),
  }));
  api.rescheduleWorkoutSession.mockResolvedValue({ status: "scheduled" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("این جلسه عقب افتاده است")).toBeInTheDocument();
  expect(screen.getByText("این جلسه عقب افتاده است").closest(".workout-timeline-card")).toHaveTextContent(
    formatPersianDateWithWeekday("2026-09-10"),
  );
  expect(document.querySelector('[data-workout-day-id="day-1"]')).toHaveClass("workout-day--focus");
  await user.click(screen.getByRole("button", { name: "انجام امروز" }));
  await waitFor(() => expect(api.rescheduleWorkoutSession).toHaveBeenCalledWith("session-1", "2026-09-13"));
});

it("places generation controls before the current workout program and persists both choices", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    coach_review: {
      state: "pending_coach_review",
      coach_display_name: null,
      coach_note: null,
      approved_at: null,
    },
  });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const pageTitle = await screen.findByRole("heading", { name: "برنامه تمرینی من" });
  const coachStatus = await screen.findByText("در انتظار تایید مربی");
  const selector = screen.getByRole("group", { name: "می‌خوای برنامه‌ات چطور ساخته بشه؟" });
  const controls = selector.closest(".workout-plan-controls");
  const updateButton = screen.getByRole("button", { name: "به‌روزرسانی برنامه" });
  const hero = pageTitle.closest("header");
  const context = document.querySelector(".workout-plan-context");
  const schedule = screen.getByRole("list", { name: "روزهای تمرین تو" });
  const coachBanner = coachStatus.closest("aside");
  expect(controls).not.toBeNull();
  expect(updateButton.closest(".workout-plan-controls")).toBe(controls);
  expect(hero).not.toBeNull();
  expect(context).not.toBeNull();
  expect(coachBanner).not.toBeNull();
  expect(controls!.compareDocumentPosition(hero!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hero!.compareDocumentPosition(context!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(context!.compareDocumentPosition(coachBanner!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(coachBanner!.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(coachBanner!.compareDocumentPosition(selector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeFalsy();

  const internalEngine = screen.getByRole("radio", { name: "موتور داخلی" });
  const ai = screen.getByRole("radio", { name: "هوش مصنوعی" });
  expect(internalEngine).toBeChecked();
  await user.click(ai);
  expect(profileApi.updateProfile).toHaveBeenCalledWith({ workout_generation_method: "ai" });
  await user.click(internalEngine);
  expect(profileApi.updateProfile).toHaveBeenLastCalledWith({ workout_generation_method: "fitician_coach" });
});

it("uses the compact English generation labels", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  await i18n.changeLanguage("en");
  try {
    render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

    expect(await screen.findByRole("radio", { name: "Internal Engine" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "AI" })).toBeInTheDocument();
  } finally {
    await i18n.changeLanguage("fa");
  }
});

it("translates the core-preservation duration warning for members", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    warnings: ["SESSION_DURATION_EXTENDED_TO_PRESERVE_CORE"],
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("برای حفظ اثربخشی برنامه، لطفاً زمان تمرین خود را کمی افزایش دهید.")).toBeInTheDocument();
});

it("renders sectioned Core exercises after the main workout block", async () => {
  const sectionedPlan = {
    ...plan,
    days: [
      {
        ...plan.days[0],
        exercises: [
          { ...plan.days[0].exercises[0], section: "main" as const },
          {
            ...plan.days[0].exercises[0],
            id: "018f0000-0000-7000-8000-000000000012",
            order_index: 2,
            sets: 2,
            section: "core" as const,
            alternatives: [],
            exercise: {
              ...plan.days[0].exercises[0].exercise,
              id: "018f0000-0000-7000-8000-000000000013",
              slug: "plank",
              name_en: "Plank",
              name_fa: "پلانک",
              primary_muscle: "abs",
            },
          },
        ],
      },
    ],
  };
  api.getActiveWorkoutPlan.mockResolvedValue(sectionedPlan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const mainExercise = await screen.findByText("پرس سینه دمبل");
  const coreExercise = await screen.findByText("پلانک");
  const coreHeading = screen.getByRole("heading", { name: "Core" });

  expect(mainExercise.compareDocumentPosition(coreHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(coreHeading.compareDocumentPosition(coreExercise) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("places the locked end-of-cycle feedback between PDF and Body Analysis tools", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const feedback = await screen.findByRole("button", { name: "بازخورد پایان دوره" });
  const pdf = screen.getByRole("button", { name: "دانلود PDF" });
  const body = screen.getByRole("link", { name: "Body Analysis" });
  expect(pdf.compareDocumentPosition(feedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(feedback.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("keeps the initial version visible while coach approval is pending", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    coach_review: {
      state: "pending_coach_review",
      coach_display_name: null,
      coach_note: null,
      approved_at: null,
    },
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const pendingStatus = await screen.findByText("در انتظار تایید مربی");
  expect(pendingStatus.closest("aside")).toHaveClass("workout-review-banner--pending");
  expect(pendingStatus.closest("aside")?.querySelector(".workout-review-indicator")).toBeInTheDocument();
  expect(screen.queryByText(/نسخه اولیه فعال است/)).not.toBeInTheDocument();
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
});

it("displays one pending foreground plan and replaces it with the selected archive", async () => {
  const replacementPlan: WorkoutPlan = {
    ...pendingPlan,
    generation_source: "ai",
    plan_duration_weeks: 6,
    days: [
      { ...pendingPlan.days[0]!, estimated_duration_minutes: 35 },
      {
        ...pendingPlan.days[0]!,
        day_number: 2,
        estimated_duration_minutes: 45,
        title_en: "Second new day",
        title_fa: "روز دوم جدید",
        exercises: pendingPlan.days[0]!.exercises.map((item) => ({
          ...item,
          exercise: { ...item.exercise, name_fa: "لانج نسخه جدید", slug: "pending-lunge" },
        })),
      },
    ],
  };
  const archivedVersion = {
    ...pendingVersion,
    id: plan.id,
    status: "superseded" as const,
    is_active: false,
    coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const },
  };
  const archivedPlan: WorkoutPlan = { ...plan, status: "superseded" };
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.getWorkoutPlanHistory.mockResolvedValue([pendingVersion, archivedVersion]);
  api.getWorkoutPlan.mockImplementation((id: string) => Promise.resolve(
    id === replacementPlan.id ? replacementPlan : archivedPlan,
  ));
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByLabelText("دوره 6 هفته‌ای")).toBeInTheDocument();
  expect(screen.getAllByRole("heading", { name: "برنامه تمرینی من" })).toHaveLength(1);
  expect(screen.getAllByRole("region", { name: "خلاصه برنامه" })).toHaveLength(1);
  expect(screen.getByText("اسکوات در انتظار تأیید")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "خلاصه برنامه" })).toHaveTextContent("هوش مصنوعی");
  expect(screen.getByText("۲ روز تمرین")).toBeInTheDocument();
  expect(screen.getByText("۴۰ دقیقه برای هر جلسه")).toBeInTheDocument();
  expect(screen.getAllByText("در انتظار تایید مربی")).toHaveLength(1);
  expect(screen.getAllByRole("list", { name: "روزهای تمرین تو" })).toHaveLength(1);
  expect(screen.queryByText("پرس سینه دمبل")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /نسخه اولیه/ })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /نسخه اولیه/ }));
  await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));

  expect(await screen.findByText("پرس سینه دمبل")).toBeInTheDocument();
  expect(screen.getAllByRole("heading", { name: "برنامه تمرینی من" })).toHaveLength(1);
  expect(screen.getAllByRole("region", { name: "خلاصه برنامه" })).toHaveLength(1);
  expect(screen.getByText("غیرفعال")).toBeInTheDocument();
  expect(screen.getByText("در حال مشاهده نسخه قبلی")).toBeInTheDocument();
  expect(screen.queryByText("اسکوات در انتظار تأیید")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "به‌روزرسانی برنامه" })).not.toBeInTheDocument();
});

it("shows the pending plan as the single read-only current plan when there is no active plan", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.getWorkoutPlanHistory.mockResolvedValue([pendingVersion]);
  api.getWorkoutPlan.mockResolvedValue(pendingPlan);
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("در انتظار تایید مربی")).toBeInTheDocument();
  expect(screen.getByText("اسکوات در انتظار تأیید")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "روزهای تمرین تو" })).toBeInTheDocument();
  const feedbackTrigger = await screen.findByRole("button", { name: "بازخورد پایان دوره" });
  expect(feedbackTrigger).toBeInTheDocument();
  await user.click(feedbackTrigger);
  expect(screen.getByText(/بعد از تأیید و پایان دوره ۴ هفته‌ای/)).toBeVisible();
  expect(screen.queryByText("مربی هنوز برنامه رو تأیید نکرده. فعلاً می‌تونی با همین نسخه تمرین کنی.")).not.toBeInTheDocument();
  expect(screen.queryByText("پرس سینه دمبل")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ساخت برنامه" })).not.toBeInTheDocument();
});

it("renders the pending plan returned by generation with its review warning", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.getWorkoutPlanHistory
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([pendingVersion]);
  api.getWorkoutPlan.mockResolvedValue(pendingPlan);
  api.generateWorkoutPlan.mockResolvedValue({
    plan: { ...plan, status: "pending_review", activated_at: null },
    reused: false,
    notice_code: "agent_network_unavailable",
  });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));

  expect(await screen.findByText("در انتظار تایید مربی")).toBeInTheDocument();
  expect(screen.getByText("اینترنت بین‌الملل در دسترس نیست")).toBeInTheDocument();
  expect(screen.getByText("اسکوات در انتظار تأیید")).toBeInTheDocument();
  expect(screen.getAllByRole("heading", { name: "برنامه تمرینی من" })).toHaveLength(1);
  expect(screen.getAllByRole("list", { name: "روزهای تمرین تو" })).toHaveLength(1);
  expect(screen.queryByText("پرس سینه دمبل")).not.toBeInTheDocument();
  await waitFor(() => expect(api.getProgramTimelineToday).toHaveBeenCalledTimes(2));
});

it("clears the workout fallback notice after connectivity recovers", async () => {
  api.generateWorkoutPlan.mockResolvedValue({ plan, reused: false, notice_code: "agent_network_unavailable" });
  const intervalCallbacks: Array<() => void> = [];
  const originalSetInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation(((callback: TimerHandler, delay?: number) => {
    if (delay === 30_000 && typeof callback === "function") {
      intervalCallbacks.push(callback as () => void);
      return 1;
    }
    return originalSetInterval(callback, delay);
  }) as typeof window.setInterval);
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([]);
  api.getAiConnectivity
    .mockRejectedValueOnce(new Error("temporary transport error"))
    .mockResolvedValueOnce({ network_unavailable: false, error_code: null });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("اینترنت بین‌الملل در دسترس نیست")).toBeInTheDocument();

  await act(async () => { intervalCallbacks[0]?.(); await Promise.resolve(); });
  expect(screen.getByText("اینترنت بین‌الملل در دسترس نیست")).toBeInTheDocument();
  await act(async () => { intervalCallbacks[0]?.(); await Promise.resolve(); });
  await waitFor(() => expect(screen.queryByText("اینترنت بین‌الملل در دسترس نیست")).not.toBeInTheDocument());
});

it("keeps the active plan visible while a generated proposal awaits approval", async () => {
  const archivedVersion = {
    ...pendingVersion,
    id: plan.id,
    status: "superseded" as const,
    is_active: false,
    coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const },
  };
  const replacementPlan: WorkoutPlan = {
    ...pendingPlan,
    days: pendingPlan.days.map((day) => ({
      ...day,
      exercises: day.exercises.map((item) => ({
        ...item,
        exercise: { ...item.exercise, name_fa: "حرکت جایگزین جدید", slug: "replacement-new" },
      })),
    })),
  };
  api.getActiveWorkoutPlan
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce(plan);
  api.getWorkoutPlanHistory
    .mockResolvedValueOnce([{ ...archivedVersion, id: plan.id, status: "active", is_active: true }])
    .mockResolvedValueOnce([pendingVersion, archivedVersion]);
  api.getWorkoutPlan.mockResolvedValue(replacementPlan);
  api.generateWorkoutPlan.mockResolvedValue({ plan: replacementPlan, reused: false });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  const schedule = await screen.findByRole("list", { name: "روزهای تمرین تو" });
  expect(schedule).toHaveTextContent("پرس سینه دمبل");
  await user.click(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));

  expect(await screen.findByRole("list", { name: "روزهای تمرین تو" })).toHaveTextContent("پرس سینه دمبل");
  expect(screen.getAllByRole("heading", { name: "برنامه تمرینی من" })).toHaveLength(1);
  expect(screen.getAllByRole("list", { name: "روزهای تمرین تو" })).toHaveLength(1);
  expect(screen.queryByRole("list", { name: "روزهای تمرین تو" })).not.toHaveTextContent("حرکت جایگزین جدید");
});

it("lets the member inspect old and coach-approved immutable versions", async () => {
  const approvedPlan: WorkoutPlan = {
    ...plan,
    id: "018f0000-0000-7000-8000-000000000010",
    coach_review: {
      state: "coach_approved",
      coach_display_name: "مربی سارا",
      coach_note: "فشار جلسه دوم کمتر شد.",
      approved_at: "2026-08-09T12:00:00Z",
    },
  };
  api.getActiveWorkoutPlan.mockResolvedValue(approvedPlan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: approvedPlan.id,
      status: "active",
      created_at: approvedPlan.created_at,
      activated_at: approvedPlan.activated_at,
      is_active: true,
      coach_review: approvedPlan.coach_review,
    },
    {
      id: plan.id,
      status: "superseded",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: false,
      coach_review: {
        state: "initial_generated",
        coach_display_name: null,
        coach_note: null,
        approved_at: null,
      },
    },
  ]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, status: "superseded" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const approvedStatus = await screen.findByText("تأییدشده توسط مربی سارا");
  expect(approvedStatus.closest("aside")).toHaveClass("workout-review-banner--approved");
  expect(approvedStatus.closest("aside")?.querySelector(".workout-review-indicator")).toHaveTextContent("✓");
  expect(screen.getByText("فشار جلسه دوم کمتر شد.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /نسخه اولیه/ }));
  await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));

  expect(api.getWorkoutPlan).toHaveBeenCalledWith(plan.id);
  expect(await screen.findByText("در حال مشاهده نسخه قبلی")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "به‌روزرسانی برنامه" })).not.toBeInTheDocument();
});

it("renders English coach timestamps in Tehran time", async () => {
  vi.stubEnv("TZ", "UTC");
  await i18n.changeLanguage("en");
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    coach_review: {
      state: "coach_approved",
      coach_display_name: "Coach Sara",
      coach_note: null,
      approved_at: "2026-09-13T20:45:00Z",
    },
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("Sep 14, 2026, 12:15 AM")).toBeInTheDocument();
});

it("shows archived plans as collapsed rows and loads only their overview on expand", async () => {
  const archivedVersion = {
    ...pendingVersion,
    status: "superseded" as const,
    coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const },
  };
  const archivedPlan: WorkoutPlan = {
    ...plan,
    id: archivedVersion.id,
    status: "superseded",
    created_at: archivedVersion.created_at,
    generation_source: "ai",
    plan_duration_weeks: 6,
    days: [
      { ...plan.days[0]!, id: "archived-day-1", title_fa: "روز قدرت", title_en: "Strength day" },
      {
        ...plan.days[0]!,
        id: "archived-day-2",
        day_number: 2,
        title_fa: "روز پایین‌تنه",
        title_en: "Lower body day",
        exercises: plan.days[0]!.exercises.map((item) => ({
          ...item,
          exercise: { ...item.exercise, name_fa: "حرکت مخفی آرشیو" },
        })),
      },
    ],
  };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    },
    archivedVersion,
  ]);
  api.getWorkoutPlan.mockResolvedValue(archivedPlan);
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const archiveToggle = await screen.findByRole("button", { name: /برنامه شماره ۱/ });
  expect(archiveToggle).toHaveAttribute("aria-expanded", "false");
  expect(archiveToggle).toHaveTextContent(formatTehranDateTimeForLocale(archivedPlan.created_at, "fa-IR"));
  expect(screen.queryByText("روز قدرت")).not.toBeInTheDocument();
  expect(api.getWorkoutPlan).not.toHaveBeenCalled();

  await user.click(archiveToggle);

  expect(archiveToggle).toHaveAttribute("aria-expanded", "true");
  expect(api.getWorkoutPlan).toHaveBeenCalledWith(archivedPlan.id);
  expect(await screen.findByText("هوش مصنوعی", { selector: "dd" })).toBeInTheDocument();
  expect(screen.getByText("۶ هفته")).toBeInTheDocument();
  expect(screen.getByText("۲ روز تمرین")).toBeInTheDocument();
  expect(screen.getByText("روز قدرت")).toBeInTheDocument();
  expect(screen.getByText("روز پایین‌تنه")).toBeInTheDocument();
  expect(screen.queryByText("حرکت مخفی آرشیو")).not.toBeInTheDocument();

  await user.click(archiveToggle);
  await user.click(archiveToggle);
  expect(api.getWorkoutPlan).toHaveBeenCalledTimes(1);
});

it("opens an overview delete dialog and cancels without deleting", async () => {
  const archivedVersion = {
    ...pendingVersion,
    status: "superseded" as const,
    coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const },
  };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    },
    archivedVersion,
  ]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, id: archivedVersion.id, status: "superseded" });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /برنامه شماره ۱/ }));
  await user.click(await screen.findByRole("button", { name: "حذف نسخه قدیمی برنامه" }));

  const dialog = screen.getByRole("dialog", { name: "حذف نسخه قدیمی برنامه" });
  expect(dialog).toHaveTextContent("مربی فیتیشن");
  expect(dialog).toHaveTextContent("۴ هفته");
  expect(dialog).not.toHaveTextContent("پرس سینه دمبل");
  expect(screen.getByRole("button", { name: "حذف دائمی" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "انصراف" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(api.deleteWorkoutPlan).not.toHaveBeenCalled();
});

it("shows deletion only for an archived version, never for the active version", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: { state: "coach_approved", coach_display_name: "مربی", coach_note: null, approved_at: plan.activated_at },
    },
    {
      ...pendingVersion,
      id: "018f0000-0000-7000-8000-000000000098",
      status: "superseded",
      is_active: false,
      coach_review: { state: "initial_generated", coach_display_name: null, coach_note: null, approved_at: null },
    },
  ]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, status: "superseded" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(screen.queryByRole("button", { name: "حذف نسخه قدیمی برنامه" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: /برنامه شماره ۱/ }));
  expect(await screen.findByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /نسخه تأیید مربی/ })).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toHaveLength(1);
});

it("does not delete an archived version when confirmation is cancelled", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    },
    { ...pendingVersion, status: "superseded", coach_review: { ...pendingVersion.coach_review, state: "initial_generated" } },
  ]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, id: pendingVersion.id, status: "superseded" });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /برنامه شماره ۱/ }));
  await user.click(await screen.findByRole("button", { name: "حذف نسخه قدیمی برنامه" }));
  await user.click(screen.getByRole("button", { name: "انصراف" }));

  expect(api.deleteWorkoutPlan).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeInTheDocument();
});

it("removes an archived version after successful deletion and refreshes member plans", async () => {
  const archivedVersion = { ...pendingVersion, status: "superseded" as const, coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const } };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory
    .mockResolvedValueOnce([
      {
        id: plan.id,
        status: "active",
        created_at: plan.created_at,
        activated_at: plan.activated_at,
        is_active: true,
        coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
      },
      archivedVersion,
    ])
    .mockResolvedValueOnce([{ id: plan.id, status: "active", created_at: plan.created_at, activated_at: plan.activated_at, is_active: true, coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null } }]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, id: archivedVersion.id, status: "superseded" });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /برنامه شماره ۱/ }));
  await user.click(await screen.findByRole("button", { name: "حذف نسخه قدیمی برنامه" }));
  await user.click(screen.getByRole("button", { name: "حذف دائمی" }));

  await waitFor(() => expect(api.deleteWorkoutPlan).toHaveBeenCalledWith(archivedVersion.id));
  await waitFor(() => expect(screen.queryByRole("button", { name: "حذف نسخه قدیمی برنامه" })).not.toBeInTheDocument());
  expect(api.getWorkoutPlanHistory).toHaveBeenCalledTimes(2);
});

it("returns to the active plan when deleting the historical version currently displayed", async () => {
  const archivedVersion = { ...pendingVersion, id: "018f0000-0000-7000-8000-000000000098", status: "superseded" as const, coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const } };
  const historicalPlan = { ...plan, id: archivedVersion.id, status: "superseded" as const };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory
    .mockResolvedValueOnce([
      { id: plan.id, status: "active", created_at: plan.created_at, activated_at: plan.activated_at, is_active: true, coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null } },
      archivedVersion,
    ])
    .mockResolvedValueOnce([{ id: plan.id, status: "active", created_at: plan.created_at, activated_at: plan.activated_at, is_active: true, coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null } }]);
  api.getWorkoutPlan.mockResolvedValue(historicalPlan);
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const historicalVersionButton = await screen.findByRole("button", { name: /نسخه اولیه/ });
  await user.click(historicalVersionButton);
  await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));
  expect(await screen.findByText("در حال مشاهده نسخه قبلی")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));
  await user.click(screen.getByRole("button", { name: "حذف دائمی" }));

  await waitFor(() => expect(api.deleteWorkoutPlan).toHaveBeenCalledWith(archivedVersion.id));
  await waitFor(() => expect(screen.queryByText("در حال مشاهده نسخه قبلی")).not.toBeInTheDocument());
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
});

it("keeps a failed deletion visible and exposes a retryable error", async () => {
  const archivedVersion = { ...pendingVersion, status: "failed" as const, coach_review: { ...pendingVersion.coach_review, state: "initial_generated" as const } };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    { id: plan.id, status: "active", created_at: plan.created_at, activated_at: plan.activated_at, is_active: true, coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null } },
    archivedVersion,
  ]);
  api.deleteWorkoutPlan.mockRejectedValue(new ApiError(
    503,
    "delete failed",
    null,
    "WORKOUT_PLAN_DELETE_FAILED",
  ));
  api.getWorkoutPlan.mockResolvedValue({ ...plan, id: archivedVersion.id, status: "failed" });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /برنامه شماره ۱/ }));
  await user.click(await screen.findByRole("button", { name: "حذف نسخه قدیمی برنامه" }));
  await user.click(screen.getByRole("button", { name: "حذف دائمی" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("حذف نسخه قدیمی برنامه انجام نشد");
  expect(screen.getByRole("button", { name: "حذف دائمی" })).toBeEnabled();
});

it("shows no execution guide when no plan exists", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "برنامه تمرینی من" })).toHaveClass("fitician-display");
  expect(screen.queryByText("راهنمای اجرای برنامه")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "ساخت برنامه" }));

  expect(api.generateWorkoutPlan).toHaveBeenCalledOnce();
});

it("opens training offers over the saved preview and restores the trigger on close", async () => {
  entitlements.value.hasEntitlement.mockReturnValue(false);
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  const preview = {
    ...plan,
    is_preview: true,
    days: [...plan.days, { ...plan.days[0]!, id: "locked-day", day_number: 2, is_locked: true, exercises: [] }],
  };
  api.generateWorkoutPlan.mockImplementation(async () => {
    api.getActiveWorkoutPlan.mockResolvedValue(preview);
    return { plan: preview, reused: false };
  });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));
  expect(api.generateWorkoutPlan).toHaveBeenCalledOnce();
  const lockedDay = await screen.findByRole("button", { name: /روز دوم|روز ۲|روز 2/ });
  await user.click(lockedDay);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("tab", { selected: true })).toHaveTextContent("تمرین");
  await user.click(within(dialog).getByRole("button", { name: "بستن" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(lockedDay).toHaveFocus();
  expect(api.generateWorkoutPlan).toHaveBeenCalledOnce();
});

it("shows plan context without cinematic background media", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByRole("region", { name: "خلاصه برنامه" })).toBeInTheDocument();
  expect(screen.getByText("۱ روز تمرین")).toBeInTheDocument();
  expect(screen.getByText("۴۵ دقیقه برای هر جلسه")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "روزهای تمرین تو" })).toBeInTheDocument();
  expect(document.querySelector("video")).not.toBeInTheDocument();
  const schedule = screen.getByRole("list", { name: "روزهای تمرین تو" });
  const guidance = screen.getByText("راهنمای اجرای برنامه");
  expect(screen.getAllByText("راهنمای اجرای برنامه")).toHaveLength(1);
  expect(guidance.compareDocumentPosition(screen.getByText("برنامه آماده اجراست")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(guidance.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("shows the internal engine as the displayed plan's pre-plan source", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({ ...plan, generation_source: "internal_engine" });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const context = await screen.findByRole("region", { name: "خلاصه برنامه" });
  const sourceCell = context.children[1];
  expect(sourceCell).toHaveTextContent("پیش‌برنامه");
  expect(sourceCell).toHaveTextContent("موتور داخلی");
});

it("shows artificial intelligence as the displayed plan's pre-plan source", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({ ...plan, generation_source: "ai" });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const context = await screen.findByRole("region", { name: "خلاصه برنامه" });
  const sourceCell = context.children[1];
  expect(sourceCell).toHaveTextContent("پیش‌برنامه");
  expect(sourceCell).toHaveTextContent("هوش مصنوعی");
});

it("uses plan provenance instead of the current profile generation preference", async () => {
  profileApi.getProfile.mockResolvedValue({ workout_generation_method: "ai" });
  api.getActiveWorkoutPlan.mockResolvedValue({ ...plan, generation_source: "internal_engine" });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const context = await screen.findByRole("region", { name: "خلاصه برنامه" });
  const sourceCell = context.children[1];
  expect(sourceCell).toHaveTextContent("موتور داخلی");
  expect(sourceCell).not.toHaveTextContent("هوش مصنوعی");
});

it("shows the rounded average duration for every session instead of a range", async () => {
  const averagePlan: WorkoutPlan = {
    ...plan,
    days: [
      { ...plan.days[0]!, day_number: 1, estimated_duration_minutes: 44 },
      { ...plan.days[0]!, day_number: 2, estimated_duration_minutes: 45 },
    ],
  };
  api.getActiveWorkoutPlan.mockResolvedValue(averagePlan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("۴۵ دقیقه برای هر جلسه")).toBeInTheDocument();
  expect(screen.queryByText("۴۴ تا ۴۵ دقیقه")).not.toBeInTheDocument();
});

it("shows the active compact plan status", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const status = await screen.findByText("فعال");
  expect(status.closest("strong")).toHaveClass("workout-plan-context__status--active");
});

it("shows pending when coach approval is still pending", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    coach_review: {
      state: "pending_coach_review",
      coach_display_name: null,
      coach_note: null,
      approved_at: null,
    },
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const status = await screen.findByText("در انتظار مربی");
  expect(status.closest("strong")).toHaveClass("workout-plan-context__status--pending");
});

it("shows inactive when an archived version is selected", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: {
        state: "coach_approved",
        coach_display_name: "مربی سارا",
        coach_note: null,
        approved_at: plan.activated_at,
      },
    },
    {
      ...pendingVersion,
      id: "018f0000-0000-7000-8000-000000000098",
      status: "superseded",
      is_active: false,
      coach_review: {
        state: "initial_generated",
        coach_display_name: null,
        coach_note: null,
        approved_at: null,
      },
    },
  ]);
  api.getWorkoutPlan.mockResolvedValue({ ...plan, id: "018f0000-0000-7000-8000-000000000098", status: "superseded" });
  const user = userEvent.setup();

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /نسخه اولیه/ }));
  await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));
  const status = await screen.findByText("غیرفعال");
  expect(status.closest("strong")).toHaveClass("workout-plan-context__status--inactive");
});

it("shows pending status and summary data for a pending-only plan", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.getWorkoutPlanHistory.mockResolvedValue([pendingVersion]);
  api.getWorkoutPlan.mockResolvedValue(pendingPlan);

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("در انتظار مربی")).toBeInTheDocument();
  expect(screen.getByText("۴۵ دقیقه برای هر جلسه")).toBeInTheDocument();
});

it("explains the generation cooldown instead of showing a generic failure", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.generateWorkoutPlan.mockRejectedValue(
    new ApiError(429, "Workout plan generation is cooling down", null, "WORKOUT_GENERATION_COOLDOWN"),
  );
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await screen.findByRole("button", { name: "ساخت برنامه" });
  await user.click(screen.getByRole("button", { name: "ساخت برنامه" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "به‌تازگی یه برنامه ساختی. کمی صبر کن و دوباره امتحان کن.",
  );
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).not.toBeInTheDocument();
});

it("presents WORKOUT_GENERATION_IN_PROGRESS distinctly without retry", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.generateWorkoutPlan.mockRejectedValue(new ApiError(
    409,
    "private generation detail",
    null,
    "WORKOUT_GENERATION_IN_PROGRESS",
  ));
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("برنامه‌ات هنوز داره ساخته می‌شه");
  expect(alert).not.toHaveTextContent(/private generation detail/i);
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).not.toBeInTheDocument();
});

it.each([
  [
    "BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED",
    "برنامهٔ فقط با وزن بدن الان برای سطح ماه اول و مبتدی آماده‌ست.",
    "بررسی اطلاعات تمرین",
  ],
  [
    "BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED",
    "این تعداد روز با تنظیمات تمرینت جور درنیومد.",
    "بررسی روزهای تمرین",
  ],
  [
    "BODYWEIGHT_PULL_UP_BAR_REQUIRED",
    "برای این برنامه به میلهٔ بارفیکس نیاز داری. اگه داری، به تجهیزاتت اضافه‌اش کن.",
    "بررسی تجهیزات",
  ],
  [
    "BODYWEIGHT_TEMPLATE_EXERCISE_UNAVAILABLE",
    "با تجهیزاتی که ثبت کردی، حرکت ایمنِ کافی پیدا نکردم.",
    "بررسی تجهیزات",
  ],
])("maps %s to a dedicated bodyweight message and action", async (code, message, actionLabel) => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.generateWorkoutPlan.mockRejectedValue(new ApiError(422, "bodyweight failure", null, code));
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.getByRole("button", { name: actionLabel })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).not.toBeInTheDocument();
});

it("renders the selected duration, exercise media, and exercise detail link", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={6} /></MemoryRouter>);

  expect(await screen.findByLabelText("دوره 4 هفته‌ای")).toBeInTheDocument();
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
  expect(screen.getAllByRole("img", { name: "نمایش حرکت پرس سینه دمبل" })[0]).toHaveAttribute(
    "src",
    "/media/bench.gif",
  );
  const workoutDay = screen.getByText("تمام بدن").closest("details")!;
  expect(workoutDay).not.toHaveAttribute("open");
  await user.click(screen.getByText("تمام بدن").closest("summary")!);
  expect(workoutDay).toHaveAttribute("open");
  expect(screen.getByRole("link", { name: "مشاهده جزئیات حرکت" })).toHaveAttribute(
    "href",
    "/exercises/dumbbell-bench-press",
  );
  const quickActions = screen.getByRole("group", { name: "ابزارهای برنامه" });
  expect(quickActions).toHaveClass("workout-quick-actions");
  expect(screen.getByRole("button", { name: "دانلود PDF" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "بازخورد پایان دوره" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Body Analysis" })).toHaveAttribute(
    "href",
    "/body-progress",
  );
  expect(screen.getByText("حرکت جایگزین")).toBeInTheDocument();
  expect(screen.getByText("حرکت جایگزین")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "شنا سوئدی" })).not.toBeInTheDocument();
});

it("shows a clear instruction for adjacent superset exercises", async () => {
  const first = { ...plan.days[0]!.exercises[0]!, superset_group: "pair-a" };
  const second = {
    ...first,
    id: "018f0000-0000-7000-8000-000000000012",
    order_index: 2,
    alternatives: [],
    exercise: {
      ...first.exercise,
      id: "018f0000-0000-7000-8000-000000000004",
      slug: "dumbbell-row",
      name_en: "Dumbbell Row",
      name_fa: "زیربغل دمبل",
      primary_muscle: "back" as const,
    },
  };
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    days: [{ ...plan.days[0]!, exercises: [first, second] }],
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(
    await screen.findByText("این حرکت را بلافاصله با حرکت بعدی اجرا کن؛ سپس استراحت کن."),
  ).toBeInTheDocument();
  expect(screen.getAllByText("سوپرست")).toHaveLength(2);
});

it("renders an incomplete superset group as straight sets", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    days: [{
      ...plan.days[0]!,
      exercises: [{ ...plan.days[0]!.exercises[0]!, superset_group: "incomplete" }],
    }],
  });

  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("پرس سینه دمبل")).toBeInTheDocument();
  expect(screen.queryByText("سوپرست")).not.toBeInTheDocument();
  expect(
    screen.queryByText("این حرکت را بلافاصله با حرکت بعدی اجرا کن؛ سپس استراحت کن."),
  ).not.toBeInTheDocument();
});

it("asks for a reason, then shows only prescribed alternatives and scope before submitting", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByText("تمام بدن"));
  await user.click(screen.getByText("حرکت جایگزین"));

  expect(screen.getByRole("button", { name: "تجهیزاتش را ندارم" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "با این حرکت راحت نیستم" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "درد یا ناراحتی دارم" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "فعلاً دستگاه/محل در دسترس نیست" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "این حرکت را دوست ندارم" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "دلیل دیگر" })).toBeInTheDocument();
  expect(screen.queryByText("شنا سوئدی")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "تجهیزاتش را ندارم" }));
  expect(screen.getByRole("button", { name: "شنا سوئدی" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "جایگزین خارج از لیست" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "شنا سوئدی" }));
  expect(screen.getByRole("button", { name: "فقط همین بار" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "از این به بعد" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "فقط همین بار" }));
  await waitFor(() => expect(api.recordExerciseReplacement).toHaveBeenCalledWith({
    workout_plan_exercise_id: "018f0000-0000-7000-8000-000000000011",
    replacement_exercise_id: "018f0000-0000-7000-8000-000000000003",
    reason: "equipment_unavailable",
    scope: "this_time",
  }));
  expect(await screen.findByText("جایگزین انتخاب‌شده: شنا سوئدی")).toBeInTheDocument();
});

it("submits the selected reason and persistent scope and shows an API error", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.recordExerciseReplacement.mockRejectedValue(new ApiError(
    422,
    "Replacement is not allowed",
    null,
    "WORKOUT_REPLACEMENT_NOT_ALLOWED",
  ));
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByText("تمام بدن"));
  await user.click(screen.getByText("حرکت جایگزین"));
  await user.click(screen.getByRole("button", { name: "این حرکت را دوست ندارم" }));
  await user.click(screen.getByRole("button", { name: "شنا سوئدی" }));
  await user.click(screen.getByRole("button", { name: "از این به بعد" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("این حرکت جایگزین برای برنامه فعلی مجاز نیست");
  expect(api.recordExerciseReplacement).toHaveBeenCalledWith({
    workout_plan_exercise_id: "018f0000-0000-7000-8000-000000000011",
    replacement_exercise_id: "018f0000-0000-7000-8000-000000000003",
    reason: "dislike",
    scope: "persistent",
  });
});

it("downloads the displayed workout plan from the existing PDF button", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  const browserDownload = mockBrowserDownload();
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "دانلود PDF" }));

  expect(api.downloadWorkoutPlanPdf).toHaveBeenCalledWith(plan.id);
  expect(browserDownload.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  expect(browserDownload.click).toHaveBeenCalledOnce();
  expect(browserDownload.revokeObjectURL).toHaveBeenCalledWith("blob:plan");
});

it("disables the existing PDF button while the file is loading", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  mockBrowserDownload();
  let resolveDownload: ((value: Blob) => void) | undefined;
  api.downloadWorkoutPlanPdf.mockReturnValue(
    new Promise((resolve) => {
      resolveDownload = resolve;
    }),
  );
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const button = await screen.findByRole("button", { name: "دانلود PDF" });
  await user.click(button);

  expect(button).toBeDisabled();
  expect(screen.getByText("در حال آماده‌سازی PDF…")).toBeInTheDocument();

  resolveDownload?.(new Blob(["pdf"], { type: "application/pdf" }));
  await waitFor(() => expect(button).toBeEnabled());
});

it("shows a retryable error when the PDF request fails", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.downloadWorkoutPlanPdf.mockRejectedValue(new ApiError(
    503,
    "PDF unavailable",
    null,
    "WORKOUT_PDF_UNAVAILABLE",
  ));
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  const button = await screen.findByRole("button", { name: "دانلود PDF" });
  await user.click(button);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "فایل PDF برنامه آماده نشد. دوباره تلاش کنید.",
  );
  expect(button).toBeEnabled();
});

it("downloads the historical plan currently displayed", async () => {
  const historicalPlan = { ...plan, id: "018f0000-0000-7000-8000-000000000099" };
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([
    {
      id: plan.id,
      status: "active",
      created_at: plan.created_at,
      activated_at: plan.activated_at,
      is_active: true,
      coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    },
    {
      id: historicalPlan.id,
      status: "superseded",
      created_at: "2026-07-01T10:00:00Z",
      activated_at: "2026-07-01T10:00:00Z",
      is_active: false,
      coach_review: { state: "none", coach_display_name: null, coach_note: null, approved_at: null },
    },
  ]);
  api.getWorkoutPlan.mockResolvedValue(historicalPlan);
  mockBrowserDownload();
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /نسخه اولیه.*۱۰ تیر ۱۴۰۵/ }));
  await user.click(await screen.findByRole("button", { name: "مشاهده نسخه کامل" }));
  await screen.findByText("در حال مشاهده نسخه قبلی");
  await user.click(screen.getByRole("button", { name: "دانلود PDF" }));

  expect(api.downloadWorkoutPlanPdf).toHaveBeenCalledWith(historicalPlan.id);
});

it("warns when the plan used provisional body-analysis findings", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({
    ...plan,
    body_analysis_provenance: {
      analysis_id: "analysis-1",
      result_version: 1,
      source: "ai_provisional",
      provisional: true,
    },
  });
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /تأیید هر دو متخصص نرسیده است/,
  );
});

it("shows a backend-reported stale plan without hiding its exercises", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue({ ...plan, is_stale: true });
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);

  expect(await screen.findByText("این برنامه دیگر با شرایط فعلی یا دورهٔ انتخاب‌شده هماهنگ نیست؛ هر وقت آماده بودی برنامه بعدی را بساز.")).toBeInTheDocument();
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
});

it("keeps a plan visible during regeneration and announces a reused plan", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  let resolveGeneration: ((value: { plan: WorkoutPlan; reused: boolean }) => void) | undefined;
  api.generateWorkoutPlan.mockReturnValue(
    new Promise((resolve) => {
      resolveGeneration = resolve;
    }),
  );
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await screen.findByText("پرس سینه دمبل");
  await user.click(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(screen.getAllByText("در حال ساخت برنامه…").length).toBeGreaterThan(0);
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
  resolveGeneration?.({ plan, reused: true });

  expect(await screen.findByText("برنامه فعلی‌ات هنوز با شرایط فعلی هماهنگ است.")).toBeInTheDocument();
});

it("keeps the active plan visible and offers retry when generation fails", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.generateWorkoutPlan.mockRejectedValueOnce(new ApiError(
    503,
    "provider unavailable",
    null,
    "WORKOUT_GENERATION_FAILED",
  ));
  api.generateWorkoutPlan.mockResolvedValueOnce({ plan, reused: false });
  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await screen.findByText("پرس سینه دمبل");
  await user.click(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "این بار نتونستم برنامه‌ات رو بسازم.",
  );
  expect(screen.getByText("این بار برنامهٔ جدید ساخته نشد. برنامهٔ فعلی‌ات سر جاشه.")).toBeInTheDocument();
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "تلاش دوباره" }));

  expect(api.generateWorkoutPlan).toHaveBeenCalledTimes(2);
});

it("keeps exercise notes and RIR but moves general guidance out of exercise cards", async () => {
  const item = plan.days[0]!.exercises[0]!;
  api.getActiveWorkoutPlan.mockResolvedValue({ ...plan, days: [{ ...plan.days[0]!, exercises: [{ ...item, warmup_sets: 2, load_guidance: "Select a load that preserves the target RIR.", progression_rule: "double_progression_v1" }] }] });
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);
  const note = await screen.findByText("کنترل‌شده حرکت کن.");
  const card = note.closest("li")!;
  expect(card).toHaveTextContent("RIR");
  expect(card).not.toHaveTextContent("دو جلسه");
  expect(card).not.toHaveTextContent("تکرار دیگر");
  expect(card).not.toHaveTextContent("گرم‌کردن");
  expect(screen.getAllByText(/RIR 1/)).toHaveLength(1);
});


it.each(["fa", "en"] as const)("collapses the execution guide by default and toggles unchanged %s guidance", async language => {
  await i18n.changeLanguage(language);
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  const user = userEvent.setup();
  const rendered = render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);
  const title = language === "en" ? "Program execution guide" : "راهنمای اجرای برنامه";
  const heading = await screen.findByText(title);
  const summary = heading.closest("summary")!;
  const guide = heading.closest("details")!;
  expect(guide).not.toBeNull();
  expect(rendered.container.querySelectorAll(".workout-guidance")).toHaveLength(1);
  expect(guide).not.toHaveAttribute("open");
  const lines = workoutExecutionGuidance(plan.days.flatMap(day => day.exercises), language);
  for (const line of lines) expect(within(guide).getByText(line)).not.toBeVisible();

  await user.click(summary);
  expect(guide).toHaveAttribute("open");
  expect(within(guide).getAllByRole("listitem").map(item => item.textContent)).toEqual(lines);
  for (const line of lines) expect(within(guide).getByText(line)).toBeVisible();

  await user.click(summary);
  expect(guide).not.toHaveAttribute("open");
  for (const line of lines) expect(within(guide).getByText(line)).not.toBeVisible();
});


it("places conversation, coach video review row, and history in exact order with history last", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.getWorkoutPlanHistory.mockResolvedValue([{ id: "historical", status: "superseded", is_active: false, created_at: "2026-07-01T10:00:00Z", plan_duration_weeks: 4, coach_review: { state: "not_required" } }]);
  render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);
  const history = (await screen.findByText("تاریخچه برنامه")).closest("section")!;
  const conversation = screen.getByTestId("workout-conversation");
  const videoRow = screen.getByTestId("workout-video-review-section");
  expect(conversation.compareDocumentPosition(videoRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(videoRow.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(conversation).toHaveAttribute("data-plan-id", plan.id);
  expect(history.parentElement?.lastElementChild).toBe(history);
});

it.each([
  ["day", true, false],
  ["generation", false, false],
  ["generation", true, true],
] as const)("resumes a %s return with verified=%s without conflating access and generation", async (reason, verified, createsVersion) => {
  const operationId = "billing-workout-operation-1";
  api.getActiveWorkoutPlan.mockResolvedValue(plan);
  api.generateWorkoutPlan.mockResolvedValue({ plan, reused: false });
  render(<MemoryRouter initialEntries={[{
    pathname: "/workout-plan",
    search: `?planId=${plan.id}`,
    state: { planReturn: { userId: "member-1", verified, scrollY: 0, intent: { product: "training", reason, operationId, planId: plan.id, day: 2 } } },
  }]}><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await screen.findByRole("region", { name: "خلاصه برنامه" });
  if (createsVersion) {
    await waitFor(() => expect(api.generateWorkoutPlan).toHaveBeenCalledWith(true, operationId));
    expect(api.generateWorkoutPlan).toHaveBeenCalledOnce();
  } else {
    expect(api.generateWorkoutPlan).not.toHaveBeenCalled();
  }
});

it("fills the workout progress ring smoothly from normal speed to 100% after response before showing success or failure", async () => {
  vi.useFakeTimers();
  try {
    let resolveGeneration!: (value: { plan: WorkoutPlan; reused: boolean }) => void;
    api.generateWorkoutPlan.mockImplementationOnce(() => new Promise((resolve) => {
      resolveGeneration = resolve;
    }));
    api.getActiveWorkoutPlan
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(plan);

    render(<MemoryRouter><WorkoutPlanPage planDurationWeeks={4} /></MemoryRouter>);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const buildBtn = screen.getByRole("button", { name: "ساخت برنامه" });

    fireEvent.click(buildBtn);
    fireEvent.click(buildBtn);
    expect(api.generateWorkoutPlan).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("workout-generation-card")).toHaveClass("is-generating");
    expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۰٪");

    for (let step = 0; step < 20; step += 1) {
      act(() => {
        vi.advanceTimersByTime(144);
      });
    }
    expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۲۰٪");
    expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(
      WORKOUT_GENERATION_STAGE_COPY[1]!.fa,
    );

    await act(async () => {
      resolveGeneration({ plan, reused: false });
      await Promise.resolve();
    });

    // Response arrived early, so plan stays hidden while ring smoothly fills through remaining stages to 100%.
    expect(screen.queryByText("پرس سینه دمبل")).not.toBeInTheDocument();
    expect(screen.getByTestId("workout-generation-card")).toHaveClass("is-generating");

    for (let step = 0; step < 80; step += 1) {
      act(() => {
        vi.advanceTimersByTime(18);
      });
    }

    expect(screen.getByTestId("workout-generation-card")).toHaveClass("is-success");
    expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۱۰۰٪");
    expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(
      WORKOUT_GENERATION_COMPLETE_COPY.fa,
    );
    expect(screen.queryByText("پرس سینه دمبل")).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(700);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId("workout-generation-card")).not.toBeInTheDocument();
    expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();

    let rejectRebuild!: (cause: unknown) => void;
    api.generateWorkoutPlan.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectRebuild = reject;
    }));

    fireEvent.click(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
    expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۰٪");

    for (let step = 0; step < 10; step += 1) {
      act(() => {
        vi.advanceTimersByTime(144);
      });
    }

    await act(async () => {
      rejectRebuild(new ApiError(503, "failed", null, "WORKOUT_GENERATION_FAILED"));
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (let step = 0; step < 90; step += 1) {
      act(() => {
        vi.advanceTimersByTime(18);
      });
    }

    expect(screen.getByTestId("workout-generation-card")).toHaveClass("is-error");
    expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۱۰۰٪");
    expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(
      GENERATION_FAILURE_STAGE_COPY.fa,
    );
    expect(screen.queryByText(WORKOUT_GENERATION_COMPLETE_COPY.fa)).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });

    expect(screen.queryByTestId("workout-generation-card")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("این بار نتونستم برنامه‌ات رو بسازم.");
  } finally {
    vi.useRealTimers();
  }
});

it("handles equipment/duration failures, preserves warnings on success, and routes to real training profile", async () => {
  function RouteCapture() {
    const location = useLocation();
    return <p data-testid="workout-route-capture">{`${location.pathname}${location.search}`}</p>;
  }

  api.getActiveWorkoutPlan.mockResolvedValue(null);
  api.generateWorkoutPlan
    .mockRejectedValueOnce(new ApiError(
      422,
      "constraint overflow",
      null,
      "UNSATISFIED_CONSTRAINT",
      { meta: { reason_codes: ["SESSION_DURATION_EXCEEDED"] }, requestId: "req-dur-1" },
    ))
    .mockImplementationOnce(async () => {
      const withWarnings = {
        ...plan,
        warnings: ["SESSION_DURATION_EXTENDED_TO_PRESERVE_CORE", "SESSION_DURATION_UNDER_TARGET"],
      };
      api.getActiveWorkoutPlan.mockResolvedValue(withWarnings);
      return { plan: withWarnings, reused: false };
    });

  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const firstView = render(
    <MemoryRouter initialEntries={["/workout-plan"]}>
      <Routes>
        <Route path="/workout-plan" element={<WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} />} />
        <Route path="/profile" element={<RouteCapture />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));
  expect(await screen.findByText("نتونستم یه برنامهٔ ایمن توی زمانی که انتخاب کردی جا بدم.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "کپی req-dur-1" }));
  expect(writeText).toHaveBeenCalledWith("req-dur-1");
  expect(await screen.findByText("کپی شد")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "بررسی زمان جلسه" }));
  expect(await screen.findByTestId("workout-route-capture")).toHaveTextContent("/profile?section=training");
  firstView.unmount();

  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);
  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));
  expect(await screen.findByText("پرس سینه دمبل")).toBeInTheDocument();
  expect(screen.getByText("برای حفظ اثربخشی برنامه، لطفاً زمان تمرین خود را کمی افزایش دهید.")).toBeInTheDocument();
  expect(document.querySelector(".workout-generation-notice")).toBeNull();
});

it("handles safety rejection, pending coach review as info, 409 inputs changed vs in_progress, 429 quota vs cooldown, unrelated 403, and timeout without second POST", async () => {
  api.getActiveWorkoutPlan.mockResolvedValue(null);
  const pendingReviewPlan: WorkoutPlan = {
    ...plan,
    id: "wp-pending-1",
    status: "pending_review",
    activated_at: null,
    coach_review: {
      state: "pending_coach_review",
      coach_display_name: null,
      coach_note: null,
      approved_at: null,
    },
  };
  api.generateWorkoutPlan
    .mockRejectedValueOnce(new ApiError(422, "safety", null, "PROGRAM_REJECTED_SAFETY_STATUS", { requestId: "req-saf-1" }))
    .mockRejectedValueOnce(new ApiError(409, "inputs changed", null, "WORKOUT_GENERATION_INPUTS_CHANGED", { requestId: "req-chg-1" }))
    .mockImplementationOnce(async () => {
      api.getWorkoutPlanHistory.mockResolvedValue([
        {
          id: pendingReviewPlan.id,
          status: "pending_review",
          created_at: "2026-08-01T12:00:00Z",
          activated_at: null,
          is_active: false,
          coach_review: {
      state: "pending_coach_review",
      coach_display_name: null,
      coach_note: null,
      approved_at: null,
    },
        },
      ]);
      api.getWorkoutPlan.mockResolvedValue(pendingReviewPlan);
      return { plan: pendingReviewPlan, reused: false };
    })
    .mockRejectedValueOnce(new ApiError(429, "quota", null, "ENTITLEMENT_QUOTA_EXCEEDED", { meta: { reset_at: "2026-09-14T12:00:00Z" } }))
    .mockRejectedValueOnce(new ApiError(403, "origin blocked", null, "TRUSTED_ORIGIN_REQUIRED"))
    .mockRejectedValueOnce(new TransportError("timeout", "req-wk-timeout"));

  const user = userEvent.setup();
  render(<MemoryRouter><WorkoutPlanPage generationStepDelayScale={0} planDurationWeeks={4} /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "ساخت برنامه" }));
  expect(await screen.findByText("با شرایطی که ثبت کردی، ساخت خودکار برنامهٔ تمرینی ایمن نیست.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "بررسی محدودیت‌ها و ایمنی" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "ساخت برنامه" }));
  expect(await screen.findByText("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.")).toBeInTheDocument();
  const profileCallsBefore = profileApi.getProfile.mock.calls.length;
  await user.click(screen.getByRole("button", { name: "ساخت با اطلاعات جدید" }));
  expect(await screen.findByText("برنامه‌ات ساخته شد و الان در انتظار بررسی مربی هست.")).toBeInTheDocument();
  expect(profileApi.getProfile.mock.calls.length).toBeGreaterThan(profileCallsBefore);

  await user.click(await screen.findByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("سهم ساخت برنامهٔ تمرینی برای این دوره پر شده.")).toBeInTheDocument();
  expect(screen.getByText(/زمان بازنشانی سهمیه:/)).toBeInTheDocument();

  await user.click(await screen.findByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(await screen.findByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeInTheDocument();
  expect(screen.getByTestId("workout-generation-tracking-id")).toHaveTextContent("req-wk-timeout");
  expect(screen.getByText("پرس سینه دمبل")).toBeInTheDocument();
  expect(api.generateWorkoutPlan).toHaveBeenCalledTimes(6);
});
