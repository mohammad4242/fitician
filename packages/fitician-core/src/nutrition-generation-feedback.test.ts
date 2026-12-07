import { describe, expect, it } from "vitest";

import { ApiError, TransportError } from "./transport.js";
import { resolveSharedNutritionGenerationFeedback } from "./nutrition.js";

describe("resolveSharedNutritionGenerationFeedback", () => {
  it("maps aborted/network/timeout requests to ambiguous outcome without claiming failure", () => {
    for (const kind of ["aborted", "network", "timeout"] as const) {
      const feedback = resolveSharedNutritionGenerationFeedback({
        entitlementStateReady: true,
        error: new TransportError(kind, "req-timeout-1"),
        hasFullAccess: true,
        isOffline: false,
        locale: "fa",
        safety: undefined,
      });
      expect(feedback).toEqual({
        kind: "timeout",
        message: "هنوز نتیجهٔ ساخت رو نگرفتیم.",
        trackingId: "req-timeout-1",
        variant: "warning",
      });
    }
  });

  it("prioritizes offline before send with no retry action", () => {
    const feedback = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: true,
      locale: "fa",
      safety: null,
    });
    expect(feedback).toEqual({
      kind: "offline",
      message: "برای ساخت برنامه، اول به اینترنت وصل شو.",
      variant: "offline",
    });
  });

  it("distinguishes engine budget insufficiency (with Toman floor) from unavailable prices and ambiguous infeasible outcomes", () => {
    const budget = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
      result: {
        comparison: { minimum_feasible_monthly_cost_irr: 84_000_000 },
        generation_id: "gen-budget-1",
        outcome: "infeasible",
        plan: null,
        reason_codes: ["STRICT_BUDGET_EXCEEDED"],
      },
      safety: undefined,
    });
    expect(budget?.kind).toBe("budget");
    expect(budget?.action?.kind).toBe("budget");
    expect(budget?.action?.label).toBe("بررسی بودجه");
    expect(budget?.detail).toContain("۸٬۴۰۰٬۰۰۰");
    expect(budget?.trackingId).toBe("gen-budget-1");

    const price = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
      result: {
        generation_id: "gen-price-1",
        outcome: "live_price_unavailable",
        plan: null,
        reason_codes: ["INSUFFICIENT_PRICE_COVERAGE"],
      },
      safety: undefined,
    });
    expect(price?.kind).toBe("price_unavailable");
    expect(price?.action?.kind).toBe("retry");
    expect(price?.message).toBe("قیمت معتبرِ بعضی مواد غذایی رو ندارم. بعداً دوباره امتحان کن.");

    const ambiguous = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
      result: {
        generation_id: "gen-ambig-1",
        outcome: "infeasible",
        plan: null,
        reason_codes: ["NO_BUDGET_FEASIBLE_PLAN_FOUND"],
      },
      safety: undefined,
    });
    expect(ambiguous?.kind).toBe("engine_failed");
    expect(ambiguous?.action).toBeUndefined();
  });

  it("handles 201 without a plan as non-success without green state", () => {
    const empty201 = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
      result: {
        generation_id: "gen-empty-201",
        outcome: "success",
        plan: null,
        reason_codes: [],
      },
      safety: undefined,
    });
    expect(empty201?.kind).toBe("engine_failed");
    expect(empty201?.variant).toBe("danger");
    expect(empty201?.trackingId).toBe("gen-empty-201");
  });

  it("supports English copy for budget, inputs changed, and safety", () => {
    const budgetEn = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      hasFullAccess: true,
      isOffline: false,
      locale: "en",
      result: {
        generation_id: "gen-en-1",
        outcome: "infeasible",
        plan: null,
        reason_codes: ["STRICT_BUDGET_EXCEEDED"],
      },
      safety: undefined,
    });
    expect(budgetEn?.action?.label).toBe("Review budget");

    const inputsChangedEn = resolveSharedNutritionGenerationFeedback({
      entitlementStateReady: true,
      error: new ApiError(409, "inputs changed", null, "NUTRITION_GENERATION_INPUTS_CHANGED", { requestId: "req-409" }),
      hasFullAccess: true,
      isOffline: false,
      locale: "en",
      safety: undefined,
    });
    expect(inputsChangedEn?.action?.kind).toBe("rebuild_fresh");
    expect(inputsChangedEn?.trackingId).toBe("req-409");
  });
});
