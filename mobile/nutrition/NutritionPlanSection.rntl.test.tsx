import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ApiError, TransportError, formatPersianDateWithWeekday } from "@fitician/core";
import {
  NUTRITION_GENERATION_COMPLETE_COPY,
  NUTRITION_GENERATION_FOOTNOTE_COPY,
  NUTRITION_GENERATION_STAGE_COPY,
  nutritionGenerationRingColor,
} from "@fitician/core/nutrition";
import { useState } from "react";
import { Image, Linking, StyleSheet } from "react-native";
import { Circle } from "react-native-svg";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { ReactTestInstance } from "react-test-renderer";

jest.mock("@tanstack/react-query", () => ({
  useMutation: jest.fn(),
  useQuery: jest.fn(),
  useQueryClient: jest.fn(),
}));
jest.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: { document: "document" } }));
jest.mock("expo-crypto", () => ({ randomUUID: jest.fn(() => "uuid") }));
jest.mock("expo-router", () => ({ useRouter: jest.fn(), useLocalSearchParams: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("../config/nativeRuntimeConfig", () => ({
  getMobileRuntimeConfig: () => ({
    apiBaseUrl: "https://api.example.test",
    appLinkHost: "fitician.fit",
    environment: "development",
    frontendOrigin: "https://fitician.fit",
    googleAndroidClientId: null,
    googleIosClientId: null,
    googleWebClientId: null,
    publicMediaBaseUrl: "https://public-media.example.test",
  }),
}));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../entitlements/EntitlementProvider", () => ({ useMobileEntitlements: jest.fn() }));
jest.mock("../programTimeline/programTimelineApi", () => ({ createProgramTimelineApi: jest.fn() }));

let mockConnectivityStatus: "online" | "offline" = "online";
jest.mock("../platform/connectivity", () => ({
  connectivityMonitor: {
    getSnapshot: () => ({ status: mockConnectivityStatus }),
    subscribe: jest.fn(() => jest.fn()),
  },
}));
jest.mock("./nutritionPlanApi", () => ({ createNutritionPlanApi: jest.fn() }));
jest.mock("./nutritionPlanActionsApi", () => ({ createNutritionPlanActionsApi: jest.fn() }));
jest.mock("./nutritionPlanPdfStore", () => ({ ExpoNutritionPlanPdfStore: jest.fn() }));

import { useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { createProgramTimelineApi } from "../programTimeline/programTimelineApi";
import { fiticianTokens } from "../ui/tokens";
import { createNutritionPlanActionsApi } from "./nutritionPlanActionsApi";
import { getNutritionGenerationPalette } from "./NutritionGenerationCard";
import { getGenerationNoticePalette } from "./NutritionGenerationNotice";
import { NutritionPlanSection } from "./NutritionPlanSection";
import { createNutritionPlanApi, type WeeklyPlan } from "./nutritionPlanApi";
import { ExpoNutritionPlanPdfStore, type StoredNutritionPlanPdf } from "./nutritionPlanPdfStore";

const mockUseQuery = jest.mocked(useQuery);
const mockUseMutation = jest.mocked(useMutation);
const mockUseQueryClient = jest.mocked(useQueryClient);
const mockUpgradePush = jest.fn();
const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockUseMobileEntitlements = jest.mocked(useMobileEntitlements);
const mockCreatePlanApi = jest.mocked(createNutritionPlanApi);
const mockCreateActionsApi = jest.mocked(createNutritionPlanActionsApi);
const mockCreateProgramTimelineApi = jest.mocked(createProgramTimelineApi);
const mockPdfStoreConstructor = jest.mocked(ExpoNutritionPlanPdfStore);

const mockDownloadPdf = jest.fn<(planId: string) => Promise<unknown>>();
const mockReadPlanForPdf = jest.fn<(planId: string) => Promise<WeeklyPlan>>();
const mockPdfGet = jest.fn<() => Promise<StoredNutritionPlanPdf | null>>();
const mockPdfSave = jest.fn<(planId: string, result: unknown) => Promise<StoredNutritionPlanPdf>>();
const mockPdfRemove = jest.fn<(planId: string) => Promise<void>>();
const mockShoppingRefetch = jest.fn<() => Promise<unknown>>();
const mockSetMealLock = jest.fn<(planId: string, mealId: string, locked: boolean) => Promise<{ meal_id: string; is_locked: boolean }>>();
const mockPartialRegenerate = jest.fn<(planId: string, dayIndexes: readonly number[]) => Promise<WeeklyPlan>>();
const mockInvalidateQueries = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockSetQueryData = jest.fn();

const storedPdf = {
  byteSize: 4,
  fileName: "fitician-nutrition-plan-plan-1.pdf",
  planId: "plan-1",
  uri: "file:///document/fitician-nutrition-plans/fitician-nutrition-plan-plan-1.pdf",
};

function planDay(index: number): WeeklyPlan["days"][number] {
  const day = String(7 + index).padStart(2, "0");
  return {
    cost_irr: 2_000_000,
    day_index: index,
    meals: [{
      catalogue_meal_category: "lunch",
      catalogue_meal_id: "catalogue-meal-1",
      cost_irr: 300_000,
      foods: [{
        cost_irr: 120_000,
        food_id: "food-1",
        grams: 150,
        image_url: "/media/food-catalogue/lentils.webp",
        name_en: "Lentils",
        name_fa: "عدس",
        nutrients: { energy_kcal: 300, protein_g: 24 },
        item_kind: "food",
        slug: "lentils",
      }],
      id: `meal-${index}`,
      image_url: "/media/meal-catalogue/lu01.png",
      is_locked: false,
      meal_code: "LU01",
      name_en: "Chicken kebab, rice, and grilled tomato",
      name_fa: "جوجه کباب + برنج + گوجه کبابی",
      nutrient_totals: { carbohydrate_g: 220, energy_kcal: 700, protein_g: 40 },
      slot_index: 0,
      slot_role: "main_meal",
      target_distribution: { goal_calories: 700 },
    }],
    nutrient_totals: { carbohydrate_g: 220, energy_kcal: 2_100, protein_g: 140 },
    plan_date: `2026-09-${day}`,
  };
}

const activePlan: WeeklyPlan = {
  budget_status: "within_budget",
  created_at: "2026-09-07T00:00:00Z",
  days: Array.from({ length: 7 }, (_, index) => planDay(index)),
  explanation_codes: [],
  food_data_manifest: {},
  formula_version: "formula-v1",
  id: "plan-1",
  input_snapshot: { main_meals_per_day: 3, snacks_per_day: 1 },
  is_user_visible: true,
  lifecycle_status: "active",
  nutrients: {
    goal_calories: { data_confidence: "high", difference_from_limit: null, difference_from_preferred: 0, explanation_codes: [], minimum_or_maximum: null, nutrient_code: "goal_calories", planned: 2_100, preferred: 2_100, reason_codes: [], reference_kind: "target", status: "within_target", unit: "kcal/day" },
    protein: { data_confidence: "high", difference_from_limit: null, difference_from_preferred: 0, explanation_codes: [], minimum_or_maximum: null, nutrient_code: "protein", planned: 140, preferred: 140, reason_codes: [], reference_kind: "target", status: "within_target", unit: "g/day" },
    carbohydrate: { data_confidence: "high", difference_from_limit: null, difference_from_preferred: 0, explanation_codes: [], minimum_or_maximum: null, nutrient_code: "carbohydrate", planned: 220, preferred: 220, reason_codes: [], reference_kind: "target", status: "within_target", unit: "g/day" },
    total_fat: { data_confidence: "high", difference_from_limit: null, difference_from_preferred: 0, explanation_codes: [], minimum_or_maximum: null, nutrient_code: "total_fat", planned: 65, preferred: 65, reason_codes: [], reference_kind: "target", status: "within_target", unit: "g/day" },
  },
  preference_refresh_required: false,
  physician_approved: true,
  physician_approved_at: "2026-09-07T00:00:00Z",
  physician_review_required: true,
  physician_supervision_eligible: false,
  physician_change_summary: [],
  physician_display_name: null,
  physician_user_visible_notes: null,
  plan_role: "budget",
  planner_policy_version: "planner-policy-v1",
  planner_version: "planner-v1",
  price_snapshot: { references: [{ source: "approved" }] },
  repair_actions: [],
  review_status: "approved",
  revision: 2,
  scientific_policy_version: "science-v1",
  start_date: "2026-09-07",
  supersedes_plan_id: null,
  warning_codes: [],
  weekly_budget_irr: 10_000_000,
  weekly_cost_irr: 9_000_000,
};

const pendingPlan = {
  ...activePlan,
  id: "pending-plan",
  lifecycle_status: "pending_physician_review",
  physician_approved: false,
  physician_approved_at: null,
  physician_change_summary: [{ operation: "کاهش هزینه هفتگی" }],
  physician_user_visible_notes: "پروتئین این نسخه بررسی شود.",
  review_status: "pending",
};

const readyPlan = {
  ...activePlan,
  id: "ready-plan",
  lifecycle_status: "ready_to_start" as const,
};

const historicalPlan = {
  ...activePlan,
  id: "history-1",
  lifecycle_status: "archived",
  physician_approved: false,
  physician_approved_at: null,
  review_status: "archived",
  revision: 1,
};

const shoppingList = {
  approval_status: "approved",
  items: [{
    canonical_unit: "گرم",
    cost_irr: 120_000,
    food_id: "food-1",
    name_en: "Lentils",
    name_fa: "عدس",
    nutrients: {},
    required_quantity: 500,
    slug: "lentils",
  }],
  plan_id: "plan-1",
  plan_revision: 2,
  total_cost_irr: 120_000,
  warning_codes: [],
};

const historyVersion = {
  created_at: "2026-09-06T00:00:00Z",
  id: "history-1",
  lifecycle_status: "archived",
  revision: 1,
};

const activeHistoryVersion = {
  created_at: "2026-09-07T00:00:00Z",
  id: "plan-1",
  lifecycle_status: "active",
  revision: 2,
};

let mockDisplayedPlan: typeof activePlan | null = activePlan;
let mockLatestPlan: typeof activePlan | null = null;
let mockSelectedPlan: typeof historicalPlan | undefined;
let mockHistory: readonly typeof historyVersion[] = [historyVersion, activeHistoryVersion];
let mockBundle: unknown = null;
let mockShoppingLoading = false;
let mockShoppingError = false;
let mockTimeline: {
  readonly local_date: string;
  readonly nutrition: {
    readonly absolute_day_number?: number | null;
    readonly day_id?: string | null;
    readonly nutrient_totals?: Record<string, number>;
    readonly pattern_day_index?: number | null;
    readonly plan_id?: string | null;
    readonly start_date?: string | null;
    readonly state: "no_plan" | "pending_review" | "ready_to_start" | "scheduled_start" | "active";
  };
} | null = null;

function findAncestorStyle(node: ReactTestInstance, key: string): Record<string, unknown> {
  let current = node.parent;
  while (current !== null) {
    const style = StyleSheet.flatten(current.props.style) as Record<string, unknown> | undefined;
    if (style?.[key] !== undefined) return style;
    current = current.parent;
  }
  throw new Error(`Ancestor style ${key} not found`);
}

function queryResult<TData>(data: TData, overrides: Record<string, unknown> = {}) {
  return {
    data,
    error: null,
    isError: false,
    isFetching: false,
    isPending: false,
    isStale: false,
    refetch: jest.fn(),
    ...overrides,
  } as never;
}

function renderPlan() {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <NutritionPlanSection safety={{ can_continue_onboarding: true } as never} />
    </SafeAreaProvider>,
  );
}

function openNutritionPlan() {
  fireEvent.press(screen.getByRole("button", { name: "برنامه تغذیه" }));
}

async function settlePdf() {
  await waitFor(
    () => expect(screen.queryByRole("progressbar", { name: "در حال بارگذاری" })).toBeNull(),
    { timeout: 5000 },
  );
}

beforeEach(() => {
  mockUpgradePush.mockClear();
  jest.mocked(useRouter).mockReturnValue({ push: mockUpgradePush } as never);
  mockConnectivityStatus = "online";
  mockDisplayedPlan = activePlan;
  mockLatestPlan = null;
  mockSelectedPlan = historicalPlan;
  mockHistory = [historyVersion, activeHistoryVersion];
  mockBundle = null;
  mockShoppingLoading = false;
  mockShoppingError = false;
  mockTimeline = null;
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: jest.fn() } as never);
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement: string) => entitlement === "nutrition.plan.generate" || entitlement === "nutrition.plan.manage",
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: { primary_package: null, trial: { active: false }, grants: [] } as never,
  } as never);
  mockPdfGet.mockReset();
  mockPdfSave.mockReset();
  mockPdfRemove.mockReset().mockResolvedValue(undefined);
  mockReadPlanForPdf.mockReset().mockResolvedValue({ ...activePlan, is_preview: false });
  mockPdfGet.mockResolvedValue(null);
  mockPdfSave.mockResolvedValue(storedPdf);
  mockPdfStoreConstructor.mockImplementation(() => ({
    get: mockPdfGet, save: mockPdfSave, remove: mockPdfRemove,
    open: (foodPlan: StoredNutritionPlanPdf, isCurrentSession: () => boolean) =>
      isCurrentSession() ? Linking.openURL(foodPlan.uri) : Promise.resolve(),
  } as never));
  mockDownloadPdf.mockReset();
  mockDownloadPdf.mockResolvedValue({ bytes: Uint8Array.from([37, 80, 68, 70]), contentType: "application/pdf" });
  mockShoppingRefetch.mockReset();
  mockSetMealLock.mockReset();
  mockSetMealLock.mockResolvedValue({ meal_id: "meal-0", is_locked: true });
  mockPartialRegenerate.mockReset();
  mockPartialRegenerate.mockResolvedValue(activePlan);
  mockInvalidateQueries.mockClear();
  mockSetQueryData.mockClear();
  mockUseQueryClient.mockReturnValue({
    invalidateQueries: mockInvalidateQueries,
    setQueryData: mockSetQueryData,
  } as never);
  mockUseMutation.mockImplementation(() => ({ isPending: false, mutate: jest.fn() }) as never);
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate: jest.fn(),
    get: mockReadPlanForPdf,
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle: jest.fn(),
    startPlan: jest.fn(),
  } as never);
  mockCreateProgramTimelineApi.mockReturnValue({ getToday: jest.fn() } as never);
  mockCreateActionsApi.mockReturnValue({
    confirmRemoveMeal: jest.fn(),
    confirmReplaceFood: jest.fn(),
    confirmReplaceMeal: jest.fn(),
    getFeedback: jest.fn(),
    getFoodReplacementOptions: jest.fn(),
    getMealReplacementOptions: jest.fn(),
    previewRemoveMeal: jest.fn(),
    previewReplaceFood: jest.fn(),
    previewReplaceMeal: jest.fn(),
    setMealFeedback: jest.fn(),
    setMealLock: mockSetMealLock,
  } as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[0] === "program-timeline") return queryResult(mockTimeline);
    if (key[1] === "plan" && key[2] === "active") return queryResult(mockDisplayedPlan);
    if (key[1] === "plan" && key[2] === "latest") return queryResult(mockLatestPlan);
    if (key[1] === "plan-bundle") return queryResult(mockBundle);
    if (key[1] === "plans") return queryResult(mockHistory);
    if (key[1] === "meal-feedback") return queryResult({ feedback: {} });
    if (key[1] === "shopping-list") {
      if (mockShoppingLoading) return queryResult(undefined, { data: undefined, isPending: true });
      if (mockShoppingError) return queryResult(undefined, { data: undefined, error: new Error("shopping request failed"), isError: true, refetch: mockShoppingRefetch });
      return queryResult(shoppingList, { refetch: mockShoppingRefetch });
    }
    if (key[1] === "plan" && key[2] === "history-1") return queryResult(mockSelectedPlan);
    return queryResult(undefined);
  });
});

