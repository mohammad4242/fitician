import { completePlanOperation, pendingPlanOperation } from "../billing/planUpgrade";
import { useAuthIsAdmin } from "../auth/AuthContext";
import {
  memberWorkoutPlan,
  resolveSharedWorkoutGenerationFeedback,
  workoutWeek,
  type WorkoutGenerationAction,
  type WorkoutGenerationResultShape,
} from "@fitician/core/workouts";
import { PlanPickerProvider, usePlanPicker, usePlanReturn } from "../billing/PlanPicker";
import { ConversationPanel } from "../communication/ConversationPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { ApiError, resolveAppError, workoutExecutionGuidance, cardioGuidance, formatIsoDate, formatPersianDateWithWeekday, formatTehranDateTimeForLocale } from "@fitician/core";
import { localIsoDate, resolvedIanaTimeZone } from "@fitician/core/local-date";

import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { AppIcon, type IconName } from "../../shared/AppIcon";
import { GenerationProgressCard, type GenerationProgressCardStatus } from "../../shared/GenerationProgressCard";
import { PersianDatePicker } from "../../shared/PersianDatePicker";
import { useEntitlements } from "../entitlements/EntitlementContext";
import { getProfile, updateProfile } from "../profile/api";
import type { WorkoutGenerationMethod } from "../profile/types";
import { ExerciseMedia } from "../exercises/ExerciseMedia";
import { getProgramTimelineToday } from "../programTimeline/api";
import type { ProgramTimelineToday, TimelineWorkoutSession, WorkoutTimelineState } from "../programTimeline/types";
import {
  completeWorkoutSession,
  downloadWorkoutPlanPdf,
  deleteWorkoutPlan,
  generateWorkoutPlan,
  getAiConnectivity,
  getActiveWorkoutPlan,
  getCurrentWorkoutCycle,
  getWorkoutPlan,
  getWorkoutPlanHistory,
  recordExerciseReplacement,
  rescheduleWorkoutSession,
  skipWorkoutSession,
  startWorkoutCycle,
} from "./api";
import { WorkoutGenerationNotice } from "./WorkoutGenerationNotice";
import { WeeklyCheckInCard } from "./WeeklyCheckInCard";
import { EndCycleFeedbackCard } from "./EndCycleFeedbackCard";
import { CoachVideoReviewSection } from "./CoachVideoReviewSection";
import { formatPrescriptionTarget } from "./prescriptionFormatter";
import {
  acceptMemberWorkoutReview,
  getCurrentMemberWorkoutReview,
  rejectMemberWorkoutReview,
} from "../workoutReviews/api";
import { ApprovedCoachChangesRow, MemberWorkoutReviewCard } from "../workoutReviews/MemberWorkoutReviewCard";
import type { WorkoutReviewMemberDetail } from "../workoutReviews/types";
import type {
  WorkoutExerciseReplacementReason,
  WorkoutExerciseReplacementScope,
  WorkoutPlan,
  WorkoutPlanExercise,
  WorkoutPlanVersionSummary,
} from "./types";
import "./workoutPlan.css";

type GenerationFailureState =
  | { readonly kind: "success"; readonly operationId: string | undefined; readonly result: Awaited<ReturnType<typeof generateWorkoutPlan>> }
  | { readonly kind: "error"; readonly operationId: string | undefined; readonly error: unknown };

type PlanState = "loading" | "empty" | "ready" | "error";
type WorkoutPlanSummaryStatus = "active" | "pending" | "inactive";

type DeleteVersionError = { versionId: string; cause: unknown };
type TimelineAction = "start" | "complete" | "skip" | "reschedule";
type VersionDetailErrors = Record<string, unknown>;

type WorkoutDaysPresentation = {
  focusedWorkoutDayId?: string | null;
  nextWorkoutDayId?: string | null;
  state?: WorkoutTimelineState;
};

type MemberPlans = {
  activePlan: WorkoutPlan | null;
  versions: WorkoutPlanVersionSummary[];
  pendingPlan: WorkoutPlan | null;
  historyError: unknown | null;
  pendingPlanError: unknown | null;
  memberReview: WorkoutReviewMemberDetail | null;
  memberReviewError: unknown | null;
};

const workoutPlanStatusIcons: Record<WorkoutPlanSummaryStatus, IconName> = {
  active: "zap",
  pending: "clock",
  inactive: "lock",
};

const workoutPlanStatusLabels: Record<WorkoutPlanSummaryStatus, string> = {
  active: "workoutPlan.active",
  pending: "workoutPlan.pendingCoach",
  inactive: "workoutPlan.inactive",
};

function getWorkoutPlanSummaryStatus(plan: WorkoutPlan, historical: boolean): WorkoutPlanSummaryStatus {
  if (historical) return "inactive";
  if (plan.status === "pending_review" || plan.coach_review?.state === "pending_coach_review") return "pending";
  return plan.status === "active" ? "active" : "inactive";
}

function isDeletableVersion(version: WorkoutPlanVersionSummary): boolean {
  return version.status === "superseded" || version.status === "failed";
}

async function loadMemberPlans(): Promise<MemberPlans> {
  const [activePlan, historyResult, memberReviewResult] = await Promise.all([
    getActiveWorkoutPlan(),
    getWorkoutPlanHistory()
      .then((versions) => ({ versions, error: null as unknown | null }))
      .catch((error: unknown) => ({ versions: [] as WorkoutPlanVersionSummary[], error })),
    getCurrentMemberWorkoutReview()
      .then((review) => ({ review, error: null as unknown | null }))
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) {
          return { review: null, error: null as unknown | null };
        }
        return { review: null, error };
      }),
  ]);
  const pendingVersion = historyResult.versions.find((version) => version.status === "pending_review");
  let pendingPlan: WorkoutPlan | null = null;
  let pendingPlanError: unknown | null = null;
  if (pendingVersion !== undefined) {
    try {
      pendingPlan = await getWorkoutPlan(pendingVersion.id);
    } catch (error: unknown) {
      pendingPlanError = error;
    }
  }
  return {
    activePlan,
    versions: historyResult.versions,
    pendingPlan,
    historyError: historyResult.error,
    pendingPlanError,
    memberReview: memberReviewResult.review,
    memberReviewError: memberReviewResult.error,
  };
}

export function WorkoutPlanPage(props: { generationStepDelayScale?: number; planDurationWeeks: number }) {
  return <PlanPickerProvider><WorkoutPlanPageContent {...props} /></PlanPickerProvider>;
}

