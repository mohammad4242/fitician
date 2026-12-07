import { resolveAppError } from "./errors/resolve.js";
import { irrToRoundedToman } from "./formatters.js";
import { formatTehranDateTime, formatTehranDateTimeForLocale } from "./iran-calendar.js";
import { ApiError, TransportError } from "./transport.js";

export type NutritionProfileTargetSection = "personal" | "training" | "nutrition";

export type NutritionGenerationActionKind =
  | "budget"
  | "complete_info"
  | "complete_safety"
  | "rebuild_fresh"
  | "retry"
  | "safety_guide"
  | "view_plans";

export type NutritionGenerationAction = {
  readonly kind: NutritionGenerationActionKind;
  readonly label: string;
  readonly targetSection?: NutritionProfileTargetSection;
  readonly entitlement?: string;
  readonly eligiblePackages?: readonly string[];
};

export type NutritionGenerationFeedbackKind =
  | "budget"
  | "engine_failed"
  | "entitlement"
  | "inputs_changed"
  | "offline"
  | "physician_required"
  | "price_unavailable"
  | "profile_incomplete"
  | "quota_exceeded"
  | "safety_blocked"
  | "safety_required"
  | "success"
  | "timeout";

export type NutritionGenerationFeedback = {
  readonly kind: NutritionGenerationFeedbackKind;
  readonly variant: "danger" | "offline" | "success" | "warning";
  readonly message: string;
  readonly detail?: string;
  readonly action?: NutritionGenerationAction;
  readonly trackingId?: string | null;
};

export type NutritionGenerationPlanShape = {
  readonly id?: string | null;
};

export type NutritionGenerationSafetyShape = {
  readonly can_continue_onboarding: boolean;
  readonly outcome?: string | null;
};

export type NutritionGenerationResultShape = {
  readonly generation_id?: string | null;
  readonly outcome: string;
  readonly reason_codes?: readonly string[] | null;
  readonly plan?: NutritionGenerationPlanShape | null;
  readonly budget_plan?: NutritionGenerationPlanShape | null;
  readonly ideal_plan?: NutritionGenerationPlanShape | null;
  readonly comparison?: {
    readonly minimum_feasible_monthly_cost_irr?: number | null;
  } | null;
};

export type SharedNutritionGenerationFeedbackInput = {
  readonly isOffline: boolean;
  readonly entitlementRequiredPrecheck?: boolean;
  readonly entitlementStateReady: boolean;
  readonly error?: unknown;
  readonly hasFullAccess: boolean;
  readonly locale?: "fa" | "en";
  readonly result?: NutritionGenerationResultShape | null;
  readonly safety: NutritionGenerationSafetyShape | null | undefined;
};

const SAFE_TRACKING_ID = /^[A-Za-z0-9._:-]{4,128}$/u;

const ENGINE_BUDGET_REASON_CODES = new Set([
  "STRICT_BUDGET_EXCEEDED",
  "FLEXIBLE_BUDGET_CAP_EXCEEDED",
  "STRICT_BUDGET_NO_FEASIBLE_REPAIR",
  "FLEXIBLE_BUDGET_NO_FEASIBLE_REPAIR",
  "USER_BUDGET_BELOW_MINIMUM_FEASIBLE",
]);

const ENGINE_PRICE_REASON_CODES = new Set([
  "INSUFFICIENT_PRICE_COVERAGE",
  "NUTRITION_PRICE_COVERAGE_UNAVAILABLE",
]);

const SAFETY_SCREEN_REQUIRED_CODES = new Set([
  "SAFETY_SCREEN_REQUIRED",
  "SAFETY_DECISION_NOT_FOUND",
]);

const PHYSICIAN_MANUAL_CODES = new Set([
  "PHYSICIAN_MANUAL_PLAN_REQUIRED",
  "NUTRITION_ONBOARDING_BLOCKED",
]);

const SAFETY_HARD_BLOCK_CODES = new Set([
  "UNSUPPORTED_OR_HARD_BLOCKED",
  "NUTRITION_PLAN_SAFETY_BLOCKED",
  "ALLERGEN_SAFE_CATALOGUE_COVERAGE_REQUIRED",
]);

