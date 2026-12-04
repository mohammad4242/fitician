import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import {
  createInitialOnboardingState,
  transitionOnboardingState,
  type OnboardingEvent,
  type OnboardingState,
} from "@fitician/core/onboarding";
import { ApiError } from "@fitician/core";
import type { ProfileFormValues } from "@fitician/core/profile";
import { validateStep } from "@fitician/core/profile-validation";

import { onboardingRoute, PUBLIC_ONBOARDING_SOURCE } from "../auth/authRoute";
import { Notice, StateSkeleton } from "../ui/components";
import { useAndroidBackHandler } from "../ui/navigation/BackBehaviorProvider";
import { Screen } from "../ui/layout";
import { mobileRequestErrorMessage } from "../ui/requestState";
import { fiticianTokens } from "../ui/tokens";
import {
  emptyProfileFormValues,
  profileFormValuesForSharedProfile,
  profileFormValuesForTrainingProfile,
  profileInputForOnboarding,
  sharedProfileInputForFormValues,
} from "./onboardingForms";
import { OnboardingHeader } from "./OnboardingHeader";
import { OnboardingModeHero } from "./OnboardingModeHero";
import { hasSavedOnboardingAnswers } from "./onboardingController";
import { SecurePublicOnboardingDraftStore } from "./publicOnboardingDraftStore";
import { GuidedSharedProfileQuestions } from "./public/GuidedSharedProfileQuestions";
import { GuidedTrainingQuestions } from "./public/GuidedTrainingQuestions";
import { PublicAccountStep } from "./public/PublicAccountStep";
import {
  PublicNutritionOnboardingFlow,
  type PublicNutritionAnswers,
} from "./public/PublicNutritionOnboardingFlow";

const copy = {
  header: "تا حسابت رو بسازی، جواب‌هات فقط روی همین دستگاه می‌مونن.",
  mode: {
    eyebrow: "شروع با مربی فیتیشن",
    title: "سلام، خوش اومدی!",
    subtitle: "قراره با هم یه برنامه مخصوص خودت بسازیم.",
  },
} as const;

