import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ApiError } from "@fitician/core";
import type { BodyProgressTimelineResponse } from "@fitician/core/body-photos";

jest.mock("expo-router", () => ({ useRouter: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../entitlements/EntitlementProvider", () => ({ useMobileEntitlements: jest.fn() }));
jest.mock("./bodyPhotoApi", () => ({ createBodyPhotoApi: jest.fn() }));
jest.mock("./bodyPhotoPrivateMedia", () => ({
  createPrivateBodyPhotoClient: jest.fn(() => null),
  loadPrivateBodyPhotoUris: jest.fn().mockResolvedValue({
    back: "file:///private/back.jpg",
    front: "file:///private/front.jpg",
    side: "file:///private/side.jpg",
  } as never),
}));

import { useRouter } from "expo-router";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { createBodyPhotoApi } from "./bodyPhotoApi";
import { BodyAnalysisHistoryScreen } from "./BodyAnalysisHistoryScreen";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockUseRouter = jest.mocked(useRouter);
const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockUseMobileEntitlements = jest.mocked(useMobileEntitlements);
const mockCreateBodyPhotoApi = jest.mocked(createBodyPhotoApi);

function buildTimeline(): BodyProgressTimelineResponse {
  return {
    schema_version: "1.0",
    items: [
      {
        session: {
          id: "incomplete-1",
          cycle_id: null,
          purpose: "progress_check",
          state: "uploading",
          submitted_at: null,
          created_at: "2026-09-08T10:00:00Z",
          updated_at: "2026-09-08T10:00:00Z",
        },
        photos: [{ view: "front" }],
        analysis: null,
        snapshot: null,
        comparison: null,
        review_state: {
          coach: { decision: null },
          doctor: { decision: null },
        },
      },
      {
        session: {
          id: "latest-1",
          cycle_id: null,
          purpose: "initial_plan",
          state: "completed",
          submitted_at: "2026-09-07T10:00:00Z",
          created_at: "2026-09-07T10:00:00Z",
          updated_at: "2026-09-07T10:00:00Z",
        },
        photos: [{ view: "front" }, { view: "side" }, { view: "back" }],
        analysis: { result_version: 2 },
        snapshot: {
          weight_kg: 76.5,
          waist_circumference_cm: 82,
          shoulder_circumference_cm: 112,
          hip_circumference_cm: 99,
        },
        comparison: {
          previous_session_date: "2026-08-20T10:00:00Z",
          current_session_date: "2026-09-07T10:00:00Z",
          interval_days: 18,
          before_photos: [{ view: "front" }],
          after_photos: [{ view: "front" }],
          normalized_result: {
            schema_version: "2.0",
            previous_session_date: "2026-08-20T10:00:00Z",
            current_session_date: "2026-09-07T10:00:00Z",
            interval_days: 18,
            measurement_deltas: [],
            visual_transitions: [{ body_area: "shoulders", state: "improved", change_confidence: 0.9 }],
          },
        },
        review_state: {
          coach: { decision: "approved" },
          doctor: { decision: null },
        },
      },
    ],
  } as unknown as BodyProgressTimelineResponse;
}

const populatedTimeline = buildTimeline();
let timelineResponse: BodyProgressTimelineResponse = populatedTimeline;
let mockDeleteSession: jest.Mock;

function renderHistory() {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { height: 800, width: 390, x: 0, y: 0 },
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
    }}>
      <BodyAnalysisHistoryScreen tabRoot />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  timelineResponse = populatedTimeline;
  mockPush.mockClear();
  mockReplace.mockClear();
  mockUseRouter.mockReturnValue({ push: mockPush, replace: mockReplace } as never);
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn(),
    request: jest.fn(),
    upload: jest.fn(),
    user: null,
  } as never);
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: (entitlement) => entitlement === "body_analysis.run",
    loading: false,
    quotaFor: () => ({
      entitlement: "body_analysis.run",
      limit: 1,
      remaining: 1,
      reset_at: "2026-09-15T10:00:00Z",
      used: 0,
      window_days: 7,
    }),
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: {} as never,
  });
  mockDeleteSession = jest.fn(() => Promise.resolve());
  mockCreateBodyPhotoApi.mockReturnValue({
    deleteSession: mockDeleteSession,
    getTimeline: jest.fn<() => Promise<BodyProgressTimelineResponse>>().mockImplementation(
      async () => timelineResponse,
    ),
  } as never);
});

