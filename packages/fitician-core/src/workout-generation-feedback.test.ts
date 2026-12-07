import { describe, expect, it } from "vitest";

import { parseApiErrorPayload, TransportError } from "./transport.js";
import { resolveSharedWorkoutGenerationFeedback } from "./workouts.js";

describe("resolveSharedWorkoutGenerationFeedback", () => {
  it("parses Retry-After header safely and separates cooldown from quota", () => {
    const cooldownErr = parseApiErrorPayload(
      429,
      { detail: { code: "WORKOUT_GENERATION_COOLDOWN" } },
      { requestId: "req-cool-1", retryAfterHeader: "90" },
    );
    const cooldownFeedback = resolveSharedWorkoutGenerationFeedback({
      error: cooldownErr,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
    });
    expect(cooldownFeedback?.kind).toBe("cooldown");
    expect(cooldownFeedback?.message).toBe("به‌تازگی یه برنامه ساختی. کمی صبر کن و دوباره امتحان کن.");
    expect(cooldownFeedback?.detail).toContain("۲ دقیقه");
    expect(cooldownFeedback?.action).toBeUndefined();
    expect(cooldownFeedback?.trackingId).toBe("req-cool-1");

    const quotaErr = parseApiErrorPayload(
      429,
      { detail: { code: "ENTITLEMENT_QUOTA_EXCEEDED", meta: { reset_at: "2026-09-14T12:00:00Z" } } },
      { requestId: "req-quota-1" },
    );
    const quotaFeedback = resolveSharedWorkoutGenerationFeedback({
      error: quotaErr,
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
    });
    expect(quotaFeedback?.kind).toBe("quota_exceeded");
    expect(quotaFeedback?.message).toBe("سهم ساخت برنامهٔ تمرینی برای این دوره پر شده.");
    expect(quotaFeedback?.detail).toContain("زمان بازنشانی سهمیه:");
    expect(quotaFeedback?.action).toBeUndefined();
  });

  it("separates 409 inputs changed from WORKOUT_GENERATION_IN_PROGRESS and generic 409", () => {
    const changed = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(
        409,
        { detail: { code: "WORKOUT_GENERATION_INPUTS_CHANGED" } },
        { requestId: "req-409-chg" },
      ),
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
    });
    expect(changed?.kind).toBe("inputs_changed");
    expect(changed?.message).toBe("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.");
    expect(changed?.action?.kind).toBe("rebuild_fresh");

    const inProgress = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(
        409,
        { detail: { code: "WORKOUT_GENERATION_IN_PROGRESS" } },
        { requestId: "req-409-busy" },
      ),
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
    });
    expect(inProgress?.kind).toBe("in_progress");
    expect(inProgress?.message).toBe("برنامه‌ات هنوز داره ساخته می‌شه");
    expect(inProgress?.action).toBeUndefined();

    const generic409 = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(409, { detail: { code: "CONFLICT" } }),
      hasFullAccess: true,
      isOffline: false,
      locale: "fa",
    });
    expect(generic409?.kind).toBe("engine_failed");
  });

  it("distinguishes equipment, pull-up bar, ambiguous exercise insufficiency, duration, and days", () => {
    const equipment = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, { detail: { code: "NO_AVAILABLE_EQUIPMENT_MATCH" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(equipment?.kind).toBe("equipment");
    expect(equipment?.message).toBe("با تجهیزاتی که ثبت کردی، حرکت ایمنِ کافی پیدا نکردم.");
    expect(equipment?.action?.kind).toBe("equipment");

    const pullUp = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, { detail: { code: "BODYWEIGHT_PULL_UP_BAR_REQUIRED" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(pullUp?.message).toContain("میلهٔ بارفیکس");
    expect(pullUp?.action?.kind).toBe("equipment");

    const ambiguousInsufficient = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, { detail: { code: "INSUFFICIENT_ELIGIBLE_EXERCISES" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(ambiguousInsufficient?.kind).toBe("profile_incomplete");
    expect(ambiguousInsufficient?.action?.kind).toBe("complete_info");

    const overflowDuration = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, {
        detail: { code: "UNSATISFIED_CONSTRAINT", meta: { reason_codes: ["SESSION_DURATION_EXCEEDED"] } },
      }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(overflowDuration?.kind).toBe("session_duration");
    expect(overflowDuration?.message).toBe("نتونستم یه برنامهٔ ایمن توی زمانی که انتخاب کردی جا بدم.");
    expect(overflowDuration?.action?.kind).toBe("session_duration");

    const ambiguousDuration = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, {
        detail: { code: "UNSATISFIED_CONSTRAINT", meta: { reason_codes: ["SESSION_DURATION_TARGET_UNSATISFIED"] } },
      }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(ambiguousDuration?.message).toBe("با زمان انتخابی نتونستم برنامهٔ مناسبی بچینم.");

    const days = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, { detail: { code: "UNSUPPORTED_RESISTANCE_TRAINING_DAYS" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(days?.kind).toBe("training_days");
    expect(days?.message).toBe("این تعداد روز با تنظیمات تمرینت جور درنیومد.");
    expect(days?.detail).toBeUndefined();
    expect(days?.action?.kind).toBe("training_days");
  });

  it("handles safety rejection, pending coach review, confirmed fields, unrelated 403, and timeout vs agent failure", () => {
    const safety = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, { detail: { code: "PROGRAM_REJECTED_SAFETY_STATUS", safety_status: "rejected" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(safety?.kind).toBe("safety_blocked");
    expect(safety?.message).toBe("با شرایطی که ثبت کردی، ساخت خودکار برنامهٔ تمرینی ایمن نیست.");
    expect(safety?.action?.kind).toBe("safety_guide");

    const pending = resolveSharedWorkoutGenerationFeedback({
      hasFullAccess: true,
      isOffline: false,
      result: { plan: { coach_review: { state: "pending_coach_review" }, id: "wp-1", status: "pending_review" } },
    });
    expect(pending?.kind).toBe("pending_review");
    expect(pending?.variant).toBe("info");

    const fieldError = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(422, {
        detail: {
          code: "INVALID_PROFILE_INPUT",
          fields: [{ field: "session_duration_minutes", code: "invalid" }],
        },
      }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(fieldError?.kind).toBe("profile_incomplete");
    expect(fieldError?.message).toContain("مدت زمان جلسه");
    expect(fieldError?.action?.targetSection).toBe("training");

    const unrelated403 = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(403, { detail: { code: "TRUSTED_ORIGIN_REQUIRED" } }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(unrelated403?.kind).toBe("engine_failed");
    expect(unrelated403?.action?.kind).not.toBe("view_plans");

    const nutritionEntitlement403 = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(403, {
        detail: { code: "ENTITLEMENT_REQUIRED", meta: { entitlement: "nutrition.plan.generate" } },
      }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(nutritionEntitlement403?.kind).toBe("engine_failed");
    expect(nutritionEntitlement403?.action?.kind).not.toBe("view_plans");

    const timeout = resolveSharedWorkoutGenerationFeedback({
      error: new TransportError("timeout", "req-time-1"),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(timeout?.kind).toBe("timeout");
    expect(timeout?.message).toBe("هنوز نتیجهٔ ساخت رو نگرفتیم.");

    const agentDown = resolveSharedWorkoutGenerationFeedback({
      error: parseApiErrorPayload(502, { detail: { code: "AGENT_NETWORK_UNAVAILABLE" } }, { requestId: "req-ag-1" }),
      hasFullAccess: true,
      isOffline: false,
    });
    expect(agentDown?.kind).toBe("engine_failed");
    expect(agentDown?.message).toBe("این بار نتونستم برنامه‌ات رو بسازم.");
    expect(agentDown?.action?.kind).toBe("retry");
  });
});