afterEach(async () => {
  cleanup();
  await act(async () => {
    await Promise.resolve();
  });
  jest.clearAllMocks();
});

test("renders the web heading, physician review, and compact metadata chips", async () => {
  renderPlan();
  await settlePdf();

  expect(screen.getByText("برنامه هفتگی اختصاصی")).toBeTruthy();
  expect(screen.getByText("برنامه غذایی تو")).toBeTruthy();
  expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy();
  expect(screen.getByText("📋")).toBeTruthy();
  expect(screen.getByText("فعال")).toBeTruthy();
  expect(screen.getByText("قیمت‌ها به‌روز و معتبر")).toBeTruthy();
  expect(screen.getByText("چیدمان: ۳ وعده اصلی + ۱ میان‌وعده")).toBeTruthy();
  expect(screen.queryByText("برنامه غذایی هفتگی")).toBeNull();
  expect(screen.queryByText("نسخه فعال و تاریخچه برنامه‌ها")).toBeNull();

  expect(findAncestorStyle(screen.getByText("برنامه غذایی تو"), "alignItems")).toMatchObject({ alignItems: "stretch" });
  expect(findAncestorStyle(screen.getByText("قیمت‌ها به‌روز و معتبر"), "borderRadius")).toMatchObject({ borderRadius: 999 });
  expect(StyleSheet.flatten(screen.getByText("برنامه هفتگی اختصاصی").props.style)).toMatchObject({
    textAlign: "auto",
    writingDirection: "rtl",
  });
  expect(StyleSheet.flatten(screen.getByText("برنامه غذایی تو").props.style)).toMatchObject({
    textAlign: "auto",
    writingDirection: "rtl",
  });
});

