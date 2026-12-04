import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppState, Platform } from "react-native";

import { ApiError } from "@fitician/core";

jest.mock("expo-router", () => ({ useRouter: jest.fn(), useLocalSearchParams: jest.fn() }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../entitlements/EntitlementProvider", () => ({ useMobileEntitlements: jest.fn() }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(() => Promise.resolve(null)), setItemAsync: jest.fn(() => Promise.resolve()) }));
jest.mock("../config/nativeRuntimeConfig", () => ({ getMobileRuntimeConfig: () => ({environment: "development"}) }));
jest.mock("./billingApi", () => ({ createBillingApi: jest.fn() }));
jest.mock("./purchaseService", () => ({ createPurchaseService: jest.fn() }));
jest.mock("../config/nativeRuntimeConfig", () => ({ getMobileRuntimeConfig: jest.fn() }));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
}));

import { useLocalSearchParams, useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { getMobileRuntimeConfig } from "../config/nativeRuntimeConfig";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { createBillingApi } from "./billingApi";
import { createPurchaseService } from "./purchaseService";
import { PlansScreen } from "./PlansScreen";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockInvalidate = jest.fn(async () => undefined);
const mockUseRouter = jest.mocked(useRouter);
const mockUseAuth = jest.mocked(useMobileAuth);
const mockUseEntitlements = jest.mocked(useMobileEntitlements);
const mockCreateBillingApi = jest.mocked(createBillingApi);
const mockCreatePurchaseService = jest.mocked(createPurchaseService);
const mockGetOffers = jest.fn();
const mockCreateOrder = jest.fn();
const mockCreateCheckout = jest.fn();
const mockCompleteCheckout = jest.fn();
const mockRefresh = jest.fn();
const mockGetCheckoutMethods = jest.fn();
const mockGetPendingCheckouts = jest.fn();
const mockVerifyPayment = jest.fn();

function configureRuntime(environment: string, externalBillingEnabled: boolean) {
  jest.mocked(getMobileRuntimeConfig).mockReturnValue({
    environment, externalBillingEnabled, billingDistribution: externalBillingEnabled ? "direct" : "store",
  } as never);
}

const offer = (overrides: Record<string, unknown> = {}) => ({
    currency: "IRR",
    duration_weeks: 4,
    entitlements: ["training.plan.generate"],
    is_available: true,
    offer_code: "training_4w",
    package_code: "training",
    price_irr: 125000,
    quota_policies: [{ entitlement: "body_analysis.run", limit: 1, window_days: 7 }],
    ...overrides,
});

const packageCodes = ["training", "training_coach", "nutrition", "nutrition_physician", "complete", "complete_care"] as const;
const offers = packageCodes.flatMap((packageCode) => [4, 6, 8].map((duration) => offer({
  duration_weeks: duration,
  offer_code: `${packageCode}_${duration}w`,
  package_code: packageCode,
  price_irr: duration * 100_000,
})));

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockInvalidate.mockClear();
  jest.mocked(useLocalSearchParams).mockReturnValue({});
  jest.mocked(useQueryClient).mockReturnValue({ invalidateQueries: mockInvalidate } as never);
  mockRefresh.mockClear();
  mockGetOffers.mockReset();
  mockCreateOrder.mockReset();
  mockCreateCheckout.mockReset();
  mockCompleteCheckout.mockReset();
  mockGetCheckoutMethods.mockReset().mockResolvedValue({ providers: ["tetrapay"], default_provider: "tetrapay" } as never);
  mockGetPendingCheckouts.mockReset().mockResolvedValue([] as never);
  mockVerifyPayment.mockReset();
  configureRuntime("development", false);
  mockUseRouter.mockReturnValue({ push: mockPush, replace: mockReplace } as never);
  mockUseAuth.mockReturnValue({ request: jest.fn(), status: "signed_in", user: { id: "member-1" } } as never);
  mockUseEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: () => true,
    loading: false,
    quotaFor: () => null,
    refresh: mockRefresh,
    retry: jest.fn(),
    snapshot: { active_packages: ["launch_trial"], entitlements: { granted: [], quotas: [] }, grants: [], primary_package: "launch_trial", trial: { active: true, ends_at: "2026-09-30T12:00:00Z" } },
  } as never);
  mockGetOffers.mockResolvedValue(offers as never);
  mockCreateOrder.mockResolvedValue({ id: "order-1", provider: "fake" } as never);
  mockCreateCheckout.mockResolvedValue({
    checkout_kind: "redirect",
    checkout_url: "/billing/checkout-result",
    order_id: "order-1",
    provider: "fake",
    provider_product_id: null,
    provider_reference: "fake-payment:transaction-1",
    transaction_id: "transaction-1",
  } as never);
  mockCompleteCheckout.mockResolvedValue({ verified: true, order_id: "order-1" } as never);
  mockCreateBillingApi.mockReturnValue({
    getCheckoutMethods: mockGetCheckoutMethods,
    getPendingCheckouts: mockGetPendingCheckouts,
    createCheckout: mockCreateCheckout,
    createOrder: mockCreateOrder,
    getOffers: mockGetOffers,
    getOrder: jest.fn(),
    getOrders: jest.fn(),
    verifyPayment: mockVerifyPayment,
  } as never);
  mockCreatePurchaseService.mockReturnValue({ completeCheckout: mockCompleteCheckout } as never);
});

