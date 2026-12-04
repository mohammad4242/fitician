/* oxlint-disable react/only-export-components -- provider and its hook form one public boundary */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { onlineManager } from "@tanstack/react-query";

import type {
  EntitlementCode,
  EntitlementSnapshot,
  QuotaStatus,
} from "@fitician/core/entitlements";
import { nextAccessGrantExpiry } from "@fitician/core/entitlements";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { createBillingApi } from "../billing/billingApi";
import { createEntitlementApi } from "./entitlementApi";

export interface EntitlementContextValue {
  readonly paymentStatus?: "pending" | "verified" | "failed" | "expired" | null;
  readonly snapshot: EntitlementSnapshot | null;
  readonly loading: boolean;
  readonly error: unknown | null;
  readonly retry: () => void;
  readonly refresh: () => void;
  readonly refreshAndWait?: () => Promise<void>;
  readonly hasEntitlement: (entitlement: EntitlementCode) => boolean;
  readonly quotaFor: (entitlement: EntitlementCode) => QuotaStatus | null;
}

const EntitlementContext = createContext<EntitlementContextValue | null>(null);

type InFlightRequest = {
  readonly userId: string;
  readonly promise: Promise<EntitlementSnapshot>;
};

export function EntitlementProvider({ children }: { readonly children: ReactNode }) {
  const auth = useMobileAuth();
  const userId = auth.status === "signed_in" ? auth.user?.id ?? null : null;
  const api = useMemo(() => createEntitlementApi(auth.request), [auth.request]);
  const [payment, setPayment] = useState<{
    userId: string;
    status: EntitlementContextValue["paymentStatus"];
  } | null>(null);
  const [snapshot, setSnapshot] = useState<EntitlementSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const requestGeneration = useRef(0);
  const loadedUserId = useRef<string | null>(null);
  const inFlightRequest = useRef<InFlightRequest | null>(null);
  const refreshResolvers = useRef<Array<() => void>>([]);

  const refresh = useCallback(() => {
    if (userId === null) return Promise.resolve();
    const completion = new Promise<void>((resolve) => {
      refreshResolvers.current.push(resolve);
    });
    setRetryAttempt((attempt) => attempt + 1);
    return completion;
  }, [userId]);


  useEffect(() => {
    const generation = ++requestGeneration.current;
    let active = true;

    if (userId === null) {
      loadedUserId.current = null;
      inFlightRequest.current = null;
      setPayment(null);
      setSnapshot(null);
      setError(null);
      setLoading(false);
      refreshResolvers.current.splice(0).forEach((resolve) => resolve());
      return () => {
        active = false;
      };
    }

    if (loadedUserId.current === userId && retryAttempt === 0) {
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    setError(null);
    const existingRequest = inFlightRequest.current;
    const promise = existingRequest?.userId === userId
      ? existingRequest.promise
      : api.getSnapshot();
    if (existingRequest?.userId !== userId) {
      inFlightRequest.current = { promise, userId };
    }

    void promise
      .then((nextSnapshot) => {
        if (active && generation === requestGeneration.current) {
          loadedUserId.current = userId;
          setSnapshot(nextSnapshot);
          setError(null);
        }
      })
      .catch((nextError: unknown) => {
        if (active && generation === requestGeneration.current) {
          loadedUserId.current = null;
          setSnapshot(null);
          setError(nextError);
        }
      })
      .finally(() => {
        if (inFlightRequest.current?.promise === promise) {
          inFlightRequest.current = null;
        }
        if (active && generation === requestGeneration.current) {
          setLoading(false);
          refreshResolvers.current.splice(0).forEach((resolve) => resolve());
        }
      });

    return () => {
      active = false;
    };
  }, [api, retryAttempt, userId]);

  const retry = useCallback(() => { void refresh(); }, [refresh]);
  const memberSnapshot = loadedUserId.current === userId ? snapshot : null;
  const expiresAt = nextAccessGrantExpiry(memberSnapshot);
  const currentSnapshot = expiresAt !== null && Date.now() >= expiresAt ? null : memberSnapshot;
  const paymentStatus = payment?.userId === userId ? payment.status : null;

  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(retry, Math.max(0, Math.min(2_147_483_647, expiresAt - Date.now())));
    return () => clearTimeout(timer);
  }, [expiresAt, memberSnapshot, retry]);

  useEffect(() => {
    if (userId === null) return;
    const memberId = userId;
    const billing = createBillingApi(auth.request);
    let active = true;
    let running = false;
    let lastRecovery: number | null = null;

    function updatePayment(status: EntitlementContextValue["paymentStatus"]) {
      if (active) setPayment({ userId: memberId, status });
    }

    async function recover() {
      if (running || (lastRecovery !== null && Date.now() - lastRecovery < 30_000)) return;
      running = true;
      lastRecovery = Date.now();
      try {
        const checkouts = await billing.getPendingCheckouts();
        if (!active) return;
        updatePayment(checkouts.length > 0 ? "pending" : null);
        for (const checkout of checkouts.slice(0, 3)) {
          if (checkout.provider_reference === null) continue;
          const result = await billing.verifyPayment(checkout.provider, {
            transaction_id: checkout.transaction_id,
          });
          if (!active) return;
          if (result.verified) {
            updatePayment("verified");
            retry();
          } else if (result.order_status === "expired") {
            updatePayment("expired");
          } else if (["failed", "cancelled"].includes(result.order_status)) {
            updatePayment("failed");
          }
        }
      } catch {
        // Server reconciliation keeps pending orders recoverable while offline.
      } finally {
        running = false;
      }
    }

    void recover();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        retry();
        void recover();
      }
    });
    const unsubscribe = onlineManager.subscribe((online) => { if (online) retry(); });
    return () => {
      active = false;
      subscription.remove();
      unsubscribe();
    };
  }, [auth.request, retry, userId]);

  const value = useMemo<EntitlementContextValue>(
    () => ({
      snapshot: currentSnapshot,
      paymentStatus,
      loading,
      error,
      retry,
      refresh: retry,
      refreshAndWait: refresh,
      hasEntitlement: (entitlement) => currentSnapshot?.entitlements.granted.includes(entitlement) ?? false,
      quotaFor: (entitlement) => currentSnapshot?.entitlements.quotas.find(
        (quota) => quota.entitlement === entitlement,
      ) ?? null,
    }),
    [currentSnapshot, error, loading, paymentStatus, refresh, retry],
  );

  return <EntitlementContext.Provider value={value}>{children}</EntitlementContext.Provider>;
}

export function useMobileEntitlements(): EntitlementContextValue {
  const context = useContext(EntitlementContext);
  if (context === null) {
    throw new Error("useMobileEntitlements must be used within EntitlementProvider");
  }
  return context;
}
