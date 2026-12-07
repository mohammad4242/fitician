import { resolveAppError } from "./errors/resolve.js";
import { formatTehranDateTime, formatTehranDateTimeForLocale } from "./iran-calendar.js";
import { ApiError, TransportError } from "./transport.js";

export type PhotoAnalysisFlowKind = "body_analysis" | "food_photo";

export type PhotoAnalysisPlatform = "web" | "mobile";

export type PhotoAnalysisFeedbackActionKind =
  | "check_status"
  | "choose_another_photo"
  | "confirm_consent"
  | "login"
  | "manual_entry"
  | "open_settings"
  | "retry"
  | "update_profile"
  | "view_packages";

export type PhotoAnalysisFeedbackAction = {
  readonly kind: PhotoAnalysisFeedbackActionKind;
  readonly label: string;
  readonly secondary?: boolean;
  readonly view?: "front" | "side" | "back";
  readonly entitlement?: string;
  readonly eligiblePackages?: readonly string[];
};

export type PhotoAnalysisFeedbackCategory =
  | "auth_required"
  | "blurry_or_dark"
  | "body_not_in_frame"
  | "consent_required"
  | "entitlement_required"
  | "file_too_large"
  | "inputs_incomplete"
  | "invalid_photo"
  | "offline"
  | "permission_denied"
  | "processing"
  | "quota_exceeded"
  | "retry_limit_reached"
  | "safety_or_refusal"
  | "server_unavailable"
  | "uncertain_pending"
  | "unknown"
  | "unsupported_format";

export type PhotoAnalysisFeedback = {
  readonly category: PhotoAnalysisFeedbackCategory;
  readonly variant: "danger" | "info" | "offline" | "warning";
  readonly message: string;
  readonly detail?: string;
  readonly preservePhoto: boolean;
  readonly shouldReplacePhoto: boolean;
  readonly actions: readonly PhotoAnalysisFeedbackAction[];
  readonly trackingId?: string | null;
  readonly code?: string | null;
};

export type PhotoAnalysisValidationIssue = {
  readonly view: "front" | "side" | "back";
  readonly reasons: readonly string[];
};

export type PhotoAnalysisValidationSummary = {
  readonly accepted: boolean;
  readonly issues: readonly PhotoAnalysisValidationIssue[];
};

export type PhotoAnalysisFeedbackInput = {
  readonly flow: PhotoAnalysisFlowKind;
  readonly locale?: "fa" | "en";
  readonly platform?: PhotoAnalysisPlatform;
  readonly isOffline?: boolean;
  readonly hasSentRequest?: boolean;
  readonly canPollStatus?: boolean;
  readonly canOpenSettings?: boolean;
  readonly allowedFormats?: readonly string[];
  readonly maxFileBytes?: number | null;
  readonly error?: unknown;
  readonly localCode?: string | null;
  readonly serverStatus?: string | null;
  readonly serverErrorCode?: string | null;
  readonly serverProvider?: string | null;
  readonly photoValidation?: PhotoAnalysisValidationSummary | null;
  readonly preservePhotoAvailable?: boolean;
};

const SAFE_TRACKING_ID = /^[A-Za-z0-9._:-]{4,128}$/u;

const DEFAULT_MAX_PHOTO_BYTES = 8 * 1024 * 1024;

const FILE_TOO_LARGE_CODES = new Set([
  "FOOD_PHOTO_TOO_LARGE",
  "invalid_file_size",
]);

const UNSUPPORTED_FORMAT_CODES = new Set([
  "unsupported_format",
  "unsupported_image_format",
  "heif_decode_failed",
]);

const CORRUPTED_OR_INVALID_CODES = new Set([
  "BODY_PHOTO_INVALID",
  "INVALID_FOOD_PHOTO",
  "invalid_heif",
  "invalid_image",
  "invalid_normalized_image",
  "image_signature_mismatch",
  "orientation_normalization_failed",
]);

const DIMENSIONS_INVALID_CODES = new Set([
  "image_too_large",
  "invalid_resolution",
]);

const BLURRY_OR_DARK_LOCAL_CODES = new Set([
  "image_too_blurry",
  "insufficient_lighting",
]);

const BLURRY_OR_DARK_VALIDATION_REASONS = new Set([
  "low_lighting",
  "low_sharpness",
]);

const FRAME_OR_POSE_LOCAL_CODES = new Set([
  "arms_not_visible",
  "body_not_detected",
  "body_out_of_frame",
  "legs_or_feet_not_visible",
  "shoulders_not_visible",
  "torso_not_visible",
]);

const FRAME_VALIDATION_REASONS = new Set([
  "full_body_not_visible",
]);

const MULTIPLE_PEOPLE_CODES = new Set([
  "exactly_one_person_required",
  "multiple_people_detected",
]);

const WRONG_VIEW_CODES = new Set([
  "unexpected_body_view",
  "wrong_view",
]);

const CONSENT_CODES = new Set([
  "BODY_PHOTO_SUBMISSION_INCOMPLETE",
  "THIRD_PARTY_PROCESSING_CONSENT_REQUIRED",
  "consent_required",
]);