test("direct Android buys with TetraPay and refreshes access after foreground verification", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "android");
  let foreground: (() => void) | undefined;
  const listener = jest.spyOn(AppState, "addEventListener").mockImplementation((_event, handle) => {
    foreground = () => handle("active");
    return { remove: jest.fn() };
  });
  try {
    configureRuntime("production", true);
    jest.mocked(useLocalSearchParams).mockReturnValue({
      required: "training.plan.generate", planId: "workout-preview", reason: "day",
    });
    mockCreateOrder.mockResolvedValue({ id: "order-1", provider: "tetrapay" } as never);
    const checkout = {
      order_id: "order-1",
      checkout_kind: "redirect", provider: "tetrapay", provider_reference: "reference",
      transaction_id: "transaction-1", checkout_url: "https://sandbox.tetra98.com/pay/example",
    };
    mockCreateCheckout.mockResolvedValue(checkout as never);
    mockCompleteCheckout.mockResolvedValue(null as never);
    renderPlans();
    const buyButton = await screen.findByRole("button", { name: "خرید تمرین هوشمند، ۴ هفته" });
    await waitFor(() => expect(buyButton).toBeEnabled());
    fireEvent.press(buyButton);
    await waitFor(() => expect(mockCompleteCheckout).toHaveBeenCalledWith(checkout));
    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ provider: "tetrapay" }));
    expect(await screen.findByText("پرداخت در انتظار تأیید")).toBeTruthy();

    mockRefresh.mockClear();
    mockGetPendingCheckouts.mockResolvedValue([checkout] as never);
    mockVerifyPayment.mockResolvedValue({ verified: false, order_id: "order-1", order_status: "pending" } as never);
    foreground?.();
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(screen.getByText("پرداخت در انتظار تأیید")).toBeTruthy();
    expect(screen.queryByText("دسترسی‌ات فعاله")).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();

    mockRefresh.mockClear();
    mockVerifyPayment.mockResolvedValue({ verified: true, order_id: "order-1", order_status: "paid" } as never);
    foreground?.();
    await waitFor(() => expect(mockVerifyPayment).toHaveBeenCalledWith("tetrapay", { transaction_id: "transaction-1" }));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: "/member/workouts",
      params: { planId: "workout-preview" },
    }));
  } finally {
    listener.mockRestore();
    platform.restore();
  }
});

test("direct Android distinguishes a missing gateway from the version restriction", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "android");
  const listener = jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: jest.fn() });
  try {
    configureRuntime("production", true);
    mockGetCheckoutMethods.mockResolvedValue({ providers: [], default_provider: null } as never);
    renderPlans();
    expect(await screen.findByText("درگاه پرداخت فعلاً در دسترس نیست. کمی بعد دوباره امتحان کن.")).toBeTruthy();
    expect(screen.queryByText("خرید در این نسخه فعال نیست")).toBeNull();
  } finally {
    listener.mockRestore();
    platform.restore();
  }
});

test("release without external billing shows the version restriction", async () => {
  configureRuntime("production", false);
  renderPlans();
  expect(await screen.findByText("خرید در این نسخه فعال نیست")).toBeTruthy();
  expect(mockGetCheckoutMethods).not.toHaveBeenCalled();
});

function renderPlans() {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { height: 800, width: 400, x: 0, y: 0 },
        insets: { bottom: 0, left: 0, right: 0, top: 0 },
      }}
    >
      <PlansScreen />
    </SafeAreaProvider>,
  );
}

test("groups package cards by category and keeps three durations inside each card", async () => {
  renderPlans();

  expect(await screen.findByTestId("billing-package-training")).toBeTruthy();
  expect(screen.getByTestId("billing-package-training_coach")).toBeTruthy();
  expect(screen.getAllByText("۴ هفته")).toHaveLength(2);
  expect(screen.getAllByText("۶ هفته")).toHaveLength(2);
  expect(screen.getAllByText("۸ هفته")).toHaveLength(2);

  fireEvent.press(screen.getByRole("button", { name: "تغذیه" }));
  expect(screen.getByTestId("billing-package-nutrition")).toBeTruthy();
  expect(screen.getByTestId("billing-package-nutrition_physician")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "کامل" }));
  expect(screen.getByTestId("billing-package-complete")).toBeTruthy();
  expect(screen.getByTestId("billing-package-complete_care")).toBeTruthy();
  expect(screen.getByText("کامل‌ترین بسته")).toBeTruthy();
});