test("shows the approved physician card with the green visual state", async () => {
  renderPlan();
  await settlePdf();

  const reviewText = screen.getByText("تأییدشده توسط پزشک");
  expect(screen.getByText(/تاریخ تأیید:/)).toBeTruthy();
  expect(findAncestorStyle(reviewText, "borderColor")).toMatchObject({ borderColor: fiticianTokens.colors.success });
  expect(findAncestorStyle(reviewText, "backgroundColor")).toMatchObject({ backgroundColor: fiticianTokens.colors.successSurface });
  expect(StyleSheet.flatten(reviewText.props.style)).toMatchObject({ color: fiticianTokens.colors.success });
  expect(findAncestorStyle(screen.getByText("🧑‍⚕️"), "backgroundColor")).toMatchObject({
    backgroundColor: fiticianTokens.colors.successSurface,
  });
});

test("shows the pending physician card, notes, and change summary", async () => {
  mockDisplayedPlan = pendingPlan;
  mockHistory = [];
  renderPlan();
  await settlePdf();

  const reviewText = screen.getByText("در انتظار بررسی پزشک");
  expect(screen.getByText("پیش‌نویس موقت؛ نیازمند بررسی پزشک")).toBeTruthy();
  expect(screen.getByText("پروتئین این نسخه بررسی شود.")).toBeTruthy();
  expect(screen.getByText("کاهش هزینه هفتگی")).toBeTruthy();
  expect(findAncestorStyle(reviewText, "borderColor")).toMatchObject({ borderColor: fiticianTokens.colors.amber });
  expect(findAncestorStyle(reviewText, "backgroundColor")).toMatchObject({ backgroundColor: fiticianTokens.colors.warningSurface });
});

test("shows an explicit start control for a ready nutrition plan", async () => {
  mockDisplayedPlan = readyPlan;
  mockHistory = [];
  mockTimeline = {
    local_date: "2026-09-13",
    nutrition: { plan_id: "ready-plan", state: "ready_to_start" },
  };

  renderPlan();
  await settlePdf();

  expect(screen.getByText("برنامه تغذیه آماده شروع است")).toBeTruthy();
  expect(screen.getByRole("button", { name: "شروع برنامه غذایی" })).toBeTruthy();
  expect(screen.getByLabelText("تاریخ شروع برنامه غذایی")).toBeTruthy();
  expect(screen.getByText(`تاریخ شروع: ${formatPersianDateWithWeekday("2026-09-13")}`)).toBeTruthy();
});

test("shows the Persian weekday and date for a scheduled nutrition start", async () => {
  mockDisplayedPlan = { ...activePlan, start_date: "2026-09-17" };
  mockTimeline = {
    local_date: "2026-09-14",
    nutrition: {
      plan_id: "plan-1",
      start_date: "2026-09-17",
      state: "scheduled_start",
    },
  };

  renderPlan();
  await settlePdf();

  expect(screen.getByText(`تاریخ شروع: ${formatPersianDateWithWeekday("2026-09-17")}`)).toBeTruthy();
});

test("opens the recurring nutrition template on the timeline pattern day", async () => {
  mockTimeline = {
    local_date: "2026-09-13",
    nutrition: {
      absolute_day_number: 9,
      day_id: "day-2",
      nutrient_totals: { energy_kcal: 2_100 },
      pattern_day_index: 1,
      plan_id: "plan-1",
      start_date: "2026-09-05",
      state: "active",
    },
  };

  renderPlan();
  await settlePdf();
  openNutritionPlan();

  const tabs = screen.getAllByRole("tab");
  expect(tabs[1]?.props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getByText(/امروز · روز ۹ برنامه/u)).toBeTruthy();
});