const AUTH_CODES = new Set([
  "AUTH_SESSION_EXPIRED",
  "AUTHENTICATION_REQUIRED",
  "BEARER_AUTHENTICATION_REQUIRED",
  "UNAUTHORIZED",
  "unauthorized_member",
]);

const LOCAL_RUNTIME_UNAVAILABLE_CODES = new Set([
  "canvas_unavailable",
  "pose_detection_unavailable",
  "segmentation_unavailable",
]);

const SERVER_UNAVAILABLE_CODES = new Set([
  "AGENT_SERVICE_NOT_CONFIGURED",
  "AGENT_SERVICE_UNAVAILABLE",
  "BAD_GATEWAY",
  "BODY_ANALYSIS_PROVIDER_UNAVAILABLE",
  "FOOD_PHOTO_ESTIMATION_DISABLED",
  "FOOD_PHOTO_PROVIDER_UNAVAILABLE",
  "FOOD_PHOTO_STORAGE_UNAVAILABLE",
  "INTERNAL_SERVER_ERROR",
  "LOCATION_UNSUPPORTED",
  "RATE_LIMIT_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
  "connection_failure",
  "location_unsupported",
  "model_not_found",
  "not_configured",
  "provider_unavailable",
  "timeout",
  "unauthorized",
]);

const PERSIAN_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;

function l(locale: "fa" | "en", fa: string, en: string): string {
  return locale === "en" ? en : fa;
}