const PROFILE_WEIGHT_CODES = new Set(["PROFILE_WEIGHT_REQUIRED"]);
const PROFILE_HEIGHT_CODES = new Set(["PROFILE_HEIGHT_REQUIRED"]);
const PROFILE_TRAINING_CODES = new Set([
  "STRUCTURED_EXERCISE_REQUIRED",
  "STRUCTURED_EXERCISE_NOT_FOUND",
]);
const PROFILE_GENERAL_CODES = new Set([
  "NUTRITION_PROFILE_REQUIRED",
  "NUTRITION_PROFILE_INCOMPLETE",
  "NUTRITION_PROFILE_NOT_FOUND",
  "NUTRITION_PRODUCT_MODE_REQUIRED",
  "SHARED_PROFILE_REQUIRED",
  "SHARED_PROFILE_NOT_FOUND",
  "PROFILE_INCOMPLETE",
]);

const WEIGHT_FIELDS = new Set(["weight_kg", "current_weight_kg"]);
const HEIGHT_FIELDS = new Set(["height_cm"]);
const TRAINING_FIELDS = new Set([
  "training_days",
  "training_days_per_week",
  "session_duration_minutes",
  "training_intensity",
  "structured_exercise",
]);

const NUTRITION_ENTITLEMENTS = new Set([
  "nutrition.plan.generate",
  "nutrition.plan.manage",
  "nutrition.physician_review",
]);

export function hasPlanId(plan: NutritionGenerationPlanShape | null | undefined): boolean {
  return plan != null && typeof plan.id === "string" && plan.id.length > 0;
}

export function hasGeneratedPlan(
  result: NutritionGenerationResultShape | null | undefined,
): boolean {
  if (result == null) return false;
  return hasPlanId(result.plan) || hasPlanId(result.budget_plan) || hasPlanId(result.ideal_plan);
}

export function isGenerationTimeoutError(error: unknown): boolean {
  if (error instanceof TransportError) {
    return error.kind === "timeout" || error.kind === "network" || error.kind === "aborted";
  }
  if (error instanceof ApiError) {
    return error.status === 408 || error.status === 504 || error.code === "REQUEST_TIMEOUT";
  }
  const code = resolveAppError(error, {
    audience: "member",
    context: "nutrition",
    locale: "fa",
  }).code;
  return code === "REQUEST_TIMEOUT" || code === "NETWORK_ERROR" || code === "REQUEST_ABORTED";
}

export function safeTrackingId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_TRACKING_ID.test(trimmed) ? trimmed : null;
}

function formatLocalizedInteger(value: number, locale: "fa" | "en"): string {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "fa-IR", {
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatMonthlyTomanFromIrr(
  valueIrr: number | null | undefined,
  locale: "fa" | "en" = "fa",
): string | null {
  if (typeof valueIrr !== "number" || !Number.isFinite(valueIrr) || valueIrr <= 0) return null;
  const toman = irrToRoundedToman(valueIrr);
  if (toman <= 0) return null;
  return formatLocalizedInteger(toman, locale);
}

function formatQuotaResetDetail(error: ApiError, locale: "fa" | "en"): string | undefined {
  const resetAt = error.meta.reset_at;
  if (typeof resetAt === "string" && Number.isFinite(Date.parse(resetAt))) {
    const formatted = locale === "en"
      ? formatTehranDateTimeForLocale(resetAt, "en-US")
      : formatTehranDateTime(resetAt);
    return locale === "en"
      ? `Quota reset time: ${formatted}`
      : `زمان بازنشانی سهمیه: ${formatted}`;
  }
  const retryAfter = error.meta.retry_after_seconds;
  if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
    if (retryAfter >= 3600) {
      const hours = formatLocalizedInteger(Math.ceil(retryAfter / 3600), locale);
      return locale === "en"
        ? `Quota resets in about ${hours} hours`
        : `زمان بازنشانی سهمیه: حدود ${hours} ساعت دیگر`;
    }
    if (retryAfter >= 60) {
      const minutes = formatLocalizedInteger(Math.ceil(retryAfter / 60), locale);
      return locale === "en"
        ? `Quota resets in about ${minutes} minutes`
        : `زمان بازنشانی سهمیه: حدود ${minutes} دقیقه دیگر`;
    }
    const seconds = formatLocalizedInteger(Math.ceil(retryAfter), locale);
    return locale === "en"
      ? `Quota resets in about ${seconds} seconds`
      : `زمان بازنشانی سهمیه: حدود ${seconds} ثانیه دیگر`;
  }
  return undefined;
}

function extractCodes(
  error: unknown,
  result: NutritionGenerationResultShape | null | undefined,
): string[] {
  const codes: string[] = [];
  if (error instanceof ApiError && typeof error.code === "string" && error.code.length > 0) {
    codes.push(error.code);
  }
  if (result?.reason_codes) {
    for (const code of result.reason_codes) {
      if (typeof code === "string" && code.length > 0) codes.push(code);
    }
  }
  return codes;
}

function extractExplicitMissingFields(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const fields: string[] = [];
  for (const detail of error.validationDetails ?? []) {
    if (typeof detail.field === "string" && detail.field.length > 0) {
      fields.push(detail.field);
    }
  }
  const metaMissing = error.meta.missing_fields;
  if (Array.isArray(metaMissing)) {
    for (const item of metaMissing) {
      if (typeof item === "string" && item.length > 0) fields.push(item);
    }
  }
  return fields;
}

function extractTrackingId(
  error: unknown,
  result: NutritionGenerationResultShape | null | undefined,
): string | null {
  if (error instanceof ApiError || error instanceof TransportError) {
    return safeTrackingId(error.requestId);
  }
  return safeTrackingId(result?.generation_id);
}

function hasAnyCode(codes: readonly string[], set: ReadonlySet<string>): boolean {
  return codes.some((code) => set.has(code));
}

function isOfflineFailure(error: unknown, isOffline: boolean): boolean {
  if (isOffline) return true;
  if (error instanceof TransportError && error.kind === "offline") return true;
  if (error == null) return false;
  return resolveAppError(error, {
    audience: "member",
    context: "nutrition",
    locale: "fa",
    networkState: "unknown",
  }).code === "OFFLINE";
}

function isRetrySafe(
  error: unknown,
  result: NutritionGenerationResultShape | null | undefined,
  codes: readonly string[],
): boolean {
  if (codes.includes("DIETARY_PATTERN_NOT_SUPPORTED_V1")) return false;
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403 || error.status === 404 || error.status === 422) {
      return false;
    }
    return error.retryable || error.status >= 500 || error.status === 409 || error.status === 429;
  }
  if (error != null) return true;
  if (result != null) {
    if (result.outcome === "success" && !hasGeneratedPlan(result)) return true;
    return result.outcome === "failed" || result.outcome === "live_price_unavailable";
  }
  return false;
}