test("renders the web-parity populated landing hierarchy and timeline", async () => {
  renderHistory();

  expect(await screen.findByText("آنالیز هوشمند ترکیب و فرم بدن")).toBeTruthy();
  expect(screen.getByText("Body Analysis")).toBeTruthy();
  expect(screen.getByText("عکس‌ها و اندازه‌های بدنت رو کنار هم ببین و روند تغییراتت رو دنبال کن.")).toBeTruthy();
  expect(screen.getByText("اختیاریه. می‌تونی عکس‌های استاندارد بدن رو اضافه کنی تا اطلاعات بیشتری برای تنظیم برنامه‌ات داشته باشیم.")).toBeTruthy();
  expect(screen.getByText("حریم خصوصی عکس‌ها")).toBeTruthy();
  expect(screen.getByText("راهنمای استاندارد Ghost")).toBeTruthy();
  expect(screen.getByText("دورسنجی و تحلیل روند")).toBeTruthy();
  expect(screen.getByText("جلسه جدید آنالیز بدن")).toBeTruthy();
  expect(screen.getByText("۲ جلسه تحلیل ثبت‌شده")).toBeTruthy();
  expect(screen.getByRole("button", { name: "شروع جلسه عکس" })).toBeTruthy();
  expect(screen.getByRole("header", { name: "نشست‌های ناتمام" })).toBeTruthy();
  expect(screen.getByRole("header", { name: "بدن من در گذر زمان" })).toBeTruthy();
  expect(screen.getByText("آخرین اسکن")).toBeTruthy();
  expect(screen.getByText("وزن ثبت‌شده")).toBeTruthy();
  expect(screen.getByText("دور کمر")).toBeTruthy();
  expect(screen.getByText("دور شانه")).toBeTruthy();
  expect(screen.getByText("دور باسن")).toBeTruthy();
  expect(screen.getByText("مقایسه پیشرفت")).toBeTruthy();
  expect(screen.getByText("قبل و بعد")).toBeTruthy();

  expect(screen.queryByText("تاریخچه و روند پیشرفت")).toBeNull();
  expect(screen.queryByText("آخرین وضعیت تحلیل")).toBeNull();
  expect(screen.queryByText("نتیجه آخرین نشست آماده است")).toBeNull();
});

test("keeps the hero visible while the timeline is loading", async () => {
  let resolveTimeline: (value: BodyProgressTimelineResponse) => void = () => undefined;
  const pendingTimeline = new Promise<BodyProgressTimelineResponse>((resolve) => {
    resolveTimeline = resolve;
  });
  mockCreateBodyPhotoApi.mockReturnValue({
    deleteSession: mockDeleteSession,
    getTimeline: jest.fn(() => pendingTimeline),
  } as never);

  renderHistory();

  expect(await screen.findByText("Body Analysis")).toBeTruthy();
  expect(screen.getAllByRole("progressbar").length).toBeGreaterThan(0);

  resolveTimeline(populatedTimeline);
  expect(await screen.findByText("جلسه جدید آنالیز بدن")).toBeTruthy();
});

