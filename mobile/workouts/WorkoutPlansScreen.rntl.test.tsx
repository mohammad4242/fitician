import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import {
  ApiError,
  TransportError,
  workoutExecutionGuidance,
  formatPersianDateWithWeekday,
  formatTehranDateTime,
  type BinaryDownload,
} from "@fitician/core";
import {
  GENERATION_FAILURE_STAGE_COPY,
  WORKOUT_GENERATION_COMPLETE_COPY,
  WORKOUT_GENERATION_STAGE_COPY,
} from "@fitician/core/workouts";
import { Alert, Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { TimelineWorkout, TimelineWorkoutSession } from "@fitician/core/program-timeline";

const mockPdfGet = jest.fn<() => Promise<StoredWorkoutPlanPdf | null>>();
const mockPdfSave = jest.fn<() => Promise<StoredWorkoutPlanPdf>>();
const mockDownloadPdf = jest.fn<() => Promise<BinaryDownload>>();

jest.mock("@tanstack/react-query", () => ({
  useMutation: jest.fn(),
  useQuery: jest.fn(),
  useQueryClient: jest.fn(),
}));
jest.mock("expo-router", () => ({
  useLocalSearchParams: jest.fn(),
  useRouter: jest.fn(),
  useIsFocused: jest.fn(() => true),
}));
jest.mock("expo-video", () => {
  const React = jest.requireActual("react") as typeof import("react");
  const { View } = jest.requireActual("react-native") as typeof import("react-native");
  return {
    VideoView: (props: Record<string, unknown>) => React.createElement(View, { testID: "native-video", ...props }),
    useVideoPlayer: (source: unknown) => ({ source }),
  };
});
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../communication/ConversationPanel", () => {
  const React = jest.requireActual("react") as typeof import("react");
  const { View } = jest.requireActual("react-native") as typeof import("react-native");
  return { ConversationPanel: ({ planId }: { planId: string }) => React.createElement(View, { testID: "workout-conversation", accessibilityLabel: planId }) };
});
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../entitlements/EntitlementProvider", () => ({ useMobileEntitlements: jest.fn() }));
jest.mock("../ui/rtl", () => ({
  getRowDirectionStyle: (direction = "rtl") => ({ direction, flexDirection: "row" }),
  getTextDirectionStyle: (direction = "rtl", textAlign = direction === "rtl" ? "auto" : "left") => ({
    direction,
    textAlign,
    writingDirection: direction,
  }),
  languageForDirection: jest.fn(),
}));
jest.mock("../platform/connectivity", () => ({
  connectivityMonitor: {
    getSnapshot: () => ({ status: mockConnectivityStatus }),
    subscribe: jest.fn((listener: (snapshot: { status: string }) => void) => {
      mockConnectivityListeners.add(listener);
      return () => mockConnectivityListeners.delete(listener);
    }),
  },
}));
jest.mock("../profile/profileApi", () => ({ createProfileApi: jest.fn() }));
jest.mock("../programTimeline/programTimelineApi", () => ({ createProgramTimelineApi: jest.fn() }));
jest.mock("./workoutApi", () => ({ createWorkoutPlanApi: jest.fn() }));
jest.mock("./workoutReviewApi", () => ({ createWorkoutReviewApi: jest.fn() }));
jest.mock("./workoutPdfStore", () => ({
  ExpoWorkoutPlanPdfStore: jest.fn().mockImplementation(() => ({
    get: mockPdfGet,
    save: mockPdfSave,
  })),
}));

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { languageForDirection } from "../ui/rtl";
import { createProfileApi } from "../profile/profileApi";
import { createProgramTimelineApi } from "../programTimeline/programTimelineApi";
import type { WorkoutPlan, WorkoutPlanExercise, WorkoutPlanVersionSummary } from "./workoutApi";
import { createWorkoutPlanApi } from "./workoutApi";
import type { StoredWorkoutPlanPdf } from "./workoutPdfStore";
import { createWorkoutReviewApi, type MemberWorkoutReview } from "./workoutReviewApi";
import { WorkoutPlansScreen } from "./WorkoutPlansScreen";

const mockPush = jest.fn();
const mockRequest = jest.fn<() => Promise<unknown>>();
const mockDownload = jest.fn();
const mockUseMutation = jest.mocked(useMutation);
const mockUseQuery = jest.mocked(useQuery);
const mockUseQueryClient = jest.mocked(useQueryClient);
const mockUseLocalSearchParams = jest.mocked(useLocalSearchParams);
const mockUseRouter = jest.mocked(useRouter);
const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockUseMobileEntitlements = jest.mocked(useMobileEntitlements);
const mockLanguageForDirection = jest.mocked(languageForDirection);
const mockCreateProfileApi = jest.mocked(createProfileApi);
const mockCreateProgramTimelineApi = jest.mocked(createProgramTimelineApi);
const mockCreateWorkoutPlanApi = jest.mocked(createWorkoutPlanApi);
const mockCreateWorkoutReviewApi = jest.mocked(createWorkoutReviewApi);
const mockMutate = jest.fn();
const mockInvalidateQueries = jest.fn<() => Promise<undefined>>().mockResolvedValue(undefined);
const mockRemoveQueries = jest.fn();
const mockSetQueryData = jest.fn();
const mockDeletePlan = jest.fn<() => Promise<void>>();
let mockConnectivityStatus = "online";
const mockConnectivityListeners = new Set<(snapshot: { status: string }) => void>();

function setConnectivity(status: string) {
  act(() => {
    mockConnectivityStatus = status;
    mockConnectivityListeners.forEach((listener) => listener({ status }));
  });
}

let mockActivePlan: WorkoutPlan | null = null;
let mockPlanById: WorkoutPlan | null = null;
let mockPlansById: Record<string, WorkoutPlan> = {};
let mockHistory: WorkoutPlanVersionSummary[] = [];
let mockCycle: unknown = null;
let mockCompletionFeedback: unknown = null;
let mockTimeline: { local_date: string; timezone: string; workout: TimelineWorkout } | null = null;
let mockMemberReview: MemberWorkoutReview | null = null;
let mockProfileGenerationMethod: "fitician_coach" | "ai" = "fitician_coach";
let executeMutation = false;

type TestMutationOptions = {
  mutationFn?: (variables: unknown) => Promise<unknown>;
  mutationKey?: readonly unknown[];
  onError?: (error: unknown, variables: unknown) => void;
  onSettled?: () => void;
  onSuccess?: (data: unknown, variables: unknown) => void | Promise<void>;
};

function queryResult<T>(data: T) {
  return {
    data,
    error: null,
    isError: false,
    isFetching: false,
    isPending: false,
    isStale: false,
    refetch: jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
  } as never;
}

function resolved<T>(value: T) {
  return jest.fn<() => Promise<T>>().mockResolvedValue(value);
}

function makeSession(overrides: Partial<TimelineWorkoutSession> = {}): TimelineWorkoutSession {
  return {
    day_number: 1,
    estimated_duration_minutes: 45,
    id: "session-1",
    scheduled_date: "2026-09-14",
    session_number: 1,
    status: "scheduled",
    title_en: "Upper body",
    title_fa: "بالاتنه",
    week_number: 1,
    workout_day_id: "active-plan-day-1",
    ...overrides,
  };
}

function makeTimelineWorkout(overrides: Partial<TimelineWorkout> = {}): TimelineWorkout {
  return {
    completed_sessions: 0,
    state: "rest_day",
    total_sessions: 4,
    workout_plan_id: "active-plan",
    ...overrides,
  };
}

function makeTimeline(overrides: Partial<TimelineWorkout> = {}) {
  return {
    local_date: "2026-09-13",
    timezone: "Asia/Tehran",
    workout: makeTimelineWorkout(overrides),
  };
}

function makeCurrentCycle() {
  return {
    completed_sessions: 0,
    current_week: 1,
    cycle_id: "cycle-1",
    duration_weeks: 4,
    has_exact_session_tracking: true,
    sessions: [],
    started_at: "2026-09-13T00:00:00Z",
    status: "active",
    total_sessions: 4,
    workout_plan_id: "active-plan",
  };
}