function l(locale: "fa" | "en", fa: string, en: string): string {
  return locale === "en" ? en : fa;
}

function resolveProfileIncompleteFeedback(
  codes: readonly string[],
  fields: readonly string[],
  trackingId: string | null,
  locale: "fa" | "en",
): NutritionGenerationFeedback | null {
  if (hasAnyCode(codes, PROFILE_WEIGHT_CODES) || fields.some((field) => WEIGHT_FIELDS.has(field))) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "تکمیل اطلاعات", "Complete details"),
        targetSection: "personal",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "برای چیدن برنامه، هنوز ثبت وزن در پروفایلت لازمه.",
        "Your weight is still needed in your profile before we can build a plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }
  if (hasAnyCode(codes, PROFILE_HEIGHT_CODES) || fields.some((field) => HEIGHT_FIELDS.has(field))) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "تکمیل اطلاعات", "Complete details"),
        targetSection: "personal",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "برای چیدن برنامه، هنوز ثبت قد در پروفایلت لازمه.",
        "Your height is still needed in your profile before we can build a plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }
  if (hasAnyCode(codes, PROFILE_TRAINING_CODES) || fields.some((field) => TRAINING_FIELDS.has(field))) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "تکمیل اطلاعات", "Complete details"),
        targetSection: "training",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "برای چیدن برنامه، هنوز اطلاعات تمرینت لازمه.",
        "Your training details are still needed before we can build a nutrition plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }
  if (hasAnyCode(codes, PROFILE_GENERAL_CODES)) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "تکمیل اطلاعات", "Complete details"),
        targetSection: "nutrition",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "برای چیدن برنامه، هنوز یه بخش از اطلاعات تغذیه‌ات لازمه.",
        "Some of your nutrition profile information is still needed to build your plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }
  return null;
}

