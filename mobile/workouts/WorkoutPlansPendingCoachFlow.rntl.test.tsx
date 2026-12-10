import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";

jest.mock("@tanstack/react-query", () => ({
  useMutation: jest.fn(),
  useQuery: jest.fn(),
  useQueryClient: jest.fn(),
}));
jest.mock("expo-router", () => ({
  useIsFocused: jest.fn(() => true),
  useLocalSearchParams: jest.fn(() => ({})),
  useRouter: jest.fn(() => ({ push: jest.fn() })),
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
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../entitlements/EntitlementProvider", () => ({ useMobileEntitlements: jest.fn() }));
jest.mock("../ui/rtl", () => ({
  getRowDirectionStyle: (direction = "rtl") => ({ direction, flexDirection: "row" }),
  getTextDirectionStyle: (direction = "rtl", textAlign = direction === "rtl" ? "auto" : "left") => ({
    direction,
    textAlign,
    writingDirection: direction,
  }),
  languageForDirection: jest.fn(() => "fa"),
}));
jest.mock("../platform/connectivity", () => ({
  connectivityMonitor: {
    getSnapshot: () => ({ status: "online" }),
    subscribe: jest.fn(() => () => undefined),
  },
}));
jest.mock("../profile/profileApi", () => ({ createProfileApi: jest.fn() }));
jest.mock("../programTimeline/programTimelineApi", () => ({ createProgramTimelineApi: jest.fn() }));
jest.mock("./workoutApi", () => ({ createWorkoutPlanApi: jest.fn() }));
jest.mock("./workoutReviewApi", () => ({ createWorkoutReviewApi: jest.fn() }));
jest.mock("./workoutPdfStore", () => ({
  ExpoWorkoutPlanPdfStore: jest.fn().mockImplementation(() => ({
    get: jest.fn(async () => null),
    save: jest.fn(async () => null),
  })),
}));

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { createProfileApi } from "../profile/profileApi";
import { createProgramTimelineApi } from "../programTimeline/programTimelineApi";
import { createWorkoutPlanApi, type WorkoutPlan, type WorkoutPlanVersionSummary } from "./workoutApi";
import { createWorkoutReviewApi } from "./workoutReviewApi";
import { WorkoutPlansScreen } from "./WorkoutPlansScreen";

const mockUseMutation = jest.mocked(useMutation);
const mockUseQuery = jest.mocked(useQuery);
const mockUseQueryClient = jest.mocked(useQueryClient);
const mockUseIsFocused = jest.mocked(useIsFocused);
const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockUseMobileEntitlements = jest.mocked(useMobileEntitlements);
const mockCreateProfileApi = jest.mocked(createProfileApi);
const mockCreateProgramTimelineApi = jest.mocked(createProgramTimelineApi);
const mockCreateWorkoutPlanApi = jest.mocked(createWorkoutPlanApi);
const mockCreateWorkoutReviewApi = jest.mocked(createWorkoutReviewApi);

const mockRequest = jest.fn<(input: { method?: string; path: string; body?: unknown }) => Promise<unknown>>();
let mockActivePlan: WorkoutPlan | null = null;
let mockHistory: WorkoutPlanVersionSummary[] = [];
let mockHistoryError: Error | null = null;
let mockPlansById: Record<string, WorkoutPlan> = {};
let mockFocused = true;
const mockActiveRefetch = jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
const mockHistoryRefetch = jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
const mockPendingRefetch = jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined);

function queryResult<T>(data: T, extras: Record<string, unknown> = {}) {
  return {
    data,
    error: null,
    isError: false,
    isFetching: false,
    isPending: false,
    isStale: false,
    refetch: jest.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
    ...extras,
  } as never;
}

function makePlan(id: string, status: WorkoutPlan["status"], overrides: Partial<WorkoutPlan> = {}): WorkoutPlan {
  const pending = status === "pending_review";
  return {
    id,
    status,
    created_at: "2026-08-01T10:00:00Z",
    activated_at: status === "active" ? "2026-08-01T10:00:00Z" : null,
    plan_duration_weeks: 8,
    engine_version: "test",
    ruleset_version: "test",
    primary_goal: "general_fitness",
    safety_status: "clear",
    seed: 1,
    training_status: "novice",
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
        focus: "",
        main_exercise_count: 1,
        supplemental_exercise_count: 0,
        total_exercise_count: 1,
        exercises: [
          {
            id: `${id}-ex-1`,
            order_index: 1,
            section: "main",
            sets: 3,
            prescription_mode: "reps",
            reps_min: 8,
            reps_max: 12,
            rest_seconds: 90,
            rir: 2,
            estimated_minutes: 8,
            warmup_sets: 0,
            load_guidance: "",
            progression_rule: "",
            notes_en: null,
            notes_fa: null,
            alternatives: [],
            exercise: {
              id: `${id}-base`,
              slug: `${id}-ex`,
              name_en: "Squat",
              name_fa: status === "active" ? "حرکت فعال قبلی" : "حرکت جدید در انتظار",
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

function renderScreen() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <WorkoutPlansScreen generationStepDelayScale={0} />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActivePlan = null;
  mockHistory = [];
  mockHistoryError = null;
  mockPlansById = {};
  mockFocused = true;
  mockUseIsFocused.mockImplementation(() => mockFocused);
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn(),
    request: mockRequest,
    status: "signed_in",
    user: { email: "member@example.com", id: "member-1" },
  } as never);
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement: string) => entitlement === "training.plan.generate" || entitlement === "training.coach_review",
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  });
  mockUseQueryClient.mockReturnValue({
    invalidateQueries: jest.fn(async () => undefined),
    removeQueries: jest.fn(),
    setQueryData: jest.fn(),
  } as never);
  mockCreateProfileApi.mockReturnValue({
    getProfile: jest.fn(async () => ({ workout_generation_method: "fitician_coach" })),
    updateProfile: jest.fn(),
  } as never);
  mockCreateProgramTimelineApi.mockReturnValue({
    getToday: jest.fn(async () => null),
  } as never);
  mockCreateWorkoutReviewApi.mockReturnValue({
    accept: jest.fn(),
    getCurrent: jest.fn(async () => null),
    reject: jest.fn(),
  } as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[0] === "profile") return queryResult({ workout_generation_method: "fitician_coach" });
    if (key[1] === "plans") {
      return mockHistoryError
        ? queryResult(undefined, { error: mockHistoryError, isError: true, refetch: mockHistoryRefetch })
        : queryResult(mockHistory, { refetch: mockHistoryRefetch });
    }
    if (key[1] === "plan" && key[2] === "active") return queryResult(mockActivePlan, { refetch: mockActiveRefetch });
    if (key[1] === "plan") return queryResult(mockPlansById[String(key[2])] ?? null, { refetch: mockPendingRefetch });
    return queryResult(null);
  });
  mockUseMutation.mockImplementation(((options: { mutationFn?: (v: unknown) => Promise<unknown>; onSuccess?: (d: unknown, v: unknown) => void }) => ({
    isPending: false,
    mutate: (variables: unknown) => {
      void Promise.resolve(options.mutationFn?.(variables)).then((data) => options.onSuccess?.(data, variables));
    },
  })) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("Mobile pending coach review card and live conversation flow", () => {
  test("first plan enters pending card, shows unassigned copy, unlocks on return to screen after coach claim, and sends a test message", async () => {
    const pending = makePlan("pending-mobile-1", "pending_review");
    let claimed = false;
    const messages: Array<{ id: string; body: string; sender_id: string; created_at: string }> = [];

    mockCreateWorkoutPlanApi.mockReturnValue({
      deletePlan: jest.fn(),
      downloadPdf: jest.fn(),
      generate: jest.fn(async () => {
        mockHistory = [makeVersion(pending)];
        mockPlansById = { [pending.id]: pending };
        return { plan: pending, reused: false };
      }),
      get: jest.fn(async () => pending),
      getActive: jest.fn(async () => null),
      getHistory: jest.fn(async () => mockHistory),
    } as never);

    mockRequest.mockImplementation(async (input) => {
      if (input.path === `/api/v1/program-conversations/workout/by-plan/${pending.id}` || input.path === "/api/v1/program-conversations/workout/rev-mobile-1") {
        if (input.method === "POST") {
          const body = (input.body as { body: string }).body;
          const created = { id: "msg-m-1", body, sender_id: "member-1", created_at: "2026-08-01T12:00:00Z" };
          messages.push(created);
          return created;
        }
        return {
          review_id: "rev-mobile-1",
          available: claimed,
          viewer_id: "member-1",
          messages,
          unread_count: 0,
        };
      }
      return [];
    });

    const view = renderScreen();
    fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه تمرینی" }));

    const card = await screen.findByTestId("pending-coach-review-card");
    expect(within(card).getByText("برنامهٔ جدید: در انتظار تأیید مربی")).toBeTruthy();
    expect(
      await within(card).findByText("هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی همین‌جا پیام بدی."),
    ).toBeTruthy();
    expect(within(card).queryByLabelText("متن پیام")).toBeNull();
    expect(screen.queryByText("برنامه آماده اجراست")).toBeNull();

    // Coach claims the review while user is away, then user returns to screen.
    claimed = true;
    mockFocused = false;
    view.rerender(
      <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
        <WorkoutPlansScreen generationStepDelayScale={0} />
      </SafeAreaProvider>,
    );
    mockFocused = true;
    view.rerender(
      <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
        <WorkoutPlansScreen generationStepDelayScale={0} />
      </SafeAreaProvider>,
    );

    await waitFor(() => expect(mockHistoryRefetch).toHaveBeenCalled());
    const input = await within(screen.getByTestId("pending-coach-review-card")).findByLabelText("متن پیام");
    expect(input.props.editable).toBe(true);
    fireEvent.changeText(input, "پیام تست اندروید");
    fireEvent.press(within(screen.getByTestId("pending-coach-review-card")).getByText("ارسال"));

    expect(await within(screen.getByTestId("pending-coach-review-card")).findByText("پیام تست اندروید")).toBeTruthy();
    expect(screen.queryByText("برنامه آماده اجراست")).toBeNull();
  });

  test("preserves existing active plan on generate and isolates pending and active conversations", async () => {
    const oldActive = makePlan("active-mobile-old", "active", {
      coach_review: { state: "coach_approved", coach_display_name: "مربی", coach_note: null, approved_at: "2026-07-01T10:00:00Z" },
    });
    const newPending = makePlan("pending-mobile-new", "pending_review");
    mockActivePlan = oldActive;
    mockHistory = [makeVersion(oldActive)];

    mockCreateWorkoutPlanApi.mockReturnValue({
      deletePlan: jest.fn(),
      downloadPdf: jest.fn(),
      generate: jest.fn(async () => {
        mockHistory = [makeVersion(newPending), makeVersion(oldActive)];
        mockPlansById = { [newPending.id]: newPending };
        return { plan: newPending, reused: false };
      }),
      get: jest.fn(async (id: string) => mockPlansById[id] ?? oldActive),
      getActive: jest.fn(async () => oldActive),
      getHistory: jest.fn(async () => mockHistory),
    } as never);

    mockRequest.mockImplementation(async (input) => {
      if (input.path === `/api/v1/program-conversations/workout/by-plan/${newPending.id}`) {
        return {
          review_id: "rev-new",
          available: true,
          viewer_id: "member-1",
          messages: [{ id: "m-new", body: "پیام نسخه جدید موبایل", sender_id: "coach-2", created_at: "2026-08-01T12:00:00Z" }],
          unread_count: 0,
        };
      }
      if (input.path === `/api/v1/program-conversations/workout/by-plan/${oldActive.id}`) {
        return {
          review_id: "rev-old",
          available: true,
          viewer_id: "member-1",
          messages: [{ id: "m-old", body: "پیام نسخه قبلی موبایل", sender_id: "coach-1", created_at: "2026-07-02T12:00:00Z" }],
          unread_count: 0,
        };
      }
      return [];
    });

    renderScreen();
    expect(screen.getByTestId(`workout-plan-overview-${oldActive.id}`)).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "به‌روزرسانی برنامه" }));

    const pendingCard = await screen.findByTestId("pending-coach-review-card");
    expect(within(pendingCard).getByText("برنامهٔ جدید: در انتظار تأیید مربی")).toBeTruthy();
    expect(await within(pendingCard).findByText("پیام نسخه جدید موبایل")).toBeTruthy();
    // Old active plan stays visible and NOT replaced!
    expect(screen.getByTestId(`workout-plan-overview-${oldActive.id}`)).toBeTruthy();
    expect(screen.getByText("حرکت فعال قبلی")).toBeTruthy();

    // Independent active conversation at the bottom stays accessible with separate draft.
    const toggles = screen.getAllByRole("button", { name: "گفت‌وگو درباره برنامه" });
    expect(toggles).toHaveLength(2);
    await act(async () => {
      fireEvent.press(toggles[1]!);
    });
    expect(await screen.findByText("پیام نسخه قبلی موبایل")).toBeTruthy();

    const inputs = screen.getAllByLabelText("متن پیام");
    expect(inputs).toHaveLength(2);
    fireEvent.changeText(inputs[0]!, "پیش‌نویس نسخه جدید");
    fireEvent.changeText(inputs[1]!, "پیش‌نویس نسخه قبلی");
    expect(inputs[0]!.props.value).toBe("پیش‌نویس نسخه جدید");
    expect(inputs[1]!.props.value).toBe("پیش‌نویس نسخه قبلی");
  });

  test("does not mistake history error for ready-to-train and never shows pending card for free preview or non-coach plans", () => {
    const active = makePlan("active-err", "active");
    mockActivePlan = active;
    mockHistoryError = new Error("network error");
    mockRequest.mockResolvedValue({ review_id: null, available: false, viewer_id: "member-1", messages: [], unread_count: 0 });
    mockCreateWorkoutPlanApi.mockReturnValue({
      deletePlan: jest.fn(),
      downloadPdf: jest.fn(),
      generate: jest.fn(),
      get: jest.fn(),
      getActive: jest.fn(async () => active),
      getHistory: jest.fn(async () => []),
    } as never);

    const errView = renderScreen();
    expect(screen.getByText("وضعیت تأیید برنامه فعلاً در دسترس نیست.")).toBeTruthy();
    expect(screen.queryByText("برنامه آماده اجراست")).toBeNull();
    errView.unmount();

    // Free preview plan.
    mockHistoryError = null;
    mockUseMobileEntitlements.mockReturnValue({
      error: null,
      hasEntitlement: () => false,
      loading: false,
      quotaFor: () => null,
      refresh: jest.fn(),
      retry: jest.fn(),
      snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
    });
    const preview = makePlan("preview-mobile", "active", { is_preview: true });
    mockActivePlan = preview;
    mockHistory = [makeVersion(preview)];
    const previewView = renderScreen();
    expect(screen.queryByTestId("pending-coach-review-card")).toBeNull();
    previewView.unmount();

    // Non-coach paid plan.
    mockUseMobileEntitlements.mockReturnValue({
      error: null,
      hasEntitlement: (entitlement: string) => entitlement === "training.plan.generate",
      loading: false,
      quotaFor: () => null,
      refresh: jest.fn(),
      retry: jest.fn(),
      snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
    });
    const nonCoach = makePlan("non-coach-mobile", "active");
    mockActivePlan = nonCoach;
    mockHistory = [makeVersion(nonCoach)];
    renderScreen();
    expect(screen.queryByTestId("pending-coach-review-card")).toBeNull();
    expect(screen.getByText("برنامه آماده اجراست")).toBeTruthy();
  });
});