test("changes selected duration price and quota before checkout", async () => {
  renderPlans();

  await screen.findByTestId("billing-package-training");
  expect(screen.getAllByText("۴۰۰٬۰۰۰ IRR").length).toBeGreaterThan(0);
  expect(screen.getAllByText("تا ۴ Body Analysis در طول دوره — هفته‌ای ۱ بار").length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "مدت ۶ هفته برای تمرین هوشمند" }));
  expect(screen.getAllByText("۶۰۰٬۰۰۰ IRR").length).toBeGreaterThan(0);
  expect(screen.getAllByText("تا ۶ Body Analysis در طول دوره — هفته‌ای ۱ بار").length).toBeGreaterThan(0);
  expect(screen.getByText("دوره آزمایشی")).toBeTruthy();
  expect(screen.getByText(/پایان دوره آزمایشی/)).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "خرید تمرین هوشمند، ۶ هفته" }));

  await waitFor(() => expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({
    offer_code: "training_6w",
    provider: "fake",
  })));
  expect(mockCreateOrder.mock.calls[0]?.[0]).not.toHaveProperty("amount_irr");
  expect(mockCreateCheckout).toHaveBeenCalledWith("order-1", { provider: "fake" });
  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
});

test("disables an unavailable selected offer and expands features inline", async () => {
  mockGetOffers.mockResolvedValue([
    offer(),
    offer({ duration_weeks: 6, is_available: false, offer_code: "training_6w", price_irr: 180000 }),
    offer({ duration_weeks: 8, offer_code: "training_8w", price_irr: 240000 }),
  ] as never);
  renderPlans();

  await screen.findByTestId("billing-package-training");
  expect(screen.queryByText("ویدئوی اجرای حرکات، نکات مهم و حرکات جایگزین")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "مشاهده همه امکانات تمرین هوشمند" }));
  expect(screen.getByText("ویدئوی اجرای حرکات، نکات مهم و حرکات جایگزین")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "مدت ۶ هفته برای تمرین هوشمند" }));
  expect(screen.getByRole("button", { name: "خرید تمرین هوشمند، ۶ هفته" })).toBeDisabled();
  expect(screen.getByText("این بسته فعلاً برای خرید در دسترس نیست")).toBeTruthy();
});

test("defaults to the current package category and marks its card active", async () => {
  mockUseEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: () => true,
    loading: false,
    quotaFor: () => null,
    refresh: mockRefresh,
    retry: jest.fn(),
    snapshot: { active_packages: ["complete_care"], entitlements: { granted: [], quotas: [] }, grants: [], primary_package: "complete_care", trial: { active: false, ends_at: null } },
  } as never);

  renderPlans();

  expect(await screen.findByTestId("billing-package-complete_care")).toBeTruthy();
  expect(screen.getAllByText("کامل حرفه‌ای").length).toBeGreaterThan(0);
  expect(screen.getAllByText("فعال").length).toBeGreaterThan(0);
  expect(screen.queryByTestId("billing-package-training")).toBeNull();
});

test("shows the shared member billing error instead of a generic load message", async () => {
  mockGetOffers.mockImplementationOnce(() => Promise.reject(new ApiError(
    503,
    "provider secret",
    null,
    "BILLING_PROVIDER_UNAVAILABLE",
    { requestId: "billing-member-1" },
  )));

  renderPlans();

  expect(await screen.findByText("درگاه پرداخت فعلاً در دسترس نیست. کمی بعد دوباره امتحان کن.")).toBeTruthy();
  expect(screen.queryByText("provider secret")).toBeNull();
  expect(screen.queryByText("billing-member-1")).toBeNull();
});

test("returns to the same nutrition preview after a verified checkout", async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({
    required: "nutrition.plan.generate",
    planId: "nutrition-preview",
    reason: "pdf",
  });
  renderPlans();
  const offerCard = await screen.findByTestId("billing-package-nutrition");
  expect(offerCard).toBeTruthy();
  expect(screen.queryByTestId("billing-package-training")).toBeNull();

  fireEvent.press(screen.getByRole("button", { name: /خرید تغذیه هوشمند/ }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
    pathname: "/member/nutrition-plan",
    params: { planId: "nutrition-preview" },
  }));
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["nutrition"] });
});
