import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { StyleSheet } from "react-native";
import type { ReactTestInstance } from "react-test-renderer";

const mockPush = jest.fn();
const mockRequest = jest.fn<(req: { method?: string; path: string }) => Promise<unknown>>();
jest.mock("expo-router", () => ({ useRouter: jest.fn(() => ({ push: mockPush })) }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../auth/MobileAuthProvider", () => ({
  useMobileAuth: jest.fn(() => ({ download: jest.fn(), request: mockRequest, user: null })),
}));

import { useMobileAuth } from "../auth/MobileAuthProvider";
const mockUseMobileAuth = jest.mocked(useMobileAuth);

beforeEach(() => {
  jest.clearAllMocks();
  mockUseMobileAuth.mockReturnValue({ download: jest.fn(), request: mockRequest, user: null } as never);
});

function findAncestorStyle(node: ReactTestInstance, key: string): Record<string, unknown> {
  let current = node.parent;
  while (current !== null) {
    const style = StyleSheet.flatten(current.props.style) as Record<string, unknown> | undefined;
    if (style?.[key] !== undefined) return style;
    current = current.parent;
  }
  throw new Error(`Ancestor style ${key} not found`);
}

import { NutritionDoctorSupervision } from "./NutritionDoctorSupervision";

test("shows the compact doctor card without inventing pending plan state", () => {
  render(<NutritionDoctorSupervision plan={null} />);

  const disclosure = screen.getByRole("button", { name: "تحت نظر پزشک" });
  expect(screen.getByText("خدمات و وضعیت بررسی پزشکی در یک نگاه")).toBeTruthy();
  expect(screen.queryByText("پس از ساخت برنامه")).toBeNull();
  fireEvent.press(disclosure);

  expect(screen.getByText("مکمل‌های من")).toBeTruthy();
  expect(screen.getByText("آزمایشات من")).toBeTruthy();
  expect(screen.getByText("تأیید برنامه غذایی")).toBeTruthy();
  expect(screen.getByText("راهنمایی‌های پزشک")).toBeTruthy();
  expect(screen.getByText("پس از ساخت برنامه")).toBeTruthy();
  expect(findAncestorStyle(screen.getByText("مکمل‌های من"), "flexDirection")).toMatchObject({ flexDirection: "row" });

  fireEvent.press(screen.getByRole("button", { name: "مکمل‌های من" }));
  expect(mockPush).toHaveBeenCalledWith("/member/nutrition-supplements");
  fireEvent.press(screen.getByRole("button", { name: "آزمایشات من" }));
  expect(mockPush).toHaveBeenCalledWith("/member/nutrition-labs");
});

test("renders standard nutrition plans as not requiring physician review", () => {
  render(<NutritionDoctorSupervision plan={{ physician_review_required: false } as never} />);

  fireEvent.press(screen.getByRole("button", { name: "تحت نظر پزشک" }));
  expect(screen.getByText("بررسی پزشک لازم نیست")).toBeTruthy();
  expect(screen.queryByText("در انتظار تأیید پزشک")).toBeNull();
  expect(screen.queryByText("در انتظار پزشک")).toBeNull();
  expect(screen.queryByText("ارتباط با پزشک")).toBeNull();
  expect(screen.queryByText("پزشک چه تغییراتی داد؟")).toBeNull();
});

