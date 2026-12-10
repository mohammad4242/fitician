import {
  memberWorkoutPlan,
  resolveSharedWorkoutGenerationFeedback,
  workoutWeek,
  type WorkoutGenerationAction,
  type WorkoutGenerationResultShape,
} from "@fitician/core/workouts";
import { PlanPickerProvider, usePlanPicker, usePlanPickerScroll, type PickerScroll } from "../billing/PlanPicker";
import { ConversationPanel } from "../communication/ConversationPanel";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, resolveAppError, workoutExecutionGuidance, cardioGuidance, formatTehranDateTime, localIsoDate, resolvedIanaTimeZone } from "@fitician/core";
import type { TimelineWorkout } from "@fitician/core/program-timeline";
import type { WorkoutGenerationMethod } from "@fitician/core/profile";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useEffect, useMemo, useRef, useState } from "react";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { profileKeys, programTimelineKeys, workoutKeys } from "../data/queryKeys";
import { createProfileApi } from "../profile/profileApi";
import { createProgramTimelineApi } from "../programTimeline/programTimelineApi";
import { connectivityMonitor, type ConnectivityStatus } from "../platform/connectivity";
import {
  AppIcon,
  Button,
  Card,
  EmptyState,
  Notice,
  Skeleton,
  SegmentedControl,
} from "../ui/components";
import {
  GenerationProgressCard,
  type GenerationProgressCardStatus,
} from "../ui/components/GenerationProgressCard";
import { Screen } from "../ui/layout";
import { formatPersianNumber } from "../ui/locale";
import { getMobileViewState, mobileRequestErrorMessage, type MobileViewState } from "../ui/requestState";
import { fiticianTokens } from "../ui/tokens";
import { languageForDirection, type MobileLanguage } from "../ui/rtl";
import {
  createWorkoutPlanApi,
  type WorkoutDay,
  type WorkoutPlan,
  type WorkoutPlanExercise,
  type WorkoutPlanGeneration,
  type WorkoutPlanVersionSummary,
} from "./workoutApi";
import { createWorkoutCycleApi, type WorkoutCycleStartInput } from "./workoutCycleApi";
import { ApprovedCoachChangesRow, MemberWorkoutReviewCard } from "./MemberWorkoutReviewCard";
import { CoachVideoReviewSection } from "./CoachVideoReviewSection";
import {
  createWorkoutReviewApi,
  type MemberWorkoutReview,
} from "./workoutReviewApi";
import {
  findPendingWorkoutPlanId,
  getUserVisibleWorkoutWarnings,
  getWorkoutPlanSummaryStatus,
  isWorkoutPlanExecutable,
  workoutPlanAverageDuration,
} from "./workoutModel";
import { WorkoutGenerationNotice } from "./WorkoutGenerationNotice";
import { workoutTimelinePresentation } from "./workoutCycleModel";
import { WorkoutTimelineCard, type WorkoutTimelineCardProps } from "./WorkoutTimelineCard";
import {
  ExpoWorkoutPlanPdfStore,
  type StoredWorkoutPlanPdf,
} from "./workoutPdfStore";
import {
  CompletionFeedbackDetails,
  CompletionFeedbackToolCell,
  useCompletionFeedbackController,
  WorkoutCyclePanel,
  WorkoutExerciseReplacementFlow,
} from "./WorkoutCyclePanel";
import { ExerciseMedia } from "../exercises/ExerciseMedia";

type PdfStatus = "downloading" | "error" | "idle" | "ready";
type WorkoutGenerationFailureState = {
  readonly command?: { readonly newVersion: boolean; readonly operationId?: string };
  readonly error: unknown;
};
type EntitlementPrecheckContext = {
  readonly operationId?: string;
  readonly planId: string | null;
};

type WorkoutSessionAction =
  | { readonly action: "complete"; readonly sessionId: string }
  | { readonly action: "reschedule"; readonly scheduledDate: string; readonly sessionId: string }
  | { readonly action: "skip"; readonly sessionId: string };

type MemberReviewAction =
  | { readonly action: "accept" }
  | { readonly action: "reject"; readonly explanation: string };

type PendingWorkoutGenerationOutcome =
  | { readonly kind: "success"; readonly result: WorkoutPlanGeneration }
  | { readonly kind: "error"; readonly command: { newVersion: boolean; operationId?: string }; readonly error: unknown };

export function WorkoutPlansScreen(
  { generationStepDelayScale = 1 }: { readonly generationStepDelayScale?: number } = {},
) {
  const { user } = useMobileAuth();
  const scroll = usePlanPickerScroll();
  return (
    <PlanPickerProvider product="training" scroll={scroll} key={user?.id}>
      <WorkoutPlansContent generationStepDelayScale={generationStepDelayScale} scroll={scroll} />
    </PlanPickerProvider>
  );
}