function WorkoutPlanPageContent({
  generationStepDelayScale = 1,
  planDurationWeeks,
}: {
  generationStepDelayScale?: number;
  planDurationWeeks: number;
}) {
  const { i18n, t } = useTranslation();
  const navigate = useNavigate();
  const openPicker = usePlanPicker();
  const returned = usePlanReturn("training");
  const resumedOperation = useRef<string | null>(null);
  const [freshPlanId, setFreshPlanId] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const returnPlanId = searchParams.get("planId");
  const [activePlan, setActivePlan] = useState<WorkoutPlan | null>(null);
  const [pendingPlan, setPendingPlan] = useState<WorkoutPlan | null>(null);
  const [selectedHistoricalPlan, setSelectedHistoricalPlan] = useState<WorkoutPlan | null>(null);
  const [history, setHistory] = useState<WorkoutPlanVersionSummary[]>([]);
  const [selectingVersionId, setSelectingVersionId] = useState<string | null>(null);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [versionDetails, setVersionDetails] = useState<Record<string, WorkoutPlan>>({});
  const [loadingVersionId, setLoadingVersionId] = useState<string | null>(null);
  const [versionDetailErrors, setVersionDetailErrors] = useState<VersionDetailErrors>({});
  const [deletingVersionId, setDeletingVersionId] = useState<string | null>(null);
  const [deleteVersionError, setDeleteVersionError] = useState<DeleteVersionError | null>(null);
  const [deleteDialogVersion, setDeleteDialogVersion] = useState<WorkoutPlanVersionSummary | null>(null);
  const [state, setState] = useState<PlanState>("loading");
  const [loadError, setLoadError] = useState<unknown | null>(null);
  const [historyError, setHistoryError] = useState<unknown | null>(null);
  const [pendingPlanError, setPendingPlanError] = useState<unknown | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generationStage, setGenerationStage] = useState<"idle" | GenerationProgressCardStatus>("idle");
  const generationLockRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingGenerationRef = useRef<GenerationFailureState | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [reused, setReused] = useState(false);
  const [generationCause, setGenerationCause] = useState<unknown | null>(null);
  const [generationResult, setGenerationResult] = useState<WorkoutGenerationResultShape | null>(null);
  const [generationNotice, setGenerationNotice] = useState<string | null>(null);
  const [entitlementPrecheck, setEntitlementPrecheck] = useState<{ operationId?: string } | null>(null);
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const generationNoticeRef = useRef<HTMLElement | null>(null);
  const shouldScrollNoticeRef = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [generationMethod, setGenerationMethod] = useState<WorkoutGenerationMethod>("fitician_coach");
  const [savingGenerationMethod, setSavingGenerationMethod] = useState(false);
  const [generationMethodError, setGenerationMethodError] = useState<unknown | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<unknown | null>(null);
  const [timeline, setTimeline] = useState<ProgramTimelineToday | null>(null);
  const [timelineLoadError, setTimelineLoadError] = useState<unknown | null>(null);
  const [startDate, setStartDate] = useState(() => localIsoDate());
  const [timelineAction, setTimelineAction] = useState<TimelineAction | null>(null);
  const [timelineActionError, setTimelineActionError] = useState<unknown | null>(null);
  const [memberReview, setMemberReview] = useState<WorkoutReviewMemberDetail | null>(null);
  const [memberReviewAction, setMemberReviewAction] = useState<"accept" | "reject" | null>(null);
  const [memberReviewError, setMemberReviewError] = useState<unknown | null>(null);
  const [deviceTimezone] = useState(() => resolvedIanaTimeZone());
  const { loading: entitlementsLoading, hasEntitlement } = useEntitlements();
  const isAdmin = useAuthIsAdmin();
  const hasFullAccess = isAdmin || hasEntitlement("training.plan.generate");
  const hasCoachReview = hasEntitlement("training.coach_review");
  const isEnglish = i18n.resolvedLanguage === "en";
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (hasFullAccess) {
      setEntitlementPrecheck(null);
    }
  }, [hasFullAccess]);

  useEffect(() => {
    if (generationNotice === null) return undefined;
    let ignoreResult = false;
    const interval = window.setInterval(() => {
      void getAiConnectivity()
        .then((status) => {
          if (!ignoreResult && status.network_unavailable === false) {
            setGenerationNotice(null);
          }
        })
        .catch(() => undefined);
    }, 30_000);
    return () => {
      ignoreResult = true;
      window.clearInterval(interval);
    };
  }, [generationNotice]);
  const pendingVersion = history.find((version) => version.status === "pending_review") ?? null;
  const pendingVersionId = pendingVersion?.id
    ?? (pendingPlan !== null && (pendingPlan.status === "pending_review" || pendingPlan.coach_review?.state === "pending_coach_review")
      ? pendingPlan.id
      : null);
  const loadedCurrentPlan = activePlan ?? (
    pendingVersionId !== null && pendingPlan?.id === pendingVersionId
      ? pendingPlan
      : null
  );
  const currentPlan = loadedCurrentPlan;
  const candidate = selectedHistoricalPlan ?? currentPlan;
  const displayedPlan = candidate && memberWorkoutPlan(candidate, hasFullAccess);
  const isViewingHistorical = selectedHistoricalPlan !== null;
  const displayedPlanDuration = displayedPlan?.plan_duration_weeks ?? planDurationWeeks;
  const hasPendingReview = pendingVersionId !== null;
  const showPendingReviewCard = hasFullAccess
    && pendingVersionId !== null
    && pendingPlan?.is_preview !== true;
  const videoTargetPlan = activePlan !== null && activePlan.coach_review?.state !== "none"
    ? activePlan
    : (pendingPlan ?? activePlan);
  const showCoachVideoRow = hasFullAccess
    && hasCoachReview
    && videoTargetPlan !== null
    && !videoTargetPlan.is_preview;
  const reviewStatusLoading = entitlementsLoading || state === "loading";
  const reviewStatusError = historyError !== null || pendingPlanError !== null;
  const memberHistory = history.filter(
    (version) => version.status !== "pending_review" && version.id !== currentPlan?.id,
  );
  const liveTimeline = !isViewingHistorical
    && currentPlan?.status === "active"
    && timeline?.workout.workout_plan_id === currentPlan.id
    ? timeline
    : null;
  const liveWorkout = liveTimeline?.workout ?? null;
  const focusedWorkoutDayId = liveWorkout?.state === "overdue"
    ? liveWorkout.overdue_session?.workout_day_id
    : liveWorkout?.state === "workout_today" || liveWorkout?.state === "completed_today"
      ? liveWorkout.today_session?.workout_day_id
      : null;
  const nextWorkoutDayId = liveWorkout?.next_session?.workout_day_id ?? null;

  function applyMemberPlans(loaded: MemberPlans) {
    setActivePlan(loaded.activePlan);
    setHistoryError(loaded.historyError);
    setPendingPlanError(loaded.pendingPlanError);
    if (loaded.historyError === null) {
      setPendingPlan(loaded.pendingPlan);
      setHistory(loaded.versions);
    }
    const nextPendingId = loaded.historyError === null
      ? (loaded.versions.find((version) => version.status === "pending_review")?.id ?? loaded.pendingPlan?.id ?? null)
      : pendingVersionId;
    setLoadError(loaded.historyError ?? loaded.pendingPlanError);
    setMemberReview(loaded.memberReview);
    setMemberReviewError(loaded.memberReviewError);
    if (loaded.activePlan === null && loaded.pendingPlan === null && nextPendingId === null) {
      setState(loaded.historyError !== null ? "error" : "empty");
    } else {
      setState("ready");
    }
  }

  useEffect(() => {
    let active = true;
    setState("loading");
    setLoadError(null);
    setHistoryError(null);
    setPendingPlanError(null);
    void loadMemberPlans()
      .then(async (loaded) => {
        if (!active) return;
        applyMemberPlans(loaded);
        if (returnPlanId !== null && returnPlanId !== loaded.activePlan?.id && returnPlanId !== loaded.pendingPlan?.id) {
          const restored = await getWorkoutPlan(returnPlanId);
          if (active) {
            setSelectedHistoricalPlan(restored);
            setState("ready");
          }
        }

      })
      .catch((cause: unknown) => {
        if (active) {
          setLoadError(cause);
          setState("error");
        }
      });
    return () => {
      active = false;
    };
  }, [hasFullAccess, loadAttempt, returnPlanId]);

  useEffect(() => {
    void getProfile().then((profile) => {
      if (profile !== null) {
        setGenerationMethod(profile.workout_generation_method ?? "fitician_coach");
        setGenerationMethodError(null);
      }
    }).catch((cause: unknown) => setGenerationMethodError(cause));
  }, []);

  useEffect(() => {
    let active = true;
    void getProgramTimelineToday(deviceTimezone)
      .then((loadedTimeline) => {
        if (!active || loadedTimeline === undefined) return;
        setTimeline(loadedTimeline);
        setStartDate(loadedTimeline.local_date);
        setTimelineLoadError(null);
      })
      .catch((cause: unknown) => setTimelineLoadError(cause));
    return () => {
      active = false;
    };
  }, [deviceTimezone]);

  async function refreshTimeline() {
    const loadedTimeline = await getProgramTimelineToday(deviceTimezone);
    if (loadedTimeline !== undefined) {
      setTimeline(loadedTimeline);
      setTimelineLoadError(null);
    }
  }

  async function respondToMemberReview(action: "accept" | "reject", explanation?: string) {
    if (!hasFullAccess || memberReview === null || memberReviewAction !== null) return;
    setMemberReviewAction(action);
    setMemberReviewError(null);
    try {
      if (action === "accept") {
        await acceptMemberWorkoutReview(memberReview.id, memberReview.draft_revision);
      } else {
        await rejectMemberWorkoutReview(memberReview.id, memberReview.draft_revision, explanation ?? "");
      }
      applyMemberPlans(await loadMemberPlans());
      await refreshTimeline();
    } catch (cause: unknown) {
      setMemberReviewError(cause);
    } finally {
      setMemberReviewAction(null);
    }
  }

  function startProgram() {
    if (currentPlan === null || currentPlan.status !== "active" || timelineAction !== null) return;
    setTimelineAction("start");
    setTimelineActionError(null);
    void startWorkoutCycle({
      workout_plan_id: currentPlan.id,
      start_date: startDate,
      timezone: deviceTimezone,
    })
      .then(async () => {
        await refreshTimeline();
        await getCurrentWorkoutCycle().catch((cause: unknown) => setTimelineLoadError(cause));
      })
      .catch((cause: unknown) => setTimelineActionError(cause))
      .finally(() => setTimelineAction(null));
  }

  function runSessionAction(action: Exclude<TimelineAction, "start">, request: () => Promise<unknown>) {
    if (timelineAction !== null) return;
    setTimelineAction(action);
    setTimelineActionError(null);
    void request()
      .then(() => refreshTimeline())
      .catch((cause: unknown) => setTimelineActionError(cause))
      .finally(() => setTimelineAction(null));
  }

  function completeSession(sessionId: string) {
    runSessionAction("complete", () => completeWorkoutSession(sessionId));
  }

  function skipSession(sessionId: string) {
    runSessionAction("skip", () => skipWorkoutSession(sessionId));
  }

  function rescheduleSession(sessionId: string, scheduledDate: string) {
    runSessionAction("reschedule", () => rescheduleWorkoutSession(sessionId, scheduledDate));
  }

  function changeGenerationMethod(method: WorkoutGenerationMethod) {
    const previous = generationMethod;
    setGenerationMethod(method);
    setGenerationMethodError(null);
    setSavingGenerationMethod(true);
    void updateProfile({ workout_generation_method: method })
      .catch((cause: unknown) => {
        setGenerationMethod(previous);
        setGenerationMethodError(cause);
      })
      .finally(() => setSavingGenerationMethod(false));
  }

  function scrollNoticeIntoView() {
    const el = generationNoticeRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const reduced = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
  }

  async function finalizeGenerationOutcome() {
    const outcome = pendingGenerationRef.current;
    pendingGenerationRef.current = null;
    generationLockRef.current = false;
    if (!mountedRef.current) return;
    setGenerating(false);
    setGenerationStage("idle");
    if (outcome === null) return;

    if (outcome.kind === "success") {
      const { operationId, result } = outcome;
      if (!result?.plan?.id) return;
      completePlanOperation(returned, operationId);
      setEntitlementPrecheck(null);
      setGenerationCause(null);
      setGenerationResult({ plan: result.plan, notice_code: null });
      setGenerationNotice(result.notice_code === "agent_network_unavailable"
        ? resolveAppError(new ApiError(503, "", null, result.notice_code, { retryable: true }), {
          audience: "member",
          context: "workout_generation",
          locale: isEnglish ? "en" : "fa",
        }).message
        : null);
      shouldScrollNoticeRef.current = false;
      setSelectedHistoricalPlan(null);
      if (!result.reused) setFreshPlanId(result.plan.id);
      if (result.plan.status === "active") {
        setActivePlan(result.plan);
        setPendingPlan(null);
      } else if (result.plan.status === "pending_review" || result.plan.coach_review?.state === "pending_coach_review") {
        setPendingPlan(result.plan);
      } else {
        setActivePlan(null);
        setPendingPlan(null);
      }
      setHistoryError(null);
      setPendingPlanError(null);
      setState("ready");
      setReused(result.reused);
      try {
        applyMemberPlans(await loadMemberPlans());
      } catch (cause: unknown) {
        // The successful generation response is already a valid foreground plan.
        setLoadError(cause);
      }
      await refreshTimeline().catch((cause: unknown) => setTimelineLoadError(cause));
      return;
    }

    const { error } = outcome;
    shouldScrollNoticeRef.current = true;
    setGenerationResult(null);
    setGenerationNotice(null);
    setState(currentPlan === null ? "empty" : "ready");
    setGenerationCause(error ?? new Error("Workout plan response missing plan payload."));
  }

  function dispatchGenerationRequest(newVersion: boolean, operationId?: string) {
    void Promise.resolve(generateWorkoutPlan(newVersion, operationId))
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result?.plan?.id) {
          pendingGenerationRef.current = { kind: "error", operationId, error: null };
          setGenerationStage("error");
          return;
        }
        pendingGenerationRef.current = { kind: "success", operationId, result };
        setGenerationStage("success");
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        pendingGenerationRef.current = { kind: "error", operationId, error };
        setGenerationStage("error");
      });
  }

  function generate(operationId = pendingPlanOperation(returned)) {
    if (entitlementsLoading || generating || generationLockRef.current) return;
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      setIsOffline(true);
      setGenerationCause(null);
      setGenerationResult(null);
      shouldScrollNoticeRef.current = true;
      scrollNoticeIntoView();
      return;
    }
    if (currentPlan && !hasFullAccess) {
      setGenerationCause(null);
      setGenerationResult(null);
      setEntitlementPrecheck({ operationId });
      shouldScrollNoticeRef.current = true;
      return;
    }
    setEntitlementPrecheck(null);
    shouldScrollNoticeRef.current = false;
    generationLockRef.current = true;
    pendingGenerationRef.current = null;
    setGenerating(true);
    setGenerationStage("generating");
    setReused(false);
    setGenerationCause(null);
    setGenerationResult(null);
    setGenerationNotice(null);
    const newVersion = operationId !== undefined || currentPlan !== null;
    dispatchGenerationRequest(newVersion, operationId);
  }

  async function rebuildWithFreshInputs() {
    if (entitlementsLoading || generating || generationLockRef.current) return;
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      setIsOffline(true);
      shouldScrollNoticeRef.current = true;
      scrollNoticeIntoView();
      return;
    }
    if (currentPlan && !hasFullAccess) {
      setGenerationCause(null);
      setGenerationResult(null);
      setEntitlementPrecheck({});
      shouldScrollNoticeRef.current = true;
      return;
    }
    setEntitlementPrecheck(null);
    shouldScrollNoticeRef.current = false;
    generationLockRef.current = true;
    pendingGenerationRef.current = null;
    setGenerating(true);
    setGenerationStage("generating");
    setReused(false);
    setGenerationCause(null);
    setGenerationResult(null);
    setGenerationNotice(null);
    try {
      const [freshProfile, freshPlans] = await Promise.all([
        getProfile().catch(() => null),
        loadMemberPlans().catch(() => null),
      ]);
      if (!mountedRef.current) return;
      if (freshProfile !== null) {
        setGenerationMethod(freshProfile.workout_generation_method ?? "fitician_coach");
      }
      if (freshPlans !== null) {
        applyMemberPlans(freshPlans);
      }
      const nextCurrentPlan = freshPlans ? (freshPlans.activePlan ?? freshPlans.pendingPlan) : currentPlan;
      dispatchGenerationRequest(nextCurrentPlan !== null);
    } catch (error: unknown) {
      generationLockRef.current = false;
      setGenerating(false);
      setGenerationStage("idle");
      shouldScrollNoticeRef.current = true;
      setGenerationCause(error);
    }
  }

  function handleGenerationAction(action: WorkoutGenerationAction) {
    if (generating || generationLockRef.current) return;
    switch (action.kind) {
      case "equipment":
      case "session_duration":
      case "training_days":
      case "safety_guide":
        navigate("/profile?section=training");
        return;
      case "complete_info":
        navigate(`/profile?section=${action.targetSection ?? "training"}`);
        return;
      case "view_plans":
        openPicker({
          product: "training",
          planId: currentPlan?.id ?? history[0]?.id ?? null,
          reason: "generation",
          operationId: entitlementPrecheck?.operationId,
        });
        return;
      case "rebuild_fresh":
        void rebuildWithFreshInputs();
        return;
      case "retry":
        generate();
        return;
    }
  }

  const generationFeedback = useMemo(
    () => resolveSharedWorkoutGenerationFeedback({
      entitlementRequiredPrecheck: Boolean(entitlementPrecheck && currentPlan !== null && !hasFullAccess),
      error: generationCause,
      hasFullAccess,
      isOffline,
      locale: isEnglish ? "en" : "fa",
      result: generationResult,
    }),
    [currentPlan, entitlementPrecheck, generationCause, generationResult, hasFullAccess, isEnglish, isOffline],
  );

  useEffect(() => {
    if (shouldScrollNoticeRef.current && generationFeedback !== null) {
      shouldScrollNoticeRef.current = false;
      scrollNoticeIntoView();
    }
  }, [generationFeedback]);

  function loadVersionDetail(versionId: string) {
    if (versionDetails[versionId] !== undefined || loadingVersionId === versionId) return;
    setVersionDetailErrors((current) => {
      const next = { ...current };
      delete next[versionId];
      return next;
    });
    setLoadingVersionId(versionId);
    void getWorkoutPlan(versionId)
      .then((loadedPlan) => setVersionDetails((current) => ({ ...current, [versionId]: loadedPlan })))
      .catch((cause: unknown) => setVersionDetailErrors((current) => ({
        ...current,
        [versionId]: cause,
      })))
      .finally(() => setLoadingVersionId(null));
  }

  function toggleVersion(versionId: string) {
    if (expandedVersionId === versionId) {
      setExpandedVersionId(null);
      return;
    }
    setExpandedVersionId(versionId);
    loadVersionDetail(versionId);
  }

  function selectVersion(version: WorkoutPlanVersionSummary) {
    if (version.id === currentPlan?.id) {
      setSelectedHistoricalPlan(null);
      return;
    }
    const cachedPlan = versionDetails[version.id];
    if (cachedPlan !== undefined) {
      setSelectedHistoricalPlan(cachedPlan);
      setGenerationCause(null);
      return;
    }
    setSelectingVersionId(version.id);
    void getWorkoutPlan(version.id)
      .then((loadedPlan) => {
        setVersionDetails((current) => ({ ...current, [version.id]: loadedPlan }));
        setSelectedHistoricalPlan(loadedPlan);
        setGenerationCause(null);
      })
      .catch((cause: unknown) => setVersionDetailErrors((current) => ({
        ...current,
        [version.id]: cause,
      })))
      .finally(() => setSelectingVersionId(null));
  }

  function openDeleteDialog(version: WorkoutPlanVersionSummary) {
    if (!isDeletableVersion(version) || versionDetails[version.id] === undefined) return;
    setDeleteVersionError(null);
    setDeleteDialogVersion(version);
  }

  function deleteVersion(version: WorkoutPlanVersionSummary) {
    if (!isDeletableVersion(version) || deletingVersionId === version.id) return;

    const wasViewingDeletedVersion = selectedHistoricalPlan?.id === version.id;
    setDeletingVersionId(version.id);
    setDeleteVersionError(null);
    void deleteWorkoutPlan(version.id)
      .then(async () => {
        const loaded = await loadMemberPlans();
        applyMemberPlans(loaded);
        if (wasViewingDeletedVersion) setSelectedHistoricalPlan(null);
        setDeleteDialogVersion(null);
        setExpandedVersionId((current) => current === version.id ? null : current);
        setVersionDetails((current) => {
          const next = { ...current };
          delete next[version.id];
          return next;
        });
      })
      .catch((cause: unknown) => {
        setDeleteVersionError({
          versionId: version.id,
          cause,
        });
      })
      .finally(() => setDeletingVersionId(null));
  }

  useEffect(() => {
    const operationId = pendingPlanOperation(returned);
    if (!operationId || !hasFullAccess
      || entitlementsLoading || state === "loading" || generating || resumedOperation.current === operationId) return;
    resumedOperation.current = operationId;
    generate(operationId);
  }); // The current render supplies fresh access and plan state.

  useEffect(() => {
    if (!returned || (returned.intent.planId && displayedPlan?.id !== returned.intent.planId)) return;
    if (returned.scrollY > 0) window.scrollTo(0, returned.scrollY);
  }, [displayedPlan?.id, returned]);

  function downloadPdf() {
    if (displayedPlan === null || downloadingPdf) return;
    const planId = displayedPlan.id;
    if (displayedPlan.is_preview) {
      openPicker({ product: "training", planId, reason: "pdf" });
      return;
    }
    setDownloadingPdf(true);
    setPdfError(null);
    void downloadWorkoutPlanPdf(planId)
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = `fitician-workout-plan-${planId}.pdf`;
          document.body.append(anchor);
          anchor.click();
          anchor.remove();
        } finally {
          URL.revokeObjectURL(url);
        }
      })
      .catch((cause: unknown) => setPdfError(cause))
      .finally(() => setDownloadingPdf(false));
  }

  return (
    <div className="workout-plan-shell fitician-page">
      <main className="workout-plan-main">
        <div className="workout-plan-controls">
          <section className="workout-generation-method" aria-labelledby="workout-generation-method-title">
            <h2 id="workout-generation-method-title">{t("workoutPlan.generationMethodTitle")}</h2>
            <div className="workout-generation-method__choices" role="group" aria-labelledby="workout-generation-method-title">
              <label>
                <input type="radio" name="workout-generation-method" checked={generationMethod === "fitician_coach"} disabled={savingGenerationMethod} onChange={() => changeGenerationMethod("fitician_coach")} />
                <span>{t("workoutPlan.fiticianCoach")}</span>
              </label>
              <label>
                <input type="radio" name="workout-generation-method" checked={generationMethod === "ai"} disabled={savingGenerationMethod} onChange={() => changeGenerationMethod("ai")} />
                <span>{t("workoutPlan.aiOption")}</span>
              </label>
            </div>
          </section>
        {state === "ready" && currentPlan !== null && !isViewingHistorical && (
            <GenerateButton
              generating={generating}
              onClick={() => generate()}
              update
              disabled={entitlementsLoading || generationFeedback?.kind === "cooldown"}
            />
          )}
        </div>
        {state === "ready" && currentPlan !== null && !isViewingHistorical && generationStage !== "idle" && (
          <GenerationProgressCard
            kind="workout"
            language={isEnglish ? "en" : "fa"}
            onReachedComplete={() => void finalizeGenerationOutcome()}
            status={generationStage}
            stepDelayScale={generationStepDelayScale}
          />
        )}
        {state === "ready" && currentPlan !== null && !isViewingHistorical && generationFeedback !== null && (
          <div className="workout-plan-generation-feedback">
            {generationFeedback.variant !== "info" && generationFeedback.variant !== "success" && (
              <p className="workout-generating" role="status">
                {l(
                  "این بار برنامهٔ جدید ساخته نشد. برنامهٔ فعلی‌ات سر جاشه.",
                  "Could not create a new plan this time; your current plan remains unchanged.",
                )}
              </p>
            )}
            <WorkoutGenerationNotice
              feedback={generationFeedback}
              language={isEnglish ? "en" : "fa"}
              actionDisabled={generating || entitlementsLoading}
              onAction={handleGenerationAction}
              noticeRef={generationNoticeRef}
            />
          </div>
        )}
        <AppErrorNotice
          audience="member"
          context="workout"
          error={generationMethodError}
          locale={isEnglish ? "en" : "fa"}
        />
        <AppErrorNotice
          audience="member"
          context="workout"
          error={timelineLoadError}
          locale={isEnglish ? "en" : "fa"}
        />
        <AppErrorNotice
          audience="member"
          context="workout"
          error={memberReviewError}
          locale={isEnglish ? "en" : "fa"}
        />

        {!isViewingHistorical && hasFullAccess && memberReview !== null && (
          <MemberWorkoutReviewCard
            review={memberReview}
            busy={memberReviewAction !== null}
            onAccept={() => void respondToMemberReview("accept")}
            onReject={(explanation) => void respondToMemberReview("reject", explanation)}
          />
        )}

        {showPendingReviewCard && pendingVersionId !== null && (
          <PendingCoachReviewCard
            pendingPlanId={pendingVersionId}
            hasActivePlan={activePlan !== null}
            isEnglish={isEnglish}
            detailError={pendingPlan === null ? pendingPlanError : null}
            onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
          />
        )}

        {state === "ready" && historyError !== null && (
          <section className="workout-status" role="alert">
            <AppErrorNotice
              audience="member"
              context="workout"
              error={historyError}
              locale={isEnglish ? "en" : "fa"}
            />
            <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("common.retry")}</button>
          </section>
        )}

        {displayedPlan !== null
          ? <WorkoutPlanOverview plan={displayedPlan} historical={isViewingHistorical} isEnglish={isEnglish} />
          : (
            <header className="workout-plan-hero">
              <div className="workout-plan-hero__content">
                <p className="eyebrow">{t("workoutPlan.eyebrow")}</p>
                <h1 className="fitician-display">{t("workoutPlan.title")}</h1>
                <p>{t("workoutPlan.intro")}</p>
              </div>
              <div className="workout-plan-duration" aria-label={t("workoutPlan.duration", { count: displayedPlanDuration })}>
                <strong>{displayedPlanDuration}</strong>
                <span>{t("workoutPlan.weeks")}</span>
              </div>
            </header>
          )}

        {displayedPlan !== null && (
          <>
            <WorkoutExecutionGuide plan={displayedPlan} isEnglish={isEnglish} />
            <CoachReviewBanner
              plan={displayedPlan}
              isEnglish={isEnglish}
              historical={isViewingHistorical}
              statusLoading={reviewStatusLoading}
              statusError={reviewStatusError && (hasCoachReview || pendingVersionId !== null)}
            />
            {hasFullAccess && !displayedPlan.is_preview && displayedPlan.coach_review?.state === "coach_approved" && (
              <ApprovedCoachChangesRow planId={displayedPlan.id} isEnglish={isEnglish} />
            )}
          </>
        )}

        {state === "ready" && liveTimeline !== null && currentPlan !== null && (
          <WorkoutTimelineCard
            timeline={liveTimeline}
            isEnglish={isEnglish}
            startDate={startDate}
            action={timelineAction}
            actionError={timelineActionError}
            onStartDateChange={setStartDate}
            onStart={startProgram}
            onComplete={completeSession}
            onSkip={skipSession}
            onReschedule={rescheduleSession}
          />
        )}

        {state === "loading" && <StatusPanel role="status" message={t("workoutPlan.loading")} />}
        {state === "error" && currentPlan === null && (
          <section className="workout-status">
            <AppErrorNotice
              audience="member"
              context="workout"
              error={loadError ?? new Error("Workout plan is unavailable")}
              locale={isEnglish ? "en" : "fa"}
            />
            <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("common.retry")}</button>
          </section>
        )}
        {state === "empty" && (
          <>
            {hasPendingReview ? (
              <StatusPanel role="status" message={t("workoutPlan.loading")} />
            ) : (
              <section className="workout-empty" aria-labelledby="workout-empty-title">
                <h2 id="workout-empty-title" className="fitician-display">{t("workoutPlan.emptyTitle")}</h2>
                <p>{t("workoutPlan.emptyBody")}</p>
                {generationStage !== "idle" && (
                  <GenerationProgressCard
                    kind="workout"
                    language={isEnglish ? "en" : "fa"}
                    onReachedComplete={() => void finalizeGenerationOutcome()}
                    status={generationStage}
                    stepDelayScale={generationStepDelayScale}
                  />
                )}
                {generationFeedback !== null && (
                  <WorkoutGenerationNotice
                    feedback={generationFeedback}
                    language={isEnglish ? "en" : "fa"}
                    actionDisabled={generating || entitlementsLoading}
                    onAction={handleGenerationAction}
                    noticeRef={generationNoticeRef}
                  />
                )}
                <GenerateButton
                  generating={generating}
                  onClick={() => generate()}
                  disabled={entitlementsLoading || generationFeedback?.kind === "cooldown"}
                />
              </section>
            )}
          </>
        )}
        {state === "ready" && displayedPlan !== null && (
          <>
            <section className="workout-schedule" aria-labelledby="workout-schedule-title">
              <div className="workout-schedule__heading">
                <div>
                  <p className="eyebrow eyebrow--accent">{t("workoutPlan.weekly")}</p>
                  <h2 id="workout-schedule-title" className="fitician-display">{t("workoutPlan.scheduleTitle")}</h2>
                </div>
              </div>
              {generating && <p className="workout-generating" role="status">{t("workoutPlan.generating")}</p>}
              <WorkoutDays
                firstDay={displayedPlan.id === freshPlanId}
                plan={displayedPlan}
                isEnglish={isEnglish}
                titleId="workout-schedule-title"
                interactive={!isViewingHistorical && displayedPlan.status === "active"}
                presentation={liveWorkout === null ? undefined : {
                  focusedWorkoutDayId,
                  nextWorkoutDayId,
                  state: liveWorkout.state,
                }}
              />
            </section>
            <div className="workout-plan-statuses">
              {reused && <p className="workout-reused" role="status">{t("workoutPlan.reused")}</p>}
              {generationNotice !== null && <p role="status">{generationNotice}</p>}
              {displayedPlan.ai_coach_program_explanation_fa && (
                <aside className="workout-ai-coach" aria-label={t("workoutPlan.aiCoach")}>
                  <span className="workout-ai-coach__icon" aria-hidden="true">✦</span>
                  <div><p>{t("workoutPlan.aiCoach")}</p><strong>{displayedPlan.ai_coach_program_explanation_fa}</strong></div>
                </aside>
              )}
              {displayedPlan.is_stale && <p className="workout-stale" role="status">{t("workoutPlan.stale")}</p>}
              {displayedPlan.warnings?.includes("SESSION_DURATION_EXTENDED_TO_PRESERVE_CORE") && <p className="workout-body-analysis-warning" role="alert">{t("workoutPlan.corePreservationDurationWarning")}</p>}
              {displayedPlan.body_analysis_provenance?.provisional === true && <p className="workout-body-analysis-warning" role="alert">{t("workoutPlan.provisionalBodyAnalysisWarning")}</p>}
            </div>
            {!isViewingHistorical && displayedPlan.status === "active" && <WeeklyCheckInCard plan={displayedPlan} />}
          </>
        )}
        <section className="workout-tools" aria-labelledby="workout-future-title">
          <h2 id="workout-future-title">{t("workoutPlan.futureTitle")}</h2>
          <div
            className={`workout-quick-actions${displayedPlan !== null ? " workout-quick-actions--with-feedback" : ""}`}
            role="group"
            aria-labelledby="workout-future-title"
          >
            <button
              className="workout-quick-action"
              type="button"
              disabled={displayedPlan === null || downloadingPdf}
              aria-busy={downloadingPdf}
              aria-label={t("workoutPlan.pdf.title")}
              onClick={downloadPdf}
            >
              <AppIcon name="document" />
              <strong>{t("workoutPlan.pdf.title")}</strong>
              <small>{t(downloadingPdf ? "workoutPlan.pdf.loading" : "workoutPlan.pdf.body")}</small>
            </button>
            {state !== "loading" && displayedPlan !== null && (
              <EndCycleFeedbackCard
                planDurationWeeks={displayedPlan.plan_duration_weeks}
                awaitingCoachApproval={displayedPlan.status === "pending_review"}
              />
            )}
            <Link className="workout-quick-action" aria-label={t("workoutPlan.body.title")} to="/body-progress">
              <AppIcon name="progress" />
              <strong>{t("workoutPlan.body.title")}</strong>
            </Link>
          </div>
          <AppErrorNotice
            audience="member"
            context="workout"
            error={pdfError}
            locale={isEnglish ? "en" : "fa"}
          />
        </section>

        {displayedPlan?.ai_coach_program_explanation_fa && (
          <aside className="workout-ai-coach" aria-label={t("workoutPlan.aiCoach")}>
            <span className="workout-ai-coach__icon" aria-hidden="true">✦</span>
            <div><p>{t("workoutPlan.aiCoach")}</p><strong>{displayedPlan.ai_coach_program_explanation_fa}</strong></div>
          </aside>
        )}
        {activePlan !== null && activePlan.id !== pendingVersionId && (
          <ConversationPanel key={`active-${activePlan.id}`} kind="workout" planId={activePlan.id} />
        )}
        {showCoachVideoRow && videoTargetPlan !== null && (
          <CoachVideoReviewSection isEnglish={isEnglish} plan={videoTargetPlan} />
        )}
        {(memberHistory.length > 0 || isViewingHistorical) && (
          <section className="workout-version-history" aria-labelledby="workout-version-history-title">
            <div><p className="eyebrow eyebrow--accent">{l("نسخه‌های برنامه", "Plan versions")}</p><h2 id="workout-version-history-title">{l("تاریخچه برنامه", "Plan history")}</h2></div>
            {isViewingHistorical && <button type="button" onClick={() => setSelectedHistoricalPlan(null)}>{l("بازگشت به برنامه فعلی", "Return to current plan")}</button>}
            <div className="workout-version-history__list">
              {memberHistory.map((version, index) => {
                const label = version.coach_review.state === "coach_approved"
                  ? l("نسخه تأیید مربی", "Coach-approved version")
                  : version.coach_review.state === "coach_rejected"
                    ? l("نسخه برگشت‌داده‌شده برای اصلاح", "Returned for correction")
                    : l("نسخه اولیه", "Initial version");
                const canDelete = isDeletableVersion(version);
                const planNumber = new Intl.NumberFormat(isEnglish ? "en-US" : "fa-IR").format(index + 1);
                const planNumberLabel = l(`برنامه شماره ${planNumber}`, `Plan ${planNumber}`);
                const timestamp = formatMemberTimestamp(version.created_at, isEnglish);
                const isExpanded = expandedVersionId === version.id;
                const detailsId = `workout-version-details-${version.id}`;
                const detail = versionDetails[version.id];
                const detailError = versionDetailErrors[version.id];
                return (
                  <article className={`workout-version-history__item${isExpanded ? " workout-version-history__item--expanded" : ""}`} key={version.id}>
                    <button
                      type="button"
                      className="workout-version-history__toggle"
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      aria-busy={loadingVersionId === version.id}
                      aria-label={`${planNumberLabel} — ${label} — ${timestamp}`}
                      onClick={() => toggleVersion(version.id)}
                    >
                      <span className="workout-version-history__number">{planNumberLabel}</span>
                      <strong>{timestamp}</strong>
                      <span className="workout-version-history__status">{version.is_active ? l("فعال", "Active") : l("آرشیو", "Archived")}</span>
                      <span className="workout-version-history__chevron" aria-hidden="true">{isExpanded ? "−" : "+"}</span>
                    </button>
                    {isExpanded && (
                      <div className="workout-version-history__details" id={detailsId}>
                        {loadingVersionId === version.id && <p className="workout-version-history__loading" role="status">{l("در حال دریافت اطلاعات برنامه…", "Loading plan overview…")}</p>}
                        {detailError !== undefined && (
                          <div className="workout-version-history__error">
                            <AppErrorNotice
                              audience="member"
                              context="workout"
                              error={detailError}
                              locale={isEnglish ? "en" : "fa"}
                            />
                            <button type="button" onClick={() => loadVersionDetail(version.id)}>{l("تلاش دوباره", "Try again")}</button>
                          </div>
                        )}
                        {detail !== undefined && (
                          <>
                            <WorkoutPlanHistoryOverview plan={detail} isEnglish={isEnglish} />
                            {hasFullAccess && !detail.is_preview && detail.coach_review?.state === "coach_approved" && (
                              <ApprovedCoachChangesRow planId={detail.id} isEnglish={isEnglish} />
                            )}
                            <div className="workout-version-history__actions">
                              <button
                                type="button"
                                className="workout-version-history__inspect"
                                disabled={selectingVersionId !== null}
                                onClick={() => selectVersion(version)}
                              >
                                {l("مشاهده نسخه کامل", "View full version")}
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  className="workout-version-history__delete"
                                  aria-label={l("حذف نسخه قدیمی برنامه", "Delete old plan version")}
                                  disabled={deletingVersionId === version.id}
                                  aria-busy={deletingVersionId === version.id}
                                  onClick={() => openDeleteDialog(version)}
                                >
                                  {l("حذف نسخه", "Delete version")}
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </main>
      {deleteDialogVersion !== null && versionDetails[deleteDialogVersion.id] !== undefined && (
        <WorkoutPlanDeleteDialog
          plan={versionDetails[deleteDialogVersion.id]}
          isEnglish={isEnglish}
          deleting={deletingVersionId === deleteDialogVersion.id}
          error={deleteVersionError?.versionId === deleteDialogVersion.id ? deleteVersionError.cause : null}
          onCancel={() => {
            if (deletingVersionId === null) setDeleteDialogVersion(null);
          }}
          onConfirm={() => deleteVersion(deleteDialogVersion)}
        />
      )}
    </div>
  );
}

function WorkoutPlanHistoryOverview({ plan, isEnglish }: { plan: WorkoutPlan; isEnglish: boolean }) {
  const number = new Intl.NumberFormat(isEnglish ? "en-US" : "fa-IR");
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  const source = plan.generation_source === "ai"
    ? l("هوش مصنوعی", "AI")
    : l("مربی فیتیشن", "Fitician Coach");

  return (
    <div className="workout-version-overview">
      <dl className="workout-version-overview__meta">
        <div>
          <dt>{l("تاریخ ساخت", "Created")}</dt>
          <dd><time dateTime={plan.created_at}>{formatMemberTimestamp(plan.created_at, isEnglish)}</time></dd>
        </div>
        <div>
          <dt>{l("روش ساخت", "Created by")}</dt>
          <dd>{source}</dd>
        </div>
        <div>
          <dt>{l("مدت برنامه", "Duration")}</dt>
          <dd>{number.format(plan.plan_duration_weeks)} {l("هفته", "weeks")}</dd>
        </div>
        <div>
          <dt>{l("فرم کلی", "Format")}</dt>
          <dd>{plan.is_preview ? l("روز اول در دسترس", "Day one available") : l(`${number.format(plan.days.length)} روز تمرین`, `${number.format(plan.days.length)} training days`)}</dd>
        </div>
      </dl>
      <div className="workout-version-overview__days">
        <p>{l("روزهای برنامه", "Training days")}</p>
        <ul>
          {plan.days.map((day) => <li key={day.id}>{isEnglish ? day.title_en : day.title_fa}</li>)}
        </ul>
      </div>
    </div>
  );
}

function WorkoutPlanDeleteDialog({
  plan,
  isEnglish,
  deleting,
  error,
  onCancel,
  onConfirm,
}: {
  plan: WorkoutPlan;
  isEnglish: boolean;
  deleting: boolean;
  error: unknown | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  const dialogTitle = l("حذف نسخه قدیمی برنامه", "Delete old workout plan version");

  return (
    <div className="workout-delete-dialog-backdrop">
      <section
        className="workout-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workout-delete-dialog-title"
      >
        <header className="workout-delete-dialog__header">
          <div>
            <p className="eyebrow eyebrow--accent">{l("عملیات حساس", "Sensitive action")}</p>
            <h2 id="workout-delete-dialog-title">{dialogTitle}</h2>
          </div>
          <button
            type="button"
            className="workout-delete-dialog__close"
            aria-label={l("بستن", "Close")}
            disabled={deleting}
            onClick={onCancel}
          >
            ×
          </button>
        </header>
        <p className="workout-delete-dialog__body">
          {l("این نسخه و اطلاعات کلیش برای همیشه از تاریخچه برنامه‌هات حذف می‌شن.", "This version and its overview will be removed from your plan history and cannot be restored.")}
        </p>
        <WorkoutPlanHistoryOverview plan={plan} isEnglish={isEnglish} />
        <AppErrorNotice
          audience="member"
          context="workout"
          error={error}
          locale={isEnglish ? "en" : "fa"}
        />
        {error !== null && (
          <button type="button" onClick={onConfirm} disabled={deleting}>
            {l("تلاش دوباره", "Retry")}
          </button>
        )}
        <footer className="workout-delete-dialog__actions">
          <button type="button" className="workout-delete-dialog__cancel" disabled={deleting} onClick={onCancel}>
            {l("انصراف", "Cancel")}
          </button>
          <button
            type="button"
            className="workout-delete-dialog__confirm"
            disabled={deleting}
            aria-busy={deleting}
            onClick={onConfirm}
          >
            {deleting ? l("در حال حذف…", "Deleting…") : l("حذف دائمی", "Delete permanently")}
          </button>
        </footer>
      </section>
    </div>
  );
}

function WorkoutPlanOverview({
  plan,
  historical,
  isEnglish,
}: {
  plan: WorkoutPlan;
  historical: boolean;
  isEnglish: boolean;
}) {
  const { t } = useTranslation();
  const number = new Intl.NumberFormat(isEnglish ? "en-US" : "fa-IR");
  const summaryStatus = getWorkoutPlanSummaryStatus(plan, historical);
  const durations = plan.days
    .map((day) => day.estimated_duration_minutes)
    .filter((duration): duration is number => duration !== null && duration !== undefined);
  const averageSession = durations.length === 0
    ? null
    : Math.round(durations.reduce((total, duration) => total + duration, 0) / durations.length);
  const l = (fa: string, en: string) => isEnglish ? en : fa;

  return (
    <section className="workout-plan-overview" data-testid={`workout-plan-overview-${plan.id}`}>
      <header className="workout-plan-hero">
        <div className="workout-plan-hero__content">
          <p className="eyebrow">{t("workoutPlan.eyebrow")}</p>
          <h1 className="fitician-display">{t("workoutPlan.title")}</h1>
          <p>{t("workoutPlan.intro")}</p>
        </div>
        <div className="workout-plan-duration" aria-label={t("workoutPlan.duration", { count: plan.plan_duration_weeks })}>
          <strong>{plan.plan_duration_weeks}</strong>
          <span>{t("workoutPlan.weeks")}</span>
        </div>
      </header>

      <section className="workout-plan-context" aria-label={t("workoutPlan.contextLabel")}>
        <span>
          <small>{t("workoutPlan.currentPlan")}</small>
          <strong className={`workout-plan-context__status workout-plan-context__status--${summaryStatus}`}>
            <AppIcon name={workoutPlanStatusIcons[summaryStatus]} className="workout-plan-context__status-icon" />
            {t(workoutPlanStatusLabels[summaryStatus])}
          </strong>
        </span>
        <span>
          <small>{t("workoutPlan.prePlan")}</small>
          <strong>
            {plan.generation_source === "ai"
              ? t("workoutPlan.aiSource")
              : plan.generation_source === "internal_engine"
                ? t("workoutPlan.internalEngineSource")
                : "—"}
          </strong>
        </span>
        <span>
          <small>{t("workoutPlan.trainingDays")}</small>
          <strong>{plan.is_preview ? l("روز اول در دسترس", "Day one available") : t("workoutPlan.daysCount", { count: number.format(plan.days.length) })}</strong>
        </span>
        <span>
          <small>{t("workoutPlan.sessionDuration")}</small>
          <strong>
            {averageSession === null
              ? "—"
              : t("workoutPlan.perSession", { count: number.format(averageSession) })}
          </strong>
        </span>
      </section>

      {historical && <p className="workout-plan-readonly" role="note">{l("این نسخه فقط برای مشاهده است.", "This version is read-only.")}</p>}
    </section>
  );
}

function PendingCoachReviewCard({
  pendingPlanId,
  hasActivePlan,
  isEnglish,
  detailError,
  onRetry,
}: {
  pendingPlanId: string;
  hasActivePlan: boolean;
  isEnglish: boolean;
  detailError: unknown | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  return (
    <section
      className="workout-pending-review-card"
      data-testid="pending-coach-review-card"
      aria-labelledby="workout-pending-review-title"
    >
      <div className="workout-pending-review-card__header">
        <span className="workout-review-indicator workout-pending-review-card__indicator" aria-hidden="true">
          <AppIcon name="clock" />
        </span>
        <div className="workout-pending-review-card__copy">
          <h2 id="workout-pending-review-title">
            {l("برنامهٔ جدید: در انتظار تأیید مربی", "New plan: Waiting for coach approval")}
          </h2>
          <p>
            {hasActivePlan
              ? l(
                  "نسخهٔ جدیدت در صف بررسی مربی است. تا تأیید نهایی مربی، برنامهٔ فعلی‌ات همچنان فعال است و بدون محدودیت در دسترس تو می‌ماند.",
                  "Your new plan is queued for coach review. Until your coach approves it, your current active plan remains available.",
                )
              : l(
                  "نسخهٔ جدیدت در صف بررسی مربی است. پس از بررسی و تأیید مربی، نسخهٔ تأییدشده برای تو فعال می‌شود.",
                  "Your new plan is queued for coach review. Once your coach approves it, the approved version will become active.",
                )}
          </p>
        </div>
      </div>
      {detailError !== null && (
        <div className="workout-pending-review-card__error" role="alert">
          <AppErrorNotice
            audience="member"
            context="workout"
            error={detailError}
            locale={isEnglish ? "en" : "fa"}
          />
          <button type="button" onClick={onRetry}>{t("common.retry")}</button>
        </div>
      )}
      <ConversationPanel
        key={`pending-${pendingPlanId}`}
        kind="workout"
        planId={pendingPlanId}
        initiallyOpen
        unavailableMessage={l(
          "هنوز مربی به برنامه‌ات اختصاص داده نشده. بعد از تخصیص، می‌تونی همین‌جا پیام بدی.",
          "No coach has been assigned to your program yet. Once assigned, you can message here.",
        )}
      />
    </section>
  );
}

function CoachReviewBanner({
  plan,
  isEnglish,
  historical,
  statusLoading = false,
  statusError = false,
}: {
  plan: WorkoutPlan;
  isEnglish: boolean;
  historical: boolean;
  statusLoading?: boolean;
  statusError?: boolean;
}) {
  const review = plan.coach_review;
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  if (historical) {
    return <p className="workout-review-banner workout-review-banner--history" role="status">{l("در حال مشاهده نسخه قبلی", "Viewing a previous version")}</p>;
  }
  if (plan.status === "pending_review" || review?.state === "pending_coach_review") {
    return (
      <aside className="workout-review-banner workout-review-banner--pending" role="status">
        <span className="workout-review-indicator" aria-hidden="true" />
        <strong>{l("در انتظار تایید مربی", "Waiting for coach approval")}</strong>
      </aside>
    );
  }
  if (review?.state === "coach_approved") {
    const coach = review.coach_display_name ?? l("مربی فیتیشن", "Fitician coach");
    return (
      <aside className="workout-review-banner workout-review-banner--approved" role="status">
        <span className="workout-review-indicator" aria-hidden="true">✓</span>
        <div>
          <strong>{l(`تأییدشده توسط ${coach}`, `Approved by ${coach}`)}</strong>
          {review.approved_at && <time dateTime={review.approved_at}>{formatMemberTimestamp(review.approved_at, isEnglish)}</time>}
          {review.coach_note && <p>{review.coach_note}</p>}
        </div>
      </aside>
    );
  }
  if (review?.state === "coach_rejected") {
    return (
      <aside className="workout-review-banner workout-review-banner--pending" role="status">
        <span className="workout-review-indicator" aria-hidden="true">!</span>
        <div>
          <strong>{l("نیاز به اصلاح طبق نظر مربی", "Returned for coach corrections")}</strong>
          {review.coach_note && <p>{review.coach_note}</p>}
        </div>
      </aside>
    );
  }
  if (plan.status !== "active") {
    return null;
  }
  if (statusLoading) {
    return (
      <aside className="workout-review-banner workout-review-banner--pending" role="status">
        <span className="workout-review-indicator" aria-hidden="true" />
        <strong>{l("در حال بررسی وضعیت برنامه…", "Checking plan status…")}</strong>
      </aside>
    );
  }
  if (statusError) {
    return (
      <aside className="workout-review-banner workout-review-banner--pending" role="status">
        <span className="workout-review-indicator" aria-hidden="true">!</span>
        <strong>{l("وضعیت تأیید برنامه فعلاً در دسترس نیست.", "Program review status is currently unavailable.")}</strong>
      </aside>
    );
  }
  return (
    <aside className="workout-review-banner workout-review-banner--approved" role="status">
      <span className="workout-review-indicator" aria-hidden="true">✓</span>
      <strong>{l("برنامه آماده اجراست", "Ready to train")}</strong>
    </aside>
  );
}

function formatTimelineDate(value: string, isEnglish: boolean): string {
  return isEnglish ? formatIsoDate(value, "en-US") : formatPersianDateWithWeekday(value);
}

function formatMemberTimestamp(value: string, isEnglish: boolean): string {
  return formatTehranDateTimeForLocale(value, isEnglish ? "en-US" : "fa-IR");
}

function WorkoutTimelineCard({
  timeline,
  isEnglish,
  startDate,
  action,
  actionError,
  onStartDateChange,
  onStart,
  onComplete,
  onSkip,
  onReschedule,
}: {
  timeline: ProgramTimelineToday;
  isEnglish: boolean;
  startDate: string;
  action: TimelineAction | null;
  actionError: unknown | null;
  onStartDateChange: (value: string) => void;
  onStart: () => void;
  onComplete: (sessionId: string) => void;
  onSkip: (sessionId: string) => void;
  onReschedule: (sessionId: string, scheduledDate: string) => void;
}) {
  const { t } = useTranslation();
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  const workout = timeline.workout;
  const focusSession = workout.state === "overdue"
    ? workout.overdue_session
    : workout.today_session;
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(timeline.local_date);
  const nextSession = workout.next_session;
  const formatDate = (value: string) => formatTimelineDate(value, isEnglish);

  function sessionDescription(session: TimelineWorkoutSession): string {
    return t("workoutPlan.nextSessionDetails", {
      date: formatDate(session.scheduled_date),
      session: session.session_number,
      title: isEnglish ? session.title_en : session.title_fa,
    });
  }

  function renderNextSession() {
    if (nextSession === null || nextSession === undefined) return null;
    return (
      <p className="workout-timeline-card__next">
        <strong>{t("workoutPlan.nextSession")}</strong> {sessionDescription(nextSession)}
      </p>
    );
  }

  function renderSessionMeta(session: TimelineWorkoutSession) {
    return (
      <p className="workout-timeline-card__meta">
        {t("workoutPlan.sessionWeek", {
          session: session.session_number,
          week: session.week_number,
          total: workout.duration_weeks ?? "—",
        })}
        {" · "}
        {isEnglish ? session.title_en : session.title_fa}
      </p>
    );
  }

  return (
    <section className={"workout-timeline-card workout-timeline-card--" + workout.state} aria-live="polite">
      <div className="workout-timeline-card__heading">
        <div>
          <p className="eyebrow eyebrow--accent">{t("workoutPlan.programTimelineEyebrow")}</p>
          <h2 className="fitician-display">
            {workout.state === "ready_to_start" && t("workoutPlan.programReady")}
            {workout.state === "scheduled_start" && t("workoutPlan.programScheduled")}
            {workout.state === "workout_today" && t("workoutPlan.todayWorkout")}
            {workout.state === "rest_day" && t("workoutPlan.restDay")}
            {workout.state === "overdue" && t("workoutPlan.overdueSession")}
            {workout.state === "completed_today" && t("workoutPlan.sessionCompletedToday")}
            {workout.state === "legacy_cycle" && t("workoutPlan.legacyTrackingUnavailable")}
            {workout.state === "cycle_completed" && t("workoutPlan.cycleCompleted")}
          </h2>
        </div>
        {workout.current_week !== null && workout.current_week !== undefined && workout.duration_weeks !== null && workout.duration_weeks !== undefined && (
          <span className="workout-timeline-card__week">
            {t("workoutPlan.weekProgress", { current: workout.current_week, total: workout.duration_weeks })}
          </span>
        )}
      </div>

      {workout.state === "ready_to_start" && (
        <div className="workout-timeline-card__start">
          <PersianDatePicker
            ariaLabel={t("workoutPlan.startDate")}
            label={t("workoutPlan.startDate")}
            onChange={onStartDateChange}
            value={startDate}
          />
          <button className="workout-timeline-card__primary" type="button" disabled={action !== null || startDate === ""} onClick={onStart}>
            {action === "start" ? t("workoutPlan.starting") : t("workoutPlan.startProgram")}
          </button>
        </div>
      )}

      {workout.state === "scheduled_start" && workout.start_date !== null && workout.start_date !== undefined && (
        <p>{t("workoutPlan.programStartsOn", { date: formatDate(workout.start_date) })}</p>
      )}

      {workout.state === "workout_today" && focusSession !== null && focusSession !== undefined && (
        <>
          {renderSessionMeta(focusSession)}
          <button className="workout-timeline-card__primary" type="button" disabled={action !== null} onClick={() => onComplete(focusSession.id)}>
            {action === "complete" ? t("workoutPlan.savingSession") : t("workoutPlan.completeWorkout")}
          </button>
        </>
      )}

      {workout.state === "overdue" && focusSession !== null && focusSession !== undefined && (
        <>
          <p>{t("workoutPlan.originallyScheduled", { date: formatDate(focusSession.scheduled_date) })}</p>
          {renderSessionMeta(focusSession)}
          <div className="workout-timeline-card__actions">
            <button className="workout-timeline-card__primary" type="button" disabled={action !== null} onClick={() => onReschedule(focusSession.id, timeline.local_date)}>
              {action === "reschedule" ? t("workoutPlan.savingSession") : t("workoutPlan.doToday")}
            </button>
            <button type="button" disabled={action !== null} onClick={() => setRescheduleOpen((open) => !open)}>
              {t("workoutPlan.reschedule")}
            </button>
            <button type="button" disabled={action !== null} onClick={() => onSkip(focusSession.id)}>
              {action === "skip" ? t("workoutPlan.savingSession") : t("workoutPlan.skipSession")}
            </button>
          </div>
          {rescheduleOpen && (
            <div className="workout-timeline-card__reschedule">
              <PersianDatePicker
                ariaLabel={t("workoutPlan.rescheduleDate")}
                label={t("workoutPlan.rescheduleDate")}
                min={workout.start_date ?? undefined}
                onChange={setRescheduleDate}
                value={rescheduleDate}
              />
              <button className="workout-timeline-card__primary" type="button" disabled={action !== null || rescheduleDate === ""} onClick={() => onReschedule(focusSession.id, rescheduleDate)}>
                {t("workoutPlan.applyReschedule")}
              </button>
            </div>
          )}
        </>
      )}

      {workout.state === "rest_day" && <p>{l("امروز تمرین نداری؛ برای ریکاوری وقت بگذار.", "No workout is scheduled today; use the day to recover.")}</p>}
      {(workout.state === "rest_day" || workout.state === "completed_today" || workout.state === "overdue") && renderNextSession()}
      {workout.state === "legacy_cycle" && <p>{l("اطلاعات دوره و چک‌این هفتگی همچنان در دسترس است.", "Your cycle summary and weekly check-in are still available.")}</p>}
      {workout.state === "cycle_completed" && <p>{l("برای ادامه، برنامه بعدی‌ات رو انتخاب کن یا یه برنامه تازه بساز.", "Choose or prepare your next plan to continue.")}</p>}
      <AppErrorNotice
        audience="member"
        context="workout"
        error={actionError}
        locale={isEnglish ? "en" : "fa"}
      />
    </section>
  );
}

function WorkoutDays({ plan, isEnglish, titleId, interactive, presentation, firstDay }: { plan: WorkoutPlan; isEnglish: boolean; titleId: string; interactive: boolean; presentation?: WorkoutDaysPresentation; firstDay?: boolean }) {
  const { t } = useTranslation();
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  const openPicker = usePlanPicker();
  const returned = usePlanReturn("training");
  const dayToOpen = returned?.verified && returned.intent.reason === "day" && returned.intent.planId === plan.id
    ? returned.intent.day : firstDay ? 1 : undefined;
  return (
    <div className="workout-days" role="list" aria-labelledby={titleId}>
      {workoutWeek(plan.days, plan.is_preview === true).map(({ day, number }) => {
        if (day?.is_locked || (plan.is_preview && number > 1)) {
          return (
            <div className="workout-day" key={number} role="listitem">
              <button aria-label={l(`روز ${new Intl.NumberFormat("fa-IR").format(number)}، قفل`, `Day ${number}, locked`)} className="plan-preview-lock" type="button" onClick={() => openPicker({ product: "training", planId: plan.id, reason: "day", day: number, week: 1 })}>
                <AppIcon name="lock" />
                <span><strong>{l(`روز ${new Intl.NumberFormat("fa-IR").format(number)}`, `Day ${number}`)}</strong></span>
              </button>
            </div>
          );
        }
        if (!day) {
          return <details className="workout-day" key={number} open={dayToOpen === number || undefined} role="listitem">
            <summary><span>{String(number).padStart(2, "0")}</span><strong>{l("استراحت", "Rest day")}</strong></summary>
            <p>{l("روز استراحت برنامهٔ تمرینی", "Scheduled recovery day")}</p>
          </details>;
        }
        const mainExercises = day.exercises.filter((item) => item.section !== "core");
        const coreExercises = day.exercises.filter((item) => item.section === "core");
        const leadExercise = mainExercises[0] ?? day.exercises[0];
        const isFocused = presentation?.focusedWorkoutDayId !== null
          && presentation?.focusedWorkoutDayId !== undefined
          && presentation.focusedWorkoutDayId === day.id;
        const isNext = !isFocused
          && presentation?.nextWorkoutDayId !== null
          && presentation?.nextWorkoutDayId !== undefined
          && presentation.nextWorkoutDayId === day.id;
        const focusLabel = isFocused && presentation?.state === "overdue"
          ? l("جلسه عقب‌افتاده", "Overdue session")
          : isFocused && presentation?.state === "completed_today"
            ? l("تکمیل‌شده امروز", "Completed today")
            : isFocused
              ? t("workoutPlan.todayWorkout")
              : isNext
                ? t("workoutPlan.nextSession")
                : null;
        const renderExercises = (exercises: WorkoutPlanExercise[]) => (
          <ol>
            {exercises.map((item, itemIndex) => {
              const groupIndices = item.superset_group
                ? exercises.flatMap((candidate, index) => (
                  candidate.superset_group === item.superset_group ? [index] : []
                ))
                : [];
              const isSuperset = groupIndices.length === 2
                && groupIndices[1] === groupIndices[0]! + 1;
              const isSupersetStart = isSuperset && itemIndex === groupIndices[0];
              return (
                <li className={`workout-exercise${isSuperset ? " workout-exercise--superset" : ""}`} key={item.order_index}>
                  <ExerciseMedia
                    path={item.exercise.media_path}
                    name={isEnglish ? item.exercise.name_en : item.exercise.name_fa}
                    mediaType={item.exercise.media_type}
                  />
                  <div className="workout-exercise__content">
                    <div className="workout-exercise__heading">
                      <h4>{isEnglish ? item.exercise.name_en : item.exercise.name_fa}</h4>
                      {isSuperset && <span>{t("workoutPlan.superset")}</span>}
                    </div>
                    {isSupersetStart && (
                      <p className="workout-exercise__superset-instruction">
                        {t("workoutPlan.supersetInstruction")}
                      </p>
                    )}
                    <dl>
                      <div><dt>{t("workoutPlan.sets")}</dt><dd>{item.sets}</dd></div>
                      <div><dt>{item.prescription_mode === "duration" ? t("workoutPlan.durationTarget") : t("workoutPlan.reps")}</dt><dd>{formatPrescriptionTarget(item, isEnglish ? "en" : "fa")}</dd></div>
                      <div><dt>{t("workoutPlan.rest")}</dt><dd>{item.rest_seconds}{t("workoutPlan.seconds")}</dd></div>
                      {item.rir !== null && <div><dt>{t("workoutPlan.rir")}</dt><dd>{item.rir}</dd></div>}
                    </dl>
                    {(isEnglish ? item.notes_en : item.notes_fa) !== null && (
                      <p>{isEnglish ? item.notes_en : item.notes_fa}</p>
                    )}
                    <Link to={`/exercises/${item.exercise.slug}`}>{t("workoutPlan.detail")}</Link>
                    {item.alternatives.length > 0 && (
                      <details className="workout-alternatives">
                        <summary>{t("workoutPlan.alternatives")}</summary>
                        {interactive
                          ? <WorkoutExerciseReplacementFlow item={item} isEnglish={isEnglish} />
                          : <AlternativeLinks item={item} isEnglish={isEnglish} />}
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        );
        return (
        <details
          className={
            "workout-day"
            + (isFocused ? " workout-day--focus" : "")
            + (isNext ? " workout-day--next" : "")
          }
          open={dayToOpen === number || undefined}
          data-workout-day-id={day.id}
          key={day.id ?? day.day_number}
          role="listitem"
        >
          <summary>
            {isFocused && leadExercise?.exercise.media_path && <span className="workout-day__media"><ExerciseMedia ambient path={leadExercise.exercise.media_path} name={isEnglish ? leadExercise.exercise.name_en : leadExercise.exercise.name_fa} mediaType={leadExercise.exercise.media_type} /></span>}
            <span>{String(number).padStart(2, "0")}</span>
            <div>
              {focusLabel !== null && <small>{focusLabel}</small>}
              <h3>{isEnglish ? day.title_en : day.title_fa}</h3>
              <p>{isFocused && leadExercise ? (isEnglish ? leadExercise.exercise.name_en : leadExercise.exercise.name_fa) + " · " : ""}{t("workoutPlan.sessionMinutes", { count: day.estimated_duration_minutes })}</p>
            </div>
          </summary>
          {day.ai_coach_explanation_fa && (
            <aside className="workout-ai-coach workout-ai-coach--day">
              <span className="workout-ai-coach__icon" aria-hidden="true">✦</span>
              <div><p>{t("workoutPlan.aiCoach")}</p><strong>{day.ai_coach_explanation_fa}</strong></div>
            </aside>
          )}
          {cardioGuidance(day.cardio, isEnglish ? "en" : "fa") && <p>{cardioGuidance(day.cardio, isEnglish ? "en" : "fa")}</p>}
          {renderExercises(mainExercises)}
          {coreExercises.length > 0 && (
            <section className="workout-day__section" aria-labelledby={`workout-day-${day.day_number}-core-title`}>
              <h4 id={`workout-day-${day.day_number}-core-title`}>Core</h4>
              {renderExercises(coreExercises)}
            </section>
          )}
        </details>
        );
      })}
    </div>
  );
}

const replacementReasons: Array<{ value: WorkoutExerciseReplacementReason; fa: string; en: string }> = [
  { value: "equipment_unavailable", fa: "تجهیزاتش را ندارم", en: "I don't have the equipment" },
  { value: "uncomfortable", fa: "با این حرکت راحت نیستم", en: "This movement feels uncomfortable" },
  { value: "pain_or_discomfort", fa: "درد یا ناراحتی دارم", en: "I have pain or discomfort" },
  { value: "temporary_unavailable", fa: "فعلاً دستگاه/محل در دسترس نیست", en: "The equipment or place is temporarily unavailable" },
  { value: "dislike", fa: "این حرکت را دوست ندارم", en: "I don't like this movement" },
  { value: "other", fa: "دلیل دیگر", en: "Another reason" },
];

const replacementScopes: Array<{ value: WorkoutExerciseReplacementScope; fa: string; en: string }> = [
  { value: "this_time", fa: "فقط همین بار", en: "Just this time" },
  { value: "persistent", fa: "از این به بعد", en: "From now on" },
];

function AlternativeLinks({ item, isEnglish }: { item: WorkoutPlanExercise; isEnglish: boolean }) {
  return (
    <ul>
      {item.alternatives.map((alternative) => (
        <li key={alternative.exercise.id}>
          <Link to={`/exercises/${alternative.exercise.slug}`}>
            {isEnglish ? alternative.exercise.name_en : alternative.exercise.name_fa}
          </Link>
          <span>{isEnglish ? alternative.reason_en : alternative.reason_fa}</span>
        </li>
      ))}
    </ul>
  );
}

function WorkoutExerciseReplacementFlow({ item, isEnglish }: { item: WorkoutPlanExercise; isEnglish: boolean }) {
  const [reason, setReason] = useState<WorkoutExerciseReplacementReason | null>(null);
  const [alternativeId, setAlternativeId] = useState<string | null>(null);
  const [step, setStep] = useState<"reason" | "alternative" | "scope" | "success">("reason");
  const [error, setError] = useState<unknown | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const l = (fa: string, en: string) => isEnglish ? en : fa;
  const selectedAlternative = item.alternatives.find(({ exercise }) => exercise.id === alternativeId)?.exercise;

  function chooseReason(value: WorkoutExerciseReplacementReason) {
    setReason(value);
    setAlternativeId(null);
    setError(null);
    setStep("alternative");
  }

  function chooseAlternative(value: string) {
    setAlternativeId(value);
    setError(null);
    setStep("scope");
  }

  function submit(selectedScope: WorkoutExerciseReplacementScope) {
    if (reason === null || alternativeId === null) return;
    setError(null);
    setSubmitting(true);
    void recordExerciseReplacement({
      workout_plan_exercise_id: item.id,
      replacement_exercise_id: alternativeId,
      reason,
      scope: selectedScope,
    })
      .then(() => setStep("success"))
      .catch((cause: unknown) => {
        setError(cause);
        setStep("scope");
      })
      .finally(() => setSubmitting(false));
  }

  if (step === "success" && selectedAlternative !== undefined) {
    return (
      <p className="workout-replacement-success" role="status">
        {l("جایگزین انتخاب‌شده", "Selected replacement")}: {isEnglish ? selectedAlternative.name_en : selectedAlternative.name_fa}
      </p>
    );
  }

  return (
    <div className="workout-replacement-flow">
      {step === "reason" && <p>{l("اول بگو چرا می‌خوای این حرکت رو عوض کنی.", "First, choose why you want to replace it.")}</p>}
      <AppErrorNotice
        audience="member"
        context="workout"
        error={error}
        locale={isEnglish ? "en" : "fa"}
      />
      {step === "reason" && (
        <div className="workout-replacement-options" role="group" aria-label={l("دلیل تعویض", "Replacement reason")}>
          {replacementReasons.map((option) => (
            <button type="button" key={option.value} onClick={() => chooseReason(option.value)}>
              {l(option.fa, option.en)}
            </button>
          ))}
        </div>
      )}
      {step === "alternative" && (
        <>
          <p>{l("حالا حرکتی رو از فهرست انتخاب کن که با محدودیت‌هات سازگاره.", "Now choose a safe movement from the list below.")}</p>
          <div className="workout-replacement-options" role="group" aria-label={l("حرکت‌های جایگزین امن", "Safe alternatives")}>
            {item.alternatives.map((alternative) => (
              <button
                type="button"
                key={alternative.exercise.id}
                aria-label={isEnglish ? alternative.exercise.name_en : alternative.exercise.name_fa}
                onClick={() => chooseAlternative(alternative.exercise.id)}
              >
                {isEnglish ? alternative.exercise.name_en : alternative.exercise.name_fa}
                <span>{isEnglish ? alternative.reason_en : alternative.reason_fa}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {step === "scope" && selectedAlternative !== undefined && (
        <>
          <p>{l(`برای «${selectedAlternative.name_fa}» این تعویض تا چه زمانی باشد؟`, `How long should “${selectedAlternative.name_en}” replace this movement?`)}</p>
          <div className="workout-replacement-options" role="group" aria-label={l("مدت جایگزینی", "Replacement scope")}>
            {replacementScopes.map((option) => (
              <button type="button" key={option.value} disabled={submitting} onClick={() => submit(option.value)}>
                {l(option.fa, option.en)}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function WorkoutExecutionGuide({ plan, isEnglish }: { plan: WorkoutPlan; isEnglish: boolean }) {
  const { t } = useTranslation();
  return (
    <details className="workout-guidance">
      <summary className="workout-guidance__header">
        <span aria-hidden="true">↗</span>
        <h2>{t("workoutPlan.beforeStart")}</h2>
        <AppIcon name="chevron" className="workout-guidance__chevron" />
      </summary>
      <div className="workout-guidance__body">
        <ul>
          {workoutExecutionGuidance(plan.days.flatMap(day => day.exercises), isEnglish ? "en" : "fa").map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function GenerateButton({ generating, onClick, update = false, disabled = false }: { generating: boolean; onClick: () => void; update?: boolean; disabled?: boolean }) {
  const { t } = useTranslation();
  return <button className="workout-generate" type="button" disabled={generating || disabled} onClick={onClick}>{generating ? t("workoutPlan.generating") : t(update ? "workoutPlan.update" : "workoutPlan.generate")}</button>;
}

function StatusPanel({ role, message, action, onAction }: { role: "status" | "alert"; message: string; action?: string; onAction?: () => void }) {
  return <section className="workout-status" role={role}><p>{message}</p>{action !== undefined && onAction !== undefined && <button type="button" onClick={onAction}>{action}</button>}</section>;
}