test("selecting a ready plan refreshes timeline without caching it as active", async () => {
  mockBundle = {
    bundle_id: "bundle-1",
    budget_plan: activePlan,
    comparison: { monthly_cost_gap_irr: 100_000, show_ideal_plan: true },
    ideal_plan: readyPlan,
    selected_plan_id: activePlan.id,
    selected_plan_role: "budget",
  };
  const selectBundle = jest.fn(async () => ({
    bundle_id: "bundle-1",
    plan: readyPlan,
    selected_plan_id: readyPlan.id,
    selected_plan_role: "ideal",
    selected_at: "2026-09-14T00:00:00Z",
  }));
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate: jest.fn(),
    get: jest.fn(),
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle,
    startPlan: jest.fn(),
  } as never);
  mockUseMutation.mockImplementation(((options: {
    mutationFn: (variables: unknown) => Promise<unknown>;
    onSuccess?: (result: unknown) => void | Promise<void>;
  }) => ({
    isPending: false,
    mutate: (variables: unknown) => {
      void options.mutationFn(variables).then((result) => options.onSuccess?.(result));
    },
  })) as never);

  renderPlan();
  fireEvent.press(screen.getByRole("radio", { name: "نسخه ایده‌آل" }));

  await waitFor(() => expect(selectBundle).toHaveBeenCalled());
  await waitFor(() => expect(mockInvalidateQueries).toHaveBeenCalledWith({
    queryKey: ["program-timeline"],
  }));
  expect(mockSetQueryData).not.toHaveBeenCalledWith(
    ["nutrition", "plan", "active"],
    readyPlan,
  );
});

test("does not present a standard nutrition plan as waiting for a physician", async () => {
  mockDisplayedPlan = {
    ...activePlan,
    lifecycle_status: "active",
    physician_approved: false,
    physician_approved_at: null,
    physician_review_required: false,
  physician_supervision_eligible: false,
    review_status: "pending",
  };
  renderPlan();
  await settlePdf();

  expect(screen.getByText("بررسی پزشک لازم نیست")).toBeTruthy();
  expect(screen.queryByText("در انتظار بررسی پزشک")).toBeNull();
  expect(screen.queryByText("پیش‌نویس موقت؛ نیازمند بررسی پزشک")).toBeNull();
});

test("starts all three web sections collapsed and reveals their content independently", async () => {
  renderPlan();
  await settlePdf();

  expect(screen.getByRole("button", { name: "برنامه تغذیه" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "هدف در برابر مقدار برنامه" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "لیست خرید دقیق" })).toBeTruthy();
  expect(screen.queryByText("هزینه برآوردی هفته")).toBeNull();
  expect(screen.queryByText("هدف روزانه")).toBeNull();
  expect(screen.queryByText("عدس")).toBeNull();

  openNutritionPlan();
  expect(screen.getByText("هزینه برآوردی هفته")).toBeTruthy();
  expect(screen.getByText("بودجه هفتگی")).toBeTruthy();
  expect(screen.getByText("وضعیت بودجه")).toBeTruthy();
  expect(screen.getAllByRole("tab")).toHaveLength(7);
  for (const label of ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"]) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  }
  expect(screen.getByText("جمع روز")).toBeTruthy();
  expect(screen.getByText("تاریخچه نسخه‌ها")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "هدف در برابر مقدار برنامه" }));
  expect(screen.getByText("انرژی")).toBeTruthy();
  expect(screen.getByText("۲٬۱۰۰ kcal/day")).toBeTruthy();
  expect(screen.getAllByText("در محدوده").length).toBeGreaterThan(0);

  fireEvent.press(screen.getByRole("button", { name: "لیست خرید دقیق" }));
  expect(screen.getByText("عدس")).toBeTruthy();
  expect(screen.getByText("۵۰۰ گرم")).toBeTruthy();
  expect(screen.getByText("جمع هزینه مرجع تأییدشده")).toBeTruthy();
});

test("keeps revision history inside the nutrition disclosure and selects a historical plan", async () => {
  renderPlan();
  await settlePdf();
  openNutritionPlan();

  fireEvent.press(screen.getByText("نسخه ۱"));
  await settlePdf();

  expect(screen.getAllByText("نسخه قبلی").length).toBeGreaterThan(0);
  expect(screen.getByText("این نسخه رو برای مرور در تاریخچه نگه داشتیم. برنامه فعلی‌ات جداست.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "لیست خرید دقیق" })).toBeNull();
});

test("keeps meal editing controls available inside the selected day", async () => {
  renderPlan();
  await settlePdf();
  openNutritionPlan();
  fireEvent.press(screen.getByRole("button", { name: "LU01 — جوجه کباب + برنج + گوجه کبابی" }));

  expect(screen.getByText("۷۰۰ kcal")).toBeTruthy();
  expect(screen.getByRole("button", { name: "قفل وعده" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "پسندیدم" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "کمتر پیشنهاد بده" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "تعویض وعده" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "تعویض ماده غذایی" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "حذف وعده" })).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "قفل وعده" }));
  await waitFor(() => expect(mockSetMealLock).toHaveBeenCalledWith("plan-1", "meal-0", true));
});

test("renders meal and food thumbnails from their public media paths", async () => {
  renderPlan();
  await settlePdf();
  openNutritionPlan();
  fireEvent.press(screen.getByRole("button", { name: "LU01 — جوجه کباب + برنج + گوجه کبابی" }));

  const imageUris = screen.UNSAFE_getAllByType(Image).map((image) => image.props.source.uri);
  expect(imageUris).toContain("https://public-media.example.test/public/meal-catalogue/lu01.png");
  expect(imageUris).toContain("https://public-media.example.test/public/food-catalogue/lentils.webp");
});

test("keeps the unlocked-meal regeneration action inside the selected day", async () => {
  renderPlan();
  await settlePdf();
  openNutritionPlan();

  fireEvent.press(screen.getByRole("button", { name: "بازسازی وعده‌های باز این روز" }));

  await waitFor(() => expect(mockPartialRegenerate).toHaveBeenCalledWith("plan-1", [0]));
});

test("uses the web-style PDF CTA for download and storage", async () => {
  renderPlan();
  await settlePdf();

  const button = screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" });
  expect(screen.getByText("دریافت فایل چاپی کامل با روزها، عکس غذاها و جدول ماکروها")).toBeTruthy();
  fireEvent.press(button);

  await waitFor(() => {
    expect(mockDownloadPdf).toHaveBeenCalledWith("plan-1");
    expect(mockPdfSave).toHaveBeenCalledWith("plan-1", expect.anything());
  });
  expect(findAncestorStyle(button, "borderColor")).toMatchObject({ borderColor: fiticianTokens.colors.aqua });
});

test("opens an already stored PDF from the same CTA", async () => {
  mockPdfGet.mockResolvedValue(storedPdf);
  const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  renderPlan();
  await settlePdf();

  fireEvent.press(screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" }));

  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(storedPdf.uri));
  expect(mockReadPlanForPdf).toHaveBeenCalledWith(activePlan.id);
  openUrl.mockRestore();
});