function renderWorkoutPlans(generationStepDelayScale = 0) {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { height: 800, width: 390, x: 0, y: 0 },
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
    }}>
      <WorkoutPlansScreen generationStepDelayScale={generationStepDelayScale} />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
  mockRequest.mockReset();
  mockConnectivityStatus = "online";
  mockConnectivityListeners.clear();
  mockDownload.mockClear();
  mockUseLocalSearchParams.mockReturnValue({} as never);
  mockUseRouter.mockReturnValue({ push: mockPush } as never);
  mockLanguageForDirection.mockReturnValue("fa");
  mockActivePlan = null;
  mockPlanById = null;
  mockPlansById = {};
  mockHistory = [];
  mockCycle = null;
  mockCompletionFeedback = null;
  mockTimeline = null;
  mockMemberReview = null;
  mockProfileGenerationMethod = "fitician_coach";
  executeMutation = false;
  mockPdfGet.mockReset();
  mockPdfGet.mockResolvedValue(null);
  mockPdfSave.mockReset();
  mockDownloadPdf.mockReset();
  mockMutate.mockClear();
  mockInvalidateQueries.mockClear();
  mockRemoveQueries.mockClear();
  mockSetQueryData.mockClear();
  mockDeletePlan.mockReset();
  mockDeletePlan.mockResolvedValue(undefined);
  mockUseMobileAuth.mockReturnValue({
    download: mockDownload,
    request: mockRequest,
    status: "signed_in",
    user: { email: "member@example.com", id: "member-1" },
  } as never);
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement) => entitlement === "training.plan.generate",
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  });
  mockUseQueryClient.mockReturnValue({
    invalidateQueries: mockInvalidateQueries,
    removeQueries: mockRemoveQueries,
    setQueryData: mockSetQueryData,
  } as never);
  mockCreateProfileApi.mockReturnValue({
    getProfile: resolved({ workout_generation_method: mockProfileGenerationMethod }),
    updateProfile: jest.fn(),
  } as never);
  mockCreateProgramTimelineApi.mockReturnValue({
    getToday: resolved(null),
  } as never);
  mockCreateWorkoutPlanApi.mockReturnValue({
    deletePlan: mockDeletePlan,
    downloadPdf: mockDownloadPdf,
    generate: jest.fn(),
    get: async () => mockActivePlan && { is_preview: false, ...mockActivePlan },
    getActive: resolved(null),
    getHistory: resolved([]),
  } as never);
  mockCreateWorkoutReviewApi.mockReturnValue({
    accept: resolved(null),
    getCurrent: resolved(null),
    reject: resolved(null),
  } as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[0] === "profile") return queryResult({ workout_generation_method: mockProfileGenerationMethod });
    if (key[1] === "plans") return queryResult(mockHistory);
    if (key[1] === "current-cycle") return queryResult(mockCycle);
    if (key[1] === "weekly-check-in") return queryResult(null);
    if (key[1] === "completion-feedback") return queryResult(mockCompletionFeedback);
    if (key[1] === "review" && key[2] === "current") return queryResult(mockMemberReview);
    if (key[0] === "program-timeline") return queryResult(mockTimeline);
    if (key[1] === "plan" && key[2] === "active") return queryResult(mockActivePlan);
    if (key[1] === "plan") return queryResult(mockPlansById[String(key[2])] ?? mockPlanById);
    return queryResult(null);
  });
  mockUseMutation.mockImplementation(((options: unknown) => {
    const mutationOptions = options as TestMutationOptions;
    if (mutationOptions.mutationKey?.[0] === "workout-plan-deletion") {
      return {
        isPending: false,
        mutate: (variables: unknown) => {
          mockMutate(variables);
          void Promise.resolve(mutationOptions.mutationFn?.(variables))
            .then((data) => mutationOptions.onSuccess?.(data, variables))
            .catch((error: unknown) => mutationOptions.onError?.(error, variables))
            .finally(() => mutationOptions.onSettled?.());
        },
      };
    }
    return {
      isPending: false,
      mutate: (variables: unknown) => {
        mockMutate(variables);
        if (!executeMutation) return;
        void Promise.resolve(mutationOptions.mutationFn?.(variables))
          .then((data) => mutationOptions.onSuccess?.(data, variables))
          .catch((error: unknown) => mutationOptions.onError?.(error, variables));
      },
    };
  }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("renders the web-parity workout hierarchy and shared generation control", () => {
  renderWorkoutPlans();

  expect(screen.getByRole("header", { name: "برنامه تمرینی من" })).toBeTruthy();
  expect(screen.getByLabelText("۴ هفته")).toBeTruthy();
  expect(screen.getByTestId("segmented-control")).toBeTruthy();
  expect(screen.getByRole("radio", { name: "موتور داخلی" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "هوش مصنوعی" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "ساخت برنامه تمرینی" })).toBeTruthy();
});

test("does not label the first plan day as the next session without timeline data", () => {
  mockActivePlan = makePlan("active", []);

  renderWorkoutPlans();

  expect(screen.queryByText("جلسه بعد")).toBeNull();
});

test("shows an explicit start control for an active plan without a cycle", () => {
  mockActivePlan = makePlan("active", []);
  mockTimeline = makeTimeline({ state: "ready_to_start" });

  renderWorkoutPlans();

  expect(screen.getByText("برنامه‌ات آماده‌ست")).toBeTruthy();
  expect(screen.getByRole("button", { name: "شروع برنامه" })).toBeTruthy();
  expect(screen.getByText(`تاریخ شروع: ${formatPersianDateWithWeekday("2026-09-13")}`)).toBeTruthy();
});

test("shows the Persian date when workout start is scheduled", () => {
  mockActivePlan = makePlan("active", []);
  mockTimeline = makeTimeline({ state: "scheduled_start", start_date: "2026-09-17" });

  renderWorkoutPlans();

  expect(screen.getByText(`تاریخ شروع: ${formatPersianDateWithWeekday("2026-09-17")}`)).toBeTruthy();
});

test("shows the actual next session on a rest day", () => {
  mockActivePlan = makePlan("active", []);
  mockCycle = makeCurrentCycle();
  mockTimeline = makeTimeline({
    next_session: makeSession({
      day_number: 2,
      id: "session-2",
      session_number: 2,
      title_en: "Lower body",
      title_fa: "پایین‌تنه",
      workout_day_id: "active-plan-day-1",
    }),
    state: "rest_day",
  });

  renderWorkoutPlans();

  expect(screen.getByText("روز استراحت")).toBeTruthy();
  expect(screen.getByText(new RegExp(formatPersianDateWithWeekday("2026-09-14")))).toBeTruthy();
});

test("focuses the workout day referenced by today's timeline session", () => {
  mockActivePlan = makePlan("active", [], "active-plan", 2);
  mockTimeline = makeTimeline({
    state: "workout_today",
    today_session: makeSession({
      day_number: 2,
      session_number: 2,
      title_en: "Lower body",
      title_fa: "پایین‌تنه",
      workout_day_id: "active-plan-day-2",
    }),
  });

  renderWorkoutPlans();

  expect(screen.getByTestId("workout-day-active-plan-day-2").props.accessibilityState).toMatchObject({
    selected: true,
  });
  expect(screen.getByTestId("workout-day-active-plan-day-1").props.accessibilityState).toMatchObject({
    selected: false,
  });
});

test("focuses the overdue timeline session instead of a later plan day", () => {
  mockActivePlan = makePlan("active", [], "active-plan", 2);
  mockCycle = makeCurrentCycle();
  mockTimeline = makeTimeline({
    next_session: makeSession({
      day_number: 2,
      session_number: 2,
      title_en: "Lower body",
      title_fa: "پایین‌تنه",
      workout_day_id: "active-plan-day-2",
    }),
    overdue_session: makeSession({
      day_number: 1,
      id: "session-1",
      session_number: 1,
      workout_day_id: "active-plan-day-1",
    }),
    state: "overdue",
  });

  renderWorkoutPlans();

  expect(screen.getByText("این جلسه عقب افتاده است")).toBeTruthy();
  expect(screen.getByText(new RegExp(formatPersianDateWithWeekday("2026-09-14")))).toBeTruthy();
  expect(screen.getByText(`تاریخ جدید: ${formatPersianDateWithWeekday("2026-09-13")}`)).toBeTruthy();
  expect(screen.getByTestId("workout-day-active-plan-day-1").props.accessibilityState).toMatchObject({
    selected: true,
  });
  expect(screen.getByTestId("workout-day-active-plan-day-2").props.accessibilityState).toMatchObject({
    selected: false,
  });
});

test("starts the active workout plan with the selected local date and timezone", async () => {
  mockActivePlan = makePlan("active", []);
  mockTimeline = makeTimeline({ state: "ready_to_start" });
  executeMutation = true;

  renderWorkoutPlans();
  fireEvent.press(screen.getByTestId("workout-start-date-trigger"));
  fireEvent.press(screen.getByTestId("workout-start-date-option-day-24"));
  fireEvent.press(screen.getByTestId("workout-start-date-option-month-6"));
  fireEvent.press(screen.getByTestId("workout-start-date-option-year-1405"));
  fireEvent.press(screen.getByRole("button", { name: "انتخاب" }));
  fireEvent.press(screen.getByRole("button", { name: "شروع برنامه" }));

  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith({
    body: {
      start_date: "2026-09-15",
      timezone: expect.any(String),
      workout_plan_id: "active-plan",
    },
    method: "POST",
    path: "/api/v1/workout-cycles/start",
  }));
});

test("completes today's exact session through the cycle API", async () => {
  mockActivePlan = makePlan("active", []);
  mockCycle = makeCurrentCycle();
  mockTimeline = makeTimeline({
    state: "workout_today",
    today_session: makeSession(),
  });
  executeMutation = true;

  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "تکمیل جلسه" }));

  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith({
    method: "POST",
    path: "/api/v1/workout-cycles/current/sessions/session-1/complete",
  }));
});

