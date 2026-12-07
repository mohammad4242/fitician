import {
  formatMonthlyTomanFromIrr,
  hasGeneratedPlan,
  hasPlanId,
  isGenerationTimeoutError,
  resolveSharedNutritionGenerationFeedback,
  safeTrackingId,
  type NutritionGenerationAction,
  type NutritionGenerationActionKind,
  type NutritionGenerationFeedback,
  type NutritionGenerationFeedbackKind,
  type NutritionProfileTargetSection,
} from "@fitician/core/nutrition";

import type { ConnectivityStatus } from "../platform/connectivity";
import type { SafetyDecision } from "./nutritionApi";
import type { WeeklyPlanGeneration } from "./nutritionPlanApi";

export type {
  NutritionGenerationAction,
  NutritionGenerationActionKind,
  NutritionGenerationFeedback,
  NutritionGenerationFeedbackKind,
  NutritionProfileTargetSection,
};

export {
  formatMonthlyTomanFromIrr,
  hasGeneratedPlan,
  hasPlanId,
  isGenerationTimeoutError,
  safeTrackingId,
};

export type NutritionGenerationFeedbackInput = {
  readonly connectivityStatus: ConnectivityStatus;
  readonly entitlementRequiredPrecheck?: boolean;
  readonly entitlementStateReady: boolean;
  readonly error?: unknown;
  readonly hasFullAccess: boolean;
  readonly result?: WeeklyPlanGeneration | null;
  readonly safety: SafetyDecision | null;
};

export function resolveNutritionGenerationFeedback(
  input: NutritionGenerationFeedbackInput,
): NutritionGenerationFeedback | null {
  return resolveSharedNutritionGenerationFeedback({
    entitlementRequiredPrecheck: input.entitlementRequiredPrecheck,
    entitlementStateReady: input.entitlementStateReady,
    error: input.error,
    hasFullAccess: input.hasFullAccess,
    isOffline: input.connectivityStatus === "offline",
    locale: "fa",
    result: input.result,
    safety: input.safety,
  });
}
