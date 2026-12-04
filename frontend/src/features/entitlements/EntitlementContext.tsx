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

import type {
  EntitlementCode,
  EntitlementSnapshot,
  QuotaStatus,
} from "@fitician/core/entitlements";
import { nextAccessGrantExpiry } from "@fitician/core/entitlements";

import { useAuth } from "../auth/AuthContext";
import * as api from "./api";

export type EntitlementContextValue = {
  snapshot: EntitlementSnapshot | null;
  loading: boolean;
  error: unknown | null;
  retry: () => void;
  refresh: () => Promise<void>;
  hasEntitlement: (entitlement: EntitlementCode) => boolean;
  quotaFor: (entitlement: EntitlementCode) => QuotaStatus | null;
};

const EntitlementContext = createContext<EntitlementContextValue | null>(null);

const unavailableEntitlements: EntitlementContextValue = {
  snapshot: null,
  loading: false,
  error: null,
  retry: () => undefined,
  refresh: async () => undefined,
  hasEntitlement: () => false,
  quotaFor: () => null,
};

type InFlightRequest = {
  userId: string;
  promise: Promise<EntitlementSnapshot>;
};

export function EntitlementProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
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
    const completed = new Promise<void>((resolve) => {
      refreshResolvers.current.push(resolve);
    });
    setRetryAttempt((attempt) => attempt + 1);
    return completed;
  }, [userId]);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    let active = true;

    if (userId === null) {
      loadedUserId.current = null;
      inFlightRequest.current = null;
      setSnapshot(null);
      setError(null);
      setLoading(false);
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
      : api.getEntitlementSnapshot();
    if (existingRequest?.userId !== userId) {
      inFlightRequest.current = { userId, promise };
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
        }
        const resolvers = refreshResolvers.current.splice(0);
        resolvers.forEach((resolve) => resolve());
      });

    return () => {
      active = false;
    };
  }, [retryAttempt, userId]);

  const memberSnapshot = loadedUserId.current === userId ? snapshot : null;
  const expiresAt = nextAccessGrantExpiry(memberSnapshot);
  const currentSnapshot = expiresAt !== null && Date.now() >= expiresAt ? null : memberSnapshot;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = window.setTimeout(() => { void refresh(); }, Math.max(0, Math.min(2_147_483_647, expiresAt - Date.now())));
    return () => window.clearTimeout(timer);
  }, [expiresAt, memberSnapshot, refresh]);

  useEffect(() => {
    if (userId === null) return;
    const refreshVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", refreshVisible);
    };
  }, [refresh, userId]);

  const value = useMemo<EntitlementContextValue>(
    () => ({
      snapshot: currentSnapshot,
      loading,
      error,
      retry: () => { void refresh(); },
      refresh,
      hasEntitlement: (entitlement) => currentSnapshot?.entitlements.granted.includes(entitlement) ?? false,
      quotaFor: (entitlement) => currentSnapshot?.entitlements.quotas.find(
        (quota) => quota.entitlement === entitlement,
      ) ?? null,
    }),
    [currentSnapshot, error, loading, refresh],
  );

  return <EntitlementContext.Provider value={value}>{children}</EntitlementContext.Provider>;
}

export function useEntitlements(): EntitlementContextValue {
  const context = useContext(EntitlementContext);
  return context ?? unavailableEntitlements;
}