test("renders started-session execution inside the cycle panel", () => {
  mockActivePlan = makePlan("active", []);
  mockCycle = {
    completed_sessions: 0,
    current_week: 1,
    cycle_id: "cycle-1",
    duration_weeks: 4,
    has_exact_session_tracking: true,
    sessions: [],
    started_at: "2026-09-13T00:00:00Z",
    status: "active",
    total_sessions: 4,
    workout_plan_id: "active-plan",
  };
  mockTimeline = makeTimeline({
    state: "workout_today",
    today_session: makeSession(),
  });

  renderWorkoutPlans();

  const panel = screen.getByTestId("workout-cycle-panel");
  expect(within(panel).getByTestId("workout-timeline-card")).toBeTruthy();
  expect(screen.getAllByTestId("workout-timeline-card")).toHaveLength(1);
  expect(within(panel).getByText(formatTehranDateTime("2026-09-13T00:00:00Z"))).toBeTruthy();
});

test("lets a free member request the first workout preview", () => {
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: () => false,
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  });

  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه تمرینی" }));
  expect(mockMutate).toHaveBeenCalled();
});

test("shows the coach quota reset without hiding existing plan data", () => {
  mockActivePlan = makePlan("active", []);
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement) => entitlement === "training.plan.generate" || entitlement === "training.coach_review",
    loading: false,
    quotaFor: (entitlement) => entitlement === "training.coach_review" ? {
      entitlement: "training.coach_review",
      limit: 1,
      remaining: 0,
      reset_at: "2026-09-15T10:00:00Z",
      used: 1,
      window_days: 28,
    } : null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  });

  renderWorkoutPlans();

  expect(screen.getByText("سهم بازبینی مربی فعلاً تمام شده")).toBeTruthy();
  expect(screen.getByTestId("workout-plan-overview-active-plan")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "به‌روزرسانی برنامه" })?.props.accessibilityState.disabled).toBe(true);
});

test("keeps exactly one inline workout video player active", () => {
  const first = {
    ...makeExercise("exercise-1", "شنا", "Push-up"),
    media_path: "/media/exercises/push-up/media-first.mp4",
    media_type: "video" as const,
  };
  const second = {
    ...makeExercise("exercise-2", "پرس سینه", "Bench press"),
    media_path: "/media/exercises/bench-press/media-second.mp4",
    media_type: "video" as const,
  };
  mockActivePlan = makePlan("active", [
    makePlanExercise("row-1", first, []),
    makePlanExercise("row-2", second, []),
  ]);

  renderWorkoutPlans();

  expect(screen.queryByTestId("native-video")).toBeNull();
  expect(screen.getAllByLabelText(/پوستر حرکت/)).toHaveLength(2);

  fireEvent.press(screen.getByTestId("workout-exercise-preview-row-1"), { stopPropagation: jest.fn() });
  expect(screen.getAllByTestId("native-video")).toHaveLength(1);

  fireEvent.press(screen.getByTestId("workout-exercise-preview-row-2"), { stopPropagation: jest.fn() });
  expect(screen.getAllByTestId("native-video")).toHaveLength(1);
  expect(screen.getByTestId("native-video").props.player.source.uri).toContain("media-second.mp4");
});

test("renders one compact RTL tools row and routes Body Analysis to its history", () => {
  mockActivePlan = makePlan("active", []);

  renderWorkoutPlans();

  const tools = screen.getByTestId("workout-plan-tools");
  const row = within(tools).getByTestId("workout-plan-tools-row");
  expect(within(tools).getByText("ابزارهای برنامه")).toBeTruthy();
  expect(within(row).getByText("دانلود PDF")).toBeTruthy();
  expect(within(row).getByText("بازخورد پایان دوره")).toBeTruthy();
  expect(within(row).getByText("Body Analysis")).toBeTruthy();
  expect(screen.queryByText("نسخهٔ PDF")).toBeNull();
  expect(screen.queryByText("ذخیرهٔ PDF برای استفاده آفلاین")).toBeNull();
  expect(screen.queryByRole("button", { name: "کتابخانه حرکات" })).toBeNull();

  fireEvent.press(within(row).getByRole("button", { name: "Body Analysis" }));
  expect(mockPush).toHaveBeenCalledWith("/member/body-analysis-history");
});

test("downloads, stores, and opens a workout PDF from the compact tool", async () => {
  const plan = makePlan("active", []);
  const download = {
    bytes: Uint8Array.from([37, 80, 68, 70]),
    contentType: "application/pdf",
    filename: "plan.pdf",
  };
  const stored = { byteSize: 4, fileName: "plan.pdf", planId: plan.id, uri: "file:///plan.pdf" };
  mockActivePlan = plan;
  mockDownloadPdf.mockResolvedValue(download);
  mockPdfSave.mockResolvedValue(stored);
  const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(true);

  renderWorkoutPlans();
  fireEvent.press(await screen.findByRole("button", { name: "دانلود PDF" }));

  await waitFor(() => expect(mockDownloadPdf).toHaveBeenCalledWith(plan.id));
  expect(mockPdfSave).toHaveBeenCalledWith(plan.id, download);
  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(stored.uri));
});

test("opens a valid stored workout PDF without downloading it again", async () => {
  const plan = makePlan("active", []);
  const stored = { byteSize: 4, fileName: "plan.pdf", planId: plan.id, uri: "file:///stored-plan.pdf" };
  mockActivePlan = plan;

  mockPdfGet.mockResolvedValue(stored);
  const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(true);

  renderWorkoutPlans();
  fireEvent.press(await screen.findByRole("button", { name: "دانلود PDF" }));

  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(stored.uri));
  expect(mockDownloadPdf).not.toHaveBeenCalled();
});

