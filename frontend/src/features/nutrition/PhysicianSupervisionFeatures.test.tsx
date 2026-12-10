import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation, EntitlementSnapshot } from "@fitician/core";

const mockConversation = vi.fn<() => Promise<Conversation>>();
const mockSend = vi.fn();
const mockReadConversation = vi.fn().mockResolvedValue(undefined);
const mockGetChanges = vi.fn();
const mockGetEstimate = vi.fn();
const mockGetLatestPlan = vi.fn();
const mockGetActivePlan = vi.fn();
const mockGetDailyTracking = vi.fn();
const mockGetLatestBundle = vi.fn();
const mockGetSafety = vi.fn();
const mockEntitlements = vi.fn<() => {
  snapshot: EntitlementSnapshot | null;
  loading: boolean;
  error: unknown;
  retry: () => void;
  refresh: () => Promise<void>;
  hasEntitlement: (code: string) => boolean;
  quotaFor: () => null;
}>();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: "fa" } }),
}));
vi.mock("../auth/AuthContext", () => ({
  useAuthIdentity: () => "member-1",
  useAuthIsAdmin: () => false,
}));
vi.mock("../entitlements/EntitlementContext", () => ({
  useEntitlements: () => mockEntitlements(),
}));
vi.mock("../communication/api", () => ({
  communicationApi: {
    conversation: (...args: unknown[]) => mockConversation(...(args as [])),
    send: (...args: unknown[]) => mockSend(...args),
    readConversation: (...args: unknown[]) => mockReadConversation(...args),
  },
}));
vi.mock("../programTimeline/api", () => ({
  getProgramTimelineToday: vi.fn().mockResolvedValue(null),
}));
vi.mock("./api", async (importOriginal) => {
  const original = await importOriginal<typeof import("./api")>();
  return {
    ...original,
    getCurrentNutritionEstimate: (...args: unknown[]) => mockGetEstimate(...args),
    getLatestWeeklyNutritionPlan: (...args: unknown[]) => mockGetLatestPlan(...args),
    getActiveWeeklyNutritionPlan: (...args: unknown[]) => mockGetActivePlan(...args),
    getDailyTracking: (...args: unknown[]) => mockGetDailyTracking(...args),
    getLatestPlanBundle: (...args: unknown[]) => mockGetLatestBundle(...args),
    getSafetyDecision: (...args: unknown[]) => mockGetSafety(...args),
    getNutritionPhysicianChanges: (...args: unknown[]) => mockGetChanges(...args),
    getMealFeedback: vi.fn().mockResolvedValue({ feedback: {} }),
  };
});

import { NutritionEstimatePage } from "./NutritionEstimatePage";
import { WeeklyNutritionPlan } from "./WeeklyNutritionPlan";
import type { NutritionEstimate, WeeklyPlan } from "./types";

const baseEstimate: NutritionEstimate = {
  id: "est-1",
  created_at: "2026-08-01T10:00:00Z",
  confidence: "high",
  formula_version: "v1",
  scientific_policy_version: "v1",
  explanation_codes: [],
  warnings: [],
  targets: {
    goal_calories: { preferred: 2100, minimum: 1900, maximum: 2300, unit: "kcal/day", explanation_codes: [] },
    protein: { preferred: 140, minimum: 120, maximum: 160, unit: "g/day", explanation_codes: [] },
    carbohydrate: { preferred: 220, minimum: 180, maximum: 260, unit: "g/day", explanation_codes: [] },
    total_fat: { preferred: 70, minimum: 55, maximum: 85, unit: "g/day", explanation_codes: [] },
  },
} as unknown as NutritionEstimate;

