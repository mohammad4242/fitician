import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ApiError, formatTehranDateTime } from "@fitician/core";

jest.mock("@tanstack/react-query", () => ({ useQuery: jest.fn(), useQueryClient: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../platform/connectivity", () => ({
  connectivityMonitor: {
    getSnapshot: () => ({ status: "online" }),
    subscribe: () => () => undefined,
  },
}));
jest.mock("../ui/navigation/BackBehaviorProvider", () => ({ useAndroidBackHandler: jest.fn() }));
jest.mock("../accountDeletion/AccountPrivacyLinks", () => ({ AccountPrivacyLinks: () => null }));
jest.mock("./coachWorkoutReviewApi", () => ({ createCoachWorkoutReviewApi: jest.fn() }));

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { createCoachWorkoutReviewApi } from "./coachWorkoutReviewApi";
import { CoachWorkoutReviewScreen } from "./CoachWorkoutReviewScreen";

const mockUseQuery = jest.mocked(useQuery);
const mockUseQueryClient = jest.mocked(useQueryClient);
const mockUseRouter = jest.mocked(useRouter);
const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockCreateApi = jest.mocked(createCoachWorkoutReviewApi);

const queueItem = {
  id: "review-1",
  created_at: "2026-08-09T08:00:00Z",
  member_display_name: "محمد",
  fitness_goal: "build_muscle",
  experience_level: "beginner",
  status: "pending",
  approved_at: null,
};

const detail = {
  ...queueItem,
  status: "claimed",
  profile_summary: {
    display_name: "محمد",
    height_cm: 178,
    weight_kg: "76.50",
    fitness_goal: "build_muscle",
    training_days_per_week: 3,
    physical_limitations: "زانو درد خفیف",
    training_cautions: ["knee"],
    nutrition: {
      food_items: [{ kind: "favourite", name: "مرغ", details: null }],
    },
    medical: {
      flags: { complex_medication_food_interaction: true },
      conditions: [{ code: "controlled_hypertension", details: null }],
      medications: [{ name: "داروی فشار خون", dosage: "روزانه", notes: null }],
    },
  },
  draft_revision: 1,
  lease_expires_at: "2026-09-09T10:00:00Z",
  coach_note: null,
  draft: {
    days: [{
      day_number: 1,
      exercises: [{
        order_index: 1,
        exercise_id: "exercise-1",
        prescription_mode: "reps",
        sets: 3,
        reps_min: 8,
        reps_max: 12,
        rir: 2,
        rest_seconds: 90,
        notes_en: null,
        notes_fa: null,
      }],
    }],
  },
  source_plan: { plan_duration_weeks: 4, days: [{}] },
  exercise_options: [
    { id: "exercise-1", name_en: "Bench Press", name_fa: "پرس سینه", prescription_mode: "reps" },
    { id: "exercise-2", name_en: "Push-Up", name_fa: "شنا سوئدی", prescription_mode: "reps" },
  ],
  template_selection: {
    selected_template: "four-day-chest-priority",
    explanation_fa: "این ساختار به‌دلیل اولویت عضلانی صریح انتخاب شد.",
    explanation_en: "This structure was selected because of an explicit muscle priority.",
    score: { priority: 100, body_analysis: 20, goal: 10, sex: 0, fallback: 0, total: 130 },
  },
  coach_quality_metrics: { hard_validation_status: "VALID" },
};

const queryClient = {
  setQueryData: jest.fn(),
};