test("keeps the compact PDF tool disabled while downloading and shows a retryable error", async () => {
  const plan = makePlan("active", []);
  let resolveDownload: ((value: BinaryDownload) => void) | undefined;
  mockActivePlan = plan;
  mockDownloadPdf.mockReturnValue(new Promise((resolve) => {
    resolveDownload = resolve;
  }));

  renderWorkoutPlans();
  const button = await screen.findByRole("button", { name: "دانلود PDF" });
  fireEvent.press(button);

  expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  expect(screen.getByText("در حال آماده‌سازی PDF…")).toBeTruthy();
  resolveDownload?.({
    bytes: Uint8Array.from([37, 80, 68, 70]),
    contentType: "application/pdf",
    filename: "plan.pdf",
  });

  await waitFor(() => expect(button.props.accessibilityState).toMatchObject({ disabled: false }));

  mockDownloadPdf.mockRejectedValue(new Error("PDF unavailable"));
  fireEvent.press(button);
  expect(await screen.findByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy();
});

test("shows locked feedback compactly and expands the dynamic duration explanation", () => {
  const plan = { ...makePlan("active", []), plan_duration_weeks: 6 };
  mockActivePlan = plan;
  mockCycle = {
    cycle_id: "cycle-1",
    current_week: 3,
    duration_weeks: 6,
    started_at: "2026-09-01T00:00:00Z",
    status: "active",
    workout_plan_id: plan.id,
  };
  mockCompletionFeedback = {
    cycle_id: "cycle-1",
    current_week: 3,
    duration_weeks: 6,
    feedback: null,
    feedback_id: null,
    is_due: false,
    status: "active",
    submitted_at: null,
  };

  renderWorkoutPlans();

  const trigger = screen.getByRole("button", { name: "بازخورد پایان دوره" });
  expect(screen.queryByText(/این فرم بعد از پایان رسمی چرخه/)).toBeNull();
  fireEvent.press(trigger);
  expect(screen.getByText("پس از اتمام دوره ۶ هفته‌ای، این فرم برای هدفمندتر شدن برنامه بعدی فعال می‌شود. لطفاً فرم را کامل و با دقت پر کنید.")).toBeTruthy();
});

test("keeps feedback and the real pending-plan PDF available for a pending-only plan", async () => {
  const plan = makePlan("pending_review", [], "pending-plan");
  mockHistory = [makeHistoryVersion(plan.id)];
  mockPlanById = plan;

  renderWorkoutPlans();

  const tools = screen.getByTestId("workout-plan-tools");
  const pdf = within(tools).getByRole("button", { name: "دانلود PDF" });
  expect(pdf.props.accessibilityState).toMatchObject({ disabled: false });
  const trigger = within(tools).getByRole("button", { name: "بازخورد پایان دوره" });
  fireEvent.press(trigger);
  expect(screen.getByText("این برنامه هنوز به تأیید مربی نرسیده است. پس از تأیید مربی و اتمام دوره ۴ هفته‌ای، این فرم برای هدفمندتر شدن برنامه بعدی فعال می‌شود. لطفاً فرم را کامل و با دقت پر کنید.")).toBeTruthy();
  fireEvent.press(pdf);
  await waitFor(() => expect(mockDownloadPdf).toHaveBeenCalledWith(plan.id));
});

test("renders one pending foreground plan and swaps it for the selected archive", () => {
  const pendingExercise = makeExercise("pending-exercise", "حرکت جدید", "New movement");
  const archivedExercise = makeExercise("archived-exercise", "حرکت قدیمی", "Old movement");
  const pending = makePlan(
    "pending_review",
    [makePlanExercise("pending-row", pendingExercise, [])],
    "pending-plan",
  );
  pending.generation_source = "ai";
  const archived = makePlan(
    "superseded",
    [makePlanExercise("archived-row", archivedExercise, [])],
    "archived-plan",
  );
  mockHistory = [makeHistoryVersion(pending.id), makeHistoryVersion(archived.id, "superseded")];
  mockPlansById = { [pending.id]: pending, [archived.id]: archived };

  renderWorkoutPlans();

  expect(screen.getAllByText("برنامه تمرینی من")).toHaveLength(1);
  expect(screen.getByTestId("workout-plan-overview-pending-plan")).toBeTruthy();
  expect(screen.getByTestId("workout-plan-view-pending-plan")).toBeTruthy();
  expect(screen.getByLabelText("۴ هفته")).toBeTruthy();
  expect(screen.getByText("در انتظار تایید مربی")).toBeTruthy();
  expect(within(screen.getByLabelText("خلاصه برنامه")).getByText("هوش مصنوعی")).toBeTruthy();
  expect(screen.getByText("حرکت جدید")).toBeTruthy();
  expect(screen.queryByText("حرکت قدیمی")).toBeNull();
  expect(screen.getAllByTestId(/workout-plan-view-/)).toHaveLength(1);

  fireEvent.press(screen.getByRole("button", { name: "نسخهٔ اولیه" }));

  expect(screen.getByTestId("workout-plan-overview-archived-plan")).toBeTruthy();
  expect(screen.getByTestId("workout-plan-view-archived-plan")).toBeTruthy();
  expect(screen.getByText("غیرفعال")).toBeTruthy();
  expect(screen.getByText("در حال مشاهده نسخه قبلی")).toBeTruthy();
  expect(screen.getByText("حرکت قدیمی")).toBeTruthy();
  expect(screen.queryByText("حرکت جدید")).toBeNull();
  expect(screen.getAllByTestId(/workout-plan-view-/)).toHaveLength(1);
});

test("renders a complete pending-only plan when the active endpoint is empty", () => {
  const pending = makePlan("pending_review", [], "pending-only-plan");
  mockHistory = [makeHistoryVersion(pending.id)];
  mockPlansById = { [pending.id]: pending };

  renderWorkoutPlans();

  expect(screen.getByTestId("workout-plan-overview-pending-only-plan")).toBeTruthy();
  expect(screen.getByTestId("workout-plan-view-pending-only-plan")).toBeTruthy();
  expect(screen.getByText("برنامه تمرینی من")).toBeTruthy();
  expect(screen.getByText("در انتظار تایید مربی")).toBeTruthy();
  expect(screen.queryByText("هنوز برنامهٔ فعالی نداری")).toBeNull();
});

test("keeps the active plan visible while a coach proposal awaits member approval", () => {
  const active = makePlan("active", [], "active-plan");
  const pending = makePlan("pending_review", [], "pending-proposal");
  mockActivePlan = active;
  mockHistory = [
    makeHistoryVersion(active.id, "active"),
    makeHistoryVersion(pending.id, "pending_review"),
  ];
  mockPlansById = { [pending.id]: pending };
  mockMemberReview = {
    coach_display_name: "مربی",
    coach_note: "اصلاح برنامه",
    difference_summary: [],
    draft_revision: 1,
    id: "review-1",
    member_rejection_note: null,
    proposed_plan: pending,
    source_plan: active,
    source_plan_id: active.id,
    status: "awaiting_member_acceptance",
  };

  renderWorkoutPlans();

  expect(screen.getByTestId("workout-plan-overview-active-plan")).toBeTruthy();
  expect(screen.queryByTestId("workout-plan-overview-pending-proposal")).toBeNull();
  expect(screen.getByTestId("member-workout-review")).toBeTruthy();
});

test("accepts the visible coach proposal with its current revision", async () => {
  const active = makePlan("active", [], "active-plan");
  const pending = makePlan("pending_review", [], "pending-proposal");
  const review: MemberWorkoutReview = {
    coach_display_name: "مربی",
    coach_note: null,
    difference_summary: [],
    draft_revision: 7,
    id: "review-1",
    member_rejection_note: null,
    proposed_plan: pending,
    source_plan: active,
    source_plan_id: active.id,
    status: "awaiting_member_acceptance",
  };
  const accept = jest.fn<() => Promise<MemberWorkoutReview>>().mockResolvedValue({ ...review, status: "approved" });
  mockActivePlan = active;
  mockHistory = [makeHistoryVersion(active.id, "active"), makeHistoryVersion(pending.id)];
  mockPlansById = { [pending.id]: pending };
  mockMemberReview = review;
  mockCreateWorkoutReviewApi.mockReturnValue({
    accept,
    getCurrent: resolved(review),
    reject: jest.fn(),
  } as never);
  executeMutation = true;

  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "تأیید تغییرات مربی" }));

  await waitFor(() => expect(accept).toHaveBeenCalledWith("review-1", 7));
});

test("exposes the existing completion feedback form when the cycle is due", () => {
  const plan = makePlan("active", []);
  mockActivePlan = plan;
  mockCycle = {
    cycle_id: "cycle-1",
    current_week: 4,
    duration_weeks: 4,
    started_at: "2026-09-01T00:00:00Z",
    status: "active",
    workout_plan_id: plan.id,
  };
  mockCompletionFeedback = {
    cycle_id: "cycle-1",
    current_week: 4,
    duration_weeks: 4,
    feedback: null,
    feedback_id: null,
    is_due: true,
    status: "active",
    submitted_at: null,
  };

  renderWorkoutPlans();

  expect(screen.getByText("شدت کلی تمرین‌ها")).toBeTruthy();
  expect(screen.getByText("رضایت کلی")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ثبت بازخورد" })).toBeTruthy();
});

test("submits due feedback through the existing saveCompletionFeedback API", async () => {
  const plan = makePlan("active", []);
  mockActivePlan = plan;
  mockCycle = {
    cycle_id: "cycle-1",
    current_week: 4,
    duration_weeks: 4,
    started_at: "2026-09-01T00:00:00Z",
    status: "active",
    workout_plan_id: plan.id,
  };
  mockCompletionFeedback = {
    cycle_id: "cycle-1",
    current_week: 4,
    duration_weeks: 4,
    feedback: null,
    feedback_id: null,
    is_due: true,
    status: "active",
    submitted_at: null,
  };
  mockRequest.mockResolvedValue(mockCompletionFeedback);
  executeMutation = true;

  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "ثبت بازخورد" }));

  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith({
    body: {
      energy_progress: "unchanged",
      endurance_progress: "unchanged",
      muscle_progress: "unchanged",
      note_optional: null,
      overall_difficulty: "appropriate",
      overall_recovery: "good",
      overall_satisfaction: "neutral",
      pain_or_limitation_feedback: null,
      performance_changes: null,
      strength_progress: "unchanged",
    },
    method: "PUT",
    path: "/api/v1/workout-cycles/current/completion-feedback",
  }));
});