test("rechecks the backend before opening a saved PDF after access expires", async () => {
  mockPdfGet.mockResolvedValue(storedPdf);
  mockReadPlanForPdf.mockResolvedValue({ ...activePlan, is_preview: true, days: activePlan.days.slice(0, 1) });
  const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  renderPlan();
  await settlePdf();

  fireEvent.press(screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" }));

  await waitFor(() => expect(mockPdfRemove).toHaveBeenCalledWith(activePlan.id));
  expect(openUrl).not.toHaveBeenCalled();
  openUrl.mockRestore();
});

test("requires a connection to verify even a previously downloaded PDF", async () => {
  mockPdfGet.mockResolvedValue(storedPdf);
  mockConnectivityStatus = "offline";
  renderPlan();
  await settlePdf();

  expect(screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" }).props.accessibilityState.disabled).toBe(true);
});

test("keeps PDF loading, offline, and error states actionable", async () => {
  mockPdfGet.mockReturnValue(new Promise<null>(() => undefined));
  const loadingView = renderPlan();
  expect(screen.getByRole("progressbar", { name: "در حال بارگذاری" })).toBeTruthy();
  loadingView.unmount();

  mockConnectivityStatus = "offline";
  mockPdfGet.mockResolvedValue(null);
  const offlineView = renderPlan();
  await settlePdf();
  const offlineButton = screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" });
  expect(offlineButton.props.accessibilityState.disabled).toBe(true);
  expect(screen.getByText("برای دریافت PDF به اینترنت وصل شو.")).toBeTruthy();
  offlineView.unmount();

  mockConnectivityStatus = "online";
  mockPdfGet.mockResolvedValue(null);
  mockDownloadPdf.mockRejectedValue(new Error("PDF failed"));
  renderPlan();
  await settlePdf();
  fireEvent.press(screen.getByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" }));
  await waitFor(() => expect(screen.getByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy());
});

test("keeps shopping loading and retryable error states inside its disclosure", async () => {
  mockShoppingLoading = true;
  const loadingView = renderPlan();
  await settlePdf();
  fireEvent.press(screen.getByRole("button", { name: "لیست خرید دقیق" }));
  expect(screen.getAllByRole("progressbar", { name: "در حال بارگذاری" }).length).toBeGreaterThan(0);
  loadingView.unmount();

  mockShoppingLoading = false;
  mockShoppingError = true;
  renderPlan();
  await settlePdf();
  fireEvent.press(screen.getAllByRole("button", { name: "لیست خرید دقیق" }).at(-1)!);
  expect(screen.getByText("انجام این عملیات با خطای غیرمنتظره روبه‌رو شد. دوباره تلاش کنید.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "تلاش دوباره" }));
  expect(mockShoppingRefetch).toHaveBeenCalled();
});

test("opens the nutrition sheet for locked days and PDF without opening a stored file", async () => {
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: async () => [] } as never);
  mockDisplayedPlan = {
    ...activePlan,
    is_preview: true,
    locked_day_indexes: [1, 2, 3, 4, 5, 6],
    days: activePlan.days.slice(0, 1),
  };
  mockPdfGet.mockResolvedValue(storedPdf);
  renderPlan();

  const pdf = await screen.findByRole("button", { name: "دانلود نسخه PDF برنامه غذایی" });
  expect(screen.getAllByRole("tab")).toHaveLength(7);
  fireEvent.press(screen.getAllByRole("tab")[1]);
  expect(await screen.findByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "تغذیه", selected: true })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "بستن" }));
  fireEvent.press(pdf);
  expect(await screen.findByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeTruthy();
  expect(mockUpgradePush).not.toHaveBeenCalled();
  expect(mockPdfGet).not.toHaveBeenCalled();
  expect(mockDownloadPdf).not.toHaveBeenCalled();
});

test("hides paid meals already in query memory when access expires", async () => {
  const secondDay = activePlan.days[1]!;
  mockDisplayedPlan = {
    ...activePlan,
    days: activePlan.days.map((day) => day.day_index === 1
      ? { ...secondDay, meals: [{ ...secondDay.meals[0]!, meal_code: "PAID", name_fa: "وعده روز دوم" }] }
      : day),
  };
  const view = renderPlan();
  await settlePdf();
  openNutritionPlan();
  fireEvent.press(screen.getAllByRole("tab")[1]);
  expect(screen.getByText(/وعده روز دوم/)).toBeTruthy();

  const access = mockUseMobileEntitlements.getMockImplementation()!();
  mockUseMobileEntitlements.mockReturnValue({ ...access, hasEntitlement: () => false });
  view.rerender(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <NutritionPlanSection safety={{ can_continue_onboarding: true } as never} />
    </SafeAreaProvider>,
  );

  expect(screen.getAllByRole("tab")).toHaveLength(7);
  expect(screen.getAllByRole("tab")[0].props.accessibilityState.selected).toBe(true);
  expect(screen.queryByText(/وعده روز دوم/)).toBeNull();
});

function installStatefulGenerateMutation(capturedOptions: Array<Record<string, unknown>> = []) {
  mockUseMutation.mockImplementation(((options: {
    mutationFn: (variables: unknown) => Promise<unknown>;
    onError?: (error: unknown, variables: unknown) => void;
    onSettled?: () => void;
    onSuccess?: (result: unknown, variables: unknown) => void | Promise<void>;
    retry?: boolean;
  }) => {
    capturedOptions.push(options);
    const [isPending, setIsPending] = useState(false);
    return {
      isPending,
      mutate: (variables: unknown) => {
        setIsPending(true);
        void Promise.resolve(options.mutationFn(variables))
          .then(
            async (result) => {
              await options.onSuccess?.(result, variables);
            },
            (error: unknown) => {
              options.onError?.(error, variables);
            },
          )
          .finally(() => {
            setIsPending(false);
            options.onSettled?.();
          });
      },
    };
  }) as never);
}

function setupEmptyFirstPlan(
  generate: jest.Mock<(newVersion?: boolean, operationId?: string) => Promise<unknown>>,
  onRefetchLatest?: () => void,
) {
  mockDisplayedPlan = null;
  mockLatestPlan = null;
  mockHistory = [];
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate,
    get: mockReadPlanForPdf,
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle: jest.fn(),
    startPlan: jest.fn(),
  } as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[0] === "program-timeline") return queryResult(mockTimeline);
    if (key[1] === "plan" && key[2] === "active") return queryResult(mockDisplayedPlan);
    if (key[1] === "plan" && key[2] === "latest") {
      return queryResult(mockLatestPlan, onRefetchLatest ? { refetch: jest.fn(async () => { onRefetchLatest(); }) } : {});
    }
    if (key[1] === "plan-bundle") return queryResult(mockBundle);
    if (key[1] === "plans") return queryResult(mockHistory);
    return queryResult(undefined);
  });
}