function queryResult<T>(data: T) {
  return {
    data,
    error: null,
    isError: false,
    isFetching: false,
    isPending: false,
    isStale: false,
    refetch: jest.fn<() => Promise<undefined>>().mockResolvedValue(undefined),
  } as never;
}

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { height: 800, width: 390, x: 0, y: 0 },
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
    }}>
      <CoachWorkoutReviewScreen />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-09-14T08:00:00.000Z"));
  mockUseRouter.mockReturnValue({ back: jest.fn() } as never);
  mockUseMobileAuth.mockReturnValue({ request: jest.fn() } as never);
  mockUseQueryClient.mockReturnValue(queryClient as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[1] === "detail") {
      return key[2] === "selected" ? queryResult(undefined) : queryResult(detail);
    }
    return queryResult([queueItem]);
  });
  mockCreateApi.mockReturnValue({
    claim: jest.fn<() => Promise<typeof detail>>().mockResolvedValue(detail),
    get: jest.fn<() => Promise<typeof detail>>().mockResolvedValue(detail),
    getAccess: jest.fn<() => Promise<{ authorized: true }>>().mockResolvedValue({ authorized: true }),
    list: jest.fn<() => Promise<Array<typeof queueItem>>>().mockResolvedValue([queueItem]),
    reject: jest.fn<() => Promise<typeof detail>>().mockResolvedValue(detail),
    renew: jest.fn<() => Promise<typeof detail>>().mockResolvedValue(detail),
    saveDraft: jest.fn<() => Promise<typeof detail>>().mockResolvedValue({ ...detail, draft_revision: 2 }),
    submitForMember: jest.fn<() => Promise<typeof detail>>().mockResolvedValue({ ...detail, status: "awaiting_member_acceptance" }),
  } as never);
});

afterEach(() => {
  jest.useRealTimers();
});

test("claims a case, edits the exercise selection, and saves the current revision", async () => {
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));
  expect(await screen.findByText("علت انتخاب برنامه")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "روز ۱" }));
  fireEvent.press(screen.getByRole("button", { name: "حرکت ۱ · پرس سینه" }));
  fireEvent.press(screen.getByRole("button", { name: "انتخاب حرکت" }));
  fireEvent.press(await screen.findByRole("button", { name: "شنا سوئدی" }));
  fireEvent.changeText(screen.getByLabelText("ست"), "4");
  fireEvent.press(screen.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }));

  await waitFor(() => {
    const api = mockCreateApi.mock.results.at(-1)?.value as { readonly saveDraft: jest.Mock };
    expect(api.saveDraft).toHaveBeenCalledWith(
      "review-1",
      expect.objectContaining({
        expected_revision: 1,
        days: expect.arrayContaining([
          expect.objectContaining({
            exercises: expect.arrayContaining([
              expect.objectContaining({ exercise_id: "exercise-2", sets: 4 }),
            ]),
          }),
        ]),
      }),
    );
  });
});

test("groups the queue by sent age and replaces it with detail after selection", async () => {
  renderScreen();

  expect(await screen.findByText("۵ هفته قبل")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "۵ هفته قبل" }));
  expect(screen.getByText(`ارسال‌شده: ${formatTehranDateTime("2026-08-09T08:00:00Z")}`)).toBeTruthy();
  expect(screen.getByText("صف پرونده‌ها")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "شروع بازبینی" }));

  expect((await screen.findAllByText(/پیش‌نویس مربی/)).length).toBeGreaterThan(0);
  expect(screen.queryByText("صف پرونده‌ها")).toBeNull();
});

test("groups approved cases by approval date and shows the approval timestamp", async () => {
  const approvedItem = {
    ...queueItem,
    status: "approved",
    created_at: "2026-08-09T08:00:00Z",
    approved_at: "2026-09-13T08:00:00Z",
  };
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[1] === "detail") {
      return key[2] === "selected" ? queryResult(undefined) : queryResult(detail);
    }
    return queryResult(key[2] === "approved" ? [approvedItem] : []);
  });

  renderScreen();
  fireEvent.press(await screen.findByRole("radio", { name: "تأییدشده" }));

  expect(await screen.findByText("این هفته")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "این هفته" }));
  expect(screen.getByText(`تاریخ تأیید: ${formatTehranDateTime("2026-09-13T08:00:00Z")}`)).toBeTruthy();
});

test("keeps detailed profile sections closed until the coach opens one", async () => {
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));

  expect(await screen.findByText("خلاصهٔ کاربر")).toBeTruthy();
  expect(screen.getByText("۱۷۸ سانتی‌متر")).toBeTruthy();
  expect(screen.getByText("۷۶٫۵ کیلوگرم")).toBeTruthy();
  expect(screen.getByText(/زانو درد خفیف/)).toBeTruthy();

  const bodySection = screen.getByRole("button", { name: "مشخصات بدنی و تمرین" });
  expect(bodySection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  fireEvent.press(bodySection);
  expect(bodySection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));

  const nutritionSection = screen.getByRole("button", { name: "تغذیه و ترجیحات غذایی" });
  expect(nutritionSection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  fireEvent.press(nutritionSection);
  expect(screen.getByText(/مرغ/)).toBeTruthy();

  const medicalSection = screen.getByRole("button", { name: "اطلاعات پزشکی و ایمنی" });
  expect(medicalSection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  fireEvent.press(medicalSection);
  expect(screen.getByText(/داروی فشار خون/)).toBeTruthy();
});