test("renders the displayed plan's internal engine pre-plan source", () => {
  const plan = makePlan("active", [], "active-plan");
  plan.generation_source = "internal_engine";
  mockActivePlan = plan;
  mockPlanById = plan;

  renderWorkoutPlans();

  const context = screen.getByLabelText("خلاصه برنامه");
  expect(within(context).getByText("پیش‌برنامه")).toBeTruthy();
  expect(within(context).getByText("موتور داخلی")).toBeTruthy();
});

test("renders the displayed plan's artificial intelligence pre-plan source", () => {
  const plan = makePlan("active", [], "active-plan");
  plan.generation_source = "ai";
  mockActivePlan = plan;
  mockPlanById = plan;

  renderWorkoutPlans();

  const context = screen.getByLabelText("خلاصه برنامه");
  expect(within(context).getByText("پیش‌برنامه")).toBeTruthy();
  expect(within(context).getByText("هوش مصنوعی")).toBeTruthy();
});

test("uses displayed plan provenance instead of the current profile generation preference", () => {
  mockProfileGenerationMethod = "ai";
  const plan = makePlan("active", [], "active-plan");
  plan.generation_source = "internal_engine";
  mockActivePlan = plan;
  mockPlanById = plan;

  renderWorkoutPlans();

  const context = screen.getByLabelText("خلاصه برنامه");
  expect(within(context).getByText("موتور داخلی")).toBeTruthy();
  expect(within(context).queryByText("هوش مصنوعی")).toBeNull();
});

test("keeps generation choices as native touch actions", () => {
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("radio", { name: "هوش مصنوعی" }));

  expect(screen.getByRole("radio", { name: "هوش مصنوعی" }).props.accessibilityState).toMatchObject({
    selected: true,
  });
});

test("keeps the update action enabled when a pending review version exists", () => {
  const exercise = makeExercise("exercise-1", "شنا", "Push-up");
  mockActivePlan = makePlan("active", [makePlanExercise("plan-exercise-1", exercise, [])]);
  mockHistory = [makeHistoryVersion("pending-plan")];
  mockPlanById = makePlan("pending_review", [makePlanExercise("plan-exercise-1", exercise, [])]);

  renderWorkoutPlans();

  const controls = screen.getByTestId("workout-plan-controls");
  const updateButton = screen.getByRole("button", { name: "به‌روزرسانی برنامه" });
  expect(within(controls).getByTestId("segmented-control")).toBeTruthy();
  expect(within(controls).getByRole("button", { name: "به‌روزرسانی برنامه" })).toBe(updateButton);
  expect(updateButton.props.accessibilityState).toMatchObject({ disabled: false });

  fireEvent.press(updateButton);

  expect(mockMutate).toHaveBeenCalledTimes(1);
});

test("shows the generated pending replacement immediately instead of the old active plan", async () => {
  const oldExercise = makeExercise("old-exercise", "حرکت قبلی", "Old movement");
  const newExercise = makeExercise("new-exercise", "حرکت جدید", "New movement");
  const oldPlan = makePlan("active", [makePlanExercise("old-row", oldExercise, [])], "active-plan");
  const newPlan = makePlan("pending_review", [makePlanExercise("new-row", newExercise, [])], "pending-plan");
  mockActivePlan = oldPlan;
  mockHistory = [makeHistoryVersion(oldPlan.id, "active")];
  mockPlansById = { [newPlan.id]: newPlan };
  const generate = jest.fn().mockImplementation(async () => {
    mockActivePlan = null;
    mockHistory = [makeHistoryVersion(newPlan.id), makeHistoryVersion(oldPlan.id, "superseded")];
    return { plan: newPlan, reused: false, notice_code: "agent_network_unavailable" };
  });
  mockCreateWorkoutPlanApi.mockReturnValue({
    deletePlan: mockDeletePlan,
    downloadPdf: mockDownloadPdf,
    generate,
    get: jest.fn(),
    getActive: resolved(null),
    getHistory: resolved(mockHistory),
  } as never);
  let connectivityPoll: (() => void) | undefined;
  const originalSetInterval = global.setInterval.bind(global);
  jest.spyOn(global, "setInterval").mockImplementation(((callback: (...args: unknown[]) => void, delay?: number) => {
    if (delay === 30_000) {
      connectivityPoll = callback;
      return 1 as never;
    }
    return originalSetInterval(callback, delay);
  }) as typeof setInterval);
  mockRequest
    .mockRejectedValueOnce(new Error("temporary transport error"))
    .mockResolvedValueOnce({ network_unavailable: false, error_code: null });
  executeMutation = true;

  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));

  expect(mockMutate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByTestId("workout-plan-overview-pending-plan")).toBeTruthy());
  expect(await screen.findByText("اینترنت بین‌الملل در دسترس نیست")).toBeTruthy();
  await waitFor(() => expect(connectivityPoll).toBeDefined());
  await act(async () => { connectivityPoll?.(); await Promise.resolve(); });
  expect(screen.getByText("اینترنت بین‌الملل در دسترس نیست")).toBeTruthy();
  await act(async () => { connectivityPoll?.(); await Promise.resolve(); });
  await waitFor(() => expect(screen.queryByText("اینترنت بین‌الملل در دسترس نیست")).toBeNull());
  expect(mockRequest).toHaveBeenCalledWith({ method: "GET", path: "/api/v1/ai/connectivity" });
  expect(screen.queryByText("حرکت قبلی")).toBeNull();
  expect(screen.getByText("حرکت جدید")).toBeTruthy();
  expect(screen.getAllByTestId(/workout-plan-view-/)).toHaveLength(1);
  expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ["program-timeline"] });
});

test("opens the replacement inline and submits only the selected exercise", async () => {
  const original = makeExercise("exercise-1", "شنا", "Push-up");
  const alternative = makeExercise("alternative-1", "پرس سینه دمبل", "Dumbbell Bench Press");
  const item = makePlanExercise("plan-exercise-1", original, [makeAlternative(alternative)]);
  const otherAlternative = makeExercise("alternative-2", "پرس پا", "Leg press");
  const otherItem = makePlanExercise("plan-exercise-2", makeExercise("exercise-2", "اسکوات", "Squat"), [makeAlternative(otherAlternative)]);
  const plan = makePlan("active", [item, otherItem]);
  mockActivePlan = plan;
  mockPlanById = plan;
  mockCycle = {
    cycle_id: "cycle-1",
    current_week: 1,
    duration_weeks: 4,
    started_at: "2026-09-01T00:00:00Z",
    status: "active",
    workout_plan_id: plan.id,
  };

  renderWorkoutPlans();

  const row = within(screen.getByTestId(`workout-exercise-${item.id}`));
  fireEvent.press(row.getByRole("link", { name: "مشاهده جزئیات حرکت" }), { stopPropagation: jest.fn() });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/member/exercises/[slug]", params: { slug: original.slug } });
  const replacementAction = row.getByRole("button", { name: "حرکت جایگزین" });

  expect(screen.queryByText("حرکتی که می‌خواهی عوض کنی")).toBeNull();
  fireEvent.press(replacementAction);
  const flow = row.getByTestId(`workout-replacement-${item.id}`);
  expect(screen.queryByTestId(`workout-replacement-${otherItem.id}`)).toBeNull();
  expect(within(flow).getByText("دلیل تعویض")).toBeTruthy();
  expect(within(flow).queryByRole("button", { name: alternative.name_fa })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "تجهیزاتش را ندارم" }));
  expect(within(flow).queryByRole("button", { name: otherAlternative.name_fa })).toBeNull();
  expect(within(flow).getByText("برای تمرکز سینه")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: alternative.name_fa }));
  fireEvent.press(screen.getByRole("button", { name: "فقط همین بار" }));

  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith({
    method: "POST",
    path: "/api/v1/workout-cycles/current/replacements",
    body: {
      reason: "equipment_unavailable",
      replacement_exercise_id: alternative.id,
      scope: "this_time",
      workout_plan_exercise_id: item.id,
    },
  }));
  expect(await screen.findByText(`جایگزین انتخاب‌شده: ${alternative.name_fa}`)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "فقط همین بار" })).toBeNull();
});

function openReplacementScope() {
  const alternative = makeExercise("alternative-1", "پرس سینه دمبل", "Dumbbell Bench Press");
  const item = makePlanExercise("plan-exercise-1", makeExercise("exercise-1", "شنا", "Push-up"), [makeAlternative(alternative)]);
  mockActivePlan = makePlan("active", [item]);
  mockPlanById = mockActivePlan;
  mockCycle = makeCurrentCycle();
  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "حرکت جایگزین" }));
  fireEvent.press(screen.getByRole("button", { name: "تجهیزاتش را ندارم" }));
  fireEvent.press(screen.getByRole("button", { name: alternative.name_fa }));
  return item;
}

