import { ApiError, type BinaryDownload, type BinaryDownloadRequest, type TransportRequest } from "@fitician/core";
import type { components } from "@fitician/core";

import type { AuthenticatedNutritionRequest } from "./nutritionApi";
import {
  toPublicShoppingList,
  type ShoppingList,
  type ShoppingListResponse,
} from "./nutritionShoppingList";

export type WeeklyPlan = components["schemas"]["WeeklyPlanResponse"];
export type WeeklyPlanDay = components["schemas"]["WeeklyPlanDayResponse"];
export type WeeklyPlanMeal = components["schemas"]["WeeklyPlanMealResponse"];
export type WeeklyPlanFood = components["schemas"]["WeeklyPlanFoodResponse"];
export type WeeklyPlanNutrient = components["schemas"]["WeeklyPlanNutrientResponse"];
export type WeeklyPlanGeneration = components["schemas"]["WeeklyPlanGenerationResponse"];
export type WeeklyPlanHistoryItem = components["schemas"]["WeeklyPlanHistoryItemResponse"];
export type PartialRegenerationInput = components["schemas"]["PartialRegenerationInput"];
export type PlanBundleSelectionInput = components["schemas"]["PlanBundleSelectInput"];
export type PlanBundleSelectResponse = components["schemas"]["PlanBundleSelectResponse"];
export type NutritionPlanStartInput = components["schemas"]["NutritionPlanStartRequest"];
export type { ShoppingList } from "./nutritionShoppingList";

export type AuthenticatedNutritionDownload = (
  request: BinaryDownloadRequest,
) => Promise<BinaryDownload>;

export interface NutritionPlanApi {
  downloadPdf(planId: string): Promise<BinaryDownload>;
  generate(newVersion?: boolean, operationId?: string): Promise<WeeklyPlanGeneration>;
  get(planId: string): Promise<WeeklyPlan>;
  getActive(): Promise<WeeklyPlan | null>;
  getHistory(): Promise<WeeklyPlanHistoryItem[]>;
  getLatest(): Promise<WeeklyPlan | null>;
  getLatestBundle(): Promise<WeeklyPlanGeneration | null>;
  getShoppingList(planId: string): Promise<ShoppingList>;
  partialRegenerate(planId: string, dayIndexes: readonly number[]): Promise<WeeklyPlan>;
  selectBundle(bundleId: string, input: PlanBundleSelectionInput): Promise<PlanBundleSelectResponse>;
  startPlan(planId: string, input: NutritionPlanStartInput): Promise<WeeklyPlan>;
}

const nutritionPlansPath = "/api/v1/nutrition/plans";
const nutritionBundlesPath = "/api/v1/nutrition/plan-bundles";

function jsonBody(value: object): TransportRequest["body"] {
  return value as TransportRequest["body"];
}

async function optional<TResponse>(
  request: AuthenticatedNutritionRequest,
  path: string,
): Promise<TResponse | null> {
  try {
    return await request<TResponse>({ method: "GET", path });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function createNutritionPlanApi(
  request: AuthenticatedNutritionRequest,
  download: AuthenticatedNutritionDownload,
): NutritionPlanApi {
  return {
    downloadPdf(planId) {
      return download({
        method: "GET",
        path: `${nutritionPlansPath}/${encodeURIComponent(planId)}/pdf`,
        responseType: "binary",
      });
    },

    generate(newVersion = false, operationId) {
      return request<WeeklyPlanGeneration>({
        method: "POST",
        path: nutritionPlansPath,
        query: newVersion ? { new_version: true } : undefined,
        headers: operationId ? { "Idempotency-Key": operationId } : undefined,
      });
    },

    get(planId) {
      return request<WeeklyPlan>({
        method: "GET",
        path: `${nutritionPlansPath}/${encodeURIComponent(planId)}`,
      });
    },

    getActive() {
      return optional<WeeklyPlan>(request, `${nutritionPlansPath}/active`);
    },

    getHistory() {
      return request<WeeklyPlanHistoryItem[]>({
        method: "GET",
        path: `${nutritionPlansPath}/history`,
      });
    },

    getLatest() {
      return optional<WeeklyPlan>(request, `${nutritionPlansPath}/latest`);
    },

    getLatestBundle() {
      return optional<WeeklyPlanGeneration>(request, `${nutritionBundlesPath}/latest`);
    },

    partialRegenerate(planId, dayIndexes) {
      const input: PartialRegenerationInput = {
        day_indexes: [...dayIndexes],
        expected_plan_revision_id: planId,
      };
      return request<WeeklyPlan>({
        body: jsonBody(input),
        method: "POST",
        path: `${nutritionPlansPath}/${encodeURIComponent(planId)}/edits/partial-regenerate`,
      });
    },

    async getShoppingList(planId) {
      const response = await request<ShoppingListResponse>({
        method: "GET",
        path: `${nutritionPlansPath}/${encodeURIComponent(planId)}/shopping-list`,
      });
      return toPublicShoppingList(response);
    },

    selectBundle(bundleId, input) {
      return request<PlanBundleSelectResponse>({
        body: jsonBody(input),
        method: "POST",
        path: `${nutritionBundlesPath}/${encodeURIComponent(bundleId)}/select`,
      });
    },

    startPlan(planId, input) {
      return request<WeeklyPlan>({
        body: jsonBody(input),
        method: "POST",
        path: `${nutritionPlansPath}/${encodeURIComponent(planId)}/start`,
      });
    },
  };
}