function WorkoutPlansContent({
  generationStepDelayScale = 1,
  scroll,
}: {
  readonly generationStepDelayScale?: number;
  readonly scroll: PickerScroll;
}) {
  const { openPicker, returned } = usePlanPicker();
  const resumedOperation = useRef<string | null>(null);
  const auth = useMobileAuth();
  const router = useRouter();
  const entitlements = useMobileEntitlements();
  const params = useLocalSearchParams<{ cycleId?: string | string[]; planId?: string | string[] }>();
  const queryClient = useQueryClient();
  const connectivityStatus = useConnectivityStatus();
  const api = useMemo(
    () => createWorkoutPlanApi(auth.request, auth.download),
    [auth.download, auth.request],
  );
  const cycleApi = useMemo(() => createWorkoutCycleApi(auth.request), [auth.request]);
  const profileApi = useMemo(() => createProfileApi(auth.request), [auth.request]);
  const timelineApi = useMemo(
    () => createProgramTimelineApi(auth.request),
    [auth.request],
  );
  const reviewApi = useMemo(() => createWorkoutReviewApi(auth.request, auth.upload), [auth.request, auth.upload]);
  const userId = auth.user?.id;
  const pdfStore = useMemo(() => new ExpoWorkoutPlanPdfStore(userId), [userId]);
  const planTargetId = firstParam(params.planId);
  const cycleTargetId = firstParam(params.cycleId);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(planTargetId ?? null);
  const [generationFailure, setGenerationFailure] = useState<WorkoutGenerationFailureState | null>(null);
  const [generationResultState, setGenerationResultState] = useState<WorkoutGenerationResultShape | null>(null);
  const [entitlementPrecheck, setEntitlementPrecheck] = useState<EntitlementPrecheckContext | null>(null);
  const [generationNotice, setGenerationNotice] = useState<string | null>(null);
  const [generationStage, setGenerationStage] = useState<"idle" | GenerationProgressCardStatus>("idle");
  const generationLockRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingGenerationOutcomeRef = useRef<PendingWorkoutGenerationOutcome | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [generationMethod, setGenerationMethod] = useState<WorkoutGenerationMethod>("fitician_coach");
  const [generationMethodError, setGenerationMethodError] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState<string | null>(null);
  const [hiddenDeletedPlanIds, setHiddenDeletedPlanIds] = useState<ReadonlySet<string>>(() => new Set());
  const [generatedForegroundPlan, setGeneratedForegroundPlan] = useState<WorkoutPlan | null>(null);
  const [generatedPendingPlan, setGeneratedPendingPlan] = useState<WorkoutPlan | null>(null);
  const [conversationRefreshKey, setConversationRefreshKey] = useState(0);
  const isFocused = useIsFocused();
  const wasFocusedRef = useRef(isFocused);
  const [cycleStartDate, setCycleStartDate] = useState(localIsoDate);
  const [rescheduleDate, setRescheduleDate] = useState(localIsoDate);
  const [cycleStartError, setCycleStartError] = useState<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(null);
  const [memberReviewActionError, setMemberReviewActionError] = useState<string | null>(null);
  useEffect(() => {
    if (generationNotice === null) return;
    let ignoreResult = false;
    const interval = setInterval(() => {
      void auth.request<{ network_unavailable: boolean; error_code: string | null }>({
        method: "GET",
        path: "/api/v1/ai/connectivity",
      })
        .then((status) => {
          if (!ignoreResult && status.network_unavailable === false) setGenerationNotice(null);
        })
        .catch(() => undefined);
    }, 30_000);
    return () => {
      ignoreResult = true;
      clearInterval(interval);
    };
  }, [auth.request, generationNotice]);
  const deviceTimezone = resolvedIanaTimeZone();
  const canGenerateEntitled = auth.user?.is_admin === true || entitlements.hasEntitlement("training.plan.generate");
  const hasCoachReview = entitlements.hasEntitlement("training.coach_review");
  useEffect(() => {
    setGeneratedForegroundPlan(null);
    setGeneratedPendingPlan(null);
    if (canGenerateEntitled) {
      setEntitlementPrecheck(null);
    }
  }, [canGenerateEntitled]);
  const coachReviewQuota = entitlements.quotaFor("training.coach_review");
  const coachQuotaExhausted = auth.user?.is_admin !== true
    && entitlements.hasEntitlement("training.coach_review")
    && coachReviewQuota !== null
    && coachReviewQuota.remaining <= 0;
  const generationAccessReady = entitlements.snapshot !== null && !entitlements.loading;
  const canGenerate = generationAccessReady && !coachQuotaExhausted;

  useEffect(() => {
    setSelectedPlanId(planTargetId ?? null);
  }, [planTargetId]);

  const activeQuery = useQuery({
    queryFn: api.getActive,
    queryKey: workoutKeys.plan("active"),
  });
  const historyQuery = useQuery({
    queryFn: api.getHistory,
    queryKey: workoutKeys.plans(),
  });
  const memberReviewQuery = useQuery({
    queryFn: reviewApi.getCurrent,
    queryKey: workoutKeys.currentReview(),
  });
  const profileQuery = useQuery({
    queryFn: profileApi.getProfile,
    queryKey: profileKeys.current(),
  });
  const history = (historyQuery.data ?? []).filter((version) => !hiddenDeletedPlanIds.has(version.id));
  const historyPendingPlanId = findPendingWorkoutPlanId(history);
  const pendingPlanId = historyPendingPlanId
    ?? (generatedPendingPlan !== null && (generatedPendingPlan.status === "pending_review" || generatedPendingPlan.coach_review?.state === "pending_coach_review")
      ? generatedPendingPlan.id
      : null);
  const pendingQuery = useQuery({
    enabled: pendingPlanId !== null,
    queryFn: () => api.get(pendingPlanId as string),
    queryKey: workoutKeys.plan(pendingPlanId ?? "pending"),
  });
  const selectedQuery = useQuery({
    enabled: selectedPlanId !== null,
    queryFn: () => api.get(selectedPlanId as string),
    queryKey: workoutKeys.plan(selectedPlanId ?? "selected"),
  });
  const timelineQuery = useQuery({
    queryFn: () => timelineApi.getToday(deviceTimezone),
    queryKey: programTimelineKeys.today(deviceTimezone),
  });
  const activeState = getMobileViewState(activeQuery, {
    context: "workout",
    connectivityStatus,
    isEmpty: (data) => data === null,
  });
  const historyState = getMobileViewState(historyQuery, {
    context: "workout",
    connectivityStatus,
    isEmpty: (data) => data.length === 0,
  });
  const pendingState = getMobileViewState(pendingQuery, { context: "workout", connectivityStatus });
  const selectedState = getMobileViewState(selectedQuery, { context: "workout", connectivityStatus });
  const memberReviewState = getMobileViewState(memberReviewQuery, {
    context: "workout",
    connectivityStatus,
  });
  const activePlan = viewData(activeState);
  const pendingPlanFromQuery = pendingPlanId === null ? undefined : viewData(pendingState);
  const pendingPlan = pendingPlanFromQuery
    ?? (generatedPendingPlan?.id === pendingPlanId ? generatedPendingPlan : undefined);
  const showPendingReviewCard = canGenerateEntitled
    && pendingPlanId !== null
    && pendingPlan?.is_preview !== true;
  const videoTargetPlan = activePlan !== undefined && activePlan !== null && activePlan.coach_review?.state !== "none"
    ? activePlan
    : (pendingPlan ?? (activePlan ?? null));
  const showCoachVideoRow = canGenerateEntitled
    && hasCoachReview
    && videoTargetPlan !== undefined
    && videoTargetPlan !== null
    && !videoTargetPlan.is_preview;
  const reviewStatusLoading = entitlements.loading || (hasCoachReview && historyState.status === "loading");
  const reviewStatusError = (hasCoachReview && historyState.status === "error")
    || (pendingPlanId !== null && pendingState.status === "error");
  const selectedPlan = selectedPlanId === null ? undefined : viewData(selectedState);
  const memberReview = canGenerateEntitled ? viewData(memberReviewState) : null;
  const loadedCurrentPlan = activePlan !== undefined && activePlan !== null
    ? activePlan
    : pendingPlanId !== null ? pendingPlan : activePlan;
  const currentPlan = generatedForegroundPlan
    ?? loadedCurrentPlan;
  const currentPlanId = currentPlan?.id ?? pendingPlanId;
  const candidate = selectedPlanId === null ? currentPlan : selectedPlan;
  const displayedPlan = useMemo(() => candidate && memberWorkoutPlan(candidate, canGenerateEntitled), [candidate, canGenerateEntitled]);
  const isViewingHistorical = selectedPlanId !== null && selectedPlanId !== currentPlanId;
  const timeline = timelineQuery.data ?? null;
  const timelineWorkout = !isViewingHistorical
    && displayedPlan !== undefined
    && displayedPlan !== null
    && timeline?.workout.workout_plan_id === displayedPlan.id
    ? timeline.workout
    : null;
  const profileGenerationMethod = profileQuery.data?.workout_generation_method;
  const generationMethodMutation = useMutation({
    mutationFn: (method: WorkoutGenerationMethod) => profileApi.updateProfile({ workout_generation_method: method }),
    onSuccess: (profile) => {
      queryClient.setQueryData(profileKeys.current(), profile);
    },
  });
  const generation = useMutation({
    mutationFn: (command: { newVersion: boolean; operationId?: string }) => api.generate(undefined, command.newVersion, command.operationId),
    retry: false,
    onError: (error: unknown, command) => {
      if (!mountedRef.current) return;
      pendingGenerationOutcomeRef.current = { kind: "error", command, error };
      setGenerationStage("error");
    },
    onSuccess: (result) => {
      if (!mountedRef.current) return;
      if (!result?.plan?.id) {
        pendingGenerationOutcomeRef.current = { kind: "error", command: { newVersion: false }, error: null };
        setGenerationStage("error");
        return;
      }
      pendingGenerationOutcomeRef.current = { kind: "success", result };
      setGenerationStage("success");
    },
  });
  async function finalizeGenerationOutcome() {
    const outcome = pendingGenerationOutcomeRef.current;
    pendingGenerationOutcomeRef.current = null;
    generationLockRef.current = false;
    if (!mountedRef.current) return;
    setGenerationStage("idle");
    if (outcome === null) return;

    if (outcome.kind === "success") {
      const { result } = outcome;
      if (!result?.plan?.id) return;
      setGenerationFailure(null);
      setEntitlementPrecheck(null);
      setGenerationResultState({ plan: result.plan, notice_code: null });
      setGenerationNotice(result.notice_code === "agent_network_unavailable"
        ? resolveAppError(new ApiError(503, "", null, result.notice_code, { retryable: true }), {
          audience: "member",
          context: "workout_generation",
          locale: "fa",
        }).message
        : null);
      setSelectedPlanId(null);
      queryClient.setQueryData(workoutKeys.plan(result.plan.id), result.plan);
      if (result.plan.status === "active") {
        setGeneratedForegroundPlan(result.plan);
        setGeneratedPendingPlan(null);
        queryClient.setQueryData(workoutKeys.plan("active"), result.plan);
      } else if (result.plan.status === "pending_review" || result.plan.coach_review?.state === "pending_coach_review") {
        setGeneratedPendingPlan(result.plan);
        queryClient.setQueryData(workoutKeys.plan("pending"), result.plan);
      } else {
        setGeneratedForegroundPlan(result.plan);
      }
      await Promise.all([
        activeQuery.refetch(),
        historyQuery.refetch(),
        pendingPlanId === null ? Promise.resolve() : pendingQuery.refetch(),
        memberReviewQuery.refetch(),
        timelineQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
      return;
    }

    const { command, error } = outcome;
    setGenerationResultState(null);
    setGenerationFailure({
      command,
      error: error ?? new Error("Workout plan response missing plan payload."),
    });
  }
  const generationInFlight = generationStage !== "idle" || generation.isPending;
  const generationCardStatus: GenerationProgressCardStatus | null = generationStage !== "idle"
    ? generationStage
    : generation.isPending
      ? "generating"
      : null;
  const startCycle = useMutation({
    mutationFn: (input: WorkoutCycleStartInput) => cycleApi.start(input),
    onError: (error: unknown) => setCycleStartError(mobileRequestErrorMessage(
      error,
      "نتونستیم برنامه‌ات رو شروع کنیم. دوباره امتحان کن.",
      { audience: "member", context: "workout" },
    )),
    onSuccess: async (cycle) => {
      setCycleStartError(null);
      queryClient.setQueryData(workoutKeys.currentCycle(), cycle);
      await timelineQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: workoutKeys.currentCycle() });
    },
  });
  const sessionAction = useMutation({
    mutationFn: (input: WorkoutSessionAction) => {
      if (input.action === "complete") return cycleApi.completeSession(input.sessionId);
      if (input.action === "skip") return cycleApi.skipSession(input.sessionId);
      return cycleApi.rescheduleSession(input.sessionId, { scheduled_date: input.scheduledDate });
    },
    onError: (error: unknown) => setSessionActionError(mobileRequestErrorMessage(
      error,
      "نتونستیم تغییر جلسه رو ثبت کنیم. دوباره امتحان کن.",
      { audience: "member", context: "workout" },
    )),
    onSuccess: async () => {
      setSessionActionError(null);
      await timelineQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: workoutKeys.currentCycle() });
    },
  });
  const memberReviewMutation = useMutation({
    mutationKey: ["workout-review-member-action"],
    mutationFn: (input: MemberReviewAction) => {
      if (memberReview === undefined || memberReview === null) {
        throw new Error("No current workout review is available.");
      }
      return input.action === "accept"
        ? reviewApi.accept(memberReview.id, memberReview.draft_revision)
        : reviewApi.reject(memberReview.id, memberReview.draft_revision, input.explanation ?? "");
    },
    onError: (error: unknown) => setMemberReviewActionError(mobileRequestErrorMessage(
      error,
      "پاسخت به پیشنهاد مربی ثبت نشد. دوباره امتحان کن.",
      { audience: "member", context: "workout" },
    )),
    onSuccess: async (updated: MemberWorkoutReview) => {
      setMemberReviewActionError(null);
      if (updated.status === "approved") {
        setGeneratedPendingPlan(null);
      }
      queryClient.setQueryData(
        workoutKeys.currentReview(),
        updated.status === "approved" ? null : updated,
      );
      await Promise.all([
        activeQuery.refetch(),
        historyQuery.refetch(),
        memberReviewQuery.refetch(),
        timelineQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
    },
  });
  const deletion = useMutation({
    mutationFn: (planId: string) => api.deletePlan(planId),
    mutationKey: ["workout-plan-deletion"],
    onError: (error: unknown) => {
      if (!mountedRef.current) return;
      setDeletionError(mobileRequestErrorMessage(
        error,
        "نسخه قبلی برنامه حذف نشد. دوباره امتحان کن.",
        { audience: "member", context: "workout" },
      ));
    },
    onSuccess: async (_result, planId) => {
      if (mountedRef.current) {
        setDeletionError(null);
        setHiddenDeletedPlanIds((current) => new Set(current).add(planId));
        setSelectedPlanId(current => current === planId ? null : current);
      }
      queryClient.setQueryData<WorkoutPlanVersionSummary[]>(
        workoutKeys.plans(),
        (current) => current?.filter((version) => version.id !== planId),
      );
      queryClient.removeQueries({ exact: true, queryKey: workoutKeys.plan(planId) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workoutKeys.plans() }),
        queryClient.invalidateQueries({ queryKey: workoutKeys.plan("active") }),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
    },
  });
  const deletingPlanId = deletion.isPending ? deletion.variables : null;

  useEffect(() => {
    if (!generationMethodMutation.isPending) {
      setGenerationMethod(profileGenerationMethod ?? "fitician_coach");
    }
  }, [generationMethodMutation.isPending, profileGenerationMethod]);

  useEffect(() => {
    if (generatedForegroundPlan !== null && loadedCurrentPlan?.id === generatedForegroundPlan.id) {
      setGeneratedForegroundPlan(null);
    }
  }, [generatedForegroundPlan, loadedCurrentPlan?.id]);

  useEffect(() => {
    if (generatedPendingPlan === null) return;
    if (
      activePlan?.id === generatedPendingPlan.id
      || history.some((version) => version.id === generatedPendingPlan.id && version.status !== "pending_review")
      || (historyPendingPlanId === generatedPendingPlan.id && pendingPlanFromQuery?.id === generatedPendingPlan.id)
    ) {
      setGeneratedPendingPlan(null);
    }
  }, [activePlan?.id, generatedPendingPlan, history, historyPendingPlanId, pendingPlanFromQuery?.id]);

  const focusRefreshRef = useRef<() => void>(() => undefined);
  focusRefreshRef.current = () => {
    setConversationRefreshKey((current) => current + 1);
    void Promise.all([
      activeQuery.refetch(),
      historyQuery.refetch(),
      memberReviewQuery.refetch(),
      pendingPlanId === null ? Promise.resolve() : pendingQuery.refetch(),
    ]);
  };
  useEffect(() => {
    const wasFocused = wasFocusedRef.current;
    wasFocusedRef.current = isFocused;
    if (!wasFocused && isFocused) {
      focusRefreshRef.current();
    }
  }, [isFocused]);

  useEffect(() => {
    if (displayedPlan !== undefined && displayedPlan !== null && !isViewingHistorical && timeline?.local_date) {
      setCycleStartDate(timeline.local_date);
      setRescheduleDate(timeline.local_date);
    }
  }, [displayedPlan?.id, isViewingHistorical, timeline?.local_date]);

  const pendingLoading = pendingPlanId !== null && pendingState.status === "loading" && pendingPlan === undefined;
  const loading = activeState.status === "loading"
    || (activePlan === undefined && historyState.status === "loading")
    || (selectedPlanId === null && (activePlan === undefined || activePlan === null) && pendingLoading && generatedForegroundPlan === null);
  const activeLoadError = activeState.status === "error"
    && activePlan === undefined
    && currentPlan === undefined;
  const activeOffline = activeState.status === "offline"
    && activePlan === undefined
    && currentPlan === undefined;
  const canUpdateDisplayedPlan = !isViewingHistorical
    && !loading
    && !activeLoadError
    && !activeOffline
    && displayedPlan !== undefined
    && displayedPlan !== null
    && displayedPlan.status !== "failed"
    && displayedPlan.days.length > 0;

  function retry() {
    void Promise.all([activeQuery.refetch(), historyQuery.refetch()]);
  }

  function startGeneration(operationId?: string) {
    if (generationLockRef.current || generation.isPending || generationStage !== "idle" || !canGenerate) return;
    if (connectivityStatus === "offline") {
      setGenerationResultState(null);
      setGenerationFailure(null);
      return;
    }
    if (currentPlanId && !canGenerateEntitled) {
      setGenerationResultState(null);
      setGenerationFailure(null);
      setEntitlementPrecheck({ operationId, planId: currentPlanId });
      return;
    }
    setEntitlementPrecheck(null);
    generationLockRef.current = true;
    pendingGenerationOutcomeRef.current = null;
    setGenerationStage("generating");
    setGenerationFailure(null);
    setGenerationResultState(null);
    setGenerationNotice(null);
    try {
      generation.mutate({ newVersion: operationId !== undefined || currentPlanId !== null, operationId });
    } catch (error) {
      generationLockRef.current = false;
      setGenerationStage("idle");
      throw error;
    }
  }

  async function rebuildWithFreshInputs() {
    if (connectivityStatus === "offline" || generationLockRef.current || generation.isPending || generationStage !== "idle") {
      return;
    }
    if (currentPlanId && !canGenerateEntitled) {
      setGenerationResultState(null);
      setGenerationFailure(null);
      setEntitlementPrecheck({ planId: currentPlanId });
      return;
    }
    setEntitlementPrecheck(null);
    generationLockRef.current = true;
    pendingGenerationOutcomeRef.current = null;
    setGenerationStage("generating");
    setGenerationFailure(null);
    setGenerationResultState(null);
    setGenerationNotice(null);
    try {
      await Promise.all([
        profileQuery.refetch(),
        activeQuery.refetch(),
        historyQuery.refetch(),
      ]);
      generation.mutate({ newVersion: currentPlanId !== null });
    } catch (error) {
      generationLockRef.current = false;
      setGenerationStage("idle");
      setGenerationFailure({ error });
    }
  }

  function handleGenerationAction(action: WorkoutGenerationAction) {
    if (generationInFlight) return;
    switch (action.kind) {
      case "equipment":
      case "session_duration":
      case "training_days":
      case "safety_guide":
      case "complete_info":
        router.push({
          params: { section: action.targetSection ?? "training" },
          pathname: "/member/profile",
        });
        return;
      case "view_plans":
        openPicker({
          operationId: entitlementPrecheck?.operationId ?? generationFailure?.command?.operationId,
          planId: entitlementPrecheck?.planId ?? currentPlanId ?? history[0]?.id ?? null,
          product: "training",
          reason: "generation",
        });
        return;
      case "rebuild_fresh":
        void rebuildWithFreshInputs();
        return;
      case "retry":
        startGeneration(generationFailure?.command?.operationId);
        return;
    }
  }

  const generationFeedback = useMemo(
    () => resolveSharedWorkoutGenerationFeedback({
      entitlementRequiredPrecheck: Boolean(entitlementPrecheck && currentPlanId !== null && !canGenerateEntitled),
      error: generationFailure?.error ?? null,
      hasFullAccess: canGenerateEntitled,
      isOffline: connectivityStatus === "offline",
      locale: languageForDirection() === "en" ? "en" : "fa",
      result: generationResultState,
    }),
    [canGenerateEntitled, connectivityStatus, currentPlanId, entitlementPrecheck, generationFailure, generationResultState],
  );

  useEffect(() => {
    if (!returned || returned.reason !== "generation" || !canGenerateEntitled || !canGenerate
      || generationLockRef.current || generation.isPending || resumedOperation.current === returned.operationId) return;
    resumedOperation.current = returned.operationId;
    startGeneration(returned.operationId);
  });

  useEffect(() => {
    if (returned && returned.reason !== "generation" && returned.planId) setSelectedPlanId(returned.planId);
  }, [returned]);

  function startProgram() {
    if (displayedPlan === undefined || displayedPlan === null || timelineWorkout === null
      || timelineWorkout.state !== "ready_to_start" || startCycle.isPending) return;
    setCycleStartError(null);
    startCycle.mutate({
      start_date: cycleStartDate,
      timezone: deviceTimezone,
      workout_plan_id: displayedPlan.id,
    });
  }

  function completeTimelineSession(sessionId: string) {
    if (sessionAction.isPending) return;
    setSessionActionError(null);
    sessionAction.mutate({ action: "complete", sessionId });
  }

  function skipTimelineSession(sessionId: string) {
    if (sessionAction.isPending) return;
    setSessionActionError(null);
    sessionAction.mutate({ action: "skip", sessionId });
  }

  function rescheduleTimelineSession(sessionId: string, scheduledDate: string) {
    if (sessionAction.isPending) return;
    setSessionActionError(null);
    sessionAction.mutate({ action: "reschedule", scheduledDate, sessionId });
  }

  const timelineCardProps: Omit<WorkoutTimelineCardProps, "timeline"> = {
    actionError: sessionActionError,
    actionPending: sessionAction.isPending,
    cycleStartError,
    cycleStartPending: startCycle.isPending,
    durationWeeks: displayedPlan?.plan_duration_weeks ?? 0,
    rescheduleDate,
    startDate: cycleStartDate,
    onChangeRescheduleDate: setRescheduleDate,
    onChangeStartDate: setCycleStartDate,
    onCompleteSession: completeTimelineSession,
    onRescheduleSession: rescheduleTimelineSession,
    onSkipSession: skipTimelineSession,
    onStart: startProgram,
  };

  function selectHistoryVersion(version: WorkoutPlanVersionSummary) {
    if (version.id === currentPlanId) {
      setSelectedPlanId(null);
      return;
    }
    setSelectedPlanId(version.id);
  }

  function confirmDelete(version: WorkoutPlanVersionSummary) {
    if (!isDeletableWorkoutPlanVersion(version) || deletingPlanId === version.id) return;
    Alert.alert(
      "حذف نسخه قدیمی",
      "می‌خوای این نسخه رو از تاریخچه برنامه‌های تمرینی‌ات حذف کنی؟",
      [
        { text: "انصراف", style: "cancel" },
        {
          text: "حذف",
          style: "destructive",
          onPress: () => {
            if (!mountedRef.current) return;
            setDeletionError(null);
            deletion.mutate(version.id);
          },
        },
      ],
    );
  }

  function changeGenerationMethod(method: WorkoutGenerationMethod) {
    if (generationMethodMutation.isPending || method === generationMethod) return;
    const previousMethod = generationMethod;
    setGenerationMethod(method);
    setGenerationMethodError(null);
    generationMethodMutation.mutate(method, {
      onError: (error: unknown) => {
        setGenerationMethod(previousMethod);
        setGenerationMethodError(mobileRequestErrorMessage(
          error,
          "نتونستیم روش ساخت برنامه رو ذخیره کنیم. دوباره امتحان کن.",
          { audience: "member", context: "profile" },
        ));
      },
      onSuccess: (profile) => {
        setGenerationMethod(profile.workout_generation_method ?? method);
      },
    });
  }

  return (
    <Screen contentWidth="reading" contentContainerStyle={styles.screen} scrollRef={scroll.scrollRef} onScroll={scroll.onScroll}>
      {generationAccessReady && canGenerateEntitled && coachQuotaExhausted ? (
        <Notice
          message={coachQuotaMessage(coachReviewQuota?.reset_at ?? null)}
          title="سهم بازبینی مربی فعلاً تمام شده"
          variant="warning"
        />
      ) : null}
      <View testID="workout-plan-controls" style={styles.planControlsSection}>
        <GenerationMethodSelector
          error={generationMethodError}
          saving={generationMethodMutation.isPending}
          selected={generationMethod}
          onSelect={changeGenerationMethod}
        />
        {canUpdateDisplayedPlan ? (
          <Button
            disabled={generationInFlight || !canGenerate || generationFeedback?.kind === "cooldown"}
            label="به‌روزرسانی برنامه"
            loading={generationInFlight}
            onPress={() => startGeneration()}
            style={styles.updateButton}
            variant="primary"
          />
        ) : null}
      </View>
      {canUpdateDisplayedPlan && generationCardStatus !== null ? (
        <GenerationProgressCard
          kind="workout"
          language={languageForDirection() === "en" ? "en" : "fa"}
          onReachedComplete={() => void finalizeGenerationOutcome()}
          status={generationCardStatus}
          stepDelayScale={generationStepDelayScale}
        />
      ) : null}
      {canUpdateDisplayedPlan && generationFeedback !== null ? (
        <View style={styles.planControlsSection}>
          {generationFeedback.variant !== "info" && generationFeedback.variant !== "success" ? (
            <Text style={styles.emptyBody}>این بار برنامهٔ جدید ساخته نشد. برنامهٔ فعلی‌ات سر جاشه.</Text>
          ) : null}
          <WorkoutGenerationNotice
            actionDisabled={generationInFlight}
            feedback={generationFeedback}
            onAction={handleGenerationAction}
          />
        </View>
      ) : null}

      {memberReviewState.status === "error" ? (
        <Notice
          actionLabel="تلاش دوباره"
          message={memberReviewState.error.message}
          onAction={() => void memberReviewQuery.refetch()}
          variant="danger"
        />
      ) : null}
      {memberReview !== undefined && memberReview !== null ? (
        <MemberWorkoutReviewCard
          busy={memberReviewMutation.isPending}
          onAccept={() => memberReviewMutation.mutate({ action: "accept" })}
          onReject={(explanation) => memberReviewMutation.mutate({ action: "reject", explanation })}
          review={memberReview}
        />
      ) : null}
      {memberReviewActionError !== null ? <Notice message={memberReviewActionError} variant="danger" /> : null}

      {showPendingReviewCard && pendingPlanId !== null ? (
        <PendingCoachReviewCard
          detailErrorMessage={
            pendingPlan === undefined && !pendingLoading && (pendingState.status === "error" || pendingState.status === "offline")
              ? (pendingState.status === "error"
                ? pendingState.error.message
                : "مربی هنوز داره برنامه‌ات رو بررسی می‌کنه. جزئیات فعلاً در دسترس نیست.")
              : null
          }
          detailErrorVariant={pendingState.status === "offline" ? "offline" : "warning"}
          hasActivePlan={activePlan !== undefined && activePlan !== null}
          onRetryDetail={() => void pendingQuery.refetch()}
          pendingPlanId={pendingPlanId}
          refreshKey={conversationRefreshKey}
        />
      ) : null}

      {displayedPlan !== undefined && displayedPlan !== null ? (
        <PlanOverview historical={isViewingHistorical} plan={displayedPlan} />
      ) : (
        <View style={styles.pageHeader}>
          <View style={styles.pageHeaderCopy}>
            <Text accessibilityRole="header" style={styles.pageTitle}>برنامه تمرینی من</Text>
          </View>
          <View accessibilityLabel={`${formatPersianNumber(profileQuery.data?.plan_duration_weeks ?? 4, { maximumFractionDigits: 0 })} هفته`} style={styles.durationBadge}>
            <Text style={styles.durationValue}>{formatPersianNumber(profileQuery.data?.plan_duration_weeks ?? 4, { maximumFractionDigits: 0 })}</Text>
            <Text style={styles.durationLabel}>هفته</Text>
          </View>
        </View>
      )}

      {displayedPlan !== undefined && displayedPlan !== null ? (
        <>
          <WorkoutExecutionGuide plan={displayedPlan} />
          <CoachReviewBanner
            historical={isViewingHistorical}
            plan={displayedPlan}
            statusError={reviewStatusError}
            statusLoading={reviewStatusLoading}
          />
          {canGenerateEntitled && !displayedPlan.is_preview && displayedPlan.coach_review?.state === "coach_approved" ? (
            <ApprovedCoachChangesRow planId={displayedPlan.id} reviewApi={reviewApi} />
          ) : null}
        </>
      ) : null}

      {connectivityStatus === "offline" && displayedPlan !== undefined ? (
        <PlanInlineNotice message="الان آفلاینی. آخرین نسخه ذخیره‌شده برنامه‌ات رو می‌بینی." variant="offline" />
      ) : null}
      {loading ? <PlanSkeleton /> : null}
      {activeLoadError ? (
        <Notice
          actionLabel="تلاش دوباره"
          message={activeState.status === "error" ? activeState.error.message : "این بار نتونستیم برنامه‌ات رو بگیریم. دوباره امتحان کن."}
          onAction={retry}
          variant="danger"
        />
      ) : null}
      {activeOffline ? <Notice message="برای دریافت برنامه تمرینی به اینترنت وصل شو." variant="offline" /> : null}
      {activeState.status === "error" && activePlan !== undefined ? (
        <PlanInlineNotice message="نتونستیم برنامه رو به‌روز کنیم. نسخه ذخیره‌شده رو می‌بینی." variant="warning" />
      ) : null}

      {!loading && !activeLoadError && !activeOffline && displayedPlan !== undefined && displayedPlan !== null ? (
        (timelineWorkout?.state === "ready_to_start" || timelineWorkout?.state === "scheduled_start")
          && isWorkoutPlanExecutable(displayedPlan, isViewingHistorical) ? (
          <WorkoutTimelineCard
            timeline={timelineWorkout}
            {...timelineCardProps}
          />
        ) : null
      ) : null}

      {!loading && !activeLoadError && !activeOffline && displayedPlan !== undefined && displayedPlan !== null ? (
        <PlanView
          historical={isViewingHistorical}
          plan={displayedPlan}
          pending={displayedPlan.status === "pending_review"}
          timelineWorkout={timelineWorkout}
        />
      ) : null}

      {!loading && !activeLoadError && !activeOffline && displayedPlan !== null && displayedPlan !== undefined
        && isWorkoutPlanExecutable(displayedPlan, isViewingHistorical)
        && timelineWorkout?.state !== "ready_to_start"
        && timelineWorkout?.state !== "scheduled_start" ? (
        <WorkoutCyclePanel
          expectedCycleId={cycleTargetId}
          plan={displayedPlan}
          timeline={timelineWorkout}
          timelineCardProps={timelineCardProps}
        />
      ) : null}

      {!showPendingReviewCard && pendingPlanId !== null && pendingPlan === undefined && !pendingLoading && selectedPlanId === null ? (
        <Notice
          actionLabel="تلاش دوباره"
          message={pendingState.status === "error"
            ? pendingState.error.message
            : "مربی هنوز داره برنامه‌ات رو بررسی می‌کنه. جزئیات فعلاً در دسترس نیست."}
          onAction={() => void pendingQuery.refetch()}
          variant={pendingState.status === "offline" ? "offline" : "warning"}
        />
      ) : null}

      {!loading && !activeLoadError && !activeOffline && currentPlan === null && pendingPlanId === null ? (
        <EmptyState
          actionDisabled={!canGenerate || generationInFlight || generationFeedback?.kind === "cooldown"}
          actionLabel={canGenerate ? generationInFlight ? "در حال ساخت برنامه" : "ساخت برنامه تمرینی" : undefined}
          actionLoading={generationInFlight}
          onAction={canGenerate ? () => startGeneration() : undefined}
          title="هنوز برنامهٔ فعالی نداری"
        >
          <Text style={styles.emptyBody}>با تکمیل پروفایل تمرینی می‌توانی برنامهٔ متناسب با شرایطت بسازی.</Text>
        </EmptyState>
      ) : null}
      {!loading && !activeLoadError && !activeOffline && currentPlan === null && pendingPlanId === null && generationCardStatus !== null ? (
        <GenerationProgressCard
          kind="workout"
          language={languageForDirection() === "en" ? "en" : "fa"}
          onReachedComplete={() => void finalizeGenerationOutcome()}
          status={generationCardStatus}
          stepDelayScale={generationStepDelayScale}
        />
      ) : null}

      {!canUpdateDisplayedPlan && generationFeedback !== null ? (
        <WorkoutGenerationNotice
          actionDisabled={generationInFlight}
          feedback={generationFeedback}
          onAction={handleGenerationAction}
        />
      ) : null}
      {generationNotice !== null ? <Notice message={generationNotice} variant="info" /> : null}

      {selectedPlanId !== null && selectedState.status === "loading" ? <Skeleton height={300} /> : null}
      {selectedPlanId !== null && selectedState.status === "error" && selectedPlan === undefined ? (
        <Notice
          actionLabel="تلاش دوباره"
          message={selectedState.error.message}
          onAction={() => void selectedQuery.refetch()}
          variant="danger"
        />
      ) : null}

      {!loading && !activeLoadError && !activeOffline && displayedPlan !== undefined && displayedPlan !== null ? (
        <WorkoutPlanTools
          api={api}
          awaitingCoachApproval={displayedPlan.status === "pending_review"}
          connectivityStatus={connectivityStatus}
          cycleApi={cycleApi}
          fallbackDurationWeeks={displayedPlan.plan_duration_weeks}
          pdfStore={pdfStore}
          plan={displayedPlan}
        />
      ) : null}

      {activePlan && activePlan.id !== pendingPlanId && (
        <ConversationPanel
          key={`active-${activePlan.id}`}
          kind="workout"
          planId={activePlan.id}
          refreshKey={conversationRefreshKey}
        />
      )}
      {showCoachVideoRow && videoTargetPlan !== undefined && videoTargetPlan !== null ? (
        <CoachVideoReviewSection plan={videoTargetPlan} reviewApi={reviewApi} />
      ) : null}
      <WorkoutHistory
        currentPlanId={currentPlanId}
        deletionError={deletionError}
        deletingPlanId={deletingPlanId}
        history={history}
        historyState={historyState}
        onDelete={confirmDelete}
        onRetry={() => void historyQuery.refetch()}
        onSelect={selectHistoryVersion}
        isViewingHistorical={isViewingHistorical}
        onReturnToCurrent={() => {
          setSelectedPlanId(null);
        }}
        selectedPlanId={selectedPlanId}
      />
    </Screen>
  );
}

function coachQuotaMessage(resetAt: string | null): string {
  const baseMessage = "سهم بازبینی مربی در این بازه تمام شده است.";
  if (resetAt === null) return baseMessage;
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return baseMessage;
  return `سهم بازبینی مربی در این بازه تمام شده است؛ امکان درخواست بعدی از ${formatTehranDateTime(resetAt)} ممکن است.`;
}

function WorkoutExecutionGuide({ plan }: { readonly plan: WorkoutPlan }) {
  const language = languageForDirection();
  const [expanded, setExpanded] = useState(false);
  const title = language === "en" ? "Program execution guide" : "راهنمای اجرای برنامه";
  return (
    <View testID="workout-execution-guide" style={[styles.executionGuide, language === "en" && styles.executionGuideEnglish]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(value => !value)}
        style={({ pressed }) => [styles.executionGuideHeader, language === "en" && styles.executionGuideHeaderEnglish, pressed && styles.executionGuideHeaderPressed]}
      >
        <Text style={[styles.executionGuideTitle, language === "en" && styles.executionGuideTitleEnglish]}>
          {title}
        </Text>
        <AppIcon color={fiticianTokens.colors.muted} name={expanded ? "chevronUp" : "chevronDown"} size={fiticianTokens.iconSize.sm} />
      </Pressable>
      {expanded ? (
        <View style={styles.executionGuideBody}>
          {workoutExecutionGuidance(plan.days.flatMap(day => day.exercises), language).map(line => (
            <Text key={line} style={[styles.executionGuideLine, language === "en" && styles.executionGuideLineEnglish]}>{line}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function PlanOverview({
  historical,
  plan,
}: {
  readonly historical: boolean;
  readonly plan: WorkoutPlan;
}) {
  return (
    <View style={styles.planOverview} testID={`workout-plan-overview-${plan.id}`}>
      <View style={styles.pageHeader}>
        <View style={styles.pageHeaderCopy}>
          <Text accessibilityRole="header" style={styles.pageTitle}>برنامه تمرینی من</Text>
        </View>
        <View accessibilityLabel={`${formatPersianNumber(plan.plan_duration_weeks, { maximumFractionDigits: 0 })} هفته`} style={styles.durationBadge}>
          <Text style={styles.durationValue}>{formatPersianNumber(plan.plan_duration_weeks, { maximumFractionDigits: 0 })}</Text>
          <Text style={styles.durationLabel}>هفته</Text>
        </View>
      </View>
      <PlanContextStrip historical={historical} plan={plan} />
      {historical ? <Text style={styles.readOnlyNotice}>این نسخه فقط برای مشاهده است.</Text> : null}
    </View>
  );
}

function PlanContextStrip({
  historical,
  plan,
}: {
  readonly historical: boolean;
  readonly plan: WorkoutPlan;
}) {
  const status = getWorkoutPlanSummaryStatus(plan, historical);
  const statusLabel = status === "active" ? "فعال" : status === "pending" ? "در انتظار مربی" : "غیرفعال";
  const statusStyle = status === "active"
    ? styles.contextValueActive
    : status === "pending" ? styles.contextValuePending : styles.contextValueInactive;
  const averageDuration = workoutPlanAverageDuration(plan);
  const cells = [
    { label: "برنامه فعلی", value: statusLabel, valueStyle: statusStyle },
    { label: "پیش‌برنامه", value: workoutGenerationSourceLabel(plan.generation_source), valueStyle: undefined },
    { label: "روزهای تمرین", value: plan.is_preview ? "روز اول در دسترس" : `${formatPersianNumber(plan.days.length, { maximumFractionDigits: 0 })} روز تمرین`, valueStyle: undefined },
    { label: "زمان جلسه", value: averageDuration === null ? "—" : `${formatPersianNumber(averageDuration, { maximumFractionDigits: 0 })} دقیقه`, valueStyle: undefined },
  ];

  return (
    <View accessibilityLabel="خلاصه برنامه" style={styles.contextStrip}>
      {cells.map((cell, index) => (
        <View key={cell.label} style={[styles.contextCell, index > 0 && styles.contextCellDivided]}>
          <Text numberOfLines={2} style={styles.contextLabel}>{cell.label}</Text>
          <Text numberOfLines={2} style={[styles.contextValue, cell.valueStyle]}>{cell.value}</Text>
        </View>
      ))}
    </View>
  );
}

function workoutGenerationSourceLabel(source: WorkoutPlan["generation_source"]): string {
  if (source === "ai") return "هوش مصنوعی";
  if (source === "internal_engine") return "موتور داخلی";
  return "—";
}

function PendingCoachReviewCard({
  detailErrorMessage,
  detailErrorVariant,
  hasActivePlan,
  onRetryDetail,
  pendingPlanId,
  refreshKey,
}: {
  readonly detailErrorMessage: string | null;
  readonly detailErrorVariant: "offline" | "warning";
  readonly hasActivePlan: boolean;
  readonly onRetryDetail: () => void;
  readonly pendingPlanId: string;
  readonly refreshKey: number;
}) {
  return (
    <Card style={styles.pendingReviewCard} testID="pending-coach-review-card">
      <View style={styles.pendingReviewHeader}>
        <View style={styles.pendingReviewIcon}>
          <AppIcon color={fiticianTokens.colors.amber} name="clock" size={18} />
        </View>
        <View style={styles.pendingReviewCopy}>
          <Text accessibilityRole="header" style={styles.pendingReviewTitle}>
            برنامهٔ جدید: در انتظار تأیید مربی
          </Text>
          <Text style={styles.pendingReviewBody}>
            {hasActivePlan
              ? "نسخهٔ جدیدت در صف بررسی مربی است. تا تأیید نهایی مربی، برنامهٔ فعلی‌ات همچنان فعال است و بدون محدودیت در دسترس تو می‌ماند."
              : "نسخهٔ جدیدت در صف بررسی مربی است. پس از بررسی و تأیید مربی، نسخهٔ تأییدشده برای تو فعال می‌شود."}
          </Text>
        </View>
      </View>
      {detailErrorMessage !== null ? (
        <Notice
          actionLabel="تلاش دوباره"
          compact
          message={detailErrorMessage}
          onAction={onRetryDetail}
          variant={detailErrorVariant}
        />
      ) : null}
      <ConversationPanel
        key={`pending-${pendingPlanId}`}
        initiallyOpen
        kind="workout"
        planId={pendingPlanId}
        refreshKey={refreshKey}
        unavailableMessage="هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی همین‌جا پیام بدی."
      />
    </Card>
  );
}

function CoachReviewBanner({
  historical,
  plan,
  statusError = false,
  statusLoading = false,
}: {
  readonly historical: boolean;
  readonly plan: WorkoutPlan;
  readonly statusError?: boolean;
  readonly statusLoading?: boolean;
}) {
  const review = plan.coach_review;
  if (historical) {
    return (
      <View accessibilityRole="text" style={[styles.reviewBanner, styles.reviewBannerHistory]}>
        <View style={styles.reviewIndicator} />
        <Text style={styles.reviewText}>در حال مشاهده نسخه قبلی</Text>
      </View>
    );
  }
  if (review?.state === "pending_coach_review" || plan.status === "pending_review") {
    return (
      <View accessibilityRole="text" style={styles.reviewBanner}>
        <View style={styles.reviewIndicator} />
        <Text style={styles.reviewText}>در انتظار تایید مربی</Text>
      </View>
    );
  }
  if (review?.state === "coach_approved") {
    const coach = review.coach_display_name ?? "مربی فیتیشن";
    return (
      <View accessibilityRole="text" style={[styles.reviewBanner, styles.reviewBannerApproved]}>
        <Text style={[styles.reviewIndicator, styles.reviewIndicatorApproved]}>✓</Text>
        <View style={styles.reviewCopy}>
          <Text style={styles.reviewText}>تأییدشده توسط {coach}</Text>
          {plan.coach_review?.coach_note ? <Text style={styles.reviewNote}>{plan.coach_review.coach_note}</Text> : null}
        </View>
      </View>
    );
  }
  if (review?.state === "coach_rejected") {
    return (
      <View accessibilityRole="text" style={[styles.reviewBanner, styles.reviewBannerRejected]}>
        <Text style={[styles.reviewIndicator, styles.reviewIndicatorRejected]}>!</Text>
        <View style={styles.reviewCopy}>
          <Text style={styles.reviewText}>نیاز به اصلاح طبق نظر مربی</Text>
          {plan.coach_review?.coach_note ? <Text style={styles.reviewNote}>{plan.coach_review.coach_note}</Text> : null}
        </View>
      </View>
    );
  }
  if (plan.status !== "active") {
    return null;
  }
  if (statusLoading) {
    return (
      <View accessibilityRole="text" style={styles.reviewBanner}>
        <View style={styles.reviewIndicator} />
        <Text style={styles.reviewText}>در حال بررسی وضعیت برنامه…</Text>
      </View>
    );
  }
  if (statusError) {
    return (
      <View accessibilityRole="text" style={[styles.reviewBanner, styles.reviewBannerRejected]}>
        <Text style={[styles.reviewIndicator, styles.reviewIndicatorRejected]}>!</Text>
        <Text style={styles.reviewText}>وضعیت تأیید برنامه فعلاً در دسترس نیست.</Text>
      </View>
    );
  }
  return (
    <View accessibilityRole="text" style={[styles.reviewBanner, styles.reviewBannerApproved]}>
      <Text style={[styles.reviewIndicator, styles.reviewIndicatorApproved]}>✓</Text>
      <Text style={styles.reviewText}>برنامه آماده اجراست</Text>
    </View>
  );
}

type PlanInlineNoticeVariant = "danger" | "info" | "offline" | "warning";

function PlanInlineNotice({
  message,
  variant,
}: {
  readonly message: string;
  readonly variant: PlanInlineNoticeVariant;
}) {
  const accentStyle = variant === "danger"
    ? styles.inlineNoticeDanger
    : variant === "offline" || variant === "warning" ? styles.inlineNoticeWarning : styles.inlineNoticeInfo;
  return (
    <View style={[styles.inlineNotice, accentStyle]}>
      <Text style={styles.inlineNoticeText}>{message}</Text>
    </View>
  );
}

function GenerationMethodSelector({
  error,
  saving,
  selected,
  onSelect,
}: {
  readonly error: string | null;
  readonly saving: boolean;
  readonly selected: WorkoutGenerationMethod;
  readonly onSelect: (method: WorkoutGenerationMethod) => void;
}) {
  return (
    <View style={styles.generationMethodSection}>
      <Text style={styles.selectorTitle}>می‌خوای برنامه‌ات چطور ساخته بشه؟</Text>
      <SegmentedControl
        accessibilityLabel="روش ساخت برنامه"
        disabled={saving}
        onChange={(value) => onSelect(value as WorkoutGenerationMethod)}
        options={[
          { label: "موتور داخلی", value: "fitician_coach" },
          { label: "هوش مصنوعی", value: "ai" },
        ]}
        selectedValue={selected}
      />
      {saving ? <Text style={styles.selectorHint}>در حال ذخیره…</Text> : null}
      {error ? <Text style={styles.selectorError}>{error}</Text> : null}
    </View>
  );
}

function PlanView({
  historical,
  plan,
  pending,
  timelineWorkout,
}: {
  readonly historical: boolean;
  readonly plan: WorkoutPlan;
  readonly pending: boolean;
  readonly timelineWorkout: TimelineWorkout | null;
}) {
  const router = useRouter();
  const { returned, openPicker } = usePlanPicker();
  const week = workoutWeek(plan.days, plan.is_preview === true);
  const requestedDay = !plan.is_preview && returned?.reason === "day" && returned.planId === plan.id ? returned.day : undefined;
  const presentation = timelineWorkout === null ? null : workoutTimelinePresentation(timelineWorkout);
  const focusedDayId = presentation?.focusedSession?.workout_day_id ?? null;
  const nextDayId = presentation?.nextSession?.workout_day_id ?? null;
  const [expandedDay, setExpandedDay] = useState<number | null>(() => (
    plan.days.find((day) => day.id === focusedDayId)?.day_number
      ?? plan.days[0]?.day_number
      ?? null
  ));
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const executable = isWorkoutPlanExecutable(plan, historical);
  const visibleWarnings = getUserVisibleWorkoutWarnings(plan.warnings);

  useEffect(() => {
    setActivePreviewId(null);
    setExpandedDay(
      requestedDay ?? week.find((slot) => slot.day?.id === focusedDayId)?.number
        ?? week[0]?.number
        ?? null,
    );
  }, [focusedDayId, plan.id, plan.is_preview, requestedDay]);

  function togglePreview(previewId: string): void {
    setActivePreviewId((current) => current === previewId ? null : previewId);
  }

  return (
    <View style={styles.planSection} testID={`workout-plan-view-${plan.id}`}>
      {plan.status === "failed" ? <PlanInlineNotice message="این نسخه با خطا ساخته شده و قابل اجرا نیست." variant="danger" /> : null}
      {!executable && plan.status === "active" && !historical && !pending && plan.coach_review?.state !== "pending_coach_review" ? (
        <PlanInlineNotice message="این برنامه هنوز برای اجرا آزاد نشده است." variant="warning" />
      ) : null}

      {plan.status === "failed" || plan.days.length === 0 ? null : (
        <View style={styles.scheduleSection}>
          <View style={styles.scheduleHeading}>
            <View style={styles.scheduleHeadingCopy}>
              <Text style={styles.sectionEyebrow}>برنامه هفتگی</Text>
              <Text style={styles.scheduleTitle}>روزهای تمرین تو</Text>
            </View>
          </View>
          <View style={styles.daysSection}>
            {week.map(({ day, number }) => day?.is_locked || (plan.is_preview && number > 1) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`روز ${formatPersianNumber(number)}، قفل`}
                key={number}
                onPress={() => openPicker({ product: "training", planId: plan.id, reason: "day", day: number, week: 1 })}
                style={[styles.dayCard, styles.secondaryDayCard, styles.lockedDay]}
                testID={`workout-day-${day?.id ?? number}`}
              >
                <AppIcon name="lock" size={20} />
                <Text style={styles.bodyText}>روز {formatPersianNumber(number)}</Text>
              </Pressable>
            ) : !day ? (
              <Pressable key={number} accessibilityRole="button" accessibilityState={{ expanded: expandedDay === number }}
                onPress={() => setExpandedDay(expandedDay === number ? null : number)} style={[styles.dayCard, styles.secondaryDayCard]}>
                <Text style={styles.bodyText}>روز {formatPersianNumber(number)} · استراحت</Text>
                {expandedDay === number && <Text style={styles.bodyText}>روز استراحت برنامهٔ تمرینی</Text>}
              </Pressable>
            ) : (
              <WorkoutDayCard
                day={day}
                activePreviewId={activePreviewId}
                expanded={expandedDay === number}
                focus={day.id === focusedDayId}
                key={day.day_number}
                onOpenExercise={(slug) => router.push({ pathname: "/member/exercises/[slug]", params: { slug } })}
                canReplace={executable && !pending && !plan.is_preview}
                onTogglePreview={togglePreview}
                showNext={day.id === nextDayId
                  && executable
                  && !historical
                  && (presentation?.state === "rest" || presentation?.state === "completed")}
                onToggle={() => {
                  setActivePreviewId(null);
                  setExpandedDay((current) => current === number ? null : number);
                }}
              />
            ))}
          </View>
        </View>
      )}

      {plan.ai_coach_program_explanation_fa ? (
        <Card style={styles.aiCard}>
          <Text style={styles.aiLabel}>توضیح فیتیشن کوچ</Text>
          <Text style={styles.bodyText}>{plan.ai_coach_program_explanation_fa}</Text>
        </Card>
      ) : null}

      {visibleWarnings.map((warning) => (
        <PlanInlineNotice key={warning} message={warning} variant="warning" />
      ))}
      {plan.body_analysis_provenance?.provisional === true ? (
        <PlanInlineNotice message="این برنامه از یافته‌های موقت تحلیل بدن استفاده کرده که هنوز به تأیید هر دو متخصص نرسیده است." variant="warning" />
      ) : null}
    </View>
  );
}

function WorkoutPlanTools({
  api,
  awaitingCoachApproval,
  connectivityStatus,
  cycleApi,
  fallbackDurationWeeks,
  pdfStore,
  plan,
}: {
  readonly api: ReturnType<typeof createWorkoutPlanApi>;
  readonly awaitingCoachApproval: boolean;
  readonly connectivityStatus: ConnectivityStatus;
  readonly cycleApi: ReturnType<typeof createWorkoutCycleApi>;
  readonly fallbackDurationWeeks: number;
  readonly pdfStore: ExpoWorkoutPlanPdfStore;
  readonly plan: WorkoutPlan | null;
}) {
  const router = useRouter();
  const [pdfError, setPdfError] = useState<unknown | null>(null);
  const feedbackController = useCompletionFeedbackController({
    api: cycleApi,
    awaitingCoachApproval,
    connectivityStatus,
    fallbackDurationWeeks,
    planId: plan?.id ?? null,
  });
  const toolsRowDirection = { direction: "rtl" as const, flexDirection: "row" as const };
  const toolDividerStyle = {
    borderRightColor: fiticianTokens.colors.line,
    borderRightWidth: 1,
  } as const;

  return (
    <View style={styles.toolsSection} testID="workout-plan-tools">
      <Text style={styles.toolsHeading}>ابزارهای برنامه</Text>
      <View style={styles.toolsContainer}>
        <View style={[styles.toolsRow, toolsRowDirection]} testID="workout-plan-tools-row">
          <WorkoutPdfTool
            api={api}
            onErrorChange={setPdfError}
            pdfStore={pdfStore}
            plan={plan}
          />
          <CompletionFeedbackToolCell controller={feedbackController} />
          <Pressable
            accessibilityLabel="Body Analysis"
            accessibilityRole="button"
            onPress={() => router.push("/member/body-analysis-history")}
            style={({ pressed }) => [styles.toolsCell, toolDividerStyle, pressed && styles.toolPressed]}
            testID="workout-plan-body-analysis-tool"
          >
            <AppIcon color={fiticianTokens.colors.aqua} name="progress" size={fiticianTokens.iconSize.md} />
            <Text style={styles.toolTitleEnglish}>Body Analysis</Text>
          </Pressable>
        </View>
        <CompletionFeedbackDetails controller={feedbackController} />
      </View>
      {pdfError !== null ? (
        <Notice
          compact
          message={mobileRequestErrorMessage(
            pdfError,
            "دانلود PDF کامل نشد. دوباره امتحان کن.",
            { audience: "member", context: "workout" },
          )}
          variant="danger"
        />
      ) : null}
    </View>
  );
}

function WorkoutPdfTool({
  api,
  onErrorChange,
  pdfStore,
  plan,
}: {
  readonly api: ReturnType<typeof createWorkoutPlanApi>;
  readonly onErrorChange: (error: unknown | null) => void;
  readonly pdfStore: ExpoWorkoutPlanPdfStore;
  readonly plan: WorkoutPlan | null;
}) {
  const planId = plan?.id ?? null;
  const { openPicker } = usePlanPicker();
  const preview = plan?.is_preview === true;
  const [pdfStatus, setPdfStatus] = useState<PdfStatus>("idle");
  const [storedPdf, setStoredPdf] = useState<StoredWorkoutPlanPdf | null>(null);
  const storageCheck = useRef<Promise<StoredWorkoutPlanPdf | null> | null>(null);
  const requestVersion = useRef(0);

  useEffect(() => {
    const version = requestVersion.current + 1;
    requestVersion.current = version;
    setStoredPdf(null);
    onErrorChange(null);
    if (planId === null || preview) {
      storageCheck.current = null;
      setPdfStatus("idle");
      return;
    }

    storageCheck.current = pdfStore.get(planId).catch(() => null);
    return () => { requestVersion.current += 1; };
  }, [onErrorChange, pdfStore, planId, preview]);

  async function openPdf(uri: string, version: number) {
    if (requestVersion.current !== version) return;
    await Linking.openURL(uri);
    onErrorChange(null);
    setPdfStatus("ready");
  }

  async function handlePress() {
    if (planId === null || pdfStatus === "downloading") return;
    if (preview) {
      openPicker({ product: "training", planId, reason: "pdf" });
      return;
    }
    const version = requestVersion.current;
    onErrorChange(false);
    setPdfStatus("downloading");
    try {
      const checkedPdf = storedPdf ?? (storageCheck.current === null ? null : await storageCheck.current);
      if (requestVersion.current !== version || planId !== plan?.id) return;
      if (checkedPdf !== null) {
        const verified = await api.get(planId);
        if (requestVersion.current !== version) return;
        if (verified.id !== planId || verified.is_preview !== false) {
          await pdfStore.remove(planId);
          setStoredPdf(null);
          setPdfStatus("idle");
          openPicker({ product: "training", planId, reason: "pdf" });
          return;
        }
        setStoredPdf(checkedPdf);
        await openPdf(checkedPdf.uri, version);
        return;
      }

      const downloaded = await api.downloadPdf(planId);
      const stored = await pdfStore.save(planId, downloaded);
      if (requestVersion.current !== version || planId !== plan?.id) return;
      setStoredPdf(stored);
      await openPdf(stored.uri, version);
    } catch (error) {
      if (requestVersion.current !== version) return;
      setPdfStatus("error");
      if (error instanceof ApiError && error.code === "ENTITLEMENT_REQUIRED") {
        await pdfStore.remove(planId).catch(() => undefined);
        setStoredPdf(null);
        setPdfStatus("idle");
        openPicker({ product: "training", planId, reason: "pdf" });
        return;
      }
      onErrorChange(error);
    }
  }

  const downloading = pdfStatus === "downloading";
  return (
    <Pressable
      accessibilityLabel="دانلود PDF"
      accessibilityRole="button"
      accessibilityState={{ busy: downloading, disabled: planId === null || downloading }}
      disabled={planId === null || downloading}
      onPress={() => void handlePress()}
      style={({ pressed }) => [styles.toolsCell, pressed && styles.toolPressed]}
      testID="workout-plan-pdf-tool"
    >
      <AppIcon color={fiticianTokens.colors.aqua} name={preview ? "lock" : "document"} size={fiticianTokens.iconSize.md} />
      <Text style={styles.toolTitle}>دانلود PDF</Text>
      <Text numberOfLines={2} style={styles.toolSubtitle}>
        {downloading ? "در حال آماده‌سازی PDF…" : "دریافت نسخه فارسی برنامه"}
      </Text>
    </Pressable>
  );
}

export function getWorkoutDayDisplayTitle(day: WorkoutDay): string {
  const title = (day.title_fa || day.title_en).trim();
  return title.replace(/^(?:روز|Day)\s+[0-9۰-۹٠-٩]+\s*:\s*/u, "").trim();
}

function WorkoutDayCard({
  activePreviewId,
  day,
  expanded,
  focus,
  onOpenExercise,
  canReplace,
  onTogglePreview,
  showNext,
  onToggle,
}: {
  readonly activePreviewId: string | null;
  readonly day: WorkoutDay;
  readonly expanded: boolean;
  readonly focus: boolean;
  readonly onOpenExercise: (slug: string) => void;
  readonly canReplace?: boolean;
  readonly onTogglePreview: (previewId: string) => void;
  readonly showNext: boolean;
  readonly onToggle: () => void;
}) {
  const [hasExpanded, setHasExpanded] = useState(expanded);
  useEffect(() => {
    if (expanded) setHasExpanded(true);
  }, [expanded]);
  const mainExercises = day.exercises.filter((item) => item.section !== "core");
  const coreExercises = day.exercises.filter((item) => item.section === "core");
  const leadExercise = mainExercises[0] ?? day.exercises[0];
  const leadName = leadExercise?.exercise.name_fa || leadExercise?.exercise.name_en || "";
  const leadPreviewId = `${day.day_number}:lead`;
  const displayTitle = getWorkoutDayDisplayTitle(day);
  return (
    <View
      accessibilityState={{ expanded, selected: focus }}
      style={[styles.dayCard, focus ? styles.focusDayCard : styles.secondaryDayCard, expanded && styles.dayCardExpanded]}
      testID={`workout-day-${day.id}`}
    >
      <Pressable
        accessibilityLabel={`روز ${formatPersianNumber(day.day_number, { maximumFractionDigits: 0 })}: ${displayTitle}`}
        accessibilityRole="button"
        accessibilityState={{ expanded, selected: focus }}
        onPress={onToggle}
        style={({ pressed }) => [pressed && styles.dayCardPressed]}
      >
        <View style={[styles.daySummary, focus ? styles.focusDaySummary : styles.secondaryDaySummary]}>
          {focus && leadExercise ? (
            <Pressable
              accessibilityLabel={leadExercise.exercise.media_type === "video"
                ? `${activePreviewId === leadPreviewId ? "توقف" : "پخش"} پیش‌نمایش جلسه ${leadName}`
                : `باز کردن راهنمای ${leadName}`}
              accessibilityRole="button"
              onPress={(event) => {
                event.stopPropagation();
                if (leadExercise.exercise.media_type === "video") {
                  onTogglePreview(leadPreviewId);
                } else {
                  onOpenExercise(leadExercise.exercise.slug);
                }
              }}
              style={({ pressed }) => [styles.dayMediaButton, pressed && styles.mediaPressed]}
            >
              <ExerciseMedia
                accessibilityLabel={`پیش‌نمایش ${leadExercise.exercise.name_fa || leadExercise.exercise.name_en}`}
                autoplay={activePreviewId === leadPreviewId}
                compact
                deferVideo
                mediaType={leadExercise.exercise.media_type}
                name={leadExercise.exercise.name_fa || leadExercise.exercise.name_en}
                path={leadExercise.exercise.media_path}
                style={styles.focusDayMedia}
                videoActive={activePreviewId === leadPreviewId}
              />
              {activePreviewId === leadPreviewId ? null : (
                <View pointerEvents="none" style={styles.dayMediaBadge}>
                  <AppIcon color={fiticianTokens.colors.ink} name="play" size={fiticianTokens.iconSize.sm} />
                </View>
              )}
            </Pressable>
          ) : null}
          <View style={[styles.dayNumberBox, focus ? styles.focusDayNumber : styles.secondaryDayNumber]}>
            <Text style={styles.dayNumber}>{formatPersianNumber(day.day_number, { maximumFractionDigits: 0, useGrouping: false }).padStart(2, "۰")}</Text>
          </View>
          <View style={styles.dayHeadingCopy}>
            {showNext ? <Text style={styles.nextSessionLabel}>جلسه بعد</Text> : null}
            <Text numberOfLines={focus ? 2 : 1} style={[styles.dayTitle, !focus && styles.secondaryDayTitle]}>
              روز {formatPersianNumber(day.day_number, { maximumFractionDigits: 0 })}: {displayTitle}
            </Text>
            <Text numberOfLines={1} style={styles.dayMeta}>
              {focus && leadExercise ? `${leadName} · ` : ""}{formatPersianNumber(day.estimated_duration_minutes, { maximumFractionDigits: 0 })} دقیقه
            </Text>
          </View>
          <AppIcon
            accessibilityLabel={expanded ? "بستن جزئیات روز" : "باز کردن جزئیات روز"}
            color={fiticianTokens.colors.aqua}
            name={expanded ? "chevronUp" : "chevronDown"}
            size={fiticianTokens.iconSize.md}
          />
        </View>
      </Pressable>
      {expanded || hasExpanded ? (
        <View style={[styles.dayDetails, !expanded && { display: "none" }]}>
          {day.ai_coach_explanation_fa ? (
            <Notice message={day.ai_coach_explanation_fa} title="توضیح این جلسه" variant="info" />
          ) : null}
          {cardioGuidance(day.cardio, languageForDirection()) ? <Text style={styles.exerciseNote}>{cardioGuidance(day.cardio, languageForDirection())}</Text> : null}
          {mainExercises.map((exercise) => (
            <WorkoutExerciseRow
              exercise={exercise}
              key={exercise.id}
              onOpen={() => onOpenExercise(exercise.exercise.slug)}
              onOpenAlternative={onOpenExercise}
              canReplace={canReplace}
              onTogglePreview={onTogglePreview}
              videoActive={activePreviewId === exercise.id}
            />
          ))}
          {coreExercises.length > 0 ? (
            <View style={styles.exerciseSection}>
              <Text style={styles.exerciseSectionTitle}>بخش مرکزی بدن</Text>
              {coreExercises.map((exercise) => (
                <WorkoutExerciseRow
                  exercise={exercise}
                  key={exercise.id}
                  onOpen={() => onOpenExercise(exercise.exercise.slug)}
                  onOpenAlternative={onOpenExercise}
                  canReplace={canReplace}
                  onTogglePreview={onTogglePreview}
                  videoActive={activePreviewId === exercise.id}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function formatExerciseNumber(value: number): string {
  return formatPersianNumber(value, { maximumFractionDigits: 0, useGrouping: false });
}

function formatExerciseRange(
  min: number | null | undefined,
  max: number | null | undefined,
  suffix = "",
): string | null {
  const lower = min ?? max;
  if (lower === null || lower === undefined) return null;
  const upper = max ?? lower;
  return `${formatExerciseNumber(lower)}–${formatExerciseNumber(upper)}${suffix}`;
}

function WorkoutExerciseRow({
  exercise,
  onOpen,
  onOpenAlternative,
  canReplace,
  onTogglePreview,
  videoActive,
}: {
  readonly exercise: WorkoutPlanExercise;
  readonly onOpen: () => void;
  readonly onOpenAlternative: (slug: string) => void;
  readonly canReplace?: boolean;
  readonly onTogglePreview: (previewId: string) => void;
  readonly videoActive: boolean;
}) {
  const language = languageForDirection();
  const actionCopy = language === "en"
    ? { alternatives: "View alternatives", detail: "View exercise details" }
    : { alternatives: "حرکت جایگزین", detail: "مشاهده جزئیات حرکت" };
  const [alternativesExpanded, setAlternativesExpanded] = useState(false);
  const prescriptionLabel = exercise.prescription_mode === "duration" ? "زمان" : "تکرار";
  const prescriptionValue = exercise.prescription_mode === "duration"
    ? formatExerciseRange(exercise.duration_min_seconds, exercise.duration_max_seconds, "ث")
    : formatExerciseRange(exercise.reps_min, exercise.reps_max);

  return (
    <View testID={`workout-exercise-${exercise.id}`}>
      <View style={styles.exerciseRow}>
        <Pressable
          accessibilityLabel={exercise.exercise.media_type === "video"
            ? `${videoActive ? "توقف" : "پخش"} پیش‌نمایش ${exercise.exercise.name_fa || exercise.exercise.name_en}`
            : `باز کردن راهنمای ${exercise.exercise.name_fa || exercise.exercise.name_en}`}
          accessibilityRole="button"
          onPress={(event) => {
            event.stopPropagation();
            if (exercise.exercise.media_type === "video") {
              onTogglePreview(exercise.id);
            } else {
              onOpen();
            }
          }}
          style={({ pressed }) => [styles.exerciseMediaButton, pressed && styles.mediaPressed]}
          testID={`workout-exercise-preview-${exercise.id}`}
        >
          <ExerciseMedia
            accessibilityLabel={`پیش‌نمایش ${exercise.exercise.name_fa || exercise.exercise.name_en}`}
            autoplay={videoActive}
            compact
            deferVideo
            mediaType={exercise.exercise.media_type}
            name={exercise.exercise.name_fa || exercise.exercise.name_en}
            path={exercise.exercise.media_path}
            style={styles.exerciseMedia}
            videoActive={videoActive}
          />
          {videoActive ? null : (
            <View pointerEvents="none" style={styles.exerciseMediaBadge}>
              <AppIcon color={fiticianTokens.colors.ink} name="play" size={fiticianTokens.iconSize.sm} />
            </View>
          )}
        </Pressable>
        <View style={styles.exerciseCopy}>
          <Text style={styles.exerciseTitle}>{exercise.exercise.name_fa || exercise.exercise.name_en}</Text>
          <View style={styles.exerciseStatsRow}>
            {exercise.sets === null || exercise.sets === undefined ? null : (
              <View style={styles.exerciseStat}>
                <Text style={styles.exerciseStatLabel}>ست</Text>
                <Text style={styles.exerciseStatValue}>{formatExerciseNumber(exercise.sets)}</Text>
              </View>
            )}
            {prescriptionValue === null ? null : (
              <View style={styles.exerciseStat}>
                <Text style={styles.exerciseStatLabel}>{prescriptionLabel}</Text>
                <Text style={styles.exerciseStatValue}>{prescriptionValue}</Text>
              </View>
            )}
            {exercise.rest_seconds === null || exercise.rest_seconds === undefined ? null : (
              <View style={styles.exerciseStat}>
                <Text style={styles.exerciseStatLabel}>استراحت</Text>
                <Text style={styles.exerciseStatValue}>{formatExerciseNumber(exercise.rest_seconds)}ث</Text>
              </View>
            )}
            {exercise.rir === null || exercise.rir === undefined ? null : (
              <View style={styles.exerciseStat}>
                <Text style={styles.exerciseStatLabel}>RIR</Text>
                <Text style={styles.exerciseStatValue}>{formatExerciseNumber(exercise.rir)}</Text>
              </View>
            )}
          </View>
          {(language === "en" ? exercise.notes_en : exercise.notes_fa) ? <Text style={styles.exerciseNote}>{language === "en" ? exercise.notes_en : exercise.notes_fa}</Text> : null}
          <Pressable
            accessibilityLabel={actionCopy.detail}
            accessibilityRole="link"
            hitSlop={fiticianTokens.spacing[1]}
            onPress={(event) => {
              event.stopPropagation();
              onOpen();
            }}
            style={({ pressed }) => [styles.exerciseAction, pressed && styles.exerciseActionPressed]}
          >
            <Text style={[styles.exerciseActionText, language === "en" && styles.exerciseActionTextEnglish]}>
              {actionCopy.detail}
            </Text>
          </Pressable>
          {exercise.alternatives.length > 0 ? (
            <>
              <Pressable
                accessibilityLabel={actionCopy.alternatives}
                accessibilityRole="button"
                accessibilityState={{ expanded: alternativesExpanded }}
                hitSlop={fiticianTokens.spacing[1]}
                onPress={(event) => {
                  event?.stopPropagation();
                  if (canReplace) {
                    setAlternativesExpanded(true);
                    return;
                  }
                  setAlternativesExpanded((expanded) => !expanded);
                }}
                style={({ pressed }) => [styles.exerciseAction, pressed && styles.exerciseActionPressed]}
              >
                <Text style={[styles.exerciseActionText, language === "en" && styles.exerciseActionTextEnglish]}>
                  {actionCopy.alternatives}
                </Text>
                <AppIcon
                  color={fiticianTokens.colors.aqua}
                  name={alternativesExpanded ? "chevronUp" : "chevronDown"}
                  size={fiticianTokens.iconSize.sm}
                />
              </Pressable>
              {!canReplace && alternativesExpanded ? (
                <ReadOnlyAlternativeList
                  alternatives={exercise.alternatives}
                  language={language}
                  onOpenAlternative={onOpenAlternative}
                />
              ) : null}
            </>
          ) : null}
        </View>
      </View>
      {canReplace && alternativesExpanded ? <WorkoutExerciseReplacementFlow item={exercise} /> : null}
    </View>
  );
}

function ReadOnlyAlternativeList({
  alternatives,
  language,
  onOpenAlternative,
}: {
  readonly alternatives: WorkoutPlanExercise["alternatives"];
  readonly language: MobileLanguage;
  readonly onOpenAlternative: (slug: string) => void;
}) {
  return (
    <View style={styles.readOnlyAlternatives} testID="workout-read-only-alternatives">
      {alternatives.map((alternative) => {
        const name = language === "en"
          ? alternative.exercise.name_en || alternative.exercise.name_fa
          : alternative.exercise.name_fa || alternative.exercise.name_en;
        const reason = language === "en" ? alternative.reason_en : alternative.reason_fa;
        return (
          <View key={alternative.exercise.id} style={styles.readOnlyAlternative}>
            <Pressable
              accessibilityLabel={name}
              accessibilityRole="link"
              onPress={(event) => {
                event?.stopPropagation();
                onOpenAlternative(alternative.exercise.slug);
              }}
              style={styles.readOnlyAlternativeLink}
            >
              <Text
                style={[
                  styles.readOnlyAlternativeName,
                  language === "en" && styles.readOnlyAlternativeNameEnglish,
                ]}
              >
                {name}
              </Text>
            </Pressable>
            {reason ? (
              <Text
                style={[
                  styles.readOnlyAlternativeReason,
                  language === "en" && styles.readOnlyAlternativeReasonEnglish,
                ]}
              >
                {reason}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function WorkoutHistory({
  currentPlanId,
  deletionError,
  deletingPlanId,
  history,
  historyState,
  onDelete,
  onRetry,
  onReturnToCurrent,
  onSelect,
  isViewingHistorical,
  selectedPlanId,
}: {
  readonly currentPlanId: string | null;
  readonly deletionError: string | null;
  readonly deletingPlanId: string | null;
  readonly history: readonly WorkoutPlanVersionSummary[];
  readonly historyState: MobileViewState<WorkoutPlanVersionSummary[]>;
  readonly onDelete: (version: WorkoutPlanVersionSummary) => void;
  readonly onRetry: () => void;
  readonly onReturnToCurrent: () => void;
  readonly onSelect: (version: WorkoutPlanVersionSummary) => void;
  readonly isViewingHistorical: boolean;
  readonly selectedPlanId: string | null;
}) {
  const versions = history.filter(
    (version) => version.status !== "pending_review" && version.id !== currentPlanId,
  );
  if (historyState.status === "loading") return <Skeleton height={120} />;
  if (historyState.status === "error" && history.length === 0) {
    return <Notice actionLabel="تلاش دوباره" message={historyState.error.message} onAction={onRetry} variant="danger" />;
  }
  if (historyState.status === "offline" && history.length === 0) {
    return <Notice message="تاریخچهٔ برنامه در حالت آفلاین در دسترس نیست." variant="offline" />;
  }
  if (versions.length === 0 && !isViewingHistorical) return null;

  return (
    <View testID="workout-history" style={styles.historySection}>
      <View style={styles.historyHeader}>
        <Text style={styles.sectionTitle}>تاریخچهٔ برنامه‌ها</Text>
        {isViewingHistorical ? (
          <Pressable accessibilityRole="button" onPress={onReturnToCurrent} style={styles.returnCurrentButton}>
            <Text style={styles.returnCurrentText}>بازگشت به برنامه فعلی</Text>
          </Pressable>
        ) : null}
      </View>
      {historyState.status === "offline" ? <Notice message="فهرست تاریخچه تازه‌سازی نشده است." variant="offline" /> : null}
      {deletionError !== null ? <Notice message={deletionError} variant="danger" /> : null}
      {versions.map((version) => (
        <View key={version.id} style={styles.historyItem}>
          <Card
            onPress={() => onSelect(version)}
            style={styles.historyCard}
            variant={selectedPlanId === version.id ? "raised" : "interactive"}
          >
            <View style={styles.historyRow}>
              <View style={styles.historyCopy}>
                <Text style={styles.historyTitle}>{historyLabel(version)}</Text>
                <Text style={styles.historyDate}>{formatDate(version.created_at)}</Text>
              </View>
              <Text style={styles.historyState}>{version.is_active ? "فعال" : "آرشیو"}</Text>
            </View>
          </Card>
          {isDeletableWorkoutPlanVersion(version) ? (
            <Pressable
              accessibilityLabel="حذف نسخه قدیمی برنامه"
              accessibilityRole="button"
              accessibilityState={{ busy: deletingPlanId === version.id, disabled: deletingPlanId === version.id }}
              disabled={deletingPlanId === version.id}
              onPress={() => onDelete(version)}
              style={({ pressed }) => [styles.historyDeleteButton, pressed && styles.mediaPressed]}
            >
              <AppIcon color={fiticianTokens.colors.danger} name="delete" size={fiticianTokens.iconSize.sm} />
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function PlanSkeleton() {
  return (
    <View style={styles.skeletonGroup}>
      <Skeleton height={150} />
      <Skeleton height={110} />
      <Skeleton height={110} />
    </View>
  );
}

function viewData<TData>(state: MobileViewState<TData>): TData | undefined {
  if (state.status === "loading") return undefined;
  return "data" in state ? state.data : undefined;
}

function historyLabel(version: WorkoutPlanVersionSummary): string {
  if (version.coach_review.state === "coach_approved") return "نسخهٔ تأییدشده توسط مربی";
  if (version.coach_review.state === "coach_rejected") return "نسخهٔ برگشت‌داده‌شده برای اصلاح";
  if (version.status === "failed") return "نسخهٔ ناموفق";
  if (version.status === "active") return "نسخهٔ فعال";
  return "نسخهٔ اولیه";
}

function isDeletableWorkoutPlanVersion(version: WorkoutPlanVersionSummary): boolean {
  return version.status === "superseded" || version.status === "failed";
}

function formatDate(value: string): string {
  return formatTehranDateTime(value);
}

function useConnectivityStatus(): ConnectivityStatus {
  const [status, setStatus] = useState<ConnectivityStatus>(connectivityMonitor.getSnapshot().status);
  useEffect(() => connectivityMonitor.subscribe((snapshot) => setStatus(snapshot.status)), []);
  return status;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  const normalized = candidate?.trim();
  return normalized === "" ? undefined : normalized;
}

const styles = StyleSheet.create({
  lockedDay: { opacity: 0.75, padding: 14, gap: 6 },
  executionGuide: {
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    borderColor: fiticianTokens.colors.line,
    backgroundColor: fiticianTokens.colors.surface,
    borderRightWidth: 3,
    borderRightColor: fiticianTokens.colors.coral,
  },
  executionGuideEnglish: {
    borderRightWidth: 1,
    borderRightColor: fiticianTokens.colors.line,
    borderLeftWidth: 3,
    borderLeftColor: fiticianTokens.colors.coral,
  },
  executionGuideHeader: {
    direction: "rtl",
    flexDirection: "row",
    alignItems: "center",
    gap: fiticianTokens.spacing[2],
    minHeight: 48,
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingVertical: fiticianTokens.spacing[2],
    borderRadius: fiticianTokens.radii.medium,
  },
  executionGuideHeaderEnglish: { direction: "ltr" },
  executionGuideHeaderPressed: { backgroundColor: fiticianTokens.colors.surfaceSubtle },
  executionGuideTitle: {
    flex: 1,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    lineHeight: 28,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  executionGuideBody: {
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingBottom: fiticianTokens.spacing[4],
    gap: fiticianTokens.spacing[2],
  },
  executionGuideTitleEnglish: {
    fontFamily: fiticianTokens.typography.fontFamily.displayEnglish,
    textAlign: "left",
    writingDirection: "ltr",
  },
  executionGuideLine: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 12,
    lineHeight: 20,
    textAlign: "right",
    writingDirection: "rtl",
  },
  executionGuideLineEnglish: { fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish, textAlign: "left", writingDirection: "ltr" },
  aiCard: {
    borderColor: fiticianTokens.colors.aqua,
    gap: fiticianTokens.spacing[2],
  },
  contextCell: {
    alignItems: "center",
    flex: 1,
    gap: 2,
    justifyContent: "center",
    minWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 10,
  },
  contextCellDivided: {
    borderRightColor: fiticianTokens.colors.line,
    borderRightWidth: 1,
  },
  contextLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    lineHeight: 14,
    textAlign: "center",
    writingDirection: "rtl",
  },
  contextStrip: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    flexDirection: "row",
    minWidth: 0,
    overflow: "hidden",
    width: "100%",
  },
  contextValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 11,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 15,
    textAlign: "center",
    writingDirection: "rtl",
  },
  contextValueActive: {
    color: fiticianTokens.colors.aqua,
  },
  contextValueInactive: {
    color: fiticianTokens.colors.muted,
  },
  contextValuePending: {
    color: fiticianTokens.colors.amber,
  },
  dayCardPressed: {
    opacity: 0.9,
  },
  dayNumberBox: {
    alignItems: "center",
    aspectRatio: 1,
    borderColor: fiticianTokens.colors.line,
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: "center",
    width: 40,
  },
  daySummary: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minWidth: 0,
  },
  durationBadge: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: "center",
    minWidth: 60,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  durationLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    lineHeight: 14,
    textAlign: "center",
    writingDirection: "rtl",
  },
  durationValue: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: 22,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    lineHeight: 24,
    textAlign: "center",
    writingDirection: "ltr",
  },
  exerciseSection: {
    borderTopColor: fiticianTokens.colors.line,
    borderTopWidth: 1,
    gap: fiticianTokens.spacing[2],
    paddingTop: fiticianTokens.spacing[2],
  },
  exerciseSectionTitle: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  focusDayCard: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    elevation: fiticianTokens.shadows.focus.elevation,
    shadowColor: fiticianTokens.shadows.focus.color,
    shadowOffset: fiticianTokens.shadows.focus.offset,
    shadowOpacity: fiticianTokens.shadows.focus.opacity,
    shadowRadius: fiticianTokens.shadows.focus.radius,
  },
  focusDayMedia: {
    borderRadius: 11,
    height: 86,
    minHeight: 0,
    width: 94,
  },
  focusDayNumber: {
    backgroundColor: fiticianTokens.colors.surfaceHighlight,
  },
  focusDaySummary: {
    minHeight: 112,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  generationMethodSection: {
    gap: fiticianTokens.spacing[2],
    marginTop: fiticianTokens.spacing[1],
  },
  inlineNotice: {
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  inlineNoticeDanger: {
    borderRightColor: fiticianTokens.colors.coral,
  },
  inlineNoticeInfo: {
    borderRightColor: fiticianTokens.colors.aqua,
  },
  inlineNoticeText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 19,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  inlineNoticeWarning: {
    borderRightColor: fiticianTokens.colors.amber,
  },
  nextSessionLabel: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 14,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pageHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "space-between",
    marginBottom: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  planControlsSection: {
    gap: fiticianTokens.spacing[2],
    marginBottom: fiticianTokens.spacing[1],
  },
  pageHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  pageTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h2,
    lineHeight: 32,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pendingReviewCard: {
    borderColor: fiticianTokens.colors.amber,
    borderRightColor: fiticianTokens.colors.amber,
    borderRightWidth: 3,
    gap: fiticianTokens.spacing[3],
  },
  pendingReviewHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
  },
  pendingReviewIcon: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
    borderRadius: 999,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  pendingReviewCopy: {
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  pendingReviewTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 24,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pendingReviewBody: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planOverview: {
    gap: fiticianTokens.spacing[2],
  },
  planSection: {
    gap: fiticianTokens.spacing[3],
  },
  reviewBanner: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 8,
    width: "100%",
  },
  reviewBannerApproved: {
    borderRightColor: fiticianTokens.colors.aqua,
  },
  reviewBannerHistory: {
    borderRightColor: fiticianTokens.colors.coral,
  },
  reviewBannerRejected: {
    borderRightColor: fiticianTokens.colors.coral,
  },
  reviewCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  reviewIndicator: {
    borderColor: fiticianTokens.colors.coral,
    borderRadius: 999,
    borderWidth: 2,
    flexShrink: 0,
    height: 22,
    width: 22,
  },
  reviewIndicatorApproved: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.success,
    color: fiticianTokens.colors.success,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: 15,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    lineHeight: 19,
    textAlign: "center",
    writingDirection: "ltr",
  },
  reviewIndicatorRejected: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.coral,
    color: fiticianTokens.colors.coral,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: 15,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    lineHeight: 19,
    textAlign: "center",
    writingDirection: "ltr",
  },
  reviewNote: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  reviewText: {
    color: fiticianTokens.colors.ink,
    flexShrink: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  readOnlyNotice: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  scheduleHeading: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "space-between",
    marginBottom: fiticianTokens.spacing[2],
    minWidth: 0,
  },
  scheduleHeadingCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  scheduleSection: {
    marginTop: fiticianTokens.spacing[1],
  },
  scheduleTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    lineHeight: 28,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  updateButton: {
    borderRadius: fiticianTokens.radii.pill,
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  secondaryDayCard: {
    backgroundColor: fiticianTokens.colors.surface,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    elevation: fiticianTokens.shadows.card.elevation,
    minHeight: 62,
    shadowColor: fiticianTokens.shadows.card.color,
    shadowOffset: fiticianTokens.shadows.card.offset,
    shadowOpacity: fiticianTokens.shadows.card.opacity,
    shadowRadius: fiticianTokens.shadows.card.radius,
  },
  secondaryDayNumber: {
    backgroundColor: fiticianTokens.colors.surfaceHighlight,
  },
  secondaryDaySummary: {
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  secondaryDayTitle: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  selectorError: {
    color: fiticianTokens.colors.coral,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  selectorHint: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  selectorTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  aiLabel: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  bodyText: {
    color: fiticianTokens.colors.mist,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    lineHeight: 27,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayCard: {
    minWidth: 0,
    overflow: "hidden",
  },
  dayCardExpanded: {
    borderColor: fiticianTokens.colors.lineStrong,
  },
  dayMediaBadge: {
    alignItems: "center",
    backgroundColor: "rgba(2,6,7,0.70)",
    borderRadius: fiticianTokens.radii.pill,
    bottom: 7,
    height: 26,
    justifyContent: "center",
    position: "absolute",
    right: 7,
    width: 26,
  },
  dayMediaButton: {
    borderRadius: fiticianTokens.radii.medium,
    height: 86,
    overflow: "hidden",
    position: "relative",
    width: 94,
  },
  dayDetails: {
    borderTopColor: fiticianTokens.colors.line,
    borderTopWidth: 1,
    gap: fiticianTokens.spacing[3],
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  daysSection: {
    gap: 9,
  },
  dayHeadingCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  dayMeta: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayNumber: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: 17,
    lineHeight: 24,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  emptyBody: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    lineHeight: 26,
    textAlign: "center",
    writingDirection: "rtl",
  },
  exerciseCopy: {
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  exerciseActionPressed: {
    opacity: 0.78,
  },
  exerciseAction: {
    alignItems: "center",
    alignSelf: "flex-start",
    flexDirection: "row",
    gap: fiticianTokens.spacing[1],
    paddingVertical: 2,
  },
  exerciseActionText: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 18,
    textAlign: "auto",
    textDecorationLine: "underline",
    writingDirection: "rtl",
  },
  exerciseActionTextEnglish: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    textAlign: "left",
    writingDirection: "ltr",
  },
  exerciseMedia: {
    borderRadius: fiticianTokens.radii.medium,
    flexShrink: 0,
    height: 68,
    minHeight: 0,
    width: 76,
  },
  exerciseMediaBadge: {
    alignItems: "center",
    backgroundColor: "rgba(2,6,7,0.70)",
    borderRadius: fiticianTokens.radii.pill,
    bottom: 7,
    height: 26,
    justifyContent: "center",
    position: "absolute",
    right: 7,
    width: 26,
  },
  exerciseMediaButton: {
    borderRadius: fiticianTokens.radii.medium,
    flexShrink: 0,
    height: 68,
    overflow: "hidden",
    position: "relative",
    width: 76,
  },
  exerciseNote: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exerciseRow: {
    alignItems: "flex-start",
    borderBottomColor: fiticianTokens.colors.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    minWidth: 0,
    paddingBottom: fiticianTokens.spacing[3],
    paddingTop: fiticianTokens.spacing[1],
  },
  readOnlyAlternatives: {
    borderRightColor: fiticianTokens.colors.aqua,
    borderRightWidth: 2,
    gap: fiticianTokens.spacing[1],
    marginTop: fiticianTokens.spacing[1],
    paddingRight: fiticianTokens.spacing[2],
  },
  readOnlyAlternative: {
    gap: fiticianTokens.spacing[1],
  },
  readOnlyAlternativeLink: {
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  readOnlyAlternativeName: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 18,
    textAlign: "auto",
    textDecorationLine: "underline",
    writingDirection: "rtl",
  },
  readOnlyAlternativeNameEnglish: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    textAlign: "left",
    writingDirection: "ltr",
  },
  readOnlyAlternativeReason: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  readOnlyAlternativeReasonEnglish: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    textAlign: "left",
    writingDirection: "ltr",
  },
  exerciseStat: {
    alignItems: "baseline",
    flexDirection: "row",
    flexShrink: 0,
    gap: 2,
  },
  exerciseStatLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 17,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exerciseStatValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  exerciseStatsRow: {
    alignItems: "baseline",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    minWidth: 0,
  },
  exerciseTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.lg,
    lineHeight: 26,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  historyCard: {
    gap: fiticianTokens.spacing[2],
    flex: 1,
  },
  historyDeleteButton: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.danger,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingHorizontal: fiticianTokens.spacing[3],
  },
  historyItem: {
    alignItems: "stretch",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
  },
  historyCopy: {
    flex: 1,
    gap: fiticianTokens.spacing[1],
  },
  historyDate: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  historyRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "space-between",
  },
  historyHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
    justifyContent: "space-between",
  },
  historySection: {
    gap: fiticianTokens.spacing[3],
    marginTop: fiticianTokens.spacing[5],
  },
  returnCurrentButton: {
    borderColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  returnCurrentText: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "center",
    writingDirection: "rtl",
  },
  historyState: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  historyTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  mediaPressed: {
    opacity: 0.78,
    transform: [{ scale: fiticianTokens.motion.pressedScale }],
  },
  screen: {
    gap: fiticianTokens.spacing[3],
    paddingBottom: fiticianTokens.spacing[7],
    paddingTop: fiticianTokens.spacing[3],
  },
  sectionEyebrow: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  sectionTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    lineHeight: 28,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  skeletonGroup: {
    gap: fiticianTokens.spacing[3],
  },
  toolPressed: {
    opacity: 0.78,
  },
  toolSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    lineHeight: 14,
    textAlign: "center",
    writingDirection: "rtl",
  },
  toolTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 16,
    textAlign: "center",
    writingDirection: "rtl",
  },
  toolTitleEnglish: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 16,
    textAlign: "center",
    writingDirection: "ltr",
  },
  toolsCell: {
    alignItems: "center",
    flex: 1,
    gap: 2,
    justifyContent: "center",
    minHeight: 80,
    minWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  toolsContainer: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    overflow: "hidden",
    width: "100%",
  },
  toolsHeading: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 18,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  toolsRow: {
    minHeight: 80,
    width: "100%",
  },
  toolsSection: {
    gap: fiticianTokens.spacing[1],
    marginTop: fiticianTokens.spacing[2],
    width: "100%",
  },
});