test("blocks duplicate replacement submissions while loading and after success", async () => {
  let finish!: (value: unknown) => void;
  mockRequest.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const item = openReplacementScope();
  const scope = screen.getByRole("button", { name: "فقط همین بار" });
  const otherScope = screen.getByRole("button", { name: "از این به بعد" });
  act(() => {
    fireEvent.press(scope);
    fireEvent.press(otherScope);
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  const dayToggle = screen.getByRole("button", { name: /روز ۱:/ });
  fireEvent.press(dayToggle);
  fireEvent.press(dayToggle);
  expect(screen.getByText("در حال ثبت جایگزین…")).toBeTruthy();
  expect(screen.getByRole("button", { name: "از این به بعد" })).toBeDisabled();
  await act(async () => { finish({}); });
  fireEvent.press(screen.getByRole("button", { name: "حرکت جایگزین" }));
  expect(within(screen.getByTestId(`workout-replacement-${item.id}`)).getByText(/جایگزین انتخاب‌شده/)).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test("keeps replacement choices after an error and retries the selected scope", async () => {
  mockRequest.mockRejectedValueOnce(new Error("request failed")).mockResolvedValueOnce({});
  openReplacementScope();
  fireEvent.press(screen.getByRole("button", { name: "از این به بعد" }));
  await waitFor(() => expect(screen.queryByText("در حال ثبت جایگزین…")).toBeNull());
  expect(screen.queryByText(/جایگزین انتخاب‌شده/)).toBeNull();
  expect(within(screen.getByTestId("workout-replacement-plan-exercise-1")).getByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy();
  expect(screen.getByText("برای «پرس سینه دمبل» این تعویض تا چه زمانی باشد؟")).toBeTruthy();
  expect(screen.getByRole("button", { name: "از این به بعد" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: "از این به بعد" }));
  expect(await screen.findByText("جایگزین انتخاب‌شده: پرس سینه دمبل")).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(2);
  expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ body: expect.objectContaining({ scope: "persistent" }) }));
});

test("blocks replacement offline and allows submission after reconnecting", async () => {
  openReplacementScope();
  setConnectivity("offline");
  expect(screen.getByText("برای ثبت جایگزین به اینترنت وصل شو.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "فقط همین بار" })).toBeDisabled();
  fireEvent.press(screen.getByRole("button", { name: "فقط همین بار" }));
  expect(mockRequest).not.toHaveBeenCalled();
  setConnectivity("online");
  fireEvent.press(screen.getByRole("button", { name: "فقط همین بار" }));
  expect(await screen.findByText("جایگزین انتخاب‌شده: پرس سینه دمبل")).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test("keeps replacement choices outside the day toggle and stops press propagation", async () => {
  openReplacementScope();
  const stopPropagation = jest.fn();
  fireEvent.press(screen.getByRole("button", { name: "فقط همین بار" }), { stopPropagation });
  await screen.findByText("جایگزین انتخاب‌شده: پرس سینه دمبل");
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("workout-day-active-plan-day-1").props.accessibilityState.expanded).toBe(true);
  const dayToggle = screen.getByRole("button", { name: /روز ۱:/ });
  expect(within(dayToggle).queryByTestId("workout-replacement-plan-exercise-1")).toBeNull();
});

test("shows pending-plan alternatives read-only without exposing replacement submission", () => {
  const original = makeExercise("exercise-1", "شنا", "Push-up");
  const alternative = makeExercise("alternative-1", "پرس سینه دمبل", "Dumbbell Bench Press");
  const item = makePlanExercise("plan-exercise-1", original, [makeAlternative(alternative)]);
  const plan = makePlan("pending_review", [item]);
  mockPlanById = plan;
  mockHistory = [makeHistoryVersion(plan.id)];

  renderWorkoutPlans();

  const replacementAction = screen
    .getAllByRole("button", { name: "حرکت جایگزین" })
    .find((action) => action.props.accessibilityLabel === "حرکت جایگزین");
  expect(replacementAction).toBeDefined();
  if (replacementAction === undefined) return;
  fireEvent.press(replacementAction);

  expect(screen.getByTestId("workout-read-only-alternatives")).toBeTruthy();
  expect(screen.getByRole("link", { name: alternative.name_fa })).toBeTruthy();
  expect(screen.getByText("برای تمرکز سینه")).toBeTruthy();
  expect(screen.queryByText("دلیل تعویض")).toBeNull();
  expect(screen.queryByRole("button", { name: "فقط همین بار" })).toBeNull();
  expect(mockMutate).not.toHaveBeenCalled();
});

test("keeps historical-plan alternatives read-only", () => {
  const alternative = makeExercise("alternative-1", "پرس سینه دمبل", "Dumbbell Bench Press");
  const plan = makePlan("superseded", [makePlanExercise("old-item", makeExercise("exercise-1", "شنا", "Push-up"), [makeAlternative(alternative)])]);
  mockPlanById = plan;
  mockHistory = [makeHistoryVersion(plan.id, "superseded")];
  mockUseLocalSearchParams.mockReturnValue({ planId: plan.id } as never);
  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "حرکت جایگزین" }));
  expect(screen.getByRole("link", { name: alternative.name_fa })).toBeTruthy();
  expect(screen.queryByText("دلیل تعویض")).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test("does not invent a replacement action for an exercise without alternatives", () => {
  const original = makeExercise("exercise-1", "شنا", "Push-up");
  const item = makePlanExercise("plan-exercise-1", original, []);
  const plan = makePlan("pending_review", [item]);
  mockPlanById = plan;
  mockHistory = [makeHistoryVersion(plan.id)];

  renderWorkoutPlans();

  expect(screen.queryByRole("button", { name: "حرکت جایگزین" })).toBeNull();
});

test("exposes deletion for superseded history versions", () => {
  const exercise = makeExercise("exercise-1", "شنا", "Push-up");
  mockActivePlan = makePlan("active", [makePlanExercise("active-exercise", exercise, [])]);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];

  renderWorkoutPlans();

  expect(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeTruthy();
});

test("does not expose deletion for active or pending history versions", () => {
  mockActivePlan = makePlan("active", []);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("pending-plan")];
  mockPlanById = makePlan("pending_review", []);

  renderWorkoutPlans();

  expect(screen.queryByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeNull();
});

test("canceling old-plan deletion confirmation does nothing", () => {
  mockActivePlan = makePlan("active", []);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));

  expect(alert).toHaveBeenCalledWith(
    "حذف نسخه قدیمی",
    "می‌خوای این نسخه رو از تاریخچه برنامه‌های تمرینی‌ات حذف کنی؟",
    expect.any(Array),
  );
  expect(mockMutate).not.toHaveBeenCalledWith("superseded-plan");
});

test("confirming old-plan deletion performs the mutation", () => {
  mockActivePlan = makePlan("active", []);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];
  let actions: readonly { onPress?: () => void }[] = [];
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    actions = buttons ?? [];
  });
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));
  actions[1]?.onPress?.();

  expect(mockMutate).toHaveBeenCalledWith("superseded-plan");
});

test("successful old-plan deletion refreshes history and removes the old version", async () => {
  const exercise = makeExercise("exercise-1", "شنا", "Push-up");
  mockActivePlan = makePlan("active", [makePlanExercise("active-exercise", exercise, [])]);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    buttons?.[1]?.onPress?.();
  });
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));

  await waitFor(() => expect(mockDeletePlan).toHaveBeenCalledWith("superseded-plan"));
  expect(mockRemoveQueries).toHaveBeenCalledWith({ exact: true, queryKey: ["workouts", "plan", "superseded-plan"] });
  expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ["workouts", "plans"] });
  expect(screen.queryByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeNull();
});

test("deleting the selected historical version returns to the active plan", async () => {
  const exercise = makeExercise("exercise-1", "شنا", "Push-up");
  const oldExercise = makeExercise("old-exercise-1", "حرکت قدیمی", "Old exercise");
  mockActivePlan = makePlan("active", [makePlanExercise("active-exercise", exercise, [])]);
  mockPlanById = makePlan("superseded", [makePlanExercise("old-exercise", oldExercise, [])], "superseded-plan");
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    buttons?.[1]?.onPress?.();
  });
  renderWorkoutPlans();

  fireEvent.press(screen.getAllByRole("button", { name: /نسخهٔ اولیه|نسخهٔ تأییدشده/ })[0]);
  fireEvent.press(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));

  await waitFor(() => expect(mockDeletePlan).toHaveBeenCalledWith("superseded-plan"));
  await waitFor(() => expect(screen.queryByText("در حال مشاهده نسخه قبلی")).toBeNull());
  expect(screen.getByText("شنا")).toBeTruthy();
  expect(screen.queryByText("حرکت قدیمی")).toBeNull();
});

