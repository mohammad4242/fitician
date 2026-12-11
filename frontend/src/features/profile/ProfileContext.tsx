/* oxlint-disable react/only-export-components -- provider and hook form one public boundary */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { resolvedIanaTimeZone } from "@fitician/core/local-date";
import { useAuth } from "../auth/AuthContext";
import { HYDRATED_ACCOUNT_EVENT, HYDRATED_ACCOUNT_KEY } from "../publicOnboarding/onboardingDraft";
import * as api from "./api";
import type {
  ProductMode,
  Profile,
  ProfileCompletionState,
  ProfileInput,
  ProfilePatch,
  ProfileStatusResponse,
} from "./types";

export type ProfileStatus = "idle" | "loading" | "missing" | "mode_selected" | "ready" | "error";

type ProfileContextValue = {
  profile: Profile | null;
  status: ProfileStatus;
  profileError: unknown;
  productMode: ProductMode | null;
  completionState?: ProfileCompletionState | null;
  retryProfile: () => void;
  createProfile: (input: ProfileInput) => Promise<Profile>;
  selectProductMode: (mode: ProductMode) => Promise<ProfileStatusResponse>;
  updateProfile: (patch: ProfilePatch) => Promise<Profile>;
};

const ProfileContext = createContext<ProfileContextValue | null>(null);

export function ProfileProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [status, setStatus] = useState<ProfileStatus>("idle");
  const [productMode, setProductMode] = useState<ProductMode | null>(null);
  const [completionState, setCompletionState] = useState<ProfileCompletionState | null>(null);
  const [profileError, setProfileError] = useState<unknown>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [timezoneSyncLifecycle, setTimezoneSyncLifecycle] = useState(0);
  const requestGeneration = useRef(0);
  const timezoneSyncSuccessKey = useRef<string | null>(null);
  const timezoneSyncAttemptKey = useRef<string | null>(null);
  const timezone = resolvedIanaTimeZone();

  useEffect(() => {
    if (userId === null) {
      timezoneSyncSuccessKey.current = null;
      timezoneSyncAttemptKey.current = null;
      return;
    }
    const syncKey = `${userId}:${timezone}`;
    const attemptKey = `${syncKey}:${timezoneSyncLifecycle}`;
    if (
      timezoneSyncSuccessKey.current === syncKey
      || timezoneSyncAttemptKey.current === attemptKey
    ) {
      return;
    }
    timezoneSyncAttemptKey.current = attemptKey;
    void Promise.resolve()
      .then(() => api.updateTimezone(timezone))
      .then(() => {
        timezoneSyncSuccessKey.current = syncKey;
      })
      .catch(() => undefined);
  }, [timezone, timezoneSyncLifecycle, userId]);

  useEffect(() => {
    const refreshAfterHydration = () => setRetryAttempt((attempt) => attempt + 1);
    window.addEventListener(HYDRATED_ACCOUNT_EVENT, refreshAfterHydration);
    return () => window.removeEventListener(HYDRATED_ACCOUNT_EVENT, refreshAfterHydration);
  }, []);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    if (userId === null) {
      sessionStorage.removeItem(HYDRATED_ACCOUNT_KEY);
      setProfile(null);
      setProductMode(null);
      setCompletionState(null);
      setProfileError(null);
      setStatus("idle");
      return;
    }

    let active = true;
    setProfileError(null);
    setStatus("loading");
    api.getProfileStatus()
      .then(async (profileStatus) => {
        if (active && generation === requestGeneration.current) {
          setProductMode(profileStatus.product_mode);
          setCompletionState(profileStatus.completion_state);
        }
        const readyStates = new Set([
          "training_ready",
          "both_ready",
          "nutrition_draft_ready",
          "nutrition_ready",
        ]);
        const shouldLoadTrainingProfile = profileStatus.product_mode === "training"
          ? profileStatus.completion_state === "training_ready"
          : profileStatus.product_mode === "both"
            && !["shared_profile_incomplete", "training_onboarding_incomplete"].includes(
              profileStatus.completion_state,
            );
        const currentProfile = shouldLoadTrainingProfile
          ? await api.getProfile()
          : null;
        if (active && generation === requestGeneration.current) {
          if (profileStatus.completion_state !== "product_mode_not_selected") {
            sessionStorage.removeItem(HYDRATED_ACCOUNT_KEY);
          }
          setProfile(currentProfile);
          setProfileError(null);
          setStatus(profileStatus.completion_state === "product_mode_not_selected"
            ? "missing"
            : readyStates.has(profileStatus.completion_state) ? "ready" : "mode_selected");
          setTimezoneSyncLifecycle((lifecycle) => lifecycle + 1);
        }
      })
      .catch((error: unknown) => {
        if (active && generation === requestGeneration.current) {
          setProfile(null);
          setCompletionState(null);
          setProfileError(error);
          setStatus("error");
        }
      });

    return () => {
      active = false;
    };
  }, [retryAttempt, userId]);

  const value = useMemo<ProfileContextValue>(
    () => ({
      profile,
      status,
      profileError,
      productMode,
      completionState,
      retryProfile: () => {
        requestGeneration.current += 1;
        setRetryAttempt((attempt) => attempt + 1);
      },
      createProfile: async (input) => {
        const generation = ++requestGeneration.current;
        try {
          const createdProfile = await api.createProfile(input);
          if (generation === requestGeneration.current) {
            setProfile(createdProfile);
            setCompletionState(productMode === "training" ? "training_ready" : "nutrition_onboarding_incomplete");
            setStatus(productMode === "training" ? "ready" : "mode_selected");
            setTimezoneSyncLifecycle((lifecycle) => lifecycle + 1);
          }
          return createdProfile;
        } catch (error) {
          if (generation === requestGeneration.current) {
            setProfile(null);
            setCompletionState("product_mode_not_selected");
            setStatus("missing");
          }
          throw error;
        }
      },
      selectProductMode: async (mode) => {
        const selected = await api.selectProductMode(mode);
        requestGeneration.current += 1;
        setProfileError(null);
        setProductMode(selected.product_mode);
        setCompletionState(selected.completion_state);
        setProfile(null);
        setStatus("mode_selected");
        return selected;
      },
      updateProfile: async (patch) => {
        const generation = ++requestGeneration.current;
        try {
          const updatedProfile = await api.updateProfile(patch);
          if (generation === requestGeneration.current) {
            setProfile(updatedProfile);
            setProfileError(null);
            setStatus("ready");
          }
          return updatedProfile;
        } catch (error) {
          if (generation === requestGeneration.current && status === "loading") {
            setRetryAttempt(attempt => attempt + 1);
          }
          throw error;
        }
      },
    }),
    [completionState, productMode, profile, profileError, status],
  );

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  const context = useContext(ProfileContext);
  if (context === null) {
    throw new Error("useProfile must be used within ProfileProvider");
  }
  return context;
}

export function useOptionalProfile(): ProfileContextValue | null {
  return useContext(ProfileContext);
}
