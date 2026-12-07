import { ApiError, TransportError } from "@fitician/core";
import { describe, expect, it } from "vitest";

import type { SafetyDecision } from "./nutritionApi";
import {
  formatMonthlyTomanFromIrr,
  hasGeneratedPlan,
  resolveNutritionGenerationFeedback,
} from "./nutritionGenerationFeedback";
import type { WeeklyPlan, WeeklyPlanGeneration } from "./nutritionPlanApi";

const okSafety = {
  can_continue_onboarding: true,
  created_at: "2026-09-07T00:00:00Z",
  id: "safety-1",
  message: "ایمن است",
  outcome: "standard_automatic",
  policy_version: "safety-v1",
  reason_codes: [],
  requires_physician_review: false,
} as SafetyDecision;

const samplePlan = { id: "plan-1" } as WeeklyPlan;

function genResult(
  overrides: Partial<WeeklyPlanGeneration> = {},
): WeeklyPlanGeneration {
  return {
    budget_plan: null,
    comparison: null,
    generation_id: "gen-1234",
    ideal_plan: null,
    outcome: "failed",
    plan: null,
    reason_codes: [],
    warning_codes: [],
    ...overrides,
  } as WeeklyPlanGeneration;
}

describe("nutritionGenerationFeedback", () => {
  it("converts valid IRR monthly cost to rounded Persian Toman and rejects invalid values", () => {
    expect(formatMonthlyTomanFromIrr(45_000_000)).toBe("۴٬۵۰۰٬۰۰۰");
    expect(formatMonthlyTomanFromIrr(0)).toBeNull();
    expect(formatMonthlyTomanFromIrr(-100_000)).toBeNull();
    expect(formatMonthlyTomanFromIrr(null)).toBeNull();
    expect(formatMonthlyTomanFromIrr(Number.NaN)).toBeNull();
  });

  it("maps confirmed budget failure and shows cheapest valid option only when reliable", () => {
    const withMinimum = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        comparison: {
          minimum_feasible_monthly_cost_irr: 45_000_000,
          reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND", "USER_BUDGET_BELOW_MINIMUM_FEASIBLE"],
          user_monthly_budget_irr: 25_000_000,
        } as WeeklyPlanGeneration["comparison"],
        outcome: "infeasible",
        reason_codes: ["STRICT_BUDGET_EXCEEDED"],
      }),
      safety: okSafety,
    });

    expect(withMinimum).toMatchObject({
      action: { kind: "budget", label: "بررسی بودجه", targetSection: "nutrition" },
      detail: "کم‌هزینه‌ترین گزینه‌ای که پیدا کردم، حدود ۴٬۵۰۰٬۰۰۰ تومن در ماهه.",
      kind: "budget",
      message: "با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲",
      variant: "warning",
    });

    const withoutMinimum = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "infeasible",
        reason_codes: ["FLEXIBLE_BUDGET_CAP_EXCEEDED"],
      }),
      safety: okSafety,
    });

    expect(withoutMinimum?.kind).toBe("budget");
    expect(withoutMinimum?.detail).toBeUndefined();
    expect(withoutMinimum?.action?.label).toBe("بررسی بودجه");
  });

  it("does not misclassify comparison-only warnings as a budget failure", () => {
    const feedback = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        comparison: {
          reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND", "BUDGET_INSUFFICIENT_FOR_FEASIBLE_PLAN"],
          user_monthly_budget_irr: 30_000_000,
        } as WeeklyPlanGeneration["comparison"],
        outcome: "infeasible",
        reason_codes: ["CANDIDATE_SEARCH_FAILED"],
      }),
      safety: okSafety,
    });

    expect(feedback?.kind).toBe("engine_failed");
    expect(feedback?.message).toBe("این بار نتونستم برنامه‌ات رو بسازم.");
    expect(feedback?.action?.kind).not.toBe("budget");
  });

  it("maps confirmed insufficient price coverage without blaming budget", () => {
    const feedback = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        comparison: {
          reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND", "BUDGET_INSUFFICIENT_FOR_FEASIBLE_PLAN"],
          user_monthly_budget_irr: 30_000_000,
        } as WeeklyPlanGeneration["comparison"],
        outcome: "live_price_unavailable",
        reason_codes: ["INSUFFICIENT_PRICE_COVERAGE"],
      }),
      safety: okSafety,
    });

    expect(feedback).toMatchObject({
      action: { kind: "retry", label: "تلاش دوباره" },
      kind: "price_unavailable",
      message: "قیمت معتبرِ بعضی مواد غذایی رو ندارم. بعداً دوباره امتحان کن.",
      variant: "warning",
    });
  });

  it("does not treat template unavailability as price unavailability", () => {
    const feedback = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "infeasible",
        reason_codes: ["NO_COMPATIBLE_TEMPLATE_SUBSTITUTE"],
      }),
      safety: okSafety,
    });

    expect(feedback?.kind).toBe("engine_failed");
    expect(feedback?.message).toBe("این بار نتونستم برنامه‌ات رو بسازم.");
  });

  it("never marks HTTP 201 without a plan as success", () => {
    const empty201 = genResult({
      budget_plan: null,
      ideal_plan: null,
      outcome: "success",
      plan: null,
    });
    expect(hasGeneratedPlan(empty201)).toBe(false);

    const feedback = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: empty201,
      safety: okSafety,
    });

    expect(feedback).toMatchObject({
      action: { kind: "retry", label: "تلاش دوباره" },
      kind: "engine_failed",
      message: "این بار نتونستم برنامه‌ات رو بسازم.",
      trackingId: "gen-1234",
      variant: "danger",
    });
  });

  it("distinguishes safety screen required, hard block, and physician manual review with safety priority", () => {
    const missingSafety = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      safety: null,
    });
    expect(missingSafety).toMatchObject({
      action: { kind: "complete_safety", label: "تکمیل ارزیابی" },
      kind: "safety_required",
      message: "اول ارزیابی ایمنی رو کامل کن.",
    });

    const hardBlocked = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "safety_blocked",
        reason_codes: ["STRICT_BUDGET_EXCEEDED", "UNSUPPORTED_OR_HARD_BLOCKED"],
      }),
      safety: okSafety,
    });
    expect(hardBlocked).toMatchObject({
      action: { kind: "safety_guide", label: "دیدن راهنمای ایمنی" },
      kind: "safety_blocked",
      message: "با شرایط ثبت‌شده، ساخت خودکار برنامهٔ غذایی ایمن نیست.",
      variant: "danger",
    });

    const physicianManual = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "safety_blocked",
        reason_codes: ["PHYSICIAN_MANUAL_PLAN_REQUIRED"],
      }),
      safety: okSafety,
    });
    expect(physicianManual).toMatchObject({
      kind: "physician_required",
      message: "برای شرایطت، برنامه باید با بررسی پزشک تنظیم بشه.",
      variant: "warning",
    });
    expect(physicianManual?.action).toBeUndefined();
  });

  it("handles profile incomplete generically unless exact missing fields are provided", () => {
    const generalProfile = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "failed",
        reason_codes: ["NUTRITION_PROFILE_REQUIRED"],
      }),
      safety: okSafety,
    });
    expect(generalProfile).toMatchObject({
      action: { kind: "complete_info", label: "تکمیل اطلاعات", targetSection: "nutrition" },
      kind: "profile_incomplete",
      message: "برای چیدن برنامه، هنوز یه بخش از اطلاعات تغذیه‌ات لازمه.",
    });

    const explicitHeight = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(422, "Missing height", null, "VALIDATION_ERROR", {
        meta: { missing_fields: ["height_cm"] },
      }),
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(explicitHeight).toMatchObject({
      action: { kind: "complete_info", label: "تکمیل اطلاعات", targetSection: "personal" },
      kind: "profile_incomplete",
      message: "برای چیدن برنامه، هنوز ثبت قد در پروفایلت لازمه.",
    });

    const trainingMissing = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        outcome: "failed",
        reason_codes: ["STRUCTURED_EXERCISE_REQUIRED"],
      }),
      safety: okSafety,
    });
    expect(trainingMissing).toMatchObject({
      action: { kind: "complete_info", label: "تکمیل اطلاعات", targetSection: "training" },
      kind: "profile_incomplete",
      message: "برای چیدن برنامه، هنوز اطلاعات تمرینت لازمه.",
    });
  });

  it("handles 409 NUTRITION_GENERATION_INPUTS_CHANGED", () => {
    const feedback = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(409, "Inputs changed", null, "NUTRITION_GENERATION_INPUTS_CHANGED", {
        requestId: "req-409-1",
      }),
      hasFullAccess: true,
      safety: okSafety,
    });

    expect(feedback).toMatchObject({
      action: { kind: "rebuild_fresh", label: "ساخت با اطلاعات جدید" },
      kind: "inputs_changed",
      message: "اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.",
      trackingId: "req-409-1",
      variant: "warning",
    });
  });

  it("separates real entitlement required from quota exceeded and server errors", () => {
    const entitlement = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(403, "Entitlement required", null, "ENTITLEMENT_REQUIRED", {
        meta: { entitlement: "nutrition.plan.generate" },
      }),
      hasFullAccess: false,
      safety: okSafety,
    });
    expect(entitlement).toMatchObject({
      action: { entitlement: "nutrition.plan.generate", kind: "view_plans", label: "دیدن پلن‌ها" },
      kind: "entitlement",
      message: "برای ساخت نسخهٔ جدید، باید دسترسی تغذیه‌ات فعال باشه.",
    });

    const quotaWithReset = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(429, "Quota exceeded", null, "ENTITLEMENT_QUOTA_EXCEEDED", {
        meta: { entitlement: "nutrition.plan.generate", reset_at: "2026-12-07T08:30:00Z" },
      }),
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(quotaWithReset?.kind).toBe("quota_exceeded");
    expect(quotaWithReset?.action).toBeUndefined();
    expect(quotaWithReset?.detail).toMatch(/^زمان بازنشانی سهمیه:/);

    const quotaWithoutReset = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(429, "Quota exceeded", null, "ENTITLEMENT_QUOTA_EXCEEDED"),
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(quotaWithoutReset?.kind).toBe("quota_exceeded");
    expect(quotaWithoutReset?.detail).toBeUndefined();
  });

  it("separates offline before send from timeout after send and sanitizes server errors", () => {
    const offline = resolveNutritionGenerationFeedback({
      connectivityStatus: "offline",
      entitlementStateReady: true,
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(offline).toMatchObject({
      kind: "offline",
      message: "برای ساخت برنامه، اول به اینترنت وصل شو.",
      variant: "offline",
    });

    const timeout = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new TransportError("timeout", "req-timeout-7"),
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(timeout).toMatchObject({
      kind: "timeout",
      message: "هنوز نتیجهٔ ساخت رو نگرفتیم.",
      trackingId: "req-timeout-7",
      variant: "warning",
    });
    expect(timeout?.action).toBeUndefined();

    const server500 = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      error: new ApiError(
        500,
        "Traceback: token=secret_abc_123",
        null,
        "INTERNAL_SERVER_ERROR",
        { requestId: "req-500-xyz" },
      ),
      hasFullAccess: true,
      safety: okSafety,
    });
    expect(server500).toMatchObject({
      action: { kind: "retry", label: "تلاش دوباره" },
      kind: "engine_failed",
      message: "این بار نتونستم برنامه‌ات رو بسازم.",
      trackingId: "req-500-xyz",
      variant: "danger",
    });
    expect(server500?.message).not.toContain("Traceback");
    expect(server500?.message).not.toContain("secret_abc_123");
  });

  it("returns success when a valid plan is created", () => {
    const success = resolveNutritionGenerationFeedback({
      connectivityStatus: "online",
      entitlementStateReady: true,
      hasFullAccess: true,
      result: genResult({
        budget_plan: samplePlan,
        outcome: "success",
        plan: samplePlan,
      }),
      safety: okSafety,
    });
    expect(success).toMatchObject({
      kind: "success",
      message: "برنامه غذایی با اطلاعات فعلی ساخته شد.",
      variant: "success",
    });
  });
});