test("failed old-plan deletion keeps the version and shows a retry notice", async () => {
  mockActivePlan = makePlan("active", []);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("failed-plan", "failed")];
  mockDeletePlan.mockRejectedValue(new Error("delete failed"));
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
    buttons?.[1]?.onPress?.();
  });
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" }));

  await waitFor(() => expect(screen.getByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy());
  expect(screen.getByRole("button", { name: "حذف نسخه قدیمی برنامه" })).toBeTruthy();
});

function makeExercise(id: string, nameFa: string, nameEn: string): WorkoutPlanExercise["exercise"] {
  return {
    body_region: "upper_body",
    content_type: "exercise",
    difficulty: "beginner",
    equipment: ["bodyweight"],
    id,
    labels: [],
    media_path: `/media/${id}.gif`,
    media_type: "gif",
    muscle_focus: null,
    name_en: nameEn,
    name_fa: nameFa,
    primary_muscle: "chest",
    secondary_muscles: [],
    slug: id,
  };
}

function makeAlternative(exercise: WorkoutPlanExercise["exercise"]): WorkoutPlanExercise["alternatives"][number] {
  return {
    exercise,
    reason_en: "For chest focus",
    reason_fa: "برای تمرکز سینه",
  };
}

function makePlanExercise(
  id: string,
  exercise: WorkoutPlanExercise["exercise"],
  alternatives: WorkoutPlanExercise["alternatives"],
): WorkoutPlanExercise {
  return {
    alternatives,
    duration_max_seconds: null,
    duration_min_seconds: null,
    estimated_minutes: 8,
    exercise,
    id,
    load_guidance: "وزن بدن",
    notes_en: null,
    notes_fa: null,
    order_index: 1,
    prescription_mode: "reps",
    progression_rule: "legacy",
    reps_max: 12,
    reps_min: 8,
    rest_seconds: 60,
    rir: 2,
    section: "main",
    sets: 3,
    superset_group: null,
    warmup_sets: 0,
  };
}

function makePlan(
  status: "active" | "pending_review" | "superseded" | "failed",
  exercises: WorkoutPlanExercise[],
  id = status === "active" ? "active-plan" : status === "pending_review" ? "pending-plan" : `${status}-plan`,
  dayCount = 1,
): WorkoutPlan {
  const active = status === "active";
  const pending = status === "pending_review";
  return {
    activated_at: active ? "2026-09-01T00:00:00Z" : null,
    coach_review: {
      approved_at: active ? "2026-09-01T00:00:00Z" : null,
      coach_display_name: active ? "مربی" : null,
      coach_note: null,
      state: active ? "coach_approved" : pending ? "pending_coach_review" : "initial_generated",
    },
    created_at: "2026-09-01T00:00:00Z",
    days: Array.from({ length: dayCount }, (_, dayIndex) => ({
      ai_coach_explanation_fa: null,
      day_number: dayIndex + 1,
      estimated_duration_minutes: 45,
      exercises,
      focus: "upper_body",
      id: `${id}-day-${dayIndex + 1}`,
      main_exercise_count: exercises.length,
      supplemental_exercise_count: 0,
      title_en: dayIndex === 0 ? "Upper body" : `Workout day ${dayIndex + 1}`,
      title_fa: dayIndex === 0 ? "بالاتنه" : `روز تمرین ${dayIndex + 1}`,
      total_exercise_count: exercises.length,
    })),
    engine_version: "test",
    generation_source: "internal_engine",
    id,
    is_stale: false,
    plan_duration_weeks: 4,
    primary_goal: "general_fitness",
    ruleset_version: "test",
    safety_status: "clear",
    seed: 1,
    status,
    training_status: "novice",
  };
}

function makeHistoryVersion(
  id: string,
  status: "active" | "pending_review" | "superseded" | "failed" = "pending_review",
): WorkoutPlanVersionSummary {
  const active = status === "active";
  return {
    activated_at: active ? "2026-09-01T00:00:00Z" : null,
    coach_review: {
      approved_at: active ? "2026-09-01T00:00:00Z" : null,
      coach_display_name: active ? "مربی" : null,
      coach_note: null,
      state: active ? "coach_approved" : status === "pending_review" ? "pending_coach_review" : "initial_generated",
    },
    created_at: "2026-09-01T00:00:00Z",
    id,
    is_active: active,
    status,
  };
}

test("shows one execution guide and preserves specific notes in compact exercise rows", () => {
  const item = { ...makePlanExercise("guide-item", makeExercise("guide-squat", "اسکوات", "Squat"), []), notes_fa: "مکث در پایین حرکت", warmup_sets: 2, progression_rule: "double_progression_v1", load_guidance: "Select a load that preserves the target RIR." };
  mockActivePlan = makePlan("active", [item, { ...item, id: "guide-item-2", notes_fa: null }]);
  const rendered = renderWorkoutPlans();
  const tree = JSON.stringify(rendered.toJSON());
  expect(tree.indexOf("راهنمای اجرای برنامه")).toBeLessThan(tree.indexOf("workout-plan-view-active-plan"));
  expect(tree.indexOf("راهنمای اجرای برنامه")).toBeLessThan(tree.indexOf("تأییدشده توسط"));
  expect(screen.getAllByText("راهنمای اجرای برنامه")).toHaveLength(1);
  fireEvent.press(screen.getByRole("button", { name: "راهنمای اجرای برنامه" }));
  expect(screen.getAllByText(/RIR 1/)).toHaveLength(1);
  const note = screen.getByText("مکث در پایین حرکت");
  expect(note).toBeTruthy();
  expect(within(note.parent!).queryByText(/RIR 1|دو جلسه|ست گرم‌کردن/)).toBeNull();
  expect(screen.getAllByText("RIR")).toHaveLength(2);
  expect(screen.queryByText(/هر ست را وقتی تمام کن/)).toBeNull();
});
test("does not show execution guidance without a plan", () => {
  mockActivePlan = null;
  renderWorkoutPlans();
  expect(screen.queryByText("راهنمای اجرای برنامه")).toBeNull();
});


test.each(["fa", "en"] as const)("toggles the initially collapsed execution guide with unchanged %s content", language => {
  mockLanguageForDirection.mockReturnValue(language);
  mockActivePlan = makePlan("active", [makePlanExercise("guide-item", makeExercise("guide-squat", "اسکوات", "Squat"), [])]);
  const rendered = renderWorkoutPlans();
  const title = language === "en" ? "Program execution guide" : "راهنمای اجرای برنامه";
  const guide = screen.getByTestId("workout-execution-guide");
  const header = screen.getByRole("button", { name: title });
  const lines = workoutExecutionGuidance(mockActivePlan.days.flatMap(day => day.exercises), language);
  expect(screen.getAllByTestId("workout-execution-guide")).toHaveLength(1);
  expect(screen.getByText(title)).toBeTruthy();
  expect(header.props.accessibilityState).toEqual({ expanded: false });
  for (const line of lines) expect(within(guide).queryByText(line)).toBeNull();

  fireEvent.press(header);
  expect(header.props.accessibilityState).toEqual({ expanded: true });
  for (const line of lines) expect(within(guide).getByText(line)).toBeTruthy();

  fireEvent.press(header);
  expect(header.props.accessibilityState).toEqual({ expanded: false });
  for (const line of lines) expect(within(guide).queryByText(line)).toBeNull();

  fireEvent.press(header);
  rendered.unmount();
  renderWorkoutPlans();
  expect(screen.getByRole("button", { name: title }).props.accessibilityState).toEqual({ expanded: false });
  for (const line of lines) expect(screen.queryByText(line)).toBeNull();
});


test("places conversation, coach video review row, and history in exact order with history last", () => {
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement) => entitlement === "training.plan.generate" || entitlement === "training.coach_review",
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  });
  mockActivePlan = makePlan("active", []);
  mockHistory = [makeHistoryVersion("active-plan", "active"), makeHistoryVersion("superseded-plan", "superseded")];
  const { toJSON } = renderWorkoutPlans();
  const serialized = JSON.stringify(toJSON());
  const conversationIdx = serialized.indexOf("workout-conversation");
  const videoIdx = serialized.indexOf("workout-video-review-section");
  const historyIdx = serialized.indexOf("workout-history");
  expect(conversationIdx).toBeGreaterThan(-1);
  expect(videoIdx).toBeGreaterThan(conversationIdx);
  expect(historyIdx).toBeGreaterThan(videoIdx);
  expect(screen.getByTestId("workout-conversation").props.accessibilityLabel).toBe(mockActivePlan.id);
});