test("renders physician chat and change summary rows in exact order without duplicate chat button", async () => {
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn(),
    request: mockRequest,
    user: { id: "member-1" },
  } as never);

  // 1. Unassigned before approval
  mockRequest.mockResolvedValue({
    available: false,
    messages: [],
    older_cursor: null,
    review_id: "rev-1",
    specialist_display_name: null,
    unread_count: 0,
    viewer_id: "member-1",
  });
  const pendingPlan = {
    id: "plan-1",
    is_preview: false,
    lifecycle_status: "pending_physician_review",
    physician_approved: false,
    physician_review_required: true,
    physician_supervision_eligible: true,
    review_status: "pending",
  } as never;

  const v1 = render(<NutritionDoctorSupervision plan={pendingPlan} />);
  fireEvent.press(screen.getByRole("button", { name: "تحت نظر پزشک" }));

  // No standalone duplicate "گفت‌وگو درباره برنامه" panel outside the row
  expect(screen.queryByText("گفت‌وگو درباره برنامه")).toBeNull();
  expect(screen.getByText("ارتباط با پزشک")).toBeTruthy();
  expect(screen.getByText("بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی.")).toBeTruthy();
  expect(screen.getByText("پزشک چه تغییراتی داد؟")).toBeTruthy();
  expect(screen.getByText("بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی.")).toBeTruthy();
  v1.unmount();

  // 2. Assigned BEFORE approval -> active with real physician name & unread badge, opens single embedded chat
  mockRequest.mockResolvedValue({
    available: true,
    messages: [
      { body: "سلام، در حال بررسی برنامه هستم.", created_at: "2026-08-01T10:00:00Z", id: "m-1", sender_id: "dr-1" },
    ],
    older_cursor: null,
    review_id: "rev-1",
    specialist_display_name: "دکتر سارا نادری",
    unread_count: 1,
    viewer_id: "member-1",
  });
  const v2 = render(<NutritionDoctorSupervision plan={pendingPlan} />);
  fireEvent.press(screen.getByRole("button", { name: "تحت نظر پزشک" }));

  expect(await screen.findByText("دکتر سارا نادری")).toBeTruthy();
  expect(screen.getByLabelText("1 پیام خوانده‌نشده")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "ارتباط با پزشک" }));
  expect(await screen.findByTestId("physician-chat-drawer")).toBeTruthy();
  expect(await screen.findByText("سلام، در حال بررسی برنامه هستم.")).toBeTruthy();
  v2.unmount();

  // 3. Approved -> shows real diff, no_changes, and baseline_unavailable distinctly
  const approvedPlan = {
    id: "plan-approved-1",
    is_preview: false,
    lifecycle_status: "ready_to_start",
    physician_approved: true,
    physician_display_name: "دکتر مریم کریمی",
    physician_review_required: true,
    physician_supervision_eligible: true,
    review_status: "approved",
  };

  mockRequest.mockImplementation(async (req) => {
    if (req.path.includes("/physician-changes")) {
      return {
        baseline_plan_id: "plan-base",
        changes: [
          {
            change_type: "quantity_changed",
            day_index: 0,
            day_label_en: "Saturday",
            day_label_fa: "شنبه",
            meal_label_en: "Dinner",
            meal_label_fa: "شام",
            summary_en: "Saturday Dinner: Rice changed from 180 to 130 g.",
            summary_fa: "شام شنبه: مقدار برنج از ۱۸۰ به ۱۳۰ گرم تغییر کرد.",
          },
        ],
        physician_display_name: "دکتر مریم کریمی",
        physician_note: "برنج شام تنظیم شد.",
        plan_id: "plan-approved-1",
        status: "changed",
      };
    }
    return {
      available: true,
      messages: [],
      older_cursor: null,
      review_id: "rev-1",
      specialist_display_name: "دکتر مریم کریمی",
      unread_count: 0,
      viewer_id: "member-1",
    };
  });

  const v3 = render(<NutritionDoctorSupervision plan={approvedPlan as never} />);
  fireEvent.press(screen.getByRole("button", { name: "تحت نظر پزشک" }));
  fireEvent.press(screen.getByRole("button", { name: "پزشک چه تغییراتی داد؟" }));
  expect(await screen.findByText(/شام شنبه: مقدار برنج از ۱۸۰ به ۱۳۰ گرم تغییر کرد\./)).toBeTruthy();
  expect(screen.getByText("برنج شام تنظیم شد.")).toBeTruthy();
  v3.unmount();

  // 4. Baseline unavailable vs no_changes
  mockRequest.mockImplementation(async (req) => {
    if (req.path.includes("/physician-changes")) {
      return { changes: [], plan_id: "plan-legacy", status: "baseline_unavailable" };
    }
    return { available: false, messages: [], older_cursor: null, review_id: null, unread_count: 0, viewer_id: "member-1" };
  });
  const v4 = render(<NutritionDoctorSupervision plan={{ ...approvedPlan, id: "plan-legacy" } as never} />);
  fireEvent.press(screen.getByRole("button", { name: "تحت نظر پزشک" }));
  fireEvent.press(screen.getByRole("button", { name: "پزشک چه تغییراتی داد؟" }));
  expect(await screen.findByText("جزئیات تغییرات این نسخه در دسترس نیست.")).toBeTruthy();
  expect(screen.queryByText("پزشکت برنامه رو بررسی کرد و تغییری نداد.")).toBeNull();
  await waitFor(() => expect(mockRequest).toHaveBeenCalled());
  v4.unmount();
});