function toLocalizedDigits(value: string, locale: "fa" | "en"): string {
  if (locale === "en") return value;
  return value.replace(/\d/gu, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

function safeTrackingId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_TRACKING_ID.test(trimmed) ? trimmed : null;
}

function readErrorProperty(error: unknown, key: "code" | "name" | "message"): string | null {
  if (typeof error !== "object" || error === null || !(key in error)) return null;
  const value = (error as Readonly<Record<string, unknown>>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function isPhotoPickerCanceledError(error: unknown): boolean {
  const code = readErrorProperty(error, "code");
  const name = readErrorProperty(error, "name");
  return code === "UPLOAD_CANCELLED" || name === "UploadCancellationError";
}

function formatMegabytes(bytes: number, locale: "fa" | "en"): string {
  const mb = Math.max(1, Math.round(bytes / (1024 * 1024)));
  return toLocalizedDigits(String(mb), locale);
}

function formatFormats(formats: readonly string[], locale: "fa" | "en"): string {
  if (formats.length === 0) return "";
  return formats.join(locale === "fa" ? "، " : ", ");
}

function extractAllowedFormats(
  apiError: ApiError | null,
  input: PhotoAnalysisFeedbackInput,
): readonly string[] {
  const rawMeta = apiError?.meta.allowed_formats;
  if (Array.isArray(rawMeta)) {
    const clean = rawMeta.filter((item): item is string => typeof item === "string" && item.length > 0);
    if (clean.length > 0) return clean;
  }
  return input.allowedFormats ?? (
    input.platform === "web"
      ? ["JPEG", "PNG", "WebP", "HEIC", "HEIF"]
      : ["JPEG", "PNG", "WebP"]
  );
}

function extractMaxBytes(
  apiError: ApiError | null,
  input: PhotoAnalysisFeedbackInput,
): number | null {
  const metaBytes = apiError?.meta.max_bytes;
  if (typeof metaBytes === "number" && Number.isFinite(metaBytes) && metaBytes > 0) {
    return metaBytes;
  }
  if (typeof input.maxFileBytes === "number" && Number.isFinite(input.maxFileBytes) && input.maxFileBytes > 0) {
    return input.maxFileBytes;
  }
  return DEFAULT_MAX_PHOTO_BYTES;
}

function formatQuotaDetail(apiError: ApiError | null, locale: "fa" | "en"): string {
  const resetAt = typeof apiError?.meta.reset_at === "string" ? apiError.meta.reset_at : null;
  if (resetAt !== null) {
    try {
      const formatted = locale === "en"
        ? formatTehranDateTimeForLocale(resetAt, "en")
        : formatTehranDateTime(resetAt);
      return l(
        locale,
        `سهمیهٔ فعلیت تا ${formatted} دوباره باز می‌شه.`,
        `Your quota resets at ${formatted}.`,
      );
    } catch {
      // Fallback below
    }
  }
  const retryAfter = apiError?.meta.retry_after_seconds;
  if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
    if (retryAfter >= 3600) {
      const hours = toLocalizedDigits(String(Math.ceil(retryAfter / 3600)), locale);
      return l(locale, `حدود ${hours} ساعت دیگه دوباره امتحان کن.`, `Try again in about ${hours} hours.`);
    }
    if (retryAfter >= 60) {
      const minutes = toLocalizedDigits(String(Math.ceil(retryAfter / 60)), locale);
      return l(locale, `حدود ${minutes} دقیقه دیگه دوباره امتحان کن.`, `Try again in about ${minutes} minutes.`);
    }
    const seconds = toLocalizedDigits(String(Math.ceil(retryAfter)), locale);
    return l(locale, `حدود ${seconds} ثانیه دیگه دوباره امتحان کن.`, `Try again in about ${seconds} seconds.`);
  }
  return l(
    locale,
    "یه کم صبر کن و بعد دوباره امتحان کن.",
    "Wait a little bit and try again.",
  );
}

function detectLocalCode(input: PhotoAnalysisFeedbackInput): string | null {
  if (input.localCode) return input.localCode;
  const error = input.error;
  if (error === undefined || error === null || error instanceof ApiError || error instanceof TransportError) {
    return null;
  }
  const code = readErrorProperty(error, "code");
  if (code === "OFFLINE_UPLOAD_NOT_QUEUEABLE") return "OFFLINE";
  if (code !== null && code !== "INVALID_UPLOAD") return code;

  const name = readErrorProperty(error, "name");
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "camera_permission_denied";
  }

  const message = readErrorProperty(error, "message") ?? "";
  if (/camera permission/i.test(message)) return "camera_permission_denied";
  if (/library permission|media.*permission|gallery permission/i.test(message)) {
    return "library_permission_denied";
  }
  if (/permission|denied/i.test(message)) return "permission_denied";
  if (/consent/i.test(message)) return "consent_required";
  if (/exceeds the size limit|exceeds its size limit/i.test(message)) return "invalid_file_size";
  if (/unsupported.*format|unsupported upload content type/i.test(message)) return "unsupported_format";
  if (/pixel limit|exceeds the pixel limit/i.test(message)) return "image_too_large";
  if (/dimensions are invalid|dimensions are required|orientation/i.test(message)) {
    return "invalid_resolution";
  }
  if (/empty|cannot be read|invalid.*photo|invalid.*image/i.test(message)) return "invalid_image";
  if (/camera unavailable|capture/i.test(message)) return "camera_unavailable";
  return null;
}

function buildRetryOrManualActions(
  input: PhotoAnalysisFeedbackInput,
  locale: "fa" | "en",
  includeReplace = false,
): readonly PhotoAnalysisFeedbackAction[] {
  const actions: PhotoAnalysisFeedbackAction[] = [
    { kind: "retry", label: l(locale, "تلاش دوباره", "Try again") },
  ];
  if (includeReplace) {
    actions.push({
      kind: "choose_another_photo",
      label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo"),
      secondary: true,
    });
  }
  if (input.flow === "food_photo") {
    actions.push({
      kind: "manual_entry",
      label: l(locale, "ثبت دستی وعده", "Log meal manually"),
      secondary: true,
    });
  }
  return actions;
}

function activeProcessingFeedback(input: PhotoAnalysisFeedbackInput): PhotoAnalysisFeedback | null {
  const locale = input.locale ?? "fa";
  const status = input.serverStatus;
  if (status !== "queued" && status !== "validating" && status !== "analyzing") return null;

  if (status === "queued" && input.serverErrorCode === "agent_network_unavailable") {
    return {
      actions: [],
      category: "processing",
      code: input.serverErrorCode,
      message: l(locale, "اینترنت بین‌الملل در دسترس نیست", "International internet is unavailable"),
      preservePhoto: true,
      shouldReplacePhoto: false,
      variant: "warning",
    };
  }
  if (
    status === "queued"
    && input.serverErrorCode === "connection_failure"
    && (input.flow === "food_photo" || input.serverProvider?.startsWith("agent_service:"))
  ) {
    return {
      actions: [],
      category: "processing",
      code: input.serverErrorCode,
      message: l(
        locale,
        "ارتباط با سرویس هوشمند برقرار نشد. کمی بعد دوباره تلاش کنید.",
        "Could not reach the smart service. Try again shortly.",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      variant: "warning",
    };
  }
  if (status === "analyzing") {
    return {
      actions: [],
      category: "processing",
      code: status,
      detail: l(
        locale,
        "نیاز نیست اینجا منتظر بمونی؛ وقتی نتیجه آماده بشه همین‌جا نمایش داده می‌شه.",
        "You do not need to wait here; the result will appear here once ready.",
      ),
      message: l(locale, "در حال تحلیله ⏳", "Analysis in progress ⏳"),
      preservePhoto: true,
      shouldReplacePhoto: false,
      variant: "info",
    };
  }
  return {
    actions: [],
    category: "processing",
    code: status,
    detail: l(
      locale,
      "لازم نیست منتظر بمونی؛ وقتی نتیجه آماده بشه، همین‌جا می‌بینیش.",
      "You can keep using Fitician; the result will appear here when ready.",
    ),
    message: status === "validating"
      ? l(locale, "عکس‌ها در حال بررسیه ⏳", "Checking photos ⏳")
      : l(locale, "توی صف تحلیله ⏳", "Queued for analysis ⏳"),
    preservePhoto: true,
    shouldReplacePhoto: false,
    variant: "info",
  };
}

function bodyValidationFeedback(input: PhotoAnalysisFeedbackInput): PhotoAnalysisFeedback | null {
  const locale = input.locale ?? "fa";
  const validation = input.photoValidation;
  if (!validation || validation.accepted || validation.issues.length === 0) return null;

  const firstIssue = validation.issues[0];
  const reasons = validation.issues.flatMap((issue) => issue.reasons);
  if (reasons.some((reason) => FRAME_VALIDATION_REASONS.has(reason))) {
    return {
      actions: [
        {
          kind: "choose_another_photo",
          label: l(locale, "اصلاح همین عکس", "Retake this view"),
          view: firstIssue.view,
        },
      ],
      category: "body_not_in_frame",
      code: "full_body_not_visible",
      message: l(
        locale,
        "بدنت کامل توی کادر نیست 📷 یه قدم عقب‌تر برو و دوباره عکس بگیر.",
        "Your full body is not in frame 📷 Step back a little and retake the photo.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      variant: "warning",
    };
  }
  if (reasons.some((reason) => BLURRY_OR_DARK_VALIDATION_REASONS.has(reason))) {
    return {
      actions: [
        {
          kind: "choose_another_photo",
          label: l(locale, "عکس واضح‌تر انتخاب کن", "Choose a clearer photo"),
          view: firstIssue.view,
        },
      ],
      category: "blurry_or_dark",
      code: reasons.find((reason) => BLURRY_OR_DARK_VALIDATION_REASONS.has(reason)) ?? "low_sharpness",
      message: l(
        locale,
        "جزئیات عکس خوب پیدا نیست 📸 با نور بهتر یه عکس واضح‌تر بفرست.",
        "Photo details aren’t clear enough 📸 Try a sharper photo with better lighting.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      variant: "warning",
    };
  }
  if (reasons.some((reason) => MULTIPLE_PEOPLE_CODES.has(reason))) {
    return {
      actions: [
        {
          kind: "choose_another_photo",
          label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo"),
          view: firstIssue.view,
        },
      ],
      category: "body_not_in_frame",
      code: "exactly_one_person_required",
      message: l(
        locale,
        "توی عکس بیش از یک نفر دیده می‌شه 📷 لطفاً فقط خودت توی کادر باشی.",
        "More than one person is in the photo 📷 Keep only yourself in frame.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      variant: "warning",
    };
  }
  if (reasons.some((reason) => WRONG_VIEW_CODES.has(reason))) {
    return {
      actions: [
        {
          kind: "choose_another_photo",
          label: l(locale, "عکس درست رو بگیر", "Retake this view"),
          view: firstIssue.view,
        },
      ],
      category: "body_not_in_frame",
      code: "wrong_view",
      message: l(
        locale,
        "زاویهٔ این عکس با نمای درخواستی یکی نیست 🔄 دوباره از همون زاویه عکس بگیر.",
        "This angle doesn’t match the requested view 🔄 Retake from the requested angle.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      variant: "warning",
    };
  }

  return {
    actions: [
      {
        kind: "choose_another_photo",
        label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo"),
        view: firstIssue.view,
      },
    ],
    category: "invalid_photo",
    code: reasons[0] ?? "photo_uncertain",
    message: l(
      locale,
      "این عکس برای تحلیل قابل استفاده نبود 📸 با نور و کادر واضح‌تر دوباره عکس بگیر.",
      "This photo couldn’t be used 📸 Retake with clearer framing and lighting.",
    ),
    preservePhoto: false,
    shouldReplacePhoto: true,
    variant: "warning",
  };
}

export function resolvePhotoAnalysisFeedback(
  input: PhotoAnalysisFeedbackInput,
): PhotoAnalysisFeedback {
  const locale = input.locale ?? "fa";

  const processing = input.error == null ? activeProcessingFeedback(input) : null;
  if (processing !== null) return processing;

  const localCode = detectLocalCode(input);

  // Confirmed offline before sending a request (not for after-send failures).
  if ((input.isOffline === true && !input.hasSentRequest) || localCode === "OFFLINE") {
    return {
      actions: buildRetryOrManualActions(input, locale, false),
      category: "offline",
      code: "OFFLINE",
      message: l(
        locale,
        "انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.",
        "You seem to be offline 📶 Try again once you’re connected.",
      ),
      preservePhoto: input.preservePhotoAvailable ?? true,
      shouldReplacePhoto: false,
      variant: "offline",
    };
  }

  // Camera or gallery permission errors.
  if (
    localCode === "camera_permission_denied"
    || localCode === "library_permission_denied"
    || localCode === "permission_denied"
  ) {
    const actions: PhotoAnalysisFeedbackAction[] = [];
    if (input.canOpenSettings) {
      actions.push({
        kind: "open_settings",
        label: l(locale, "رفتن به تنظیمات", "Open settings"),
      });
    }
    actions.push({
      kind: "choose_another_photo",
      label: localCode === "camera_permission_denied"
        ? l(locale, "انتخاب از گالری", "Choose from gallery")
        : l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo"),
      secondary: Boolean(input.canOpenSettings),
    });
    return {
      actions,
      category: "permission_denied",
      code: localCode,
      message: localCode === "camera_permission_denied"
        ? l(
          locale,
          "اجازهٔ دسترسی به دوربین داده نشد 🔒 برای عکاسی دسترسی رو باز کن یا از گالری عکس بذار.",
          "Camera permission wasn’t granted 🔒 Enable camera access or pick from gallery.",
        )
        : localCode === "library_permission_denied"
          ? l(
            locale,
            "اجازهٔ دسترسی به گالری داده نشد 🔒 برای انتخاب عکس دسترسی گالری رو باز کن.",
            "Gallery permission wasn’t granted 🔒 Enable photo library access to continue.",
          )
          : l(
            locale,
            "دسترسی دوربین یا گالری داده نشد 🔒 برای ادامه دسترسی رو فعال کن.",
            "Camera or gallery permission wasn’t granted 🔒 Enable access to continue.",
          ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      variant: "warning",
    };
  }

  if (localCode === "camera_unavailable") {
    return {
      actions: [
        { kind: "choose_another_photo", label: l(locale, "انتخاب از گالری", "Choose from gallery") },
        { kind: "retry", label: l(locale, "تلاش دوباره", "Try again"), secondary: true },
      ],
      category: "permission_denied",
      code: localCode,
      message: l(
        locale,
        "دوربین الان در دسترس نیست 📷 می‌تونی از گالری عکس انتخاب کنی.",
        "Camera isn’t available right now 📷 You can choose a photo from gallery.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: false,
      variant: "warning",
    };
  }

  // Body validation from backend async response when status === "failed"
  if (input.flow === "body_analysis" && input.error == null && input.photoValidation != null) {
    const validation = bodyValidationFeedback(input);
    if (validation !== null) return validation;
  }

  const apiError = input.error instanceof ApiError ? input.error : null;
  const resolved = input.error !== undefined && input.error !== null
    ? resolveAppError(input.error, {
      audience: "member",
      context: input.flow === "food_photo" ? "nutrition" : "body_analysis",
      locale,
      networkState: input.isOffline && !input.hasSentRequest ? "offline" : "online",
    })
    : null;

  const code = localCode ?? input.serverErrorCode ?? resolved?.code ?? null;
  const trackingId = safeTrackingId(apiError?.requestId ?? resolved?.requestId ?? null);

  // Explicit offline resolved by transport when not yet sent
  if (code === "OFFLINE" && !input.hasSentRequest) {
    return {
      actions: buildRetryOrManualActions(input, locale, false),
      category: "offline",
      code,
      message: l(
        locale,
        "انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.",
        "You seem to be offline 📶 Try again once you’re connected.",
      ),
      preservePhoto: input.preservePhotoAvailable ?? true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "offline",
    };
  }

  // Uncertain post-send result: timeout / dropped connection / aborted / offline after send
  if (
    code === "REQUEST_TIMEOUT"
    || code === "NETWORK_ERROR"
    || code === "REQUEST_ABORTED"
    || (code === "OFFLINE" && Boolean(input.hasSentRequest))
    || apiError?.status === 408
    || apiError?.status === 504
  ) {
    const canPoll = Boolean(input.canPollStatus);
    const actions: PhotoAnalysisFeedbackAction[] = canPoll
      ? [{ kind: "check_status", label: l(locale, "بررسی وضعیت تحلیل", "Check analysis status") }]
      : [{ kind: "retry", label: l(locale, "تلاش دوباره", "Try again") }];
    if (input.flow === "food_photo") {
      actions.push({
        kind: "manual_entry",
        label: l(locale, "ثبت دستی وعده", "Log meal manually"),
        secondary: true,
      });
    }
    return {
      actions,
      category: "uncertain_pending",
      code: code ?? "REQUEST_TIMEOUT",
      detail: canPoll
        ? l(
          locale,
          "مطمئن نیستم درخواست روی سرور ثبت شده یا نه؛ وضعیت همون تحلیل رو بررسی کن تا درخواست تکراری نفرستیم.",
          "The request outcome is uncertain; check the existing analysis instead of creating a duplicate.",
        )
        : l(
          locale,
          "پاسخ سرور به دستم نرسید؛ برای جلوگیری از ارسال تکراری، خودکار نفرستادم. هر وقت آماده‌ای دوباره بزن.",
          "Did not receive a response in time; did not auto-resubmit. You can retry when ready.",
        ),
      message: l(locale, "هنوز نتیجهٔ تحلیل رو نگرفتم ⏳", "Still waiting for the analysis result ⏳"),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Blurry / dark (Body Analysis genuine detection only)
  if (code !== null && BLURRY_OR_DARK_LOCAL_CODES.has(code)) {
    const message = locale === "en"
      ? (code === "image_too_blurry"
        ? "The photo is blurry 📸 Keep the camera steady and retake it in better lighting."
        : "There isn’t enough light for analysis 📸 Try a clearer photo in brighter lighting.")
      : "جزئیات عکس خوب پیدا نیست 📸 با نور بهتر یه عکس واضح‌تر بفرست.";
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "blurry_or_dark",
      code,
      message,
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Body not in frame / wrong pose (Body Analysis genuine detection only)
  if (code !== null && (FRAME_OR_POSE_LOCAL_CODES.has(code) || MULTIPLE_PEOPLE_CODES.has(code) || WRONG_VIEW_CODES.has(code))) {
    let message: string;
    let detail: string | undefined;
    if (MULTIPLE_PEOPLE_CODES.has(code)) {
      message = l(
        locale,
        "توی این عکس بیشتر از یک نفر دیده می‌شه 📷 لطفاً فقط خودت توی کادر باشی.",
        "More than one person was detected 📷 Keep only yourself in frame.",
      );
    } else if (WRONG_VIEW_CODES.has(code)) {
      message = l(
        locale,
        "زاویهٔ این عکس با نمای انتخاب‌شده هماهنگ نیست 🔄 لطفاً از همون زاویه دوباره عکس بگیر.",
        "This image does not match the required view 🔄 Retake from the requested angle.",
      );
    } else {
      message = l(
        locale,
        "بدنت کامل توی کادر نیست 📷 یه قدم عقب‌تر برو و دوباره عکس بگیر.",
        "Part of the body is outside the frame 📷 Step back slightly and retake.",
      );
      if (code === "shoulders_not_visible") {
        detail = l(locale, "شانه‌ها باید کامل توی عکس دیده بشن.", "The shoulders are not fully visible.");
      } else if (code === "legs_or_feet_not_visible") {
        detail = l(
          locale,
          "مطمئن شو پاها، مچ پا و کف پا کامل داخل کادر باشن.",
          "The legs, ankles, and feet must remain fully inside the frame.",
        );
      } else if (code === "arms_not_visible") {
        detail = l(locale, "بازوها باید کامل توی کادر باشن.", "The arms are not fully visible.");
      } else if (code === "torso_not_visible") {
        detail = l(locale, "کمر و باسن باید واضح داخل کادر باشن.", "The waist or hips are not fully visible.");
      }
    }
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "body_not_in_frame",
      code,
      ...(detail ? { detail } : {}),
      message,
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // File too large
  if (code !== null && (FILE_TOO_LARGE_CODES.has(code) || apiError?.status === 413)) {
    const maxBytes = extractMaxBytes(apiError, input);
    const mb = maxBytes === null ? null : formatMegabytes(maxBytes, locale);
    const message = mb === null
      ? l(locale, "حجم عکس از حد مجاز بیشتره 📦 یه عکس کم‌حجم‌تر انتخاب کن.", "This photo exceeds the size limit 📦 Choose a smaller file.")
      : l(
        locale,
        `حجم عکس از حد مجاز (${mb} مگابایت) بیشتره 📦 یه عکس کم‌حجم‌تر انتخاب کن.`,
        `This photo exceeds the ${mb} MB limit 📦 Choose a smaller file.`,
      );
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "file_too_large",
      code,
      message,
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Unsupported format
  if (code !== null && UNSUPPORTED_FORMAT_CODES.has(code)) {
    const formats = formatFormats(extractAllowedFormats(apiError, input), locale);
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "unsupported_format",
      code,
      message: l(
        locale,
        `فرمت این عکس پشتیبانی نمی‌شه 🖼️ لطفاً از ${formats} استفاده کن.`,
        `This image format is not supported 🖼️ Use ${formats}.`,
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Corrupted / invalid image or dimensions/geometry issue
  if (code !== null && CORRUPTED_OR_INVALID_CODES.has(code)) {
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "invalid_photo",
      code,
      message: l(
        locale,
        "فایل این عکس خراب یا قابل خوندن نیست 🖼️ یه عکس سالم دیگه انتخاب کن.",
        "This photo file is corrupted or unreadable 🖼️ Choose another image.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  if (code !== null && DIMENSIONS_INVALID_CODES.has(code)) {
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "invalid_photo",
      code,
      message: l(
        locale,
        "ابعاد یا کیفیت این عکس با اندازهٔ مجاز هماهنگ نیست 🖼️ یه عکس دیگه با ابعاد مناسب بفرست.",
        "This photo’s dimensions don’t meet the size requirements 🖼️ Choose another image.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  if (code === "invalid_geometry") {
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "عکس دیگه‌ای انتخاب کن", "Choose another photo") }],
      category: "invalid_photo",
      code,
      message: l(
        locale,
        "عکس باید عمودی باشه و کل بدن رو نشون بده 📷 یه عکس عمودی جدید بگیر.",
        "The photo must be portrait and show the full body 📷 Retake in portrait.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Consent required
  if (code !== null && CONSENT_CODES.has(code)) {
    return {
      actions: [{ kind: "confirm_consent", label: l(locale, "تأیید رضایت پردازش", "Confirm consent") }],
      category: "consent_required",
      code,
      message: l(
        locale,
        "برای تحلیل، اول تیک موافقت پردازش عکس رو فعال کن ✅",
        "Check processing consent before analyzing the photo ✅",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Auth required (401)
  if (apiError?.status === 401 || (code !== null && AUTH_CODES.has(code))) {
    return {
      actions: [{ kind: "login", label: l(locale, "ورود به حساب", "Sign in") }],
      category: "auth_required",
      code: code ?? "UNAUTHORIZED",
      message: l(
        locale,
        "نشستت منقضی شده 🔑 دوباره وارد حساب شو تا عکس رو بررسی کنیم.",
        "Your session expired 🔑 Sign in again to continue.",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Entitlement missing (403 ENTITLEMENT_REQUIRED only)
  if (code === "ENTITLEMENT_REQUIRED") {
    const eligible = Array.isArray(apiError?.meta.eligible_packages)
      ? apiError.meta.eligible_packages.filter((item): item is string => typeof item === "string")
      : undefined;
    const entitlement = typeof apiError?.meta.entitlement === "string"
      ? apiError.meta.entitlement
      : undefined;
    const actions: PhotoAnalysisFeedbackAction[] = [
      {
        eligiblePackages: eligible,
        entitlement,
        kind: "view_packages",
        label: l(locale, "مشاهده بسته‌ها", "View packages"),
      },
    ];
    if (input.flow === "food_photo") {
      actions.push({
        kind: "manual_entry",
        label: l(locale, "ثبت دستی وعده", "Log meal manually"),
        secondary: true,
      });
    }
    return {
      actions,
      category: "entitlement_required",
      code,
      message: l(
        locale,
        "تحلیل هوشمند عکس توی بستهٔ فعلیت فعال نیست ✨ می‌تونی اشتراکت رو ارتقا بدی.",
        "Smart photo analysis isn’t active in your current package ✨ View upgrade options.",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Quota or rate limit exceeded (429)
  if (
    code === "ENTITLEMENT_QUOTA_EXCEEDED"
    || code === "RATE_LIMIT_EXCEEDED"
    || code === "rate_limited"
    || apiError?.status === 429
  ) {
    const isQuota = code === "ENTITLEMENT_QUOTA_EXCEEDED";
    const detail = formatQuotaDetail(apiError, locale);
    const actions: PhotoAnalysisFeedbackAction[] = isQuota
      ? [{ kind: "view_packages", label: l(locale, "مشاهده بسته‌ها", "View packages") }]
      : [{ kind: "retry", label: l(locale, "تلاش دوباره", "Try again") }];
    if (input.flow === "food_photo") {
      actions.push({
        kind: "manual_entry",
        label: l(locale, "ثبت دستی وعده", "Log meal manually"),
        secondary: true,
      });
    }
    return {
      actions,
      category: "quota_exceeded",
      code: code ?? "RATE_LIMIT_EXCEEDED",
      detail,
      message: isQuota
        ? l(
          locale,
          "سهمیهٔ تحلیل عکس تو این بازه تموم شده ⏳",
          "Your photo analysis quota for this period is used up ⏳",
        )
        : l(
          locale,
          "درخواست‌های زیادی پشت‌سرهم فرستادی ⏳ یه کم دیگه امتحان کن.",
          "Too many requests in a short time ⏳ Try again shortly.",
        ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Body analysis retry limit reached
  if (code === "BODY_ANALYSIS_RETRY_LIMIT_REACHED") {
    return {
      actions: [{ kind: "choose_another_photo", label: l(locale, "گرفتن عکس جدید", "Take new photos") }],
      category: "retry_limit_reached",
      code,
      message: l(
        locale,
        "سقف تلاش دوباره برای همین عکس‌ها پر شده 🔄 لطفاً عکس‌های جدید ثبت کن.",
        "The retry limit for these photos was reached 🔄 Capture fresh photos.",
      ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Body analysis missing measurements or confirmation
  if (code === "missing_body_analysis_inputs" || code === "BODY_ANALYSIS_NOT_READY") {
    return {
      actions: [{ kind: "update_profile", label: l(locale, "بررسی اندازه‌ها", "Check measurements") }],
      category: "inputs_incomplete",
      code,
      message: l(
        locale,
        "اطلاعات یا عکس‌های لازم برای تحلیل بدن هنوز کامل نیست 📏",
        "Required body photos or measurements aren’t complete yet 📏",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  if (code === "measurement_confirmation_required" || code === "MEASUREMENT_CONFIRMATION_REQUIRED") {
    return {
      actions: [{ kind: "retry", label: l(locale, "تأیید و ارسال دوباره", "Confirm and retry") }],
      category: "inputs_incomplete",
      code,
      message: l(
        locale,
        "قبل از شروع تحلیل، تأیید کن اندازه‌های فعلیت برای همین اسکن هستن 📏",
        "Confirm your current measurements represent this scan before analyzing 📏",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Privacy / safety / model refusal
  if (code === "refusal") {
    return {
      actions: buildRetryOrManualActions(input, locale, true),
      category: "safety_or_refusal",
      code,
      message: input.flow === "food_photo"
        ? l(
          locale,
          "امکان بررسی این تصویر وجود نداشت 🛡️ یه عکس واضح فقط از غذا بفرست.",
          "This image couldn’t be analyzed 🛡️ Send a clear photo showing only the meal.",
        )
        : l(
          locale,
          "امکان بررسی این تصویر وجود نداشت 🛡️ با پوشش و نور مناسب، عکس دیگه‌ای بفرست.",
          "This image couldn’t be analyzed 🛡️ Try another photo with clear framing and lighting.",
        ),
      preservePhoto: false,
      shouldReplacePhoto: true,
      trackingId,
      variant: "warning",
    };
  }

  // Local browser/device ML runtime unavailable (Web pose detection / segmentation)
  if (code !== null && LOCAL_RUNTIME_UNAVAILABLE_CODES.has(code)) {
    return {
      actions: [
        { kind: "choose_another_photo", label: l(locale, "انتخاب عکس دیگه", "Choose another photo") },
        { kind: "retry", label: l(locale, "تلاش دوباره", "Try again"), secondary: true },
      ],
      category: "server_unavailable",
      code,
      message: locale === "en" && code === "pose_detection_unavailable"
        ? "Body-position checking is temporarily unavailable on this device. No photo was uploaded; try again on a supported browser."
        : l(
          locale,
          "ابزار بررسی خودکار تصویر روی این دستگاه آماده نشد 🛠️ با مرورگر به‌روز یا دوباره امتحان کن.",
          "On-device image checking isn’t ready right now 🛠️ Try again on a supported browser.",
        ),
      preservePhoto: false,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Known trusted origin failure (keep catalog message for cross-origin security guidance)
  if (code === "TRUSTED_ORIGIN_REQUIRED" && resolved) {
    return {
      actions: [{ kind: "retry", label: l(locale, "تلاش دوباره", "Try again") }],
      category: "server_unavailable",
      code,
      message: resolved.message,
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "warning",
    };
  }

  // Known agent international / connection failure (preserve existing RNTL expectations)
  if (code === "connection_failure" && input.serverProvider?.startsWith("agent_service:")) {
    return {
      actions: buildRetryOrManualActions(input, locale, false),
      category: "server_unavailable",
      code,
      detail: l(
        locale,
        "فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.",
        "We can’t reach the analysis service right now 🛠️ Try again shortly.",
      ),
      message: l(
        locale,
        "ارتباط با سرویس هوشمند برقرار نشد. کمی بعد دوباره تلاش کنید.",
        "Could not reach the smart service. Try again shortly.",
      ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "danger",
    };
  }

  // Known agent international network outage (preserve existing test string!)
  if (code === "agent_network_unavailable") {
    return {
      actions: buildRetryOrManualActions(input, locale, false),
      category: "server_unavailable",
      code,
      detail: l(
        locale,
        "فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.",
        "We couldn’t reach the analysis service 🛠️ Try again shortly.",
      ),
      message: l(locale, "اینترنت بین‌الملل در دسترس نیست", "International internet is unavailable"),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "danger",
    };
  }

  // Server / provider / storage unavailable (never blame user internet)
  if (
    (code !== null && SERVER_UNAVAILABLE_CODES.has(code))
    || (apiError !== null && apiError.status >= 500)
  ) {
    return {
      actions: buildRetryOrManualActions(input, locale, false),
      category: "server_unavailable",
      code: code ?? "SERVICE_UNAVAILABLE",
      message: code === "BODY_ANALYSIS_PROVIDER_UNAVAILABLE" && locale === "en"
        ? "Body analysis is temporarily unavailable 🛠️ Try again shortly."
        : l(
          locale,
          "فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.",
          "We can’t reach the analysis service right now 🛠️ Try again shortly.",
        ),
      preservePhoto: true,
      shouldReplacePhoto: false,
      trackingId,
      variant: "danger",
    };
  }

  // Fallback for unknown causes & unclassifiable AI output failures (invalid_output / malformed_response)
  return {
    actions: buildRetryOrManualActions(input, locale, true),
    category: "unknown",
    code: code ?? "UNKNOWN_ERROR",
    detail: input.flow === "food_photo"
      ? l(
        locale,
        "می‌تونی دوباره امتحان کنی، عکس واضح‌تر بفرستی یا وعده رو دستی ثبت کنی.",
        "You can retry, choose a clearer photo, or log the meal manually.",
      )
      : code === "invalid_output" && locale === "en"
        ? "The selected AI model returned an invalid analysis response. Choose another image or retry."
        : l(
          locale,
          "می‌تونی دوباره امتحان کنی یا یه عکس دیگه بفرستی.",
          "You can retry or choose another photo.",
        ),
    message: l(
      locale,
      "این بار نتونستم عکس رو تحلیل کنم 🥲 دوباره امتحان کن.",
      "I couldn’t analyze the photo this time 🥲 Please try again.",
    ),
    preservePhoto: input.preservePhotoAvailable ?? true,
    shouldReplacePhoto: false,
    trackingId,
    variant: "danger",
  };
}