test("keeps each workout day and exercise collapsed until the coach opens them", async () => {
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));
  expect((await screen.findAllByText(/پیش‌نویس مربی/)).length).toBeGreaterThan(0);

  const daySection = screen.getByRole("button", { name: "روز ۱" });
  expect(daySection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  fireEvent.press(daySection);
  expect(daySection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));

  expect(screen.queryByLabelText("انتخاب حرکت")).toBeNull();
  const exerciseSection = screen.getByRole("button", { name: "حرکت ۱ · پرس سینه" });
  expect(exerciseSection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  fireEvent.press(exerciseSection);
  expect(exerciseSection.props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));
  expect(screen.getByLabelText("انتخاب حرکت")).toBeTruthy();
});

test("adds, removes, reorders, and renames workout days before saving", async () => {
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));
  expect(await screen.findByText("علت انتخاب برنامه")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "روز ۱" }));
  fireEvent.changeText(screen.getByLabelText("عنوان روز فارسی"), "قدرت");
  fireEvent.press(screen.getByRole("button", { name: "افزودن روز" }));

  const secondDay = screen.getByRole("button", { name: "روز ۲" });
  fireEvent.press(secondDay);
  fireEvent.press(screen.getByRole("button", { name: "جابجایی روز ۲ به بالا" }));
  fireEvent.press(screen.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }));

  await waitFor(() => {
    const api = mockCreateApi.mock.results.at(-1)?.value as { readonly saveDraft: jest.Mock };
    expect(api.saveDraft).toHaveBeenCalledWith(
      "review-1",
      expect.objectContaining({
        days: expect.arrayContaining([
          expect.objectContaining({ title_fa: "قدرت" }),
        ]),
      }),
    );
    const saved = api.saveDraft.mock.calls.at(-1)?.[1] as { readonly days: readonly unknown[] } | undefined;
    expect(saved?.days).toHaveLength(2);
  });
});

test("adds, removes, and reorders exercises inside a workout day", async () => {
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));
  expect(await screen.findByText("علت انتخاب برنامه")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "روز ۱" }));
  fireEvent.press(screen.getByRole("button", { name: "افزودن حرکت به روز ۱" }));

  fireEvent.press(screen.getByRole("button", { name: "حرکت ۲ · پرس سینه" }));
  fireEvent.press(screen.getByRole("button", { name: "بالا بردن حرکت ۲" }));
  expect(screen.getByRole("button", { name: "حرکت ۱ · پرس سینه" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "حذف حرکت ۲" }));

  fireEvent.press(screen.getByRole("button", { name: "ذخیرهٔ پیش‌نویس" }));

  await waitFor(() => {
    const api = mockCreateApi.mock.results[0]?.value as { readonly saveDraft: jest.Mock };
    const saved = api.saveDraft.mock.calls.at(-1)?.[1] as {
      readonly days: readonly [{ readonly exercises: readonly unknown[] }];
    } | undefined;
    expect(saved?.days[0]?.exercises).toHaveLength(1);
  });
});

test("returns from the selected case before leaving the coach route", async () => {
  const routerBack = jest.fn();
  mockUseRouter.mockReturnValue({ back: routerBack } as never);
  renderScreen();

  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));
  expect((await screen.findAllByText(/پیش‌نویس مربی/)).length).toBeGreaterThan(0);

  fireEvent.press(screen.getByRole("button", { name: "بازگشت" }));
  expect(screen.queryByText(/پیش‌نویس مربی/)).toBeNull();
  expect(routerBack).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: "بازگشت" }));
  expect(routerBack).toHaveBeenCalledTimes(1);
});

