import { planProductForEntitlement, type PlanUpgradeIntent } from "@fitician/core";

export function planReturnUrl(params: URLSearchParams): string | null {
  const product = planProductForEntitlement(params.get("required"));
  const planId = params.get("planId");
  if (product === null || planId === null || planId.length === 0) return null;
  const path = product === "training" ? "/workout-plan" : "/nutrition-estimate";
  return `${path}?${new URLSearchParams({ planId })}`;
}

export function rememberPlanReturn(orderId: string, search: string): void {
  if (planReturnUrl(new URLSearchParams(search)) !== null) {
    sessionStorage.setItem(`fitician.plan-return.${orderId}`, search);
  }
}

export function takePlanReturn(orderId: string): string | null {
  const key = `fitician.plan-return.${orderId}`;
  const search = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return search === null ? null : planReturnUrl(new URLSearchParams(search));
}

export type PlanReturn = {
  intent: PlanUpgradeIntent;
  userId: string;
  scrollY: number;
  search: string;
  offerCode: string;
  verified?: boolean;
};

export function rememberPickerReturn(orderId: string, context: PlanReturn): void {
  sessionStorage.setItem(`fitician.picker-return.${orderId}`, JSON.stringify(context));
}

export function takePickerReturn(orderId: string, userId: string | null, verified: boolean) {
  const key = `fitician.picker-return.${orderId}`;
  const raw = sessionStorage.getItem(key);
  if (!raw || !userId) return null;
  try {
    const context = JSON.parse(raw) as PlanReturn;
    if (context.userId !== userId || !["training", "nutrition"].includes(context.intent?.product)) return null;
    const search = new URLSearchParams(context.search);
    if (context.intent.planId) search.set("planId", context.intent.planId);
    sessionStorage.removeItem(key);
    const path = context.intent.product === "training" ? "/workout-plan" : "/nutrition-estimate";
    return { path: `${path}?${search}`, context: { ...context, verified } };
  } catch {
    return null;
  }
}

function completedOperationKey(context: PlanReturn) {
  return `fitician.plan-operation.${context.userId}.${context.intent.operationId}`;
}

export function pendingPlanOperation(context: PlanReturn | null): string | undefined {
  if (!context?.verified || context.intent.reason !== "generation") return undefined;
  return sessionStorage.getItem(completedOperationKey(context)) === null
    ? context.intent.operationId : undefined;
}

export function completePlanOperation(context: PlanReturn | null, operationId: string | undefined): void {
  if (context && operationId && context.intent.operationId === operationId) {
    sessionStorage.setItem(completedOperationKey(context), "done");
  }
}
