import { resolveAppError } from "./errors/resolve.js";
import { formatTehranDateTime, formatTehranDateTimeForLocale } from "./iran-calendar.js";
import { ApiError, TransportError } from "./transport.js";

export type WorkoutProfileTargetSection = "personal" | "training";

export type WorkoutGenerationActionKind =
  | "complete_info"
  | "equipment"
  | "rebuild_fresh"
  | "retry"
  | "safety_guide"
  | "session_duration"
  | "training_days"
  | "view_plans";

export type WorkoutGenerationAction = {
  readonly kind: WorkoutGenerationActionKind;
  readonly label: string;
  readonly targetSection?: WorkoutProfileTargetSection;
  readonly entitlement?: string;
  readonly eligiblePackages?: readonly string[];
};

export type WorkoutGenerationFeedbackKind =
  | "agent_notice"
  | "cooldown"
  | "engine_failed"
  | "entitlement"
  | "equipment"
  | "in_progress"
  | "inputs_changed"
  | "offline"
  | "pending_review"
  | "profile_incomplete"
  | "quota_exceeded"
  | "rate_limited"
  | "safety_blocked"
  | "session_duration"
  | "success"
  | "timeout"
  | "training_days";

export type WorkoutGenerationFeedback = {
  readonly kind: WorkoutGenerationFeedbackKind;
  readonly variant: "danger" | "info" | "offline" | "success" | "warning";
  readonly message: string;
  readonly detail?: string;
  readonly action?: WorkoutGenerationAction;
  readonly trackingId?: string | null;
};

export type WorkoutGenerationPlanShape = {
  readonly id?: string | null;
  readonly status?: string | null;
  readonly coach_review?: { readonly state?: string | null } | null;
};

export type WorkoutGenerationResultShape = {
  readonly generation_id?: string | null;
  readonly notice_code?: string | null;
  readonly plan?: WorkoutGenerationPlanShape | null;
};

const SAFE_TRACKING_ID = /^[A-Za-z0-9._:-]{4,128}$/u;

const EQUIPMENT_CODES = new Set([
  "BODYWEIGHT_PULL_UP_BAR_REQUIRED",
  "BODYWEIGHT_TEMPLATE_EXERCISE_UNAVAILABLE",
  "HOME_TRAINING_SETUP_REQUIRED",
  "NO_AVAILABLE_EQUIPMENT_MATCH",
]);

const TRAINING_DAYS_CODES = new Set([
  "BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED",
  "PREFERRED_WEEKDAYS_INVALID",
  "UNSUPPORTED_RESISTANCE_TRAINING_DAYS",
]);

const DURATION_OVERFLOW_CODES = new Set([
  "SESSION_DURATION_EXCEEDED",
  "SESSION_DURATION_OVER_TARGET",
]);

const DURATION_AMBIGUOUS_CODES = new Set([
  "SESSION_DURATION_CONSTRAINT_UNEXPLAINED",
  "SESSION_DURATION_CONSTRAINED_BY_HARD_VOLUME_LIMITS",
  "SESSION_DURATION_CONSTRAINED_BY_USEFUL_WORKLOAD",
  "SESSION_DURATION_TARGET_UNSATISFIED",
  "SESSION_DURATION_UNDERFILLED",
]);

const AMBIGUOUS_EXERCISE_COVERAGE_CODES = new Set([
  "INSUFFICIENT_ELIGIBLE_EXERCISES",
  "NO_SAFE_EXERCISE_FOR_PATTERN",
]);

const SAFETY_CODES = new Set([
  "PROGRAM_REJECTED_SAFETY_STATUS",
]);

const TRAINING_ENTITLEMENTS = new Set([
  "training.coach_review",
  "training.plan.generate",
  "training.plan.manage",
]);