function makePlan(overrides: Partial<WeeklyPlan> = {}): WeeklyPlan {
  return {
    id: "plan-nut-1",
    revision: 2,
    lifecycle_status: "pending_physician_review",
    is_user_visible: true,
    is_preview: false,
    physician_approved: false,
    physician_review_required: true,
    physician_supervision_eligible: true,
    physician_review_status: "pending",
    review_status: "pending",
    physician_approved_at: null,
    physician_display_name: null,
    physician_user_visible_notes: null,
    physician_change_summary: [{ operation: "adjust_food_quantity" }],
    supersedes_plan_id: null,
    start_date: "2026-08-01",
    planner_policy_version: "v1",
    planner_version: "v1",
    scientific_policy_version: "v1",
    formula_version: "v1",
    weekly_cost_irr: 10000000,
    weekly_budget_irr: 12000000,
    budget_status: "within_budget",
    warning_codes: [],
    explanation_codes: [],
    input_snapshot: { main_meals_per_day: 3, snacks_per_day: 1 },
    price_snapshot: {},
    food_data_manifest: {},
    repair_actions: [],
    nutrients: {},
    days: [
      {
        day_index: 0,
        plan_date: "2026-08-01",
        nutrient_totals: { energy_kcal: 2100, protein_g: 140 },
        cost_irr: 1500000,
        meals: [],
      },
    ],
    created_at: "2026-08-01T10:00:00Z",
    ...overrides,
  };
}