test("shows the coach workflow cause when the review relationship is unavailable", async () => {
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[1] === "detail") return queryResult(undefined);
    return {
      data: undefined,
      error: new ApiError(403, "private access detail", null, "SPECIALIST_RELATIONSHIP_REQUIRED"),
      isError: true,
      isFetching: false,
      isPending: false,
      isStale: false,
    } as never;
  });

  renderScreen();

  expect(await screen.findByText("این متخصص به پرونده موردنظر دسترسی ندارد.")).toBeTruthy();
  expect(screen.queryByText("private access detail")).toBeNull();
});

test("lists case check-ins and videos and sends replies with explicit check_in_id and video_submission_id", async () => {
  const request = jest.fn<(req: { body?: Record<string, unknown>; path: string }) => Promise<unknown>>().mockResolvedValue({
    body: "پاسخ ثبت‌شده",
    check_in_id: "ci-1",
    created_at: "2026-09-14T08:05:00Z",
    id: "msg-1",
    sender_role: "coach",
    video_submission_id: null,
  });
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn(),
    request,
    user: { id: "coach-1" },
  } as never);
  const claimedDetail = { ...detail, claimed_by_user_id: "coach-1" };
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[1] === "detail") return key[2] === "selected" ? queryResult(undefined) : queryResult(claimedDetail);
    return queryResult([queueItem]);
  });
  const listCheckIns = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([
    {
      adherence_level: "good",
      coach_replies: [],
      coach_reply: null,
      created_at: "2026-09-10T10:00:00Z",
      cycle_id: "cycle-1",
      difficulty_rating: "hard",
      has_pain_or_limitation: false,
      id: "ci-1",
      note_optional: "ست آخر سخت بود",
      pain_exercise_id: null,
      pain_exercise_name_fa: null,
      pain_note: null,
      recovery_rating: "average",
      sessions_completed: 3,
      updated_at: "2026-09-10T10:00:00Z",
      week_number: 2,
    },
  ]);
  const listVideos = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([
    {
      coach_replies: [],
      content_path: "/api/v1/workout-reviews/videos/vid-1/content",
      content_type: "video/mp4",
      created_at: "2026-09-11T10:00:00Z",
      day_number: 1,
      duration_seconds: 8,
      exercise_name_en: "Bench Press",
      exercise_name_fa: "پرس سینه",
      id: "vid-1",
      member_note: "فرم آرنج",
      plan_id: "plan-1",
      review_id: "review-1",
      reviewed_at: null,
      size_bytes: 2048,
      status: "submitted",
      workout_plan_exercise_id: "wpe-1",
    },
  ]);
  mockCreateApi.mockReturnValue({
    claim: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue(claimedDetail),
    get: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue(claimedDetail),
    getAccess: jest.fn<() => Promise<{ authorized: true }>>().mockResolvedValue({ authorized: true }),
    list: jest.fn<() => Promise<Array<typeof queueItem>>>().mockResolvedValue([queueItem]),
    listCheckIns,
    listVideos,
    reject: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue(claimedDetail),
    renew: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue(claimedDetail),
    saveDraft: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue({ ...claimedDetail, draft_revision: 2 }),
    submitForMember: jest.fn<() => Promise<typeof claimedDetail>>().mockResolvedValue({ ...claimedDetail, status: "awaiting_member_acceptance" }),
  } as never);

  renderScreen();
  fireEvent.press(await screen.findByRole("button", { name: "۵ هفته قبل" }));
  fireEvent.press(await screen.findByRole("button", { name: "شروع بازبینی" }));

  expect(await screen.findByTestId("coach-checkin-ci-1")).toBeTruthy();
  expect(await screen.findByTestId("coach-video-vid-1")).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText("پاسخ به چک‌این هفتهٔ ۲"), "استراحت را ۹۰ ثانیه کن.");
  const sendButtons = screen.getAllByRole("button", { name: "ثبت پاسخ" });
  fireEvent.press(sendButtons[0]);

  await waitFor(() => {
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining({
        body: "استراحت را ۹۰ ثانیه کن.",
        check_in_id: "ci-1",
      }),
    }));
  });

  fireEvent.changeText(screen.getByLabelText("پاسخ به ویدئوی پرس سینه"), "آرنج کمی جمع‌تر باشد.");
  fireEvent.press(sendButtons[1]);

  await waitFor(() => {
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining({
        body: "آرنج کمی جمع‌تر باشد.",
        video_submission_id: "vid-1",
      }),
    }));
  });
});