const PERSONAL_FIELD_LABELS: Readonly<Record<string, { readonly fa: string; readonly en: string }>> = {
  age: { en: "age", fa: "سن" },
  biological_sex_optional: { en: "sex", fa: "جنسیت" },
  birth_date: { en: "birth date", fa: "تاریخ تولد" },
  current_weight_kg: { en: "weight", fa: "وزن" },
  height_cm: { en: "height", fa: "قد" },
  sex: { en: "sex", fa: "جنسیت" },
  weight_kg: { en: "weight", fa: "وزن" },
};

const TRAINING_FIELD_LABELS: Readonly<Record<string, { readonly fa: string; readonly en: string }>> = {
  available_equipment: { en: "available equipment", fa: "تجهیزات تمرینی" },
  available_training_days: { en: "training days", fa: "روزهای تمرین" },
  experience_level: { en: "experience level", fa: "سطح تمرینی" },
  fitness_goal: { en: "fitness goal", fa: "هدف تمرینی" },
  home_training_setup: { en: "home setup", fa: "تجهیزات تمرین خانگی" },
  plan_duration_weeks: { en: "program duration", fa: "مدت برنامه" },
  preferred_weekdays: { en: "training weekdays", fa: "روزهای هفته تمرین" },
  primary_goal: { en: "fitness goal", fa: "هدف تمرینی" },
  priority_muscles: { en: "priority muscles", fa: "عضلات اولویت‌دار" },
  session_duration_minutes: { en: "session duration", fa: "مدت زمان جلسه" },
  training_cautions: { en: "training cautions", fa: "محدودیت‌ها و آسیب‌ها" },
  training_days_per_week: { en: "training days", fa: "روزهای تمرین" },
  training_experience: { en: "experience level", fa: "سطح تمرینی" },
  training_intensity: { en: "training intensity", fa: "شدت تمرین" },
  training_location: { en: "training location", fa: "محل تمرین" },
};

const SERVER_FAILURE_CODES = new Set([
  "AGENT_NETWORK_UNAVAILABLE",
  "AGENT_SERVICE_NOT_CONFIGURED",
  "AGENT_SERVICE_UNAVAILABLE",
  "INTERNAL_SERVER_ERROR",
  "PROGRAM_VALIDATION_FAILED",
  "PROVIDER_UNAVAILABLE",
  "RATE_LIMIT_UNAVAILABLE",
  "WORKOUT_GENERATION_FAILED",
]);

function l(locale: "fa" | "en", fa: string, en: string): string {
  return locale === "en" ? en : fa;
}

export function safeWorkoutTrackingId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_TRACKING_ID.test(trimmed) ? trimmed : null;
}

export function hasGeneratedWorkoutPlan(
  result: WorkoutGenerationResultShape | null | undefined,
): boolean {
  return result?.plan != null && typeof result.plan.id === "string" && result.plan.id.length > 0;
}

export function isWorkoutPlanPendingReview(
  plan: WorkoutGenerationPlanShape | null | undefined,
): boolean {
  return plan != null
    && (plan.status === "pending_review" || plan.coach_review?.state === "pending_coach_review");
}

function formatLocalizedInteger(value: number, locale: "fa" | "en"): string {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "fa-IR", {
    maximumFractionDigits: 0,
  }).format(value);
}

function formatDurationText(seconds: number, locale: "fa" | "en"): string {
  if (seconds >= 3600) {
    const hours = formatLocalizedInteger(Math.ceil(seconds / 3600), locale);
    return l(locale, `حدود ${hours} ساعت`, `about ${hours} hours`);
  }
  if (seconds >= 60) {
    const minutes = formatLocalizedInteger(Math.ceil(seconds / 60), locale);
    return l(locale, `حدود ${minutes} دقیقه`, `about ${minutes} minutes`);
  }
  const secs = formatLocalizedInteger(Math.ceil(seconds), locale);
  return l(locale, `${secs} ثانیه`, `${secs} seconds`);
}