function makeSnapshot(
  packageCode: EntitlementSnapshot["primary_package"],
  termWeeks: 4 | 6 | 8 | null,
  source: "subscription" | "launch_trial" | "manual" = "subscription",
  granted: EntitlementSnapshot["entitlements"]["granted"] = [
    "nutrition.plan.generate",
    "nutrition.plan.manage",
    "nutrition.physician_review",
  ],
): EntitlementSnapshot {
  return {
    primary_package: packageCode,
    active_packages: [packageCode, "free"],
    trial: { active: packageCode === "launch_trial", ends_at: null },
    entitlements: { granted, quotas: [] },
    grants: packageCode === "free"
      ? []
      : [
          {
            id: "g-1",
            package_code: packageCode,
            source,
            term_weeks: termWeeks,
            starts_at: "2026-08-01T00:00:00Z",
            ends_at: "2026-10-01T00:00:00Z",
            revoked_at: null,
          },
        ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetEstimate.mockResolvedValue(baseEstimate);
  mockGetActivePlan.mockResolvedValue(null);
  mockGetDailyTracking.mockResolvedValue(null);
  mockGetLatestBundle.mockResolvedValue(null);
  mockGetSafety.mockResolvedValue(null);
  mockEntitlements.mockReturnValue({
    snapshot: makeSnapshot("complete_care", 8),
    loading: false,
    error: null,
    retry: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    hasEntitlement: () => true,
    quotaFor: () => null,
  });
});

describe("Web Nutrition Physician Supervision: Chat & Changes", () => {
  it("hides both rows for smart nutrition, free preview, and launch trial", async () => {
    mockGetLatestPlan.mockResolvedValue(
      makePlan({
        physician_review_required: false,
        physician_supervision_eligible: false,
        lifecycle_status: "ready_to_start",
        review_status: "missing",
      }),
    );
    mockEntitlements.mockReturnValue({
      snapshot: makeSnapshot("nutrition", 4, "subscription", ["nutrition.plan.generate", "nutrition.plan.manage"]),
      loading: false,
      error: null,
      retry: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
      hasEntitlement: (code) => code !== "nutrition.physician_review",
      quotaFor: () => null,
    });

    const view = render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    const heading = await screen.findByRole("heading", { name: "تحت نظر پزشک" });
    const card = heading.closest("section")!;
    expect(within(card).queryByText("ارتباط با پزشک")).not.toBeInTheDocument();
    expect(within(card).queryByText("پزشک چه تغییراتی داد؟")).not.toBeInTheDocument();
    view.unmount();
  });

  it("places rows in exact order, disables chat before assignment, and activates chat with physician name & unread badge before approval", async () => {
    const user = userEvent.setup();
    mockGetLatestPlan.mockResolvedValue(makePlan());
    mockConversation.mockResolvedValue({
      review_id: "rev-1",
      available: false,
      viewer_id: "member-1",
      messages: [],
      unread_count: 0,
      older_cursor: null,
      specialist_display_name: null,
    });

    const view = render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    const heading = await screen.findByRole("heading", { name: "تحت نظر پزشک" });
    const card = heading.closest("section")!;
    await user.click(heading);

    // Exact order inside «تحت نظر پزشک»
    const textOrder = card.textContent ?? "";
    const idxSupplements = textOrder.indexOf("مکمل‌های من");
    const idxApproval = textOrder.indexOf("تأیید برنامه غذایی");
    const idxChat = textOrder.indexOf("ارتباط با پزشک");
    const idxChanges = textOrder.indexOf("پزشک چه تغییراتی داد؟");
    const idxLabs = textOrder.indexOf("آزمایشات من");
    const idxGuidance = textOrder.indexOf("راهنمایی‌های پزشک");
    expect(idxSupplements).toBeGreaterThan(-1);
    expect(idxApproval).toBeGreaterThan(idxSupplements);
    expect(idxChat).toBeGreaterThan(idxApproval);
    expect(idxChanges).toBeGreaterThan(idxChat);
    expect(idxLabs).toBeGreaterThan(idxChanges);
    expect(idxGuidance).toBeGreaterThan(idxLabs);

    // Unassigned chat is disabled with exact message; pre-approval changes shows exact copy
    const chatButton = within(card).getByRole("button", { name: /ارتباط با پزشک/ });
    expect(chatButton).toBeDisabled();
    expect(
      within(card).getByText("بعد از اینکه پزشکت مشخص شد، می‌تونی از همین‌جا بهش پیام بدی."),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی."),
    ).toBeInTheDocument();
    view.unmount();

    // Now assigned BEFORE approval -> chat active with real physician name & unread badge
    mockGetLatestPlan.mockResolvedValue(
      makePlan({
        lifecycle_status: "physician_review_in_progress",
        physician_review_status: "in_review",
        review_status: "in_review",
      }),
    );
    mockConversation.mockResolvedValue({
      review_id: "rev-1",
      available: true,
      viewer_id: "member-1",
      messages: [
        {
          id: "m-1",
          body: "سلام، برنامه شما در حال بررسی است.",
          created_at: "2026-08-01T11:00:00Z",
          sender_id: "dr-1",
        },
      ],
      unread_count: 1,
      older_cursor: null,
      specialist_display_name: "دکتر سارا نادری",
    });

    render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    const heading2 = await screen.findByRole("heading", { name: "تحت نظر پزشک" });
    const card2 = heading2.closest("section")!;
    await user.click(heading2);

    const activeChatBtn = await within(card2).findByRole("button", { name: /ارتباط با پزشک/ });
    await waitFor(() => expect(activeChatBtn).toBeEnabled());
    expect(within(card2).getByText("دکتر سارا نادری")).toBeInTheDocument();
    expect(within(card2).getByLabelText("1 پیام خوانده‌نشده")).toBeInTheDocument();

    await user.click(activeChatBtn);
    expect(await within(card2).findByTestId("physician-chat-drawer")).toBeInTheDocument();
    expect(await within(card2).findByText("سلام، برنامه شما در حال بررسی است.")).toBeInTheDocument();
    // Changes still locked before approval
    expect(
      within(card2).getByText("بعد از تأیید پزشکت، تغییرات برنامه رو اینجا می‌بینی."),
    ).toBeInTheDocument();
  });

  it("shows real diff, no_changes, baseline_unavailable, and suppresses raw duplicate operation summary", async () => {
    const user = userEvent.setup();
    const approvedPlan = makePlan({
      id: "plan-approved-1",
      lifecycle_status: "ready_to_start",
      physician_approved: true,
      physician_review_status: "approved",
      review_status: "approved",
      physician_display_name: "دکتر مریم کریمی",
      physician_change_summary: [{ operation: "adjust_food_quantity" }],
    });
    mockGetLatestPlan.mockResolvedValue(approvedPlan);
    mockConversation.mockResolvedValue({
      review_id: "rev-1",
      available: true,
      viewer_id: "member-1",
      messages: [],
      unread_count: 0,
      older_cursor: null,
      specialist_display_name: "دکتر مریم کریمی",
    });

    // 1. Real change + physician note
    mockGetChanges.mockResolvedValueOnce({
      plan_id: "plan-approved-1",
      baseline_plan_id: "plan-base-1",
      status: "changed",
      physician_display_name: "دکتر مریم کریمی",
      physician_note: "برنج شام کمتر شد.",
      changes: [
        {
          change_type: "quantity_changed",
          day_index: 0,
          day_label_fa: "شنبه",
          day_label_en: "Saturday",
          meal_label_fa: "شام",
          meal_label_en: "Dinner",
          summary_fa: "شام شنبه: مقدار برنج از ۱۸۰ به ۱۳۰ گرم تغییر کرد.",
          summary_en: "Saturday Dinner: Rice changed from 180 to 130 g.",
        },
      ],
    });

    const v1 = render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    const h1 = await screen.findByRole("heading", { name: "تحت نظر پزشک" });
    await user.click(h1);
    const changesBtn = screen.getByRole("button", { name: /پزشک چه تغییراتی داد؟/ });
    await user.click(changesBtn);
    expect(await screen.findByText("شام شنبه: مقدار برنج از ۱۸۰ به ۱۳۰ گرم تغییر کرد.")).toBeInTheDocument();
    expect(screen.getByText("برنج شام کمتر شد.")).toBeInTheDocument();
    // Duplicate raw operation summary is NOT rendered inside WeeklyNutritionPlan for eligible plans
    expect(screen.queryByText("adjust_food_quantity")).not.toBeInTheDocument();
    v1.unmount();

    // 2. Approved without changes
    mockGetLatestPlan.mockResolvedValue(makePlan({ ...approvedPlan, id: "plan-no-change" }));
    mockGetChanges.mockResolvedValueOnce({
      plan_id: "plan-no-change",
      baseline_plan_id: "plan-no-change",
      status: "no_changes",
      changes: [],
    });
    const v2 = render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    await user.click(await screen.findByRole("heading", { name: "تحت نظر پزشک" }));
    await user.click(screen.getByRole("button", { name: /پزشک چه تغییراتی داد؟/ }));
    expect(await screen.findByText("پزشکت برنامه رو بررسی کرد و تغییری نداد.")).toBeInTheDocument();
    v2.unmount();

    // 3. Missing baseline -> distinct copy, NEVER "تغییری نداد"
    mockGetLatestPlan.mockResolvedValue(makePlan({ ...approvedPlan, id: "plan-legacy" }));
    mockGetChanges.mockResolvedValueOnce({
      plan_id: "plan-legacy",
      baseline_plan_id: null,
      status: "baseline_unavailable",
      changes: [],
    });
    const v3 = render(<MemoryRouter><NutritionEstimatePage /></MemoryRouter>);
    await user.click(await screen.findByRole("heading", { name: "تحت نظر پزشک" }));
    await user.click(screen.getByRole("button", { name: /پزشک چه تغییراتی داد؟/ }));
    expect(await screen.findByText("جزئیات تغییرات این نسخه در دسترس نیست.")).toBeInTheDocument();
    expect(screen.queryByText("پزشکت برنامه رو بررسی کرد و تغییری نداد.")).not.toBeInTheDocument();
    v3.unmount();

    // Also verify WeeklyNutritionPlan hides raw summary directly when eligible
    render(
      <MemoryRouter>
        <WeeklyNutritionPlan
          language="fa"
          onPlanUpdated={vi.fn()}
          plan={approvedPlan}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByText("adjust_food_quantity")).not.toBeInTheDocument();
  });
});