test("allows admin generation even when the coach review quota is exhausted", () => {
  mockActivePlan = makePlan("active", []);
  mockUseMobileAuth.mockReturnValue({ user: { id: "admin", is_admin: true }, request: mockRequest, download: mockDownload, status: "signed_in" } as never);
  mockUseMobileEntitlements.mockReturnValue({
    hasEntitlement: () => true, loading: false, snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
    quotaFor: () => ({ remaining: 0, reset_at: "2026-10-15T10:00:00Z" }),
    refresh: jest.fn(), retry: jest.fn(), error: null,
  } as never);
  renderWorkoutPlans();
  expect(screen.queryByText("سهم بازبینی مربی فعلاً تمام شده")).toBeNull();
  expect(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }).props.accessibilityState.disabled).toBe(false);
});

test("opens the training sheet from a locked workout day and keeps the current screen", async () => {
  mockRequest.mockImplementation(async () => [] as never);
  const preview = makePlan("active", [], "preview", 2);
  mockActivePlan = {
    ...preview,
    is_preview: true,
    days: preview.days.map((day) => day.day_number === 2 ? { ...day, is_locked: true } : day),
  };
  renderWorkoutPlans();

  fireEvent.press(screen.getByRole("button", { name: "روز ۲، قفل" }));
  expect(await screen.findByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "تمرین", selected: true })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "بستن" }));
  expect(screen.queryByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeNull();
  expect(mockPush).not.toHaveBeenCalled();
});

test("fills the workout progress ring smoothly to 100% after response before showing plan or error", async () => {
  jest.useFakeTimers();
  try {
    let resolveGeneration!: (value: unknown) => void;
    let rejectGeneration!: (error: unknown) => void;
    const generate = jest.fn()
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveGeneration = resolve;
      }))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectGeneration = reject;
      }));
    const generatedPlan = makePlan("active", [], "generated-workout-1");
    mockCreateWorkoutPlanApi.mockReturnValue({
      deletePlan: mockDeletePlan,
      downloadPdf: mockDownloadPdf,
      generate,
      get: jest.fn(),
      getActive: resolved(null),
      getHistory: resolved([]),
    } as never);
    executeMutation = true;

    renderWorkoutPlans(1);
    const buildButton = screen.getByRole("button", { name: "ساخت برنامه تمرینی" });
    act(() => {
      fireEvent.press(buildButton);
      fireEvent.press(buildButton);
    });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("workout-generation-card")).toBeTruthy();
    expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۰٪");
    expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
      WORKOUT_GENERATION_STAGE_COPY[0]!.fa,
    );

    for (let step = 0; step < 20; step += 1) {
      act(() => {
        jest.advanceTimersByTime(144);
      });
    }
    expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۲۰٪");
    expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
      WORKOUT_GENERATION_STAGE_COPY[1]!.fa,
    );

    await act(async () => {
      resolveGeneration({ plan: generatedPlan, reused: false });
      await Promise.resolve();
    });

    expect(screen.queryByTestId("workout-plan-overview-generated-workout-1")).toBeNull();
    for (let step = 0; step < 80; step += 1) {
      act(() => {
        jest.advanceTimersByTime(18);
      });
    }

    expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۱۰۰٪");
    expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
      WORKOUT_GENERATION_COMPLETE_COPY.fa,
    );
    expect(screen.queryByTestId("workout-plan-overview-generated-workout-1")).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(700);
      await Promise.resolve();
    });

    expect(screen.getByTestId("workout-plan-overview-generated-workout-1")).toBeTruthy();
    expect(screen.queryByTestId("workout-generation-card")).toBeNull();

    fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
    expect(screen.getByTestId("workout-generation-card")).toBeTruthy();
    expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۰٪");

    for (let step = 0; step < 10; step += 1) {
      act(() => {
        jest.advanceTimersByTime(144);
      });
    }

    await act(async () => {
      rejectGeneration(new Error("network failed"));
      await Promise.resolve();
    });

    expect(screen.queryByText("ارتباط با سرویس برقرار نشد. دوباره تلاش کنید.")).toBeNull();
    for (let step = 0; step < 90; step += 1) {
      act(() => {
        jest.advanceTimersByTime(18);
      });
    }

    expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۱۰۰٪");
    expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
      GENERATION_FAILURE_STAGE_COPY.fa,
    );
    expect(screen.queryByText(WORKOUT_GENERATION_COMPLETE_COPY.fa)).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(400);
      await Promise.resolve();
    });

    expect(screen.queryByTestId("workout-generation-card")).toBeNull();
    expect(screen.getByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test("maps workout generation equipment, safety, 409 inputs changed/in_progress, 429 cooldown/quota, unrelated 403, and timeout on Android", async () => {
  const push = jest.fn();
  mockUseRouter.mockReturnValue({ push, replace: jest.fn() } as never);
  const active = makePlan("active", [makePlanExercise("row-1", makeExercise("ex-1", "اسکوات", "Squat"), [])], "active-1");
  mockActivePlan = active;
  mockHistory = [makeHistoryVersion(active.id, "active")];

  const generate = jest.fn<() => Promise<unknown>>()
    .mockRejectedValueOnce(new ApiError(422, "equipment", null, "NO_AVAILABLE_EQUIPMENT_MATCH", { requestId: "mob-eq-1" }))
    .mockRejectedValueOnce(new ApiError(422, "safety", null, "PROGRAM_REJECTED_SAFETY_STATUS", { requestId: "mob-saf-1" }))
    .mockRejectedValueOnce(new ApiError(409, "changed", null, "WORKOUT_GENERATION_INPUTS_CHANGED", { requestId: "mob-409-1" }))
    .mockResolvedValueOnce({ plan: active, reused: false })
    .mockRejectedValueOnce(new ApiError(409, "busy", null, "WORKOUT_GENERATION_IN_PROGRESS", { requestId: "mob-409-2" }))
    .mockRejectedValueOnce(new ApiError(429, "cooldown", null, "WORKOUT_GENERATION_COOLDOWN", { meta: { retry_after_seconds: 120 } }))
    .mockRejectedValueOnce(new ApiError(403, "origin", null, "TRUSTED_ORIGIN_REQUIRED"))
    .mockRejectedValueOnce(new TransportError("timeout", "mob-timeout-1"));

  mockCreateWorkoutPlanApi.mockReturnValue({
    deletePlan: mockDeletePlan,
    downloadPdf: mockDownloadPdf,
    generate,
    get: jest.fn(),
    getActive: resolved(active),
    getHistory: resolved(mockHistory),
  } as never);
  executeMutation = true;

  renderWorkoutPlans();

  // 1) Equipment -> routes to /member/profile?section=training
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("با تجهیزاتی که ثبت کردی، حرکت ایمنِ کافی پیدا نکردم.")).toBeTruthy();
  expect(screen.getByTestId("workout-generation-tracking-id")).toHaveTextContent(/mob-eq-1/);
  expect(screen.getByText("اسکوات")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "بررسی تجهیزات" }));
  expect(push).toHaveBeenCalledWith({ pathname: "/member/profile", params: { section: "training" } });

  // 2) Safety -> no retry button
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("با شرایطی که ثبت کردی، ساخت خودکار برنامهٔ تمرینی ایمن نیست.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).toBeNull();

  // 3) 409 inputs changed -> rebuild reloads profile and sends fresh POST
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "ساخت با اطلاعات جدید" }));
  await waitFor(() => expect(generate).toHaveBeenCalledTimes(4));

  // 4) 409 WORKOUT_GENERATION_IN_PROGRESS -> no retry button
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("برنامه‌ات هنوز داره ساخته می‌شه")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).toBeNull();

  // 5) 429 Cooldown -> displays wait seconds & disables rebuild while cooldown shown
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("به‌تازگی یه برنامه ساختی. کمی صبر کن و دوباره امتحان کن.")).toBeTruthy();
  expect(await screen.findByText(/حدود ۲ دقیقه دیگه می‌تونی دوباره بسازی/)).toBeTruthy();

  // Unrelated 403 & timeout checks on a fresh mount
  screen.unmount();
  renderWorkoutPlans();
  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).toBeNull();

  fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));
  expect(await screen.findByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeTruthy();
  expect(screen.getByTestId("workout-generation-tracking-id")).toHaveTextContent(/mob-timeout-1/);
  expect(generate).toHaveBeenCalledTimes(8);
});