test("keeps the hero visible and offers retry after a timeline error", async () => {
  mockCreateBodyPhotoApi.mockReturnValue({
    deleteSession: mockDeleteSession,
    getTimeline: jest.fn(async () => {
      throw new ApiError(
        503,
        "private provider detail",
        null,
        "BODY_ANALYSIS_PROVIDER_UNAVAILABLE",
        { requestId: "body-member-1" },
      );
    }),
  } as never);

  renderHistory();

  expect(await screen.findByText("Body Analysis")).toBeTruthy();
  expect(await screen.findByText("تاریخچه تحلیل بدن در دسترس نیست")).toBeTruthy();
  expect(screen.getByText("فعلاً نمی‌تونیم تحلیل بدن رو انجام بدیم. بعداً دوباره امتحان کن.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "تلاش دوباره" })).toBeTruthy();
  expect(screen.queryByText("private provider detail")).toBeNull();
  expect(screen.queryByText("body-member-1")).toBeNull();
});

test("preserves start, resume, and result navigation", async () => {
  renderHistory();
  await screen.findByText("جلسه جدید آنالیز بدن");

  fireEvent.press(screen.getByRole("button", { name: "شروع جلسه عکس" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه نشست" }));
  fireEvent.press(screen.getByRole("button", { name: "مشاهده نتیجه" }));

  expect(mockPush).toHaveBeenNthCalledWith(1, {
    pathname: "/member/body-analysis-capture",
    params: { fresh: "1" },
  });
  expect(mockPush).toHaveBeenNthCalledWith(2, {
    pathname: "/member/body-analysis-capture",
    params: { sessionId: "incomplete-1" },
  });
  expect(mockPush).toHaveBeenNthCalledWith(3, "/member/body-analysis-result/latest-1");
});

test("uses a dedicated delete dialog and keeps deletion semantics", async () => {
  renderHistory();
  await screen.findByText("جلسه جدید آنالیز بدن");

  fireEvent.press(screen.getByRole("button", { name: "حذف تحلیل" }));
  expect(screen.getByRole("header", { name: "می‌خوای این تحلیل رو حذف کنی؟" })).toBeTruthy();
  expect(screen.getByText("تکمیل‌شده")).toBeTruthy();
  expect(screen.getByRole("button", { name: "نگه‌داشتن جلسه" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "حذف دائمی" })).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "نگه‌داشتن جلسه" }));
  expect(screen.queryByRole("header", { name: "می‌خوای این تحلیل رو حذف کنی؟" })).toBeNull();

  fireEvent.press(screen.getByRole("button", { name: "حذف تحلیل" }));
  fireEvent.press(screen.getByRole("button", { name: "حذف دائمی" }));
  await waitFor(() => expect(mockDeleteSession).toHaveBeenCalledWith("latest-1"));
});

test("renders the web empty state with scanner visual, steps, and capture CTA", async () => {
  timelineResponse = { schema_version: "1.0", items: [] };
  renderHistory();

  expect(await screen.findByText("هنوز عکسی ثبت نکردی")).toBeTruthy();
  expect(screen.getByText("برای شروع تحلیل، از بدن خود در حالت ایستاده عکس‌های استاندارد بگیر.")).toBeTruthy();
  expect(screen.getByText("عکاسی ۳ زاویه")).toBeTruthy();
  expect(screen.getByText("برش امن چهره")).toBeTruthy();
  expect(screen.getByText("تحلیل و دورسنجی")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ثبت عکس‌های جدید" })).toBeTruthy();
  expect(screen.queryByText("جلسه جدید آنالیز بدن")).toBeNull();
});

test("keeps history visible but disables a fresh analysis without access", async () => {
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: () => false,
    loading: false,
    quotaFor: () => null,
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: {} as never,
  });

  renderHistory();
  expect(await screen.findByText("آنالیز هوشمند ترکیب و فرم بدن")).toBeTruthy();
  const start = screen.getByRole("button", { name: "شروع جلسه عکس" });
  expect(start.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(start);
  expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({
    pathname: "/member/body-analysis-capture",
  }));
  expect(screen.getByText("برای شروع تحلیل بدن، دسترسی فعال لازم است.")).toBeTruthy();
});

test("shows the rolling quota reset before a fresh analysis", async () => {
  mockUseMobileEntitlements.mockReturnValue({
    error: null,
    hasEntitlement: () => true,
    loading: false,
    quotaFor: () => ({
      entitlement: "body_analysis.run",
      limit: 1,
      remaining: 0,
      reset_at: "2026-09-15T10:00:00Z",
      used: 1,
      window_days: 7,
    }),
    refresh: jest.fn(),
    retry: jest.fn(),
    snapshot: {} as never,
  });

  timelineResponse = { schema_version: "1.0", items: [] };
  renderHistory();
  expect(await screen.findByText(/سهم هفتگی تحلیل بدن مصرف شده است؛ دسترسی بعدی از/)).toBeTruthy();
  expect(screen.getByText(/۲۴ شهریور ۱۴۰۵/)).toBeTruthy();
});