export function PublicOnboardingScreen() {
  const router = useRouter();
  const { width } = useSafeAreaFrame();
  const compactLayout = width <= 650;
  const store = useMemo(() => new SecurePublicOnboardingDraftStore(), []);
  const questionBackRef = useRef<(() => void) | null>(null);
  const [hasQuestionBack, setHasQuestionBack] = useState(false);
  const [state, setState] = useState<OnboardingState | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sharedValues, setSharedValues] = useState(emptyProfileFormValues);
  const [trainingValues, setTrainingValues] = useState(emptyProfileFormValues);

  useEffect(() => {
    let active = true;
    void store.load()
      .then((result) => {
        if (!active) return;
        if (
          result.status === "valid"
          && result.state.step !== "complete"
          && hasSavedOnboardingAnswers(result.state)
        ) {
          setState(result.state);
          return;
        }
        if (result.status === "valid") {
          void store.clear().catch(() => undefined);
        }
        setState(createInitialOnboardingState());
      })
      .catch(() => {
        if (!active) return;
        setError("ذخیره مسیر شخصی‌سازی در دسترس نیست. دوباره تلاش کن.");
        setState(createInitialOnboardingState());
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [store]);

  useEffect(() => {
    if (state?.step === "shared_profile") {
      setSharedValues(state.shared === null ? emptyProfileFormValues() : profileFormValuesForSharedProfile(state.shared));
    }
    if (state?.step === "training_profile") {
      setTrainingValues(state.training === null
        ? state.shared === null ? emptyProfileFormValues() : profileFormValuesForSharedProfile(state.shared)
        : profileFormValuesForTrainingProfile(state.training));
    }
  }, [state]);

  const registerQuestionBack = useCallback((handler: () => void) => {
    questionBackRef.current = handler;
    setHasQuestionBack(true);
    return () => {
      if (questionBackRef.current === handler) {
        questionBackRef.current = null;
        setHasQuestionBack(false);
      }
    };
  }, []);

  const run = useCallback((event: OnboardingEvent) => {
    if (state === null || busy) return;
    setBusy(true);
    setError(null);
    void (async () => {
      const next = transitionOnboardingState(state, event);
      if (hasSavedOnboardingAnswers(next)) await store.save(next);
      else await store.clear();
      setState(next);
    })()
      .catch((transitionError: unknown) => setError(publicOnboardingErrorMessage(transitionError)))
      .finally(() => setBusy(false));
  }, [busy, state, store]);

  const goBack = useCallback((): boolean => {
    if (state === null || state.step === "product_mode") return false;
    if (busy) return true;
    setBusy(true);
    setError(null);
    void (async () => {
      const previous = transitionOnboardingState(state, { type: "back" });
      if (hasSavedOnboardingAnswers(previous)) await store.save(previous);
      else await store.clear();
      setState(previous);
    })()
      .catch((backError: unknown) => setError(publicOnboardingErrorMessage(backError)))
      .finally(() => setBusy(false));
    return true;
  }, [busy, state, store]);

  const handleAndroidBack = useCallback((): boolean => {
    if (questionBackRef.current !== null) {
      questionBackRef.current();
      return true;
    }
    return goBack();
  }, [goBack]);

  useAndroidBackHandler("wizard", handleAndroidBack, state !== null && !loading);

  const saveShared = useCallback((values: ProfileFormValues) => {
    const errors = {
      ...validateStep(values, 1, new Date()),
      ...validateStep(values, 2, new Date()),
    };
    if (Object.keys(errors).length > 0) {
      setError("پاسخ‌های شخصی و بدنی را بررسی کن.");
      return;
    }
    run({ profile: sharedProfileInputForFormValues(values), type: "save_shared_profile" });
  }, [run]);

  const saveTraining = useCallback((values: ProfileFormValues) => {
    try {
      run({ profile: profileInputForOnboarding(values, new Date()), type: "save_training_profile" });
    } catch {
      setError("پاسخ‌های تمرینی را کامل کن و دوباره تلاش کن.");
    }
  }, [run]);

  const saveNutrition = useCallback((answers: PublicNutritionAnswers) => {
    if (state === null || state.mode === null || (state.mode !== "nutrition" && state.mode !== "both") || busy) return;
    setBusy(true);
    setError(null);
    void (async () => {
      let next = transitionOnboardingState(state, { safety: answers.safety, type: "save_nutrition_safety" });
      if (state.mode === "both") {
        if (answers.training === undefined) throw new Error("Public onboarding draft is incomplete");
        next = transitionOnboardingState(next, { profile: answers.training, type: "save_training_profile" });
      } else {
        if (answers.structuredExercise === undefined) throw new Error("Public onboarding draft is incomplete");
        next = transitionOnboardingState(next, { exercise: answers.structuredExercise, type: "save_exercise_context" });
      }
      next = transitionOnboardingState(next, { basics: answers.nutritionBasics, type: "save_nutrition_basics" });
      await store.save(next);
      setState(next);
    })()
      .catch((nutritionError: unknown) => setError(publicOnboardingErrorMessage(nutritionError)))
      .finally(() => setBusy(false));
  }, [busy, state, store]);

  const editAnswers = useCallback(() => {
    if (state === null || busy || state.step === "shared_profile") return;
    setBusy(true);
    setError(null);
    void (async () => {
      let next = state;
      while (next.step !== "shared_profile") {
        next = transitionOnboardingState(next, { type: "back" });
      }
      await store.save(next);
      setState(next);
    })()
      .catch((editError: unknown) => setError(publicOnboardingErrorMessage(editError)))
      .finally(() => setBusy(false));
  }, [busy, state, store]);

  if (loading || state === null) {
    return (
      <Screen contentWidth="reading" contentContainerStyle={styles.loadingScreen}>
        <StateSkeleton style={styles.loadingSkeleton} variant="hero" />
        <ActivityIndicator accessibilityLabel="داریم مسیرت رو آماده می‌کنیم..." color={fiticianTokens.colors.aqua} />
        <Text style={styles.loadingText}>داریم مسیرت رو آماده می‌کنیم...</Text>
      </Screen>
    );
  }

  const accountMode = state.step === "review" || state.step === "nutrition_preferences" ? state.mode : null;
  if (accountMode !== null) {
    return (
      <Screen contentWidth="full" contentContainerStyle={styles.accountScreen} keyboardFocusAware keyboardDismissMode="none">
        <OnboardingHeader brandLabel="فیتیشن" brandTestID="public-onboarding-brand-mark" />
        {error ? <Notice message={error} variant="danger" /> : null}
        <PublicAccountStep
          mode={accountMode}
          onAuthenticated={() => router.replace(onboardingRoute(PUBLIC_ONBOARDING_SOURCE))}
          onEdit={editAnswers}
        />
      </Screen>
    );
  }

  return (
    <Screen contentWidth="reading" contentContainerStyle={styles.screen}>
      <OnboardingHeader
        actions={compactLayout ? undefined : <Text style={styles.headerNote}>{copy.header}</Text>}
        brandLabel="فیتیشن"
        brandTestID="public-onboarding-brand-mark"
        onBack={hasQuestionBack ? handleAndroidBack : undefined}
        onBrandPress={() => router.replace("/")}
      />
      {error ? <Notice message={error} variant="danger" /> : null}
      {state.step === "product_mode" ? (
        <View style={styles.modeSelection} testID="public-mode-selection">
          <Text style={styles.eyebrow}>{copy.mode.eyebrow}</Text>
          <Text accessibilityRole="header" style={styles.modeTitle}>{copy.mode.title}</Text>
          <Text style={styles.modeSubtitle}>{copy.mode.subtitle}</Text>
          <OnboardingModeHero busy={busy} onSelect={(mode) => run({ mode, type: "select_product_mode" })} />
        </View>
      ) : null}
      {state.step === "shared_profile" ? (
        <GuidedSharedProfileQuestions
          onBack={goBack}
          onChange={(field, value) => setSharedValues((current) => ({ ...current, [field]: value }))}
          onComplete={saveShared}
          onRegisterBack={registerQuestionBack}
          values={sharedValues}
        />
      ) : null}
      {state.step === "training_profile" && state.mode === "training" ? (
        <GuidedTrainingQuestions
          onBack={goBack}
          onChange={(field, value) => setTrainingValues((current) => ({
            ...current,
            [field]: value,
            ...(field === "training_location" && value === "gym" ? { home_training_setup: "" } : {}),
          }))}
          onComplete={saveTraining}
          onRegisterBack={registerQuestionBack}
          values={trainingValues}
        />
      ) : null}
      {state.step === "nutrition_safety" && (state.mode === "nutrition" || state.mode === "both") ? (
        <PublicNutritionOnboardingFlow
          mode={state.mode}
          onBack={goBack}
          onComplete={saveNutrition}
          onRegisterBack={registerQuestionBack}
          state={state}
        />
      ) : null}
      {(state.step === "review" || state.step === "nutrition_preferences") && state.mode !== null ? (
        <PublicAccountStep
          mode={state.mode}
          onAuthenticated={() => router.replace(onboardingRoute(PUBLIC_ONBOARDING_SOURCE))}
          onEdit={editAnswers}
        />
      ) : null}
      {state.step === "complete" ? <Notice message="این مسیر رو قبلاً کامل کردی." variant="success" /> : null}
    </Screen>
  );
}

function publicOnboardingErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return mobileRequestErrorMessage(error, "ذخیره پاسخ‌ها انجام نشد.", {
      audience: "member",
      context: "profile",
    });
  }
  if (error instanceof Error && error.message.includes("incomplete")) {
    return "پاسخ‌ها را کامل کن و دوباره تلاش کن.";
  }
  return mobileRequestErrorMessage(error, "ذخیره پاسخ‌ها انجام نشد. دوباره تلاش کن.", {
    audience: "member",
    context: "profile",
  });
}

const styles = StyleSheet.create({
  eyebrow: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "center",
    writingDirection: "rtl",
  },
  headerNote: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 20,
    maxWidth: "100%",
    textAlign: "auto",
    writingDirection: "rtl",
  },
  loadingScreen: {
    alignItems: "center",
    gap: fiticianTokens.spacing[4],
    justifyContent: "center",
  },
  loadingSkeleton: {
    alignSelf: "stretch",
  },
  loadingText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    textAlign: "center",
    writingDirection: "rtl",
  },
  modeSelection: {
    alignSelf: "center",
    gap: fiticianTokens.spacing[4],
    maxWidth: 432,
    paddingBottom: fiticianTokens.spacing[4],
    paddingTop: fiticianTokens.spacing[2],
    width: "100%",
  },
  modeSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 20,
    textAlign: "center",
    writingDirection: "rtl",
  },
  modeTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: 34,
    lineHeight: 45,
    textAlign: "center",
    writingDirection: "rtl",
  },
  screen: {
    gap: fiticianTokens.spacing[3],
    paddingBottom: fiticianTokens.spacing[7],
  },
  accountScreen: {
    backgroundColor: fiticianTokens.colors.canvas,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
});