test("gives immediate feedback on first-plan tap and keeps two rapid taps to one POST", async () => {
  let resolveGeneration!: (value: unknown) => void;
  const generate = jest.fn(() => new Promise((resolve) => {
    resolveGeneration = resolve;
  }));
  const mutationOptions: Array<Record<string, unknown>> = [];
  installStatefulGenerateMutation(mutationOptions);
  setupEmptyFirstPlan(generate);

  renderPlan();
  const initialButton = screen.getByRole("button", { name: "ساخت برنامه غذایی" });
  expect(initialButton.props.accessibilityState.disabled).toBe(false);

  // Two synchronous presses before React commits the next render must still issue only one POST.
  act(() => {
    fireEvent.press(initialButton);
    fireEvent.press(initialButton);
  });

  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledWith(false, undefined);
  expect(mutationOptions[0]?.retry).toBe(false);

  const pendingButton = screen.getByRole("button", { name: "در حال ساخت برنامه" });
  expect(pendingButton.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  expect(screen.getByLabelText("در حال بارگذاری")).toBeTruthy();
  expect(screen.getByTestId("nutrition-generation-card")).toBeTruthy();
  expect(screen.getByText(NUTRITION_GENERATION_STAGE_COPY[0]!.fa)).toBeTruthy();
  expect(screen.getByText(NUTRITION_GENERATION_FOOTNOTE_COPY.fa)).toBeTruthy();
  expect(screen.queryByText(NUTRITION_GENERATION_COMPLETE_COPY.fa)).toBeNull();

  fireEvent.press(pendingButton);
  expect(generate).toHaveBeenCalledTimes(1);

  await act(async () => {
    resolveGeneration({
      budget_plan: null,
      generation_id: "gen-done",
      ideal_plan: null,
      outcome: "infeasible",
      plan: null,
      reason_codes: [],
      warning_codes: [],
    });
    await Promise.resolve();
  });
});

test("displays the first nutrition plan via the existing query path when generation succeeds", async () => {
  const generate = jest.fn(async () => ({
    budget_plan: activePlan,
    generation_id: "gen-success",
    ideal_plan: null,
    outcome: "success",
    plan: activePlan,
    reason_codes: [],
    warning_codes: [],
  }));
  installStatefulGenerateMutation();
  let view!: ReturnType<typeof renderPlan>;
  setupEmptyFirstPlan(generate, () => {
    mockLatestPlan = activePlan;
    mockHistory = [activeHistoryVersion];
    view.rerender(
      <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
        <NutritionPlanSection safety={{ can_continue_onboarding: true } as never} />
      </SafeAreaProvider>,
    );
  });

  view = renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  await waitFor(() => expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy());
  expect(screen.getByText("برنامه غذایی با اطلاعات فعلی ساخته شد.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ساخت نسخه جدید" })).toBeTruthy();
  expect(generate).toHaveBeenCalledTimes(1);
});

test("does not count an HTTP 201 response without a plan as success", async () => {
  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockResolvedValueOnce({
      budget_plan: null,
      generation_id: "gen-empty",
      ideal_plan: null,
      outcome: "success",
      plan: null,
      reason_codes: [],
      warning_codes: [],
    })
    .mockResolvedValueOnce({
      budget_plan: null,
      generation_id: "gen-infeasible",
      ideal_plan: null,
      outcome: "infeasible",
      plan: null,
      reason_codes: ["STRICT_BUDGET_EXCEEDED"],
      warning_codes: [],
    });
  installStatefulGenerateMutation();
  setupEmptyFirstPlan(generate);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  await waitFor(() => expect(screen.getByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeTruthy());
  expect(screen.queryByText("برنامه غذایی با اطلاعات فعلی ساخته شد.")).toBeNull();
  const retryButton = screen.getByRole("button", { name: "ساخت برنامه غذایی" });
  expect(retryButton.props.accessibilityState.disabled).toBe(false);

  fireEvent.press(retryButton);
  await waitFor(() => expect(screen.getByText("با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲")).toBeTruthy());
  expect(screen.queryByText("برنامه غذایی با اطلاعات فعلی ساخته شد.")).toBeNull();
});

test("shows the timeout message and a short error notice without retrying POST automatically", async () => {
  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockRejectedValueOnce(new TransportError("timeout", "req-timeout"))
    .mockRejectedValueOnce(new ApiError(500, "Server failed", null, "INTERNAL_SERVER_ERROR", { requestId: "req-500-err" }));
  const mutationOptions: Array<Record<string, unknown>> = [];
  installStatefulGenerateMutation(mutationOptions);
  setupEmptyFirstPlan(generate);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  await waitFor(() => expect(screen.getByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeTruthy());
  expect(screen.getByTestId("nutrition-generation-tracking-id").props.children).toContain("req-timeout");
  expect(screen.queryByRole("button", { name: "بررسی وضعیت" })).toBeNull();
  expect(screen.queryByTestId("nutrition-generation-card")).toBeNull();
  expect(screen.queryByText(NUTRITION_GENERATION_COMPLETE_COPY.fa)).toBeNull();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(mutationOptions[0]?.retry).toBe(false);

  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));
  await waitFor(() => expect(screen.getByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeTruthy());
  expect(screen.getByTestId("nutrition-generation-tracking-id").props.children).toContain("req-500-err");
  expect(screen.queryByTestId("nutrition-generation-card")).toBeNull();
  expect(screen.queryByText(NUTRITION_GENERATION_COMPLETE_COPY.fa)).toBeNull();
  expect(generate).toHaveBeenCalledTimes(2);
});

test("shows the green 100% success ring when the server returns a plan and never delays displaying it", async () => {
  let resolveGeneration!: (value: unknown) => void;
  let resolveRefetch!: () => void;
  const generate = jest.fn(() => new Promise((resolve) => {
    resolveGeneration = resolve;
  }));
  installStatefulGenerateMutation();
  let view!: ReturnType<typeof renderPlan>;
  mockDisplayedPlan = null;
  mockLatestPlan = null;
  mockHistory = [];
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate,
    get: mockReadPlanForPdf,
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle: jest.fn(),
    startPlan: jest.fn(),
  } as never);
  mockUseQuery.mockImplementation(({ queryKey }) => {
    const key = queryKey as readonly unknown[];
    if (key[0] === "program-timeline") return queryResult(mockTimeline);
    if (key[1] === "plan" && key[2] === "active") return queryResult(mockDisplayedPlan);
    if (key[1] === "plan" && key[2] === "latest") {
      return queryResult(mockLatestPlan, {
        refetch: jest.fn(() => new Promise<void>((resolve) => {
          resolveRefetch = () => {
            mockLatestPlan = activePlan;
            mockHistory = [activeHistoryVersion];
            view.rerender(
              <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
                <NutritionPlanSection safety={{ can_continue_onboarding: true } as never} />
              </SafeAreaProvider>,
            );
            resolve();
          };
        })),
      });
    }
    if (key[1] === "plan-bundle") return queryResult(mockBundle);
    if (key[1] === "plans") return queryResult(mockHistory);
    return queryResult(undefined);
  });

  const schemeSpy = jest.spyOn(require("react-native"), "useColorScheme").mockReturnValue("dark");
  view = renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  const activePalette = getNutritionGenerationPalette("dark");
  expect(screen.getByTestId("nutrition-generation-card")).toBeTruthy();
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(
    nutritionGenerationRingColor(0, "dark"),
  );

  await act(async () => {
    resolveGeneration({
      budget_plan: activePlan,
      generation_id: "gen-slow-success",
      ideal_plan: null,
      outcome: "success",
      plan: activePlan,
      reason_codes: [],
      warning_codes: [],
    });
    await Promise.resolve();
  });

  expect(screen.getByText(NUTRITION_GENERATION_COMPLETE_COPY.fa)).toBeTruthy();
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۱۰۰٪");
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(activePalette.success);

  await act(async () => {
    resolveRefetch();
    await Promise.resolve();
  });

  await waitFor(() => expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy());
  expect(screen.queryByTestId("nutrition-generation-card")).toBeNull();
  schemeSpy.mockRestore();
});

