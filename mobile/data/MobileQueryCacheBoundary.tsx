import { memberWorkoutPlan, type WorkoutPlan } from "@fitician/core/workouts";
import { clearLegacyWorkoutPlanPdfs, ExpoWorkoutPlanPdfStore } from "../workouts/workoutPdfStore";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { memberNutritionPlan } from "@fitician/core/nutrition";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import type { WeeklyPlan } from "../nutrition/nutritionPlanApi";
import { clearLegacyNutritionPlanPdfs, ExpoNutritionPlanPdfStore } from "../nutrition/nutritionPlanPdfStore";
import { openUserEncryptedDatabase } from "./encryptedUserDatabase";
import { programTimelineKeys, workoutKeys } from "./queryKeys";
import { UserQueryCachePersistence } from "./queryPersistence";

const nutritionPlanCacheKeys = new Set(["plans", "plan-bundle", "shopping-list", "meal-feedback"]);
const workoutPlanFilter = { queryKey: ["workouts", "plan"] };
const planQueryFilter = { queryKey: ["nutrition", "plan"] };

export interface MobileQueryCacheBoundaryProps {
  readonly children: ReactNode;
}

export function MobileQueryCacheBoundary({ children }: MobileQueryCacheBoundaryProps) {
  const auth = useMobileAuth();
  const entitlements = useMobileEntitlements();
  const queryClient = useQueryClient();
  const persistence = useMemo(
    () => new UserQueryCachePersistence({ openDatabase: openUserEncryptedDatabase }),
    [],
  );
  const [readyUserId, setReadyUserId] = useState<string | null>(null);
  const userId = auth.status === "signed_in" ? auth.user?.id ?? null : null;
  const needsHydration = auth.status === "signed_in" && userId !== null;
  const fullNutritionAccess = auth.user?.is_admin === true || entitlements.hasEntitlement("nutrition.plan.generate");
  const fullWorkoutAccess = auth.user?.is_admin === true || entitlements.hasEntitlement("training.plan.generate");
  const previousWorkoutAccess = useRef<boolean | null>(null);
  const previousAccount = useRef<string | null>(null);
  const previousAccess = useRef<boolean | null>(null);

  useEffect(() => {
    try { clearLegacyWorkoutPlanPdfs(); } catch { /* Older files have no member path and cannot be opened. */ }
    try { clearLegacyNutritionPlanPdfs(); } catch { /* Older files have no member path and cannot be opened. */ }
  }, []);

  useEffect(() => {
    const lastAccount = previousAccount.current;
    if (lastAccount !== null && lastAccount !== userId) {
      void new ExpoNutritionPlanPdfStore(lastAccount).clear().catch(() => undefined);
      void new ExpoWorkoutPlanPdfStore(lastAccount).clear().catch(() => undefined);
    }
    previousAccount.current = userId;
  }, [userId]);

  useEffect(() => {
    if (userId === null || readyUserId !== userId) {
      previousAccess.current = null;
      return;
    }
    const hadAccess = previousAccess.current;
    previousAccess.current = fullNutritionAccess;
    if (!fullNutritionAccess && (hadAccess === true || entitlements.snapshot !== null)) {
      void new ExpoNutritionPlanPdfStore(userId).clear().catch(() => undefined);
    }
    if (hadAccess === null || hadAccess === fullNutritionAccess) return;
    if (!fullNutritionAccess) {
      void queryClient.cancelQueries(planQueryFilter, { revert: false });
      for (const [key, plan] of queryClient.getQueriesData<WeeklyPlan | null>(planQueryFilter)) {
        if (plan) queryClient.setQueryData(key, memberNutritionPlan(plan, false));
      }
    }
    void queryClient.invalidateQueries(planQueryFilter);
    void queryClient.resetQueries({
      predicate: ({ queryKey }) => queryKey[0] === "nutrition"
        && typeof queryKey[1] === "string" && nutritionPlanCacheKeys.has(queryKey[1]),
    });
    void queryClient.invalidateQueries({ queryKey: programTimelineKeys.all });
  }, [entitlements.snapshot, fullNutritionAccess, queryClient, readyUserId, userId]);

  useEffect(() => {
    if (userId === null || readyUserId !== userId) {
      previousWorkoutAccess.current = null;
      return;
    }
    const hadAccess = previousWorkoutAccess.current;
    previousWorkoutAccess.current = fullWorkoutAccess;
    if (!fullWorkoutAccess && (hadAccess === true || entitlements.snapshot !== null)) {
      void new ExpoWorkoutPlanPdfStore(userId).clear().catch(() => undefined);
    }
    if (hadAccess === null || hadAccess === fullWorkoutAccess) return;
    if (!fullWorkoutAccess) {
      void queryClient.cancelQueries({ queryKey: workoutKeys.all }, { revert: false });
      for (const [key, plan] of queryClient.getQueriesData<WorkoutPlan | null>(workoutPlanFilter)) {
        if (plan) queryClient.setQueryData(key, memberWorkoutPlan(plan, false));
      }
      void queryClient.resetQueries({ queryKey: workoutKeys.currentReview() });
      void queryClient.resetQueries({ queryKey: workoutKeys.currentCycle() });
      void queryClient.resetQueries({ queryKey: programTimelineKeys.all });
    }
    void queryClient.invalidateQueries({ queryKey: workoutKeys.all });
    void queryClient.invalidateQueries({ queryKey: programTimelineKeys.all });
  }, [entitlements.snapshot, fullWorkoutAccess, queryClient, readyUserId, userId]);

  useEffect(() => {
    let active = true;
    setReadyUserId(null);
    void persistence.setUser(userId, queryClient).then(
      () => {
        if (active) setReadyUserId(userId);
      },
      () => {
        if (active) setReadyUserId(userId);
      },
    );
    return () => {
      active = false;
    };
  }, [persistence, queryClient, userId]);

  useEffect(() => () => {
    void persistence.dispose(queryClient);
  }, [persistence, queryClient]);

  if (needsHydration && readyUserId !== userId) return null;
  return children;
}
