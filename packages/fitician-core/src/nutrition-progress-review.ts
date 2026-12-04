import type { components } from "./generated/api.js";
import type { TransportRequest } from "./transport.js";
export type NutritionProgressReview = components["schemas"]["NutritionProgressReviewResponse"];
export type NutritionProgressConfirmation = components["schemas"]["NutritionProgressConfirmationResponse"];
export type NutritionProgressRequest = <T>(input: TransportRequest) => Promise<T>;
const statuses = ["insufficient_data", "continue", "improve_adherence", "adjustment_available", "specialist_review", "cooldown", "new_plan_required"];
export function createNutritionProgressApi(request: NutritionProgressRequest) {
  return {
    async review(): Promise<NutritionProgressReview> {
      const result = await request<NutritionProgressReview>({ path: "/api/v1/nutrition/progress-review", method: "GET" });
      if (!result || !statuses.includes(result.status) || !Array.isArray(result.reason_codes) || typeof result.can_confirm !== "boolean" || typeof result.start !== "string" || typeof result.end !== "string" || !Number.isFinite(Date.parse(result.start)) || !Number.isFinite(Date.parse(result.end))) throw new Error("Invalid progress review response");
      return result;
    },
    async confirm(review: NutritionProgressReview): Promise<NutritionProgressConfirmation> {
      if (!review.can_confirm || !review.plan_id || !review.signature) throw new Error("No available proposal");
      const result = await request<NutritionProgressConfirmation>({ path: "/api/v1/nutrition/progress-review/confirm", method: "POST", body: { expected_plan_id: review.plan_id, signature: review.signature, confirmed: true } });
      if (!result?.estimate_id || result.targets_updated !== true) throw new Error("Invalid confirmation response");
      return result;
    },
  };
}
export function nutritionProgressCopy(status: NutritionProgressReview["status"], english: boolean): string {
  const copy = {
    insufficient_data: ["برای تصمیم‌گیری داده کافی نداریم. حداقل ۱۴ روز کامل ثبت تغذیه و ۴ روز اندازه‌گیری وزن در دو نیمهٔ بازه، با فاصلهٔ حداقل ۱۴ روز لازم است؛ آخرین وزن باید مربوط به هفتهٔ اخیر باشد.", "Not enough data: record at least 14 complete nutrition days and weigh on four distinct days across both halves, spanning at least 14 days, with a measurement in the last week."],
    continue: ["فعلاً با همین برنامه ادامه بده. روند ثبت‌شده نشون نمی‌ده که هدفت به تغییر خودکار نیاز داشته باشه.", "Keep following your plan for now. Your recorded trend doesn’t call for an automatic target change."],
    improve_adherence: ["اول با هم ببینیم چقدر طبق برنامه پیش رفتی و ثبت‌هات چقدر کاملن. فعلاً پیشنهادی برای تغییر هدف نداریم.", "Start by checking how closely you followed the plan and whether your logs are complete. There’s no suggested target adjustment yet."],
    adjustment_available: ["بر اساس روند وزنت و ثبت‌های غذا، یه تغییر کوچیک برای هدفت پیشنهاد می‌کنیم. تغییر فقط با تأیید تو اعمال می‌شه.", "Your weight trend and nutrition records support a small target adjustment. Nothing changes until you confirm."],
    specialist_review: ["این تغییر به بررسی متخصص نیاز داره. از بخش نظارت پزشک یا گفت‌وگوی برنامه پیگیری کن.", "This change needs specialist review. Use doctor supervision or the program conversation."],
    new_plan_required: ["هدف تغذیه‌ات تغییر کرده. برنامه‌ای با هدف جدید بگیر و شروعش رو تأیید کن.", "Targets have changed; request a plan with current targets and confirm its start."],
    cooldown: ["برای بررسی دوباره، باید دست‌کم هفت روز از آخرین تغییر هدفت گذشته باشه.", "Allow at least seven days after the last target change before reviewing again."],
  };
  return copy[status][english ? 1 : 0]!;
}