test("shows the progress card for rebuild ('ساخت نسخه جدید') as well", () => {
  let resolveGeneration!: (value: unknown) => void;
  const generate = jest.fn(() => new Promise((resolve) => {
    resolveGeneration = resolve;
  }));
  installStatefulGenerateMutation();
  mockDisplayedPlan = activePlan;
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate,
    get: mockReadPlanForPdf,
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle: jest.fn(),
    startPlan: jest.fn(),
  } as never);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));

  expect(generate).toHaveBeenCalledWith(true, undefined);
  expect(screen.getByTestId("nutrition-generation-card")).toBeTruthy();
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۰٪");
  resolveGeneration({ outcome: "failed", plan: null, reason_codes: [], warning_codes: [], generation_id: "x" });
});

function setupExistingPlanForRebuild(
  generate: jest.Mock<(newVersion?: boolean, operationId?: string) => Promise<unknown>>,
) {
  mockDisplayedPlan = activePlan;
  mockLatestPlan = activePlan;
  mockHistory = [historyVersion, activeHistoryVersion];
  mockCreatePlanApi.mockReturnValue({
    downloadPdf: mockDownloadPdf,
    generate,
    get: mockReadPlanForPdf,
    getActive: jest.fn(),
    getHistory: jest.fn(),
    getLatest: jest.fn(),
    getLatestBundle: jest.fn(),
    getShoppingList: jest.fn(),
    partialRegenerate: mockPartialRegenerate,
    selectBundle: jest.fn(),
    startPlan: jest.fn(),
  } as never);
}

test("separates confirmed budget failure (with valid cheapest Toman) from price unavailability and routes budget CTA", async () => {
  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockResolvedValueOnce({
      budget_plan: null,
      comparison: {
        minimum_feasible_monthly_cost_irr: 45_000_000,
        reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND", "USER_BUDGET_BELOW_MINIMUM_FEASIBLE"],
        user_monthly_budget_irr: 25_000_000,
      },
      generation_id: "gen-budget",
      ideal_plan: null,
      outcome: "infeasible",
      plan: null,
      reason_codes: ["STRICT_BUDGET_EXCEEDED"],
      warning_codes: [],
    })
    .mockResolvedValueOnce({
      budget_plan: null,
      comparison: {
        reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND", "BUDGET_INSUFFICIENT_FOR_FEASIBLE_PLAN"],
        user_monthly_budget_irr: 25_000_000,
      },
      generation_id: "gen-price",
      ideal_plan: null,
      outcome: "live_price_unavailable",
      plan: null,
      reason_codes: ["INSUFFICIENT_PRICE_COVERAGE"],
      warning_codes: [],
    });
  installStatefulGenerateMutation();
  setupEmptyFirstPlan(generate);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  await waitFor(() => expect(screen.getByText("با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲")).toBeTruthy());
  expect(screen.getByText("کم‌هزینه‌ترین گزینه‌ای که پیدا کردم، حدود ۴٬۵۰۰٬۰۰۰ تومن در ماهه.")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "بررسی بودجه" }));
  expect(mockUpgradePush).toHaveBeenCalledWith({
    params: { section: "nutrition" },
    pathname: "/member/profile",
  });

  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));
  await waitFor(() => expect(screen.getByText("قیمت معتبرِ بعضی مواد غذایی رو ندارم. بعداً دوباره امتحان کن.")).toBeTruthy());
  expect(screen.queryByRole("button", { name: "بررسی بودجه" })).toBeNull();
  expect(screen.getByRole("button", { name: "تلاش دوباره" })).toBeTruthy();
});

test("reloads fresh inputs after 409 NUTRITION_GENERATION_INPUTS_CHANGED before sending a new POST and preserves the existing plan", async () => {
  const callOrder: string[] = [];
  const requestMock = jest.fn(async ({ path }: { path: string }) => {
    callOrder.push(`GET:${path}`);
    if (path.endsWith("/safety")) return { can_continue_onboarding: true, outcome: "standard_automatic" };
    return null;
  });
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: requestMock } as never);

  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockImplementationOnce(async () => {
      callOrder.push("POST:first");
      throw new ApiError(409, "Inputs changed", null, "NUTRITION_GENERATION_INPUTS_CHANGED", {
        requestId: "req-409-changed",
      });
    })
    .mockImplementationOnce(async () => {
      callOrder.push("POST:second");
      return {
        budget_plan: activePlan,
        generation_id: "gen-refreshed",
        ideal_plan: null,
        outcome: "success",
        plan: activePlan,
        reason_codes: [],
        warning_codes: [],
      };
    });
  installStatefulGenerateMutation();
  setupExistingPlanForRebuild(generate);

  renderPlan();
  expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));

  await waitFor(() => expect(screen.getByText("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.")).toBeTruthy());
  // Existing plan stays intact on failure.
  expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy();
  expect(generate).toHaveBeenCalledTimes(1);

  const rebuildFreshButton = screen.getByRole("button", { name: "ساخت با اطلاعات جدید" });
  act(() => {
    fireEvent.press(rebuildFreshButton);
    fireEvent.press(rebuildFreshButton);
  });

  await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
  const secondPostIdx = callOrder.indexOf("POST:second");
  expect(callOrder.indexOf("GET:/api/v1/nutrition/safety")).toBeGreaterThan(callOrder.indexOf("POST:first"));
  expect(callOrder.indexOf("GET:/api/v1/nutrition/safety")).toBeLessThan(secondPostIdx);
  expect(callOrder.indexOf("GET:/api/v1/nutrition/estimates/current")).toBeLessThan(secondPostIdx);
  expect(callOrder.indexOf("GET:/api/v1/nutrition/profile")).toBeLessThan(secondPostIdx);
});

test("stops rebuild after 409 fresh-input reload if fresh safety is blocked and shows offline copy before send", async () => {
  let safetyCalls = 0;
  const requestMock = jest.fn(async ({ path }: { path: string }) => {
    if (path.endsWith("/safety")) {
      safetyCalls += 1;
      return {
        can_continue_onboarding: false,
        outcome: "physician_manual_plan_required",
      };
    }
    return null;
  });
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: requestMock } as never);

  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockRejectedValueOnce(new ApiError(409, "Inputs changed", null, "NUTRITION_GENERATION_INPUTS_CHANGED"));
  installStatefulGenerateMutation();
  setupExistingPlanForRebuild(generate);

  const view = renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "ساخت با اطلاعات جدید" })).toBeTruthy());

  fireEvent.press(screen.getByRole("button", { name: "ساخت با اطلاعات جدید" }));
  await waitFor(() => expect(screen.getByText("برای شرایطت، برنامه باید با بررسی پزشک تنظیم بشه.")).toBeTruthy());
  expect(safetyCalls).toBe(1);
  expect(generate).toHaveBeenCalledTimes(1);
  view.unmount();

  mockConnectivityStatus = "offline";
  const offlineGenerate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>();
  setupEmptyFirstPlan(offlineGenerate);
  renderPlan();
  expect(screen.getByText("برای ساخت برنامه، اول به اینترنت وصل شو.")).toBeTruthy();
  const offlineButton = screen.getByRole("button", { name: "ساخت برنامه غذایی" });
  expect(offlineButton.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(offlineButton);
  expect(offlineGenerate).not.toHaveBeenCalled();
});

