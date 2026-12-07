import { describe, expect, it } from "vitest";

import { resolvePhotoAnalysisFeedback } from "./photo-analysis-feedback.js";
import { ApiError, TransportError, parseApiErrorPayload } from "./transport.js";

describe("resolvePhotoAnalysisFeedback", () => {
  it("handles confirmed offline before send without blaming server or discarding photo", () => {
    const bodyOffline = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      isOffline: true,
      hasSentRequest: false,
    });
    expect(bodyOffline).toMatchObject({
      category: "offline",
      variant: "offline",
      preservePhoto: true,
      message: "انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.",
    });
    expect(bodyOffline.actions[0]).toMatchObject({ kind: "retry", label: "تلاش دوباره" });

    const foodOffline = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: { name: "OfflineUploadError", code: "OFFLINE_UPLOAD_NOT_QUEUEABLE", message: "offline" },
    });
    expect(foodOffline).toMatchObject({
      category: "offline",
      variant: "offline",
      preservePhoto: true,
      message: "انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.",
    });
    expect(foodOffline.actions.map((action) => action.kind)).toContain("manual_entry");
  });

  it("handles server/service unavailability without blaming user internet", () => {
    const foodFeedback = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: parseApiErrorPayload(
        503,
        { detail: { code: "FOOD_PHOTO_PROVIDER_UNAVAILABLE" } },
        { requestId: "req-food-503" },
      ),
    });
    expect(foodFeedback).toMatchObject({
      category: "server_unavailable",
      variant: "danger",
      preservePhoto: true,
      trackingId: "req-food-503",
      message: "فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.",
    });

    const bodyFeedback = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      error: parseApiErrorPayload(503, { detail: { code: "BODY_ANALYSIS_PROVIDER_UNAVAILABLE" } }),
    });
    expect(bodyFeedback).toMatchObject({
      category: "server_unavailable",
      variant: "danger",
      preservePhoto: true,
      message: "فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.",
    });
  });

  it("handles uncertain post-send outcomes without auto-resubmitting and offers status check when pollable", () => {
    const withStatusCheck = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      hasSentRequest: true,
      canPollStatus: true,
      error: new TransportError("timeout", "req-timeout-1"),
    });
    expect(withStatusCheck).toMatchObject({
      category: "uncertain_pending",
      variant: "warning",
      preservePhoto: true,
      trackingId: "req-timeout-1",
      message: "هنوز نتیجهٔ تحلیل رو نگرفتم ⏳",
    });
    expect(withStatusCheck.actions[0]).toMatchObject({
      kind: "check_status",
      label: "بررسی وضعیت تحلیل",
    });

    const withoutStatusCheck = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      hasSentRequest: true,
      canPollStatus: false,
      error: new TransportError("network"),
    });
    expect(withoutStatusCheck).toMatchObject({
      category: "uncertain_pending",
      message: "هنوز نتیجهٔ تحلیل رو نگرفتم ⏳",
      preservePhoto: true,
    });
    expect(withoutStatusCheck.actions[0]).toMatchObject({ kind: "retry" });
  });

  it("distinguishes blurry/dark and body-out-of-frame only on real signals", () => {
    const blurry = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      localCode: "image_too_blurry",
    });
    expect(blurry).toMatchObject({
      category: "blurry_or_dark",
      shouldReplacePhoto: true,
      message: "جزئیات عکس خوب پیدا نیست 📸 با نور بهتر یه عکس واضح‌تر بفرست.",
    });

    const outOfFrame = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      photoValidation: {
        accepted: false,
        issues: [{ view: "front", reasons: ["full_body_not_visible"] }],
      },
    });
    expect(outOfFrame).toMatchObject({
      category: "body_not_in_frame",
      shouldReplacePhoto: true,
      message: "بدنت کامل توی کادر نیست 📷 یه قدم عقب‌تر برو و دوباره عکس بگیر.",
    });
    expect(outOfFrame.actions[0]).toMatchObject({ kind: "choose_another_photo", view: "front" });
  });

  it("separates size limit, unsupported format, and corrupted image clearly", () => {
    const tooLarge = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: parseApiErrorPayload(422, {
        detail: { code: "FOOD_PHOTO_TOO_LARGE", meta: { max_bytes: 8 * 1024 * 1024 } },
      }),
    });
    expect(tooLarge).toMatchObject({
      category: "file_too_large",
      shouldReplacePhoto: true,
    });
    expect(tooLarge.message).toContain("۸ مگابایت");

    const unsupported = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      platform: "web",
      error: parseApiErrorPayload(422, {
        detail: { code: "unsupported_format", meta: { allowed_formats: ["JPEG", "PNG", "WebP"] } },
      }),
    });
    expect(unsupported).toMatchObject({
      category: "unsupported_format",
      shouldReplacePhoto: true,
    });
    expect(unsupported.message).toContain("JPEG، PNG، WebP");

    const corrupted = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: parseApiErrorPayload(422, { detail: { code: "INVALID_FOOD_PHOTO" } }),
    });
    expect(corrupted).toMatchObject({
      category: "invalid_photo",
      shouldReplacePhoto: true,
    });
  });

  it("handles permission denied, quota/entitlement/auth, retry limit, refusal, and unknown fallback safely", () => {
    const permission = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      platform: "mobile",
      canOpenSettings: true,
      error: new Error("Camera permission denied"),
    });
    expect(permission.category).toBe("permission_denied");
    expect(permission.actions.map((action) => action.kind)).toContain("open_settings");

    const quota = resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      error: new ApiError(429, "quota", null, "ENTITLEMENT_QUOTA_EXCEEDED", {
        meta: { retry_after_seconds: 120 },
      }),
    });
    expect(quota.category).toBe("quota_exceeded");
    expect(quota.detail).toContain("۲ دقیقه");

    const entitlement = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: new ApiError(403, "locked", null, "ENTITLEMENT_REQUIRED", {
        meta: { entitlement: "nutrition.food_photo.analyze", eligible_packages: ["nutrition"] },
      }),
    });
    expect(entitlement.category).toBe("entitlement_required");
    expect(entitlement.actions[0]).toMatchObject({ kind: "view_packages" });

    const refusal = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      serverStatus: "failed",
      serverErrorCode: "refusal",
    });
    expect(refusal.category).toBe("safety_or_refusal");

    const unknown = resolvePhotoAnalysisFeedback({
      flow: "food_photo",
      error: new Error("TypeError: reading private C:/secret/path/meal.jpg failed at line 42"),
    });
    expect(unknown).toMatchObject({
      category: "unknown",
      message: "این بار نتونستم عکس رو تحلیل کنم 🥲 دوباره امتحان کن.",
    });
    expect(unknown.message).not.toContain("secret");
    expect(unknown.detail ?? "").not.toContain("line 42");
  });
});