export function resolveSharedNutritionGenerationFeedback(
  input: SharedNutritionGenerationFeedbackInput,
): NutritionGenerationFeedback | null {
  const {
    entitlementRequiredPrecheck = false,
    entitlementStateReady,
    error = null,
    hasFullAccess,
    isOffline,
    locale = "fa",
    result = null,
    safety,
  } = input;

  // 1. Successful generation with a valid plan payload.
  if (result != null && result.outcome === "success" && hasGeneratedPlan(result)) {
    const budgetFallbackOnly = result.budget_plan == null
      && result.ideal_plan != null
      && hasAnyCode(result.reason_codes ?? [], ENGINE_BUDGET_REASON_CODES);
    if (budgetFallbackOnly) {
      return {
        kind: "success",
        message: l(
          locale,
          "با بودجه فعلی نسخه اقتصادی ساخته نشد؛ نسخه جایگزین برات آماده شد.",
          "A budget-matched version could not fit right now, so an alternative plan was prepared.",
        ),
        variant: "warning",
      };
    }
    return {
      kind: "success",
      message: l(
        locale,
        "برنامه غذایی با اطلاعات فعلی ساخته شد.",
        "Your nutrition plan was built with your current details.",
      ),
      variant: "success",
    };
  }

  // 2. Offline before send (or offline transport error).
  if (isOfflineFailure(error, isOffline)) {
    return {
      kind: "offline",
      message: l(
        locale,
        "برای ساخت برنامه، اول به اینترنت وصل شو.",
        "Connect to the internet first to build your plan.",
      ),
      variant: "offline",
    };
  }

  // 3. Timeout / connection dropped after request was sent.
  if (error != null && isGenerationTimeoutError(error)) {
    return {
      kind: "timeout",
      message: l(
        locale,
        "هنوز نتیجهٔ ساخت رو نگرفتیم.",
        "We haven't received the plan result yet.",
      ),
      trackingId: extractTrackingId(error, result),
      variant: "warning",
    };
  }

  const codes = extractCodes(error, result);
  const trackingId = extractTrackingId(error, result);

  // 4. Safety, evaluation, and physician supervision (highest clinical priority).
  if (
    hasAnyCode(codes, SAFETY_SCREEN_REQUIRED_CODES)
    || (error == null && result == null && entitlementStateReady && safety === null)
  ) {
    return {
      action: { kind: "complete_safety", label: l(locale, "تکمیل ارزیابی", "Complete evaluation") },
      kind: "safety_required",
      message: l(
        locale,
        "اول ارزیابی ایمنی رو کامل کن.",
        "Complete the safety evaluation first.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (
    hasAnyCode(codes, PHYSICIAN_MANUAL_CODES)
    || safety?.outcome === "physician_manual_plan_required"
  ) {
    return {
      kind: "physician_required",
      message: l(
        locale,
        "برای شرایطت، برنامه باید با بررسی پزشک تنظیم بشه.",
        "For your recorded conditions, a physician needs to tailor your plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (
    hasAnyCode(codes, SAFETY_HARD_BLOCK_CODES)
    || result?.outcome === "safety_blocked"
    || (safety != null && !safety.can_continue_onboarding)
  ) {
    const hardBlocked = safety?.outcome === "unsupported_or_hard_blocked"
      || codes.includes("UNSUPPORTED_OR_HARD_BLOCKED");
    return {
      action: { kind: "safety_guide", label: l(locale, "دیدن راهنمای ایمنی", "View safety guide") },
      kind: "safety_blocked",
      message: l(
        locale,
        "با شرایط ثبت‌شده، ساخت خودکار برنامهٔ غذایی ایمن نیست.",
        "Automatic nutrition plan generation is not safe with your recorded conditions.",
      ),
      trackingId,
      variant: hardBlocked ? "danger" : "warning",
    };
  }

  // 5. Subscription entitlement vs quota exceeded (never mix these up).
  if (error instanceof ApiError && error.code === "ENTITLEMENT_QUOTA_EXCEEDED") {
    return {
      detail: formatQuotaResetDetail(error, locale),
      kind: "quota_exceeded",
      message: l(
        locale,
        "سهم ساخت برنامه غذایی برای این دوره پر شده.",
        "Your nutrition plan generation quota for this period has been reached.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (error instanceof ApiError && error.code === "ENTITLEMENT_REQUIRED") {
    const entitlement = typeof error.meta.entitlement === "string"
      ? error.meta.entitlement
      : undefined;
    const eligiblePackages = Array.isArray(error.meta.eligible_packages)
      ? error.meta.eligible_packages.filter((item): item is string => typeof item === "string")
      : undefined;
    if (entitlement === "nutrition.physician_review") {
      return {
        action: {
          eligiblePackages,
          entitlement,
          kind: "view_plans",
          label: l(locale, "دیدن پلن‌ها", "View plans"),
        },
        kind: "entitlement",
        message: l(
          locale,
          "برای شرایط ثبت‌شده، ساخت نسخه جدید به دسترسی بررسی پزشک نیاز داره.",
          "With your recorded conditions, building a new version requires physician review access.",
        ),
        trackingId,
        variant: "warning",
      };
    }
    if (
      (entitlement !== undefined && NUTRITION_ENTITLEMENTS.has(entitlement))
      || (entitlement === undefined && !hasFullAccess)
    ) {
      return {
        action: {
          eligiblePackages,
          entitlement: entitlement ?? "nutrition.plan.generate",
          kind: "view_plans",
          label: l(locale, "دیدن پلن‌ها", "View plans"),
        },
        kind: "entitlement",
        message: l(
          locale,
          "برای ساخت نسخهٔ جدید، باید دسترسی تغذیه‌ات فعال باشه.",
          "To build a new version, your nutrition access needs to be active.",
        ),
        trackingId,
        variant: "warning",
      };
    }
  }

  if (entitlementRequiredPrecheck && !hasFullAccess) {
    return {
      action: {
        entitlement: "nutrition.plan.generate",
        kind: "view_plans",
        label: l(locale, "دیدن پلن‌ها", "View plans"),
      },
      kind: "entitlement",
      message: l(
        locale,
        "برای ساخت نسخهٔ جدید، باید دسترسی تغذیه‌ات فعال باشه.",
        "To build a new version, your nutrition access needs to be active.",
      ),
      variant: "warning",
    };
  }

  // Nothing failed or blocked yet.
  if (error == null && result == null) {
    return null;
  }

  // 6. Mid-flight generation inputs changed (409 NUTRITION_GENERATION_INPUTS_CHANGED).
  if (codes.includes("NUTRITION_GENERATION_INPUTS_CHANGED")) {
    return {
      action: {
        kind: "rebuild_fresh",
        label: l(locale, "ساخت با اطلاعات جدید", "Build with updated details"),
      },
      kind: "inputs_changed",
      message: l(
        locale,
        "اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.",
        "The details needed for building changed mid-way. Rebuild with the updated information.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 7. Incomplete profile or exercise prerequisites.
  const profileFeedback = resolveProfileIncompleteFeedback(
    codes,
    extractExplicitMissingFields(error),
    trackingId,
    locale,
  );
  if (profileFeedback !== null) {
    return profileFeedback;
  }

  // 8. Budget insufficient — ONLY with verified engine budget reason codes (not comparison alone).
  if (hasAnyCode(codes, ENGINE_BUDGET_REASON_CODES)) {
    const cheapestToman = formatMonthlyTomanFromIrr(
      result?.comparison?.minimum_feasible_monthly_cost_irr,
      locale,
    );
    return {
      action: {
        kind: "budget",
        label: l(locale, "بررسی بودجه", "Review budget"),
        targetSection: "nutrition",
      },
      detail: cheapestToman
        ? l(
            locale,
            `کم‌هزینه‌ترین گزینه‌ای که پیدا کردم، حدود ${cheapestToman} تومن در ماهه.`,
            `The lowest-cost option I found is about ${cheapestToman} Toman per month.`,
          )
        : undefined,
      kind: "budget",
      message: l(
        locale,
        "با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲",
        "With the budget you set, I couldn't put together a suitable plan for you.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 9. Price coverage unavailable — ONLY when engine explicitly confirmed price unavailability.
  if (
    (result != null && result.outcome === "live_price_unavailable")
    || hasAnyCode(codes, ENGINE_PRICE_REASON_CODES)
  ) {
    return {
      action: { kind: "retry", label: l(locale, "تلاش دوباره", "Try again") },
      kind: "price_unavailable",
      message: l(
        locale,
        "قیمت معتبرِ بعضی مواد غذایی رو ندارم. بعداً دوباره امتحان کن.",
        "Verified prices for some foods aren't available right now. Try again later.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 10. Definitive engine failure, 201 without a plan, or unexpected error.
  if (codes.includes("DIETARY_PATTERN_NOT_SUPPORTED_V1")) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "تکمیل اطلاعات", "Complete details"),
        targetSection: "nutrition",
      },
      detail: l(
        locale,
        "الگوی تغذیه انتخاب‌شده فعلاً در ساخت خودکار پشتیبانی نمی‌شود.",
        "The selected dietary pattern is not supported in automatic plan generation yet.",
      ),
      kind: "engine_failed",
      message: l(
        locale,
        "این بار نتونستم برنامه‌ات رو بسازم.",
        "I couldn't build your plan this time.",
      ),
      trackingId,
      variant: "danger",
    };
  }

  return {
    action: isRetrySafe(error, result, codes)
      ? { kind: "retry", label: l(locale, "تلاش دوباره", "Try again") }
      : undefined,
    kind: "engine_failed",
    message: l(
      locale,
      "این بار نتونستم برنامه‌ات رو بسازم.",
      "I couldn't build your plan this time.",
    ),
    trackingId,
    variant: "danger",
  };
}