test("keeps previous plan intact when rebuild returns 201 without plan or 500 error", async () => {
  const generate = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockResolvedValueOnce({
      budget_plan: null,
      generation_id: "gen-empty-rebuild",
      ideal_plan: null,
      outcome: "success",
      plan: null,
      reason_codes: [],
      warning_codes: [],
    })
    .mockRejectedValueOnce(new ApiError(500, "Secret traceback token=xyz", null, "INTERNAL_SERVER_ERROR", {
      requestId: "req-rebuild-500",
    }));
  installStatefulGenerateMutation();
  setupExistingPlanForRebuild(generate);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));

  await waitFor(() => expect(screen.getByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeTruthy());
  expect(screen.queryByText("برنامه غذایی با اطلاعات فعلی ساخته شد.")).toBeNull();
  expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "تلاش دوباره" }));
  await waitFor(() => expect(screen.getByTestId("nutrition-generation-tracking-id").props.children).toContain("req-rebuild-500"));
  expect(screen.queryByText(/Secret traceback|token=xyz/)).toBeNull();
  expect(screen.getByText("تأییدشده توسط پزشک")).toBeTruthy();
});

test("distinguishes missing safety evaluation, hard safety block, and physician manual review without retry or purchase CTAs", async () => {
  setupEmptyFirstPlan(jest.fn());

  const missingView = render(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <NutritionPlanSection safety={null} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText("اول ارزیابی ایمنی رو کامل کن.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "تکمیل ارزیابی" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).toBeNull();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "تکمیل ارزیابی" }));
  expect(screen.getByText("برای تغییر تصمیم، اطلاعات را دوباره وارد و ابتدا ارزیابی کن.")).toBeTruthy();
  missingView.unmount();

  const hardBlockedView = render(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <NutritionPlanSection safety={{ can_continue_onboarding: false, outcome: "unsupported_or_hard_blocked" } as never} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText("با شرایط ثبت‌شده، ساخت خودکار برنامهٔ غذایی ایمن نیست.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "دیدن راهنمای ایمنی" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).toBeNull();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "دیدن راهنمای ایمنی" }));
  expect(screen.getByText("چرا ساخت خودکار متوقف شده است؟")).toBeTruthy();
  hardBlockedView.unmount();

  render(
    <SafeAreaProvider initialMetrics={{ frame: { height: 800, width: 390, x: 0, y: 0 }, insets: { bottom: 0, left: 0, right: 0, top: 0 } }}>
      <NutritionPlanSection safety={{ can_continue_onboarding: false, outcome: "physician_manual_plan_required" } as never} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText("برای شرایطت، برنامه باید با بررسی پزشک تنظیم بشه.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "تلاش دوباره" })).toBeNull();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).toBeNull();
});

test("distinguishes real subscription access (user-tapped only) from quota exceeded and server errors", async () => {
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: async () => [] } as never);
  const access = mockUseMobileEntitlements.getMockImplementation()!();
  mockUseMobileEntitlements.mockReturnValue({ ...access, hasEntitlement: () => false });
  const generateWithoutAccess = jest.fn(async () => null);
  installStatefulGenerateMutation();
  setupExistingPlanForRebuild(generateWithoutAccess);

  const view = renderPlan();
  await settlePdf();
  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));

  // Must NOT auto-open PlansScreen or send POST; shows user-tapped CTA first.
  expect(generateWithoutAccess).not.toHaveBeenCalled();
  expect(screen.getByText("برای ساخت نسخهٔ جدید، باید دسترسی تغذیه‌ات فعال باشه.")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeNull();

  fireEvent.press(screen.getByRole("button", { name: "دیدن پلن‌ها" }));
  expect(await screen.findByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeTruthy();
  view.unmount();

  // Quota exceeded (429) must NOT present as missing subscription.
  mockUseMobileEntitlements.mockReturnValue({
    ...access,
    hasEntitlement: (entitlement: string) => entitlement === "nutrition.plan.generate" || entitlement === "nutrition.plan.manage",
  });
  const generateQuota = jest.fn<(newVersion?: boolean, operationId?: string) => Promise<unknown>>()
    .mockRejectedValueOnce(new ApiError(429, "Quota exceeded", null, "ENTITLEMENT_QUOTA_EXCEEDED", {
      meta: { entitlement: "nutrition.plan.generate", reset_at: "2026-12-07T08:30:00Z" },
      requestId: "req-quota-429",
    }));
  setupExistingPlanForRebuild(generateQuota);

  renderPlan();
  await settlePdf();
  fireEvent.press(screen.getByRole("button", { name: "ساخت نسخه جدید" }));

  await waitFor(() => expect(screen.getByText("سهم ساخت برنامه غذایی برای این دوره پر شده.")).toBeTruthy());
  expect(screen.getByText(/زمان بازنشانی سهمیه:/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "دیدن پلن‌ها" })).toBeNull();
  expect(screen.queryByRole("header", { name: "بسته‌ای که به هدفت می‌خوره رو انتخاب کن" })).toBeNull();
});

test("renders generation notices legibly in both light and dark themes", async () => {
  const lightPalette = getGenerationNoticePalette("light", "warning");
  const darkPalette = getGenerationNoticePalette("dark", "warning");
  expect(lightPalette.ink).toBe(fiticianTokens.colors.petrol);
  expect(darkPalette.ink).toBe(fiticianTokens.colors.ink);
  expect(lightPalette.surface).not.toBe(darkPalette.surface);

  const schemeSpy = jest.spyOn(require("react-native"), "useColorScheme").mockReturnValue("light");
  const generate = jest.fn(async () => ({
    budget_plan: null,
    generation_id: "gen-light-budget",
    ideal_plan: null,
    outcome: "infeasible",
    plan: null,
    reason_codes: ["STRICT_BUDGET_EXCEEDED"],
    warning_codes: [],
  }));
  installStatefulGenerateMutation();
  setupEmptyFirstPlan(generate);

  renderPlan();
  fireEvent.press(screen.getByRole("button", { name: "ساخت برنامه غذایی" }));

  const notice = await screen.findByTestId("nutrition-generation-notice");
  expect(StyleSheet.flatten(notice.props.style)).toMatchObject({
    backgroundColor: lightPalette.surface,
    borderColor: lightPalette.border,
  });
  const messageText = screen.getByText("با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲");
  expect(StyleSheet.flatten(messageText.props.style)).toMatchObject({
    color: lightPalette.ink,
  });
  schemeSpy.mockRestore();
});