function formatQuotaResetDetail(error: ApiError, locale: "fa" | "en"): string | undefined {
  const resetAt = error.meta.reset_at;
  if (typeof resetAt === "string" && Number.isFinite(Date.parse(resetAt))) {
    const formatted = locale === "en"
      ? formatTehranDateTimeForLocale(resetAt, "en-US")
      : formatTehranDateTime(resetAt);
    return l(locale, `زمان بازنشانی سهمیه: ${formatted}`, `Quota resets at: ${formatted}`);
  }
  const retryAfter = error.meta.retry_after_seconds;
  if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
    const text = formatDurationText(retryAfter, locale);
    return l(locale, `زمان بازنشانی سهمیه: ${text} دیگر`, `Quota resets in ${text}`);
  }
  return undefined;
}

function extractWaitSeconds(error: ApiError): number | null {
  const raw = error.meta.retry_after_seconds;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

function extractWorkoutCodes(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const codes: string[] = [];
  if (typeof error.code === "string" && error.code.length > 0) {
    codes.push(error.code);
  }
  const reasonCodes = error.meta.reason_codes;
  if (Array.isArray(reasonCodes)) {
    for (const item of reasonCodes) {
      if (typeof item === "string" && item.length > 0) codes.push(item);
    }
  }
  const problems = error.meta.problems;
  if (Array.isArray(problems)) {
    for (const item of problems) {
      if (typeof item === "object" && item !== null && "code" in item) {
        const problemCode = (item as { readonly code?: unknown }).code;
        if (typeof problemCode === "string" && problemCode.length > 0) codes.push(problemCode);
      }
    }
  }
  return codes;
}

function extractConfirmedProfileFields(error: unknown): string[] {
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
  return [...new Set(fields)];
}

export function isWorkoutGenerationTimeoutError(error: unknown): boolean {
  if (error instanceof TransportError) {
    return error.kind === "timeout" || error.kind === "network" || error.kind === "aborted";
  }
  if (error instanceof ApiError) {
    if (error.code !== null && SERVER_FAILURE_CODES.has(error.code)) {
      return false;
    }
    return error.status === 408 || error.code === "REQUEST_TIMEOUT";
  }
  const resolved = resolveAppError(error, {
    audience: "member",
    context: "workout_generation",
    locale: "fa",
  });
  return resolved.code === "REQUEST_TIMEOUT"
    || resolved.code === "NETWORK_ERROR"
    || resolved.code === "REQUEST_ABORTED";
}

function isOfflineFailure(error: unknown, isOffline: boolean): boolean {
  if (isOffline) return true;
  if (error instanceof TransportError && error.kind === "offline") return true;
  if (error == null || error instanceof ApiError) return false;
  return resolveAppError(error, {
    audience: "member",
    context: "workout_generation",
    locale: "fa",
    networkState: "unknown",
  }).code === "OFFLINE";
}

function isRetrySafe(error: unknown): boolean {
  if (error == null) return true;
  if (!(error instanceof ApiError)) return true;
  if (error.code === "AGENT_NETWORK_UNAVAILABLE" || error.code === "AGENT_SERVICE_UNAVAILABLE") {
    return true;
  }
  if (error.status === 401 || error.status === 403 || error.status === 404 || error.status === 409 || error.status === 422 || error.status === 429) {
    return false;
  }
  return error.retryable || error.status >= 500;
}

function hasAny(codes: readonly string[], set: ReadonlySet<string>): boolean {
  return codes.some((code) => set.has(code));
}

function resolveProfileInputFeedback(
  fields: readonly string[],
  trackingId: string | null,
  locale: "fa" | "en",
): WorkoutGenerationFeedback {
  for (const field of fields) {
    const personal = PERSONAL_FIELD_LABELS[field];
    if (personal) {
      return {
        action: {
          kind: "complete_info",
          label: l(locale, "تکمیل اطلاعات", "Update details"),
          targetSection: "personal",
        },
        kind: "profile_incomplete",
        message: l(
          locale,
          `قبل از ساخت، اطلاعات «${personal.fa}» رو توی پروفایلت بررسی و کامل کن.`,
          `Please review and update your ${personal.en} in your profile before generating.`,
        ),
        trackingId,
        variant: "warning",
      };
    }
    const training = TRAINING_FIELD_LABELS[field];
    if (training) {
      const actionKind: WorkoutGenerationActionKind =
        field === "session_duration_minutes"
          ? "session_duration"
          : field === "available_training_days" || field === "training_days_per_week" || field === "preferred_weekdays"
            ? "training_days"
            : field === "available_equipment" || field === "home_training_setup"
              ? "equipment"
              : "complete_info";
      return {
        action: {
          kind: actionKind,
          label: actionKind === "session_duration"
            ? l(locale, "بررسی زمان جلسه", "Review session duration")
            : actionKind === "training_days"
              ? l(locale, "بررسی روزهای تمرین", "Review training days")
              : actionKind === "equipment"
                ? l(locale, "بررسی تجهیزات", "Review equipment")
                : l(locale, "بررسی اطلاعات تمرین", "Review training details"),
          targetSection: "training",
        },
        kind: "profile_incomplete",
        message: l(
          locale,
          `قبل از ساخت، مقدار «${training.fa}» رو توی تنظیمات تمرین بررسی کن.`,
          `Please review your ${training.en} in training settings before generating.`,
        ),
        trackingId,
        variant: "warning",
      };
    }
  }

  return {
    action: {
      kind: "complete_info",
      label: l(locale, "بررسی اطلاعات تمرین", "Review training details"),
      targetSection: "training",
    },
    kind: "profile_incomplete",
    message: l(locale, "قبل از ساخت، یه بار اطلاعات تمرینت رو بررسی کن.", "Review your training details before generating a plan."),
    trackingId,
    variant: "warning",
  };
}

export function resolveSharedWorkoutGenerationFeedback(input: {
  readonly isOffline: boolean;
  readonly entitlementRequiredPrecheck?: boolean;
  readonly error?: unknown;
  readonly hasFullAccess: boolean;
  readonly locale?: "fa" | "en";
  readonly result?: WorkoutGenerationResultShape | null;
}): WorkoutGenerationFeedback | null {
  const {
    entitlementRequiredPrecheck = false,
    error = null,
    hasFullAccess,
    isOffline,
    locale = "fa",
    result = null,
  } = input;

  // 1. Saved workout plan outcomes (including coach pending_review & non-fatal agent fallback notice).
  if (result != null && hasGeneratedWorkoutPlan(result)) {
    const agentFallbackDetail = result.notice_code === "agent_network_unavailable"
      ? l(
          locale,
          "ارتباط با دستیار هوشمند موقتاً برقرار نشد، پس برنامه‌ات با موتور ایمنی فیتیشن چیده شد.",
          "The AI coach service was temporarily unavailable, so Fitician built your plan safely with the core engine.",
        )
      : undefined;

    if (isWorkoutPlanPendingReview(result.plan)) {
      return {
        detail: agentFallbackDetail,
        kind: "pending_review",
        message: l(
          locale,
          "برنامه‌ات ساخته شد و الان در انتظار بررسی مربی هست.",
          "Your plan was created and is awaiting coach review.",
        ),
        variant: "info",
      };
    }

    if (agentFallbackDetail) {
      return {
        detail: agentFallbackDetail,
        kind: "agent_notice",
        message: l(
          locale,
          "برنامهٔ تمرینی‌ات آماده شد.",
          "Your workout plan is ready.",
        ),
        variant: "info",
      };
    }

    return null;
  }

  // 2. Offline before send (or explicit offline transport failure).
  if (isOfflineFailure(error, isOffline)) {
    return {
      kind: "offline",
      message: l(
        locale,
        "برای ساخت برنامه، اول به اینترنت وصل شو.",
        "Connect to the internet first to build your workout plan.",
      ),
      variant: "offline",
    };
  }

  // 3. Timeout / network drop / iOS PWA background abort after request was sent.
  if (error != null && isWorkoutGenerationTimeoutError(error)) {
    const trackingId = error instanceof ApiError || error instanceof TransportError
      ? safeWorkoutTrackingId(error.requestId)
      : null;
    return {
      kind: "timeout",
      message: l(
        locale,
        "هنوز نتیجهٔ ساخت رو نگرفتیم.",
        "We haven't received the workout plan result yet.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 4. Entitlement precheck (e.g., free member tapping update on preview plan) without touching auto-purchase.
  if (entitlementRequiredPrecheck && !hasFullAccess && error == null) {
    return {
      action: {
        entitlement: "training.plan.generate",
        kind: "view_plans",
        label: l(locale, "دیدن پلن‌ها", "View plans"),
      },
      kind: "entitlement",
      message: l(
        locale,
        "برای ساخت نسخهٔ جدید، باید دسترسی تمرینیت فعال باشه.",
        "To build a new version, your training access needs to be active.",
      ),
      variant: "warning",
    };
  }

  if (error == null && result == null) {
    return null;
  }

  const codes = extractWorkoutCodes(error);
  const trackingId = error instanceof ApiError
    ? safeWorkoutTrackingId(error.requestId)
    : safeWorkoutTrackingId(result?.generation_id);

  // 5. Safety rejection ALWAYS takes top priority over other domain errors (no retry, no purchase).
  const safetyStatusRejected = error instanceof ApiError
    && typeof error.meta.safety_status === "string"
    && error.meta.safety_status.startsWith("reject");
  if (hasAny(codes, SAFETY_CODES) || safetyStatusRejected) {
    return {
      action: {
        kind: "safety_guide",
        label: l(locale, "بررسی محدودیت‌ها و ایمنی", "Review cautions & safety"),
        targetSection: "training",
      },
      kind: "safety_blocked",
      message: l(
        locale,
        "با شرایطی که ثبت کردی، ساخت خودکار برنامهٔ تمرینی ایمن نیست.",
        "Automatic workout plan generation is not safe for your recorded conditions.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 6. 409 Conflicts: inputs changed vs actually in progress (never assume all 409s mean in_progress).
  if (codes.includes("WORKOUT_GENERATION_INPUTS_CHANGED") || codes.includes("generation_inputs_changed")) {
    return {
      action: {
        kind: "rebuild_fresh",
        label: l(locale, "ساخت با اطلاعات جدید", "Build with updated details"),
      },
      kind: "inputs_changed",
      message: l(
        locale,
        "اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.",
        "The details needed for building changed mid-way. Rebuild with updated details.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (codes.includes("WORKOUT_GENERATION_IN_PROGRESS")) {
    return {
      kind: "in_progress",
      message: l(
        locale,
        "برنامه‌ات هنوز داره ساخته می‌شه",
        "Your workout plan is still being generated.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 7. Quota vs Cooldown vs Distributed Rate Limit vs Subscription Entitlement.
  if (error instanceof ApiError && error.code === "ENTITLEMENT_QUOTA_EXCEEDED") {
    return {
      detail: formatQuotaResetDetail(error, locale),
      kind: "quota_exceeded",
      message: l(
        locale,
        "سهم ساخت برنامهٔ تمرینی برای این دوره پر شده.",
        "Your workout plan generation quota for this period has been reached.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (error instanceof ApiError && error.code === "WORKOUT_GENERATION_COOLDOWN") {
    const seconds = extractWaitSeconds(error);
    return {
      detail: seconds !== null
        ? l(
            locale,
            `${formatDurationText(seconds, locale)} دیگه می‌تونی دوباره بسازی.`,
            `You can generate again in ${formatDurationText(seconds, locale)}.`,
          )
        : undefined,
      kind: "cooldown",
      message: l(
        locale,
        "به‌تازگی یه برنامه ساختی. کمی صبر کن و دوباره امتحان کن.",
        "You generated a workout plan recently. Please wait a moment before trying again.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (error instanceof ApiError && (error.code === "RATE_LIMIT_EXCEEDED" || error.status === 429)) {
    const seconds = extractWaitSeconds(error);
    return {
      detail: seconds !== null
        ? l(
            locale,
            `لطفاً ${formatDurationText(seconds, locale)} صبر کن.`,
            `Please wait ${formatDurationText(seconds, locale)}.`,
          )
        : undefined,
      kind: "rate_limited",
      message: l(
        locale,
        "تعداد درخواست‌ها الان زیاده. کمی بعد دوباره امتحان کن.",
        "Too many requests right now. Please try again shortly.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (
    error instanceof ApiError
    && (error.code === "ENTITLEMENT_REQUIRED" || error.code === "ACCESS_TERM_TOO_SHORT")
  ) {
    const entitlement = typeof error.meta.entitlement === "string"
      ? error.meta.entitlement
      : undefined;
    const eligiblePackages = Array.isArray(error.meta.eligible_packages)
      ? error.meta.eligible_packages.filter((item): item is string => typeof item === "string")
      : undefined;

    if (error.code === "ACCESS_TERM_TOO_SHORT") {
      const maxWeeks = typeof error.meta.maximum_weeks === "number" ? error.meta.maximum_weeks : null;
      return {
        action: {
          eligiblePackages,
          entitlement: entitlement ?? "training.plan.generate",
          kind: "view_plans",
          label: l(locale, "دیدن پلن‌ها", "View plans"),
        },
        detail: maxWeeks !== null
          ? l(
              locale,
              `سقف طول برنامه در پلن فعلی تا ${formatLocalizedInteger(maxWeeks, locale)} هفته است.`,
              `Your current plan supports up to ${maxWeeks} weeks.`,
            )
          : undefined,
        kind: "entitlement",
        message: l(
          locale,
          "مدت دسترسی تمرینیت برای این طول برنامه کافی نیست.",
          "Your training access term is not long enough for this program duration.",
        ),
        trackingId,
        variant: "warning",
      };
    }

    if (entitlement === "training.coach_review") {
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
          "برای دریافت برنامه با بررسی مربی، باید دسترسی مربی تمرینت فعال باشه.",
          "Your training coach review access needs to be active.",
        ),
        trackingId,
        variant: "warning",
      };
    }

    if (entitlement === undefined || TRAINING_ENTITLEMENTS.has(entitlement)) {
      return {
        action: {
          eligiblePackages,
          entitlement: entitlement ?? "training.plan.generate",
          kind: "view_plans",
          label: l(locale, "دیدن پلن‌ها", "View plans"),
        },
        kind: "entitlement",
        message: l(
          locale,
          "برای ساخت نسخهٔ جدید، باید دسترسی تمرینیت فعال باشه.",
          "To build a new version, your training access needs to be active.",
        ),
        trackingId,
        variant: "warning",
      };
    }
  }

  // 8. Equipment, session duration, training days, bodyweight rules & verified profile inputs.
  if (codes.includes("BODYWEIGHT_PULL_UP_BAR_REQUIRED")) {
    return {
      action: {
        kind: "equipment",
        label: l(locale, "بررسی تجهیزات", "Review equipment"),
        targetSection: "training",
      },
      kind: "equipment",
      message: l(
        locale,
        "برای این برنامه به میلهٔ بارفیکس نیاز داری. اگه داری، به تجهیزاتت اضافه‌اش کن.",
        "This program requires a pull-up bar. Add it to your equipment if available.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (hasAny(codes, EQUIPMENT_CODES)) {
    return {
      action: {
        kind: "equipment",
        label: l(locale, "بررسی تجهیزات", "Review equipment"),
        targetSection: "training",
      },
      kind: "equipment",
      message: l(
        locale,
        "با تجهیزاتی که ثبت کردی، حرکت ایمنِ کافی پیدا نکردم.",
        "I couldn't find enough safe exercises with your recorded equipment.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (hasAny(codes, TRAINING_DAYS_CODES)) {
    return {
      action: {
        kind: "training_days",
        label: l(locale, "بررسی روزهای تمرین", "Review training days"),
        targetSection: "training",
      },
      detail: codes.includes("BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED")
        ? l(
            locale,
            "برنامهٔ تمرین با وزن بدن الان برای ۲، ۳ یا ۴ روز در هفته طراحی شده است.",
            "Bodyweight-only programs currently support 2, 3, or 4 days per week.",
          )
        : undefined,
      kind: "training_days",
      message: l(
        locale,
        "این تعداد روز با تنظیمات تمرینت جور درنیومد.",
        "This number of training days didn't match your training setup.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (hasAny(codes, DURATION_OVERFLOW_CODES)) {
    return {
      action: {
        kind: "session_duration",
        label: l(locale, "بررسی زمان جلسه", "Review session duration"),
        targetSection: "training",
      },
      kind: "session_duration",
      message: l(
        locale,
        "نتونستم یه برنامهٔ ایمن توی زمانی که انتخاب کردی جا بدم.",
        "I couldn't fit a safe workout plan into the session duration you picked.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (hasAny(codes, DURATION_AMBIGUOUS_CODES)) {
    return {
      action: {
        kind: "session_duration",
        label: l(locale, "بررسی زمان جلسه", "Review session duration"),
        targetSection: "training",
      },
      kind: "session_duration",
      message: l(
        locale,
        "با زمان انتخابی نتونستم برنامهٔ مناسبی بچینم.",
        "I couldn't build a suitable workout plan with the selected session duration.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (codes.includes("BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED")) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "بررسی اطلاعات تمرین", "Review training details"),
        targetSection: "training",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "برنامهٔ فقط با وزن بدن الان برای سطح ماه اول و مبتدی آماده‌ست.",
        "Bodyweight-only workout plans are currently available for First Month and Beginner levels.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  const confirmedFields = extractConfirmedProfileFields(error);
  if (
    confirmedFields.length > 0
    || codes.includes("INVALID_PROFILE_INPUT")
    || codes.includes("PROFILE_INCOMPLETE")
    || codes.includes("PROFILE_NOT_FOUND")
    || codes.includes("SHARED_PROFILE_NOT_FOUND")
    || codes.includes("PRODUCT_MODE_REQUIRED")
  ) {
    return resolveProfileInputFeedback(confirmedFields, trackingId, locale);
  }

  if (hasAny(codes, AMBIGUOUS_EXERCISE_COVERAGE_CODES)) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "بررسی اطلاعات تمرین", "Review training details"),
        targetSection: "training",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "با شرایط و حرکت‌های موجود، نتونستم یه برنامهٔ ایمن و کامل بچینم.",
        "I couldn't assemble a safe, complete plan with the current available exercises.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  if (
    codes.includes("WORKOUT_GENERATION_UNSUPPORTED")
    || codes.includes("UNSATISFIED_CONSTRAINT")
    || (error instanceof ApiError && error.status === 422)
  ) {
    return {
      action: {
        kind: "complete_info",
        label: l(locale, "بررسی اطلاعات تمرین", "Review training details"),
        targetSection: "training",
      },
      kind: "profile_incomplete",
      message: l(
        locale,
        "قبل از ساخت، یه بار اطلاعات تمرینت رو بررسی کن.",
        "Review your training details before generating a plan.",
      ),
      trackingId,
      variant: "warning",
    };
  }

  // 9. Neutral server/agent failure or empty 200 payload (never blame user internet or auto-open billing).
  return {
    action: isRetrySafe(error)
      ? { kind: "retry", label: l(locale, "تلاش دوباره", "Try again") }
      : undefined,
    kind: "engine_failed",
    message: l(
      locale,
      "این بار نتونستم برنامه‌ات رو بسازم.",
      "I couldn't build your workout plan this time.",
    ),
    trackingId,
    variant: "danger",
  };
}
