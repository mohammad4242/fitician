import type { BillingOffer } from "./billing.js";
import type { AccessPackageCode } from "./entitlements.js";

export const billingCategories = ["training", "nutrition", "complete"] as const;
export type BillingCategory = (typeof billingCategories)[number];

export const billingPackageOrder = [
  "training",
  "training_coach",
  "nutrition",
  "nutrition_physician",
  "complete",
  "complete_care",
] as const satisfies readonly AccessPackageCode[];
export type BillingPackageCode = (typeof billingPackageOrder)[number];

export const packagesForBillingCategory = {
  training: ["training", "training_coach"],
  nutrition: ["nutrition", "nutrition_physician"],
  complete: ["complete", "complete_care"],
} as const satisfies Record<BillingCategory, readonly BillingPackageCode[]>;

export const featuredBillingPackages = ["complete", "complete_care"] as const;
export const premiumBillingPackage: BillingPackageCode = "complete_care";

const categoryByPackage = new Map<BillingPackageCode, BillingCategory>(
  billingCategories.flatMap((category) => packagesForBillingCategory[category]
    .map((packageCode) => [packageCode, category] as const)),
);

export function isBillingPackageCode(code: AccessPackageCode): code is BillingPackageCode {
  return billingPackageOrder.includes(code as BillingPackageCode);
}

export function categoryForPackage(code: AccessPackageCode): BillingCategory | null {
  return isBillingPackageCode(code) ? categoryByPackage.get(code) ?? null : null;
}

export function defaultBillingCategory(code: AccessPackageCode | null | undefined): BillingCategory {
  return code ? categoryForPackage(code) ?? "training" : "training";
}

export function groupBillingOffers(
  offers: readonly BillingOffer[],
): ReadonlyMap<BillingPackageCode, readonly BillingOffer[]> {
  const groups = new Map<BillingPackageCode, BillingOffer[]>();
  for (const offer of offers) {
    if (!isBillingPackageCode(offer.package_code)) continue;
    const group = groups.get(offer.package_code) ?? [];
    group.push(offer);
    groups.set(offer.package_code, group);
  }
  return new Map(billingPackageOrder.flatMap((packageCode) => {
    const group = groups.get(packageCode);
    return group
      ? [[packageCode, [...group].sort((a, b) => a.duration_weeks - b.duration_weeks)] as const]
      : [];
  }));
}

export type BodyAnalysisQuotaEstimate = {
  readonly estimatedTotal: number;
  readonly limit: number;
  readonly windowDays: number;
};

export function getBodyAnalysisQuotaEstimate(offer: BillingOffer): BodyAnalysisQuotaEstimate | null {
  const policy = offer.quota_policies.find((item) => item.entitlement === "body_analysis.run");
  if (!policy || policy.limit <= 0 || policy.window_days <= 0) return null;
  return {
    estimatedTotal: Math.floor((offer.duration_weeks * 7) / policy.window_days) * policy.limit,
    limit: policy.limit,
    windowDays: policy.window_days,
  };
}

export type PlanProduct = "training" | "nutrition";
export type PlanUpgradeReason = "day" | "pdf" | "generation" | "shopping";

export type PlanUpgradeIntent = {
  product: PlanProduct;
  reason: PlanUpgradeReason;
  planId: string | null;
  day?: number;
  week?: number;
  operationId: string;
};

export const planUpgradeMessages = {
  fa: {
    day: "برای دیدن این روز و بقیه روزهای برنامه‌ات، یه بسته انتخاب کن.",
    generation: "برنامه‌ات آماده‌ست. برای دسترسی به همه روزها، بسته مناسب خودت رو انتخاب کن.",
    pdf: "برای دانلود PDF کامل برنامه‌ات، یه بسته انتخاب کن.",
    shopping: "با فعال‌کردن اشتراک، لیست خرید کامل هفته و مقدار دقیق مواد غذایی رو ببین.",
  },
  en: {
    day: "Choose a subscription to see this day and the rest of your plan.",
    generation: "Your plan is ready. Choose a subscription to see all your plan days.",
    pdf: "Choose a subscription to download the full PDF of your plan.",
    shopping: "Choose a subscription to see your full weekly shopping list and ingredient quantities.",
  },
} as const;

export function planUpgradeParams(product: PlanProduct, planId: string | null, reason: PlanUpgradeReason) {
  return { required: `${product}.plan.generate`, reason, ...(planId ? { planId } : {}) };
}

export function planProductForEntitlement(required: string | null | undefined): PlanProduct | null {
  if (required === "training.plan.generate" || required === "training.cycle.manage") return "training";
  if (required === "nutrition.plan.generate" || required === "nutrition.plan.manage") return "nutrition";
  return null;
}

export function planUpgradeReason(reason: string | null | undefined): PlanUpgradeReason | null {
  return reason === "day" || reason === "pdf" || reason === "generation" || reason === "shopping" ? reason : null;
}
