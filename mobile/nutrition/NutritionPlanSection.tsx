import { PlanPickerProvider, usePlanPicker, type PickerOrigin, type PickerScroll } from "../billing/PlanPicker";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  FITICIAN_WEEKDAY_LABELS_FA,
  foodMeasurementBasisLabel,
  formatPersianDate,
  formatPersianDateWithWeekday,
  formatTehranDateTime,
  localIsoDate,
  resolvedIanaTimeZone,
} from "@fitician/core";
import { memberNutritionPlan, nutritionPlanDayTabs, nutritionPlanPreviewCopy } from "@fitician/core/nutrition";
import type { TimelineNutrition } from "@fitician/core/program-timeline";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { nutritionKeys, programTimelineKeys } from "../data/queryKeys";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { connectivityMonitor, type ConnectivityStatus } from "../platform/connectivity";
import { AppIcon, Button, Card, Dialog, DisclosureCard, EmptyState, Notice, PersianDatePicker, Sheet, Skeleton } from "../ui/components";
import { getMobileViewState, mobileRequestErrorMessage, type MobileViewState } from "../ui/requestState";
import { RTL_ROW } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";
import { createProgramTimelineApi } from "../programTimeline/programTimelineApi";
import { canGenerateNutritionEstimate, formatNutritionNumber } from "./nutritionModel";
import {
  type FoodReplacementOptions,
  type FoodReplacementPreview,
  type MealFeedbackUpdateResponse,
  type MealRemovalPreview,
  type MealReplacementOptions,
  type MealReplacementPreview,
  type NutritionPlanActionsApi,
  type WeeklyPlanFeedback,
  createNutritionPlanActionsApi,
} from "./nutritionPlanActionsApi";
import {
  createNutritionPlanApi,
  type NutritionPlanStartInput,
  type NutritionPlanApi,
  type PlanBundleSelectResponse,
  type WeeklyPlan,
  type WeeklyPlanDay,
  type WeeklyPlanGeneration,
  type WeeklyPlanHistoryItem,
  type WeeklyPlanMeal,
} from "./nutritionPlanApi";
import {
  canEditNutritionPlan,
  formatNutritionPlanMoney,
  isNutritionPlanExecutable,
  nutritionTimelinePresentation,
  preparedRecipePresentation,
  selectNutritionPlan,
  type PreparedRecipePresentation,
} from "./nutritionPlanModel";
import { NutritionThumbnail } from "./NutritionThumbnail";
import {
  ExpoNutritionPlanPdfStore,
  type StoredNutritionPlanPdf,
} from "./nutritionPlanPdfStore";
import { createNutritionApi, type SafetyDecision } from "./nutritionApi";
import { NutritionGenerationCard, type NutritionGenerationCardStatus } from "./NutritionGenerationCard";
import { NutritionGenerationNotice } from "./NutritionGenerationNotice";
import {
  hasGeneratedPlan,
  resolveNutritionGenerationFeedback,
  type NutritionGenerationAction,
} from "./nutritionGenerationFeedback";
import { SafetySection } from "./NutritionSafetySection";
import { NutritionShoppingList } from "./NutritionShoppingList";

type PdfStatus = "checking" | "downloading" | "error" | "idle" | "ready";
type BundleRole = "budget" | "ideal";
type GenerationFailureState = {
  readonly command?: { readonly newVersion: boolean; readonly operationId?: string };
  readonly error: unknown;
};
type EntitlementPrecheckContext = {
  readonly operationId?: string;
  readonly planId: string | null;
};
type GenerationStage = "idle" | NutritionGenerationCardStatus;

const planWarningMessages: Readonly<Record<string, string>> = {
  INSUFFICIENT_PRICE_COVERAGE: "پوشش قیمت مرجع برای همه مواد غذایی کافی نیست.",
  PHYSICIAN_REVIEW_REQUIRED: "این نسخه تا بررسی پزشک برای تصمیم نهایی آماده نیست.",
  PRICE_SNAPSHOT_STALE: "قیمت‌های مرجع این نسخه ممکن است تازه نباشند.",
  SAFETY_REVIEW_REQUIRED: "این نسخه به بررسی ایمنی تغذیه نیاز دارد.",
};

export function NutritionPlanSection({ safety, scroll, origin }: {
  readonly safety: SafetyDecision | null;
  readonly scroll?: PickerScroll;
  readonly origin?: PickerOrigin;
}) {
  const { user } = useMobileAuth();
  return <PlanPickerProvider product="nutrition" origin={origin} scroll={scroll} key={user?.id}><NutritionPlanContent safety={safety} /></PlanPickerProvider>;
}

function NutritionPlanContent({ safety }: { readonly safety: SafetyDecision | null }) {
  const auth = useMobileAuth();
  const router = useRouter();
  const { openPicker, returned } = usePlanPicker();
  const resumedOperation = useRef<string | null>(null);
  const { planId } = useLocalSearchParams<{ planId?: string }>();

  const entitlements = useMobileEntitlements();
  const hasFullAccess = auth.user?.is_admin === true || entitlements.hasEntitlement("nutrition.plan.generate");
  const queryClient = useQueryClient();
  const connectivityStatus = useConnectivityStatus();
  const nutritionApi = useMemo(
    () => createNutritionApi(auth.request),
    [auth.request],
  );
  const api = useMemo(
    () => createNutritionPlanApi(auth.request, auth.download),
    [auth.download, auth.request],
  );
  const actionsApi = useMemo(
    () => createNutritionPlanActionsApi(auth.request),
    [auth.request],
  );
  const timelineApi = useMemo(
    () => createProgramTimelineApi(auth.request),
    [auth.request],
  );
  const userId = auth.user?.id ?? "";
  const pdfStore = useMemo(() => new ExpoNutritionPlanPdfStore(userId), [userId]);
  const deviceTimezone = useMemo(resolvedIanaTimeZone, []);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(planId ?? null);
  useEffect(() => { setSelectedPlanId(planId ?? null); }, [planId]);
  const [generationResult, setGenerationResult] = useState<WeeklyPlanGeneration | null>(null);
  const [generationError, setGenerationError] = useState<GenerationFailureState | null>(null);
  const [bundleSelectionError, setBundleSelectionError] = useState<string | null>(null);
  const [entitlementPrecheck, setEntitlementPrecheck] = useState<EntitlementPrecheckContext | null>(null);
  const [safetyOverride, setSafetyOverride] = useState<SafetyDecision | null | undefined>(undefined);
  const [safetySheetOpen, setSafetySheetOpen] = useState(false);
  const [safetyGuideOpen, setSafetyGuideOpen] = useState(false);
  const [generationStage, setGenerationStage] = useState<GenerationStage>("idle");
  const generationLockRef = useRef(false);
  const [nutritionStartDate, setNutritionStartDate] = useState(localIsoDate);
  const [nutritionStartError, setNutritionStartError] = useState<string | null>(null);

  useEffect(() => {
    setSafetyOverride(undefined);
  }, [safety]);

  useEffect(() => {
    if (hasFullAccess) {
      setEntitlementPrecheck(null);
    }
  }, [hasFullAccess]);

  const effectiveSafety = safetyOverride !== undefined ? safetyOverride : safety;

  const activeQuery = useQuery({
    queryFn: api.getActive,
    queryKey: nutritionKeys.plan("active"),
  });
  const latestQuery = useQuery({
    queryFn: api.getLatest,
    queryKey: nutritionKeys.plan("latest"),
  });
  const bundleQuery = useQuery({
    queryFn: api.getLatestBundle,
    queryKey: nutritionKeys.latestBundle(),
  });
  const historyQuery = useQuery({
    queryFn: api.getHistory,
    queryKey: nutritionKeys.plans(),
  });
  const selectedQuery = useQuery({
    enabled: selectedPlanId !== null,
    queryFn: () => api.get(selectedPlanId as string),
    queryKey: nutritionKeys.plan(selectedPlanId ?? "selected"),
  });
  const timelineQuery = useQuery({
    queryFn: () => timelineApi.getToday(deviceTimezone),
    queryKey: programTimelineKeys.today(deviceTimezone),
  });

  const activeState = getMobileViewState(activeQuery, { context: "nutrition", connectivityStatus });
  const latestState = getMobileViewState(latestQuery, { context: "nutrition", connectivityStatus });
  const bundleState = getMobileViewState(bundleQuery, { context: "nutrition", connectivityStatus });
  const historyState = getMobileViewState(historyQuery, { context: "nutrition", connectivityStatus });
  const selectedState = getMobileViewState(selectedQuery, { context: "nutrition", connectivityStatus });
  const activeData = viewData(activeState);
  const latestData = viewData(latestState);
  const activePlan = activeData ? memberNutritionPlan(activeData, hasFullAccess) : activeData;
  const latestPlan = latestData ? memberNutritionPlan(latestData, hasFullAccess) : latestData;
  const bundle = hasFullAccess ? viewData(bundleState) : null;
  const history = viewData(historyState) ?? [];
  const selectedData = viewData(selectedState);
  const selectedPlan = selectedData ? memberNutritionPlan(selectedData, hasFullAccess) : selectedData;
  const primarySelection = selectNutritionPlan(activePlan ?? null, latestPlan ?? null);
  const displayedPlan = selectedPlanId === null ? primarySelection.plan : selectedPlan;
  const historical = selectedPlanId !== null && selectedPlanId !== primarySelection.plan?.id;
  const timeline = timelineQuery.data ?? null;
  const timelineNutrition = !historical
    && displayedPlan !== undefined
    && displayedPlan !== null
    && (timeline?.nutrition.plan_id === displayedPlan.id || timeline?.nutrition.plan_id === null || timeline?.nutrition.plan_id === undefined)
    ? timeline?.nutrition ?? null
    : null;
  const offline = connectivityStatus === "offline";
  const entitlementStateReady = entitlements.snapshot !== null && !entitlements.loading;
  const canGeneratePlan = entitlementStateReady;
  const canManagePlan = entitlementStateReady && entitlements.hasEntitlement("nutrition.plan.manage");
  const canGenerate = canGenerateNutritionEstimate(effectiveSafety) && canGeneratePlan && !offline;
  const generate = useMutation({
    mutationFn: (command: { newVersion: boolean; operationId?: string }) => api.generate(command.newVersion, command.operationId),
    retry: false,
    onError: (error: unknown, command) => {
      generationLockRef.current = false;
      setGenerationStage("idle");
      setGenerationResult(null);
      setGenerationError({ command, error });
    },
    onSuccess: async (result) => {
      try {
        const created = hasGeneratedPlan(result);
        if (result?.outcome === "success" && created) {
          setGenerationStage("success");
          setGenerationError(null);
          setEntitlementPrecheck(null);
          setGenerationResult(result);
          setSelectedPlanId(null);
          await Promise.all([
            activeQuery.refetch(),
            latestQuery.refetch(),
            bundleQuery.refetch(),
            historyQuery.refetch(),
            timelineQuery.refetch(),
            queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
          ]);
        } else {
          setGenerationStage("idle");
          setGenerationError(null);
          setGenerationResult(result ?? ({
            generation_id: "",
            outcome: "failed",
            plan: null,
            reason_codes: [],
            warning_codes: [],
          } as unknown as WeeklyPlanGeneration));
        }
      } finally {
        generationLockRef.current = false;
        setGenerationStage("idle");
      }
    },
    onSettled: () => {
      generationLockRef.current = false;
      setGenerationStage("idle");
    },
  });
  const generationInFlight = generationStage !== "idle" || generate.isPending;
  const generationCardStatus: NutritionGenerationCardStatus | null = generationStage !== "idle"
    ? generationStage
    : generate.isPending
      ? "generating"
      : null;
  const selectBundle = useMutation({
    mutationFn: ({ bundleId, role }: { bundleId: string; role: BundleRole }) =>
      api.selectBundle(bundleId, { selected_plan_role: role }),
    onError: (error: unknown) => setBundleSelectionError(nutritionPlanErrorMessage(error)),
    onSuccess: async (result: PlanBundleSelectResponse) => {
      setBundleSelectionError(null);
      setGenerationError(null);
      setGenerationResult(null);
      if (result.plan.lifecycle_status === "active") {
        queryClient.setQueryData(nutritionKeys.plan("active"), result.plan);
      }
      queryClient.setQueryData(nutritionKeys.plan("latest"), result.plan);
      await Promise.all([
        activeQuery.refetch(),
        latestQuery.refetch(),
        historyQuery.refetch(),
        timelineQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
    },
  });
  const startNutrition = useMutation({
    mutationFn: ({ planId, input }: { readonly planId: string; readonly input: NutritionPlanStartInput }) =>
      api.startPlan(planId, input),
    onError: (error: unknown) => setNutritionStartError(nutritionPlanErrorMessage(error)),
    onSuccess: async (result) => {
      setNutritionStartError(null);
      queryClient.setQueryData(nutritionKeys.plan(result.id), result);
      queryClient.setQueryData(nutritionKeys.plan("active"), result);
      queryClient.setQueryData(nutritionKeys.plan("latest"), result);
      await Promise.all([
        activeQuery.refetch(),
        latestQuery.refetch(),
        historyQuery.refetch(),
        timelineQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
      ]);
    },
  });

  const loading = activePlan === undefined && latestPlan === undefined;
  const loadError = activeState.status === "error" && latestState.status === "error";
  const noPlanOffline = offline && displayedPlan === undefined;

  function retry() {
    void Promise.all([activeQuery.refetch(), latestQuery.refetch(), bundleQuery.refetch(), historyQuery.refetch()]);
  }

  function startGeneration(operationId?: string) {
    if (generationLockRef.current || generate.isPending || generationStage !== "idle") return;
    if (offline || !canGenerateNutritionEstimate(effectiveSafety) || !canGeneratePlan) return;
    const saved = displayedPlan ?? latestPlan ?? activePlan;
    if (saved && !hasFullAccess) {
      setGenerationResult(null);
      setGenerationError(null);
      setEntitlementPrecheck({ operationId, planId: saved.id });
      return;
    }
    setEntitlementPrecheck(null);
    generationLockRef.current = true;
    setGenerationStage("generating");
    setGenerationError(null);
    setGenerationResult(null);
    try {
      generate.mutate({ newVersion: operationId !== undefined || saved != null, operationId });
    } catch (error) {
      generationLockRef.current = false;
      setGenerationStage("idle");
      throw error;
    }
  }

  async function rebuildWithFreshInputs() {
    if (offline || generationLockRef.current || generate.isPending || generationStage !== "idle") return;
    const saved = displayedPlan ?? latestPlan ?? activePlan;
    if (saved && !hasFullAccess) {
      setGenerationResult(null);
      setGenerationError(null);
      setEntitlementPrecheck({ planId: saved.id });
      return;
    }
    setEntitlementPrecheck(null);
    generationLockRef.current = true;
    setGenerationStage("generating");
    setGenerationError(null);
    setGenerationResult(null);
    try {
      const [freshSafety] = await Promise.all([
        nutritionApi.getSafety().catch(() => undefined),
        nutritionApi.getCurrentEstimate().catch(() => undefined),
        nutritionApi.getNutritionProfile().catch(() => undefined),
        queryClient.invalidateQueries({ queryKey: nutritionKeys.all }),
        typeof queryClient.refetchQueries === "function"
          ? queryClient.refetchQueries({ queryKey: nutritionKeys.all })
          : Promise.resolve(),
        activeQuery.refetch(),
        latestQuery.refetch(),
        bundleQuery.refetch(),
        historyQuery.refetch(),
      ]);
      if (freshSafety !== undefined) {
        queryClient.setQueryData(nutritionKeys.safety(), freshSafety);
        if (!canGenerateNutritionEstimate(freshSafety)) {
          generationLockRef.current = false;
          setGenerationStage("idle");
          setSafetyOverride(freshSafety);
          return;
        }
      }
      generate.mutate({ newVersion: saved != null });
    } catch (error) {
      generationLockRef.current = false;
      setGenerationStage("idle");
      setGenerationError({ error });
    }
  }

  function handleGenerationAction(action: NutritionGenerationAction) {
    if (generationInFlight) return;
    switch (action.kind) {
      case "budget":
      case "complete_info":
        router.push({
          params: { section: action.targetSection ?? "nutrition" },
          pathname: "/member/profile",
        });
        return;
      case "complete_safety":
        setSafetySheetOpen(true);
        return;
      case "safety_guide":
        setSafetyGuideOpen(true);
        return;
      case "view_plans": {
        const targetPlanId = entitlementPrecheck?.planId ?? latestPlan?.id ?? history[0]?.id ?? null;
        const targetOpId = entitlementPrecheck?.operationId ?? generationError?.command?.operationId;
        openPicker({
          operationId: targetOpId,
          planId: targetPlanId,
          product: "nutrition",
          reason: "generation",
        });
        return;
      }
      case "rebuild_fresh":
        void rebuildWithFreshInputs();
        return;
      case "retry":
        startGeneration(generationError?.command?.operationId);
        return;
    }
  }

  const generationFeedback = resolveNutritionGenerationFeedback({
    connectivityStatus,
    entitlementRequiredPrecheck: entitlementPrecheck !== null,
    entitlementStateReady,
    error: generationError?.error,
    hasFullAccess,
    result: generationResult,
    safety: effectiveSafety,
  });

  useEffect(() => {
    if (!returned || returned.reason !== "generation" || !hasFullAccess || !canGenerate
      || generationLockRef.current || generate.isPending || resumedOperation.current === returned.operationId) return;
    resumedOperation.current = returned.operationId;
    startGeneration(returned.operationId);
  });

  useEffect(() => {
    if (returned && returned.reason !== "generation" && returned.planId) setSelectedPlanId(returned.planId);
  }, [returned]);

  function selectHistoryVersion(version: WeeklyPlanHistoryItem) {
    if (version.id === activePlan?.id) {
      setSelectedPlanId(null);
      return;
    }
    setSelectedPlanId(version.id);
  }

  function handlePlanUpdated(next: WeeklyPlan) {
    queryClient.setQueryData(nutritionKeys.plan(next.id), next);
    queryClient.setQueryData(nutritionKeys.plan("latest"), next);
    void Promise.all([
      activeQuery.refetch(),
      latestQuery.refetch(),
      historyQuery.refetch(),
      timelineQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: programTimelineKeys.all }),
    ]);
  }

  useEffect(() => {
    if (!historical && timeline?.local_date) setNutritionStartDate(timeline.local_date);
  }, [historical, timeline?.local_date]);

  function startNutritionPlan() {
    if (displayedPlan === undefined || displayedPlan === null || historical || offline || startNutrition.isPending) return;
    if (displayedPlan.lifecycle_status !== "ready_to_start") return;
    setNutritionStartError(null);
    startNutrition.mutate({
      input: { start_date: nutritionStartDate, timezone: deviceTimezone },
      planId: displayedPlan.id,
    });
  }

  return (
    <View style={styles.section}>
      {displayedPlan == null && (
        <View>
          <Text style={styles.eyebrow}>برنامه هفتگی اختصاصی</Text>
          <Text accessibilityRole="header" style={styles.planTitle}>برنامه غذایی تو</Text>
        </View>
      )}
      {loading ? <Skeleton height={260} /> : null}
      {loadError && displayedPlan === undefined ? (
        <Notice
          actionLabel="تلاش دوباره"
          message={latestState.status === "error"
            ? latestState.error.message
            : activeState.status === "error"
              ? activeState.error.message
              : "نتونستیم برنامه غذایی‌ات رو بگیریم. دوباره امتحان کن."}
          onAction={retry}
          variant="danger"
        />
      ) : null}
      {noPlanOffline ? <Notice message="برای دریافت برنامه غذایی به اینترنت وصل شو." variant="offline" /> : null}
      {offline && displayedPlan !== undefined && displayedPlan !== null ? (
        <Notice message="نسخه ذخیره‌شده برنامه‌ات رو در حالت آفلاین می‌بینی." variant="offline" />
      ) : null}
      <BundleChoice
        bundle={bundle}
        disabled={!canManagePlan || selectBundle.isPending}
        onSelect={(role) => {
          if (bundle?.bundle_id === null || bundle?.bundle_id === undefined) return;
          setBundleSelectionError(null);
          setGenerationError(null);
          selectBundle.mutate({ bundleId: bundle.bundle_id, role });
        }}
        selectedPlanId={activePlan?.id ?? null}
      />
      {bundleSelectionError !== null ? <Notice message={bundleSelectionError} variant="danger" /> : null}
      {displayedPlan !== undefined && displayedPlan !== null ? (
        <NutritionPlanCard
          key={`${displayedPlan.id}:${displayedPlan.is_preview === true}`}
          api={api}
          actionsApi={actionsApi}
          canManagePlan={canManagePlan}
          connectivityStatus={connectivityStatus}
          historical={historical}
          onPlanUpdated={handlePlanUpdated}
          pdfStore={pdfStore}
          plan={displayedPlan}
          safety={safety}
          history={history}
          historyState={historyState}
          activePlanId={activePlan?.id ?? null}
          onHistoryRetry={() => void historyQuery.refetch()}
          onHistorySelect={selectHistoryVersion}
          selectedPlanId={selectedPlanId}
          nutritionTimeline={timelineNutrition}
          nutritionStartDate={nutritionStartDate}
          nutritionStartError={nutritionStartError}
          nutritionStartPending={startNutrition.isPending}
          onChangeNutritionStartDate={setNutritionStartDate}
          onStartNutrition={startNutritionPlan}
        />
      ) : null}

      {displayedPlan === null && !loading && !loadError && !noPlanOffline ? (
        <EmptyState
          actionDisabled={!canGenerate || generationInFlight}
          actionLabel={generationInFlight ? "در حال ساخت برنامه" : "ساخت برنامه غذایی"}
          actionLoading={generationInFlight}
          onAction={() => startGeneration()}
          title="هنوز برنامه غذایی نداری"
        >
          <Text style={styles.bodyText}>پس از تکمیل پروفایل و ارزیابی ایمنی، برنامه هفتگی از داده‌های تأییدشده ساخته می‌شود.</Text>
        </EmptyState>
      ) : null}

      {latestState.status === "error" && latestPlan !== undefined ? (
        <Notice message={latestState.error.message} variant="warning" />
      ) : null}
      {generationCardStatus !== null ? <NutritionGenerationCard status={generationCardStatus} /> : null}
      {generationCardStatus === null && generationFeedback !== null ? (
        <NutritionGenerationNotice
          actionDisabled={generationInFlight}
          feedback={generationFeedback}
          onAction={handleGenerationAction}
        />
      ) : null}

      {displayedPlan != null && <Button
        disabled={!canGenerate || generationInFlight}
        label={generate.isPending ? "در حال ساخت برنامه" : "ساخت نسخه جدید"}
        loading={generationInFlight}
        onPress={() => startGeneration()}
        variant="secondary"
      />}

      <Sheet
        onClose={() => setSafetySheetOpen(false)}
        title="ارزیابی ایمنی تغذیه"
        visible={safetySheetOpen}
      >
        {safetySheetOpen ? (
          <SafetySection
            api={nutritionApi}
            connectivityStatus={connectivityStatus}
            defaultEditing
            onSaved={(decision) => {
              setSafetyOverride(decision);
              setSafetySheetOpen(false);
              setGenerationError(null);
              setGenerationResult(null);
            }}
            state={effectiveSafety
              ? { data: effectiveSafety, status: "ready" }
              : { data: null, isStale: false, status: "empty" }}
          />
        ) : null}
      </Sheet>

      <Sheet
        onClose={() => setSafetyGuideOpen(false)}
        title="راهنمای ایمنی تغذیه"
        visible={safetyGuideOpen}
      >
        <View style={styles.safetyGuideContent}>
          <Notice
            message="برای محافظت از سلامتت، وقتی شرایط پزشکی خاص، علائم هشدار یا محدودیت شدید حساسیت ثبت شده باشد، ساخت خودکار برنامه فعال نمی‌شود."
            title="چرا ساخت خودکار متوقف شده است؟"
            variant="warning"
          />
          <Text style={styles.bodyText}>
            اگر شرایط ثبت‌شده تغییر کرده یا در ثبت پاسخ‌ها اشتباهی رخ داده، می‌توانی ارزیابی ایمنی را دوباره بررسی کنی یا از پشتیبانی راهنمایی بگیری.
          </Text>
          <Button
            label="بررسی دوباره ایمنی"
            onPress={() => {
              setSafetyGuideOpen(false);
              setSafetySheetOpen(true);
            }}
            variant="secondary"
          />
          <Button
            label="ارتباط با پشتیبانی"
            onPress={() => {
              setSafetyGuideOpen(false);
              router.push("/member/support-new");
            }}
            variant="ghost"
          />
        </View>
      </Sheet>
    </View>
  );
}

function NutritionPlanCard({
  actionsApi,
  api,
  canManagePlan,
  connectivityStatus,
  historical,
  onPlanUpdated,
  pdfStore,
  plan,
  safety,
  activePlanId,
  history,
  historyState,
  onHistoryRetry,
  onHistorySelect,
  selectedPlanId,
  nutritionTimeline,
  nutritionStartDate,
  nutritionStartError,
  nutritionStartPending,
  onChangeNutritionStartDate,
  onStartNutrition,
}: {
  readonly actionsApi: NutritionPlanActionsApi;
  readonly api: NutritionPlanApi;
  readonly canManagePlan: boolean;
  readonly connectivityStatus: ConnectivityStatus;
  readonly historical: boolean;
  readonly onPlanUpdated: (plan: WeeklyPlan) => void;
  readonly pdfStore: ExpoNutritionPlanPdfStore;
  readonly plan: WeeklyPlan;
  readonly safety: SafetyDecision | null;
  readonly activePlanId: string | null;
  readonly history: readonly WeeklyPlanHistoryItem[];
  readonly historyState: MobileViewState<WeeklyPlanHistoryItem[]>;
  readonly onHistoryRetry: () => void;
  readonly onHistorySelect: (version: WeeklyPlanHistoryItem) => void;
  readonly selectedPlanId: string | null;
  readonly nutritionTimeline: TimelineNutrition | null;
  readonly nutritionStartDate: string;
  readonly nutritionStartError: string | null;
  readonly nutritionStartPending: boolean;
  readonly onChangeNutritionStartDate: (value: string) => void;
  readonly onStartNutrition: () => void;
}) {
  const queryClient = useQueryClient();
  const { openPicker, returned } = usePlanPicker();
  const [currentPlan, setCurrentPlan] = useState(plan);
  const feedbackQuery = useQuery({
    enabled: !historical && !plan.is_preview,
    queryFn: () => actionsApi.getFeedback(plan.id),
    queryKey: nutritionKeys.mealFeedback(plan.id),
  });
  const executable = isNutritionPlanExecutable(currentPlan, historical);
  const editable = !currentPlan.is_preview && canManagePlan
    && canEditNutritionPlan(currentPlan, historical, connectivityStatus === "offline")
    && safety?.can_continue_onboarding === true;
  const timelinePresentation = nutritionTimelinePresentation(nutritionTimeline);
  const [selectedDayIndex, setSelectedDayIndex] = useState(
    () => plan.is_preview ? 0 : timelinePresentation.selectedDayIndex ?? 0,
  );
  const selectedDay = currentPlan.days.find((day) => day.day_index === selectedDayIndex && !day.is_locked) ?? currentPlan.days[0] ?? null;

  useEffect(() => {
    setCurrentPlan(plan);
  }, [plan]);

  useEffect(() => {
    const requestedDay = returned?.reason === "day" && returned.planId === plan.id && !plan.is_preview
      ? (returned.day ?? 1) - 1 : null;
    setSelectedDayIndex(requestedDay ?? (plan.is_preview ? 0 : timelinePresentation.selectedDayIndex ?? 0));
  }, [plan.id, plan.is_preview, plan.start_date, nutritionTimeline?.plan_id, nutritionTimeline?.start_date, returned]);

  if (!currentPlan.is_user_visible) {
    return <Notice message="این نسخه برای نمایش عضو آماده نیست." variant="info" />;
  }

  return (
    <View style={styles.planStack}>
      <View style={styles.planHeading}>
        <Text style={styles.eyebrow}>{planHeadingEyebrow(currentPlan, historical)}</Text>
        <Text accessibilityRole="header" style={styles.planTitle}>{planTitle(currentPlan)}</Text>
      </View>
      {!historical && !canManagePlan && !currentPlan.is_preview ? (
        <Notice message="دسترسی مدیریت نسخه فعلی منقضی یا غیرفعال است؛ محتوای برنامه و تاریخچه همچنان قابل مشاهده‌اند." variant="warning" />
      ) : null}
      {!historical && currentPlan.preference_refresh_required ? (
        <Notice message="ترجیحات غذایی‌ات تغییر کرده. برای اعمالشون، برنامه رو دوباره بساز." variant="warning" />
      ) : null}
      <NutritionPlanExecutionCard
        historical={historical}
        nutritionStartDate={nutritionStartDate}
        nutritionStartError={nutritionStartError}
        nutritionStartPending={nutritionStartPending}
        onChangeNutritionStartDate={onChangeNutritionStartDate}
        onStartNutrition={onStartNutrition}
        plan={currentPlan}
        timeline={nutritionTimeline}
      />
      {historical ? <ReferencePlanNotice /> : <PhysicianReviewCard plan={currentPlan} />}
      <PlanMetadata plan={currentPlan} />
      {currentPlan.physician_user_visible_notes ? (
        <PlanNotice message={currentPlan.physician_user_visible_notes} title="یادداشت پزشک" />
      ) : null}
      {!currentPlan.physician_supervision_eligible && currentPlan.physician_change_summary.length > 0 ? (
        <PlanChangeSummary changes={currentPlan.physician_change_summary} />
      ) : null}
      <PlanWarnings codes={currentPlan.warning_codes} />

      <DisclosureCard key={returned?.reason === "day" ? returned.operationId : currentPlan.id} defaultExpanded={currentPlan.is_preview === true || returned?.reason === "day"} style={styles.planDisclosure} title="برنامه تغذیه">
        {!currentPlan.is_preview && <BudgetLedger plan={currentPlan} />}
        {selectedDay !== null ? (
          <View style={styles.daysSection}>
            <DaySelector
              plan={currentPlan}
              selectedDayIndex={selectedDayIndex}
              onSelect={(index, locked) => {
                if (locked) {
                  openPicker({ product: "nutrition", planId: currentPlan.id, reason: "day", day: index + 1, week: 1 });
                } else {
                  setSelectedDayIndex(index);
                }
              }}
            />
            {currentPlan.is_preview && (
              <Notice
                actionLabel="مشاهده اشتراک‌ها"
                message={nutritionPlanPreviewCopy.fa}
                onAction={() => openPicker({ product: "nutrition", planId: currentPlan.id, reason: "day" })}
                variant="info"
              />
            )}
            {timelinePresentation.state === "active" && timelinePresentation.absoluteDayNumber !== null ? (
              <Text style={styles.todayPlanLabel} testID="nutrition-timeline-today">
                امروز · روز {formatNutritionNumber(timelinePresentation.absoluteDayNumber)} برنامه
              </Text>
            ) : null}
            <NutritionDayCard
              actionsApi={actionsApi}
              api={api}
              canEdit={editable}
              day={selectedDay}
              feedback={feedbackQuery.data?.feedback ?? {}}
              onFeedbackSaved={(result) => {
                queryClient.setQueryData<WeeklyPlanFeedback>(nutritionKeys.mealFeedback(currentPlan.id), {
                  feedback: {
                    ...feedbackQuery.data?.feedback,
                    [result.meal_id]: result.feedback_type,
                  },
                });
              }}
              onLockChanged={(mealId, isLocked) => {
                setCurrentPlan((previous) => updateMealLock(previous, mealId, isLocked));
              }}
              onPlanUpdated={(next) => {
                setCurrentPlan(next);
                onPlanUpdated(next);
              }}
              planId={currentPlan.id}
            />
          </View>
        ) : (
          <Notice message="هنوز روزی برای این نسخه از برنامه ثبت نشده." variant="info" />
        )}
        <NutritionPlanHistory
          activePlanId={activePlanId}
          history={history}
          onRetry={onHistoryRetry}
          onSelect={onHistorySelect}
          selectedPlanId={selectedPlanId}
          state={historyState}
        />
      </DisclosureCard>

      {!currentPlan.is_preview && <NutritionNutrientDisclosure currentPlan={currentPlan} />}
      {!currentPlan.is_preview && <NutritionShoppingList
        api={api}
        connectivityStatus={connectivityStatus}
        executable={executable}
        historical={historical}
        planId={currentPlan.id}
      />}
      {currentPlan.is_preview ? (
        <>
          <LockedPlanAction title="لیست خرید دقیق" detail="مقدار مواد غذایی برای هفت روز" onPress={() => openPicker({ product: "nutrition", planId: currentPlan.id, reason: "shopping" })} />
          <LockedPlanAction title="دانلود نسخه کامل PDF برنامه غذایی" accessibilityLabel="دانلود نسخه PDF برنامه غذایی" detail="نسخه چاپی هفته با وعده‌ها، مقادیر مواد غذایی و جدول ماکروها" onPress={() => openPicker({ product: "nutrition", planId: currentPlan.id, reason: "pdf" })} />
        </>
      ) : (
        <NutritionPlanPdf api={api} connectivityStatus={connectivityStatus} pdfStore={pdfStore} planId={plan.id} />
      )}
    </View>
  );
}

function NutritionPlanExecutionCard({
  historical,
  nutritionStartDate,
  nutritionStartError,
  nutritionStartPending,
  onChangeNutritionStartDate,
  onStartNutrition,
  plan,
  timeline,
}: {
  readonly historical: boolean;
  readonly nutritionStartDate: string;
  readonly nutritionStartError: string | null;
  readonly nutritionStartPending: boolean;
  readonly onChangeNutritionStartDate: (value: string) => void;
  readonly onStartNutrition: () => void;
  readonly plan: WeeklyPlan;
  readonly timeline: TimelineNutrition | null;
}) {
  if (historical) return null;

  const state = timeline?.state ?? (plan.lifecycle_status === "ready_to_start" ? "ready_to_start" : null);
  if (state === "ready_to_start") {
    return (
      <Card style={styles.executionCard} testID="nutrition-plan-start-card">
        <Text style={styles.eyebrow}>برنامه تغذیه</Text>
        <Text style={styles.executionTitle}>برنامه تغذیه آماده شروع است</Text>
        <PersianDatePicker
          accessibilityLabel="تاریخ شروع برنامه غذایی"
          label="تاریخ شروع"
          onChange={onChangeNutritionStartDate}
          testID="nutrition-start-date"
          value={nutritionStartDate}
        />
        {formatPlanDateWithWeekday(nutritionStartDate) !== null ? (
          <Text style={styles.executionBody}>
            تاریخ شروع: {formatPlanDateWithWeekday(nutritionStartDate)}
          </Text>
        ) : null}
        {nutritionStartError !== null ? <Notice message={nutritionStartError} variant="danger" /> : null}
        <Button
          disabled={nutritionStartPending}
          label="شروع برنامه غذایی"
          loading={nutritionStartPending}
          onPress={onStartNutrition}
        />
      </Card>
    );
  }

  if (state === "scheduled_start") {
    return (
      <Card style={styles.executionCard} testID="nutrition-plan-scheduled-card">
        <Text style={styles.eyebrow}>برنامه تغذیه</Text>
        <Text style={styles.executionTitle}>شروع برنامه زمان‌بندی شده است</Text>
        {plan.start_date ? <Text style={styles.executionBody}>تاریخ شروع: {formatPlanDateWithWeekday(plan.start_date)}</Text> : null}
      </Card>
    );
  }

  return null;
}

function PhysicianReviewCard({ plan }: { readonly plan: WeeklyPlan }) {
  if (!plan.physician_review_required) {
    return (
      <View style={[styles.reviewCard, styles.reviewNotRequired]}>
        <View style={[styles.reviewBadge, RTL_ROW]}>
          <View style={[styles.doctorAvatar, styles.doctorAvatarNotRequired]}>
            <Text style={styles.doctorEmoji}>✓</Text>
          </View>
          <View style={styles.reviewContent}>
            <Text style={styles.reviewTitle}>بررسی پزشک لازم نیست</Text>
            <Text style={styles.reviewSubtitle}>این نسخه طبق مسیر خودکار قابل استفاده است.</Text>
          </View>
        </View>
      </View>
    );
  }
  const approved = plan.physician_approved && plan.review_status === "approved";
  return (
    <View style={[styles.reviewCard, approved ? styles.reviewApproved : styles.reviewPending]}>
      <View style={[styles.reviewBadge, RTL_ROW]}>
        <View style={[styles.doctorAvatar, approved && styles.doctorAvatarApproved]}>
          <Text style={styles.doctorEmoji}>🧑‍⚕️</Text>
        </View>
        <View style={styles.reviewContent}>
          <Text style={[styles.reviewTitle, approved ? styles.reviewTitleApproved : styles.reviewTitlePending]}>
            {approved ? "تأییدشده توسط پزشک" : "در انتظار بررسی پزشک"}
          </Text>
          {!approved ? <Text style={styles.reviewSubtitle}>پیش‌نویس موقت؛ نیازمند بررسی پزشک</Text> : null}
          {approved && plan.physician_approved_at ? (
            <Text style={styles.reviewSubtitle}>تاریخ تأیید: {formatPlanDateTime(plan.physician_approved_at)}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function ReferencePlanNotice() {
  return (
    <View style={styles.referenceNotice}>
      <Text style={styles.referenceNoticeText}>این نسخه رو برای مرور در تاریخچه نگه داشتیم. برنامه فعلی‌ات جداست.</Text>
    </View>
  );
}

function PlanMetadata({ plan }: { readonly plan: WeeklyPlan }) {
  const references = plan.price_snapshot.references;
  const mainMeals = snapshotNumber(plan.input_snapshot, "main_meals_per_day");
  const snacks = snapshotNumber(plan.input_snapshot, "snacks_per_day");
  const mainMealsLabel = mainMeals === null ? "—" : formatNutritionNumber(mainMeals);
  const snacksLabel = snacks === null ? "—" : formatNutritionNumber(snacks);
  return (
    <View style={styles.meta}>
      <View style={[styles.metaChip, RTL_ROW]}>
        <Text style={styles.metaIcon}>📋</Text>
        <Text style={styles.metaValue}>نسخه {formatNutritionNumber(plan.revision)}</Text>
        <Text style={styles.metaTag}>{lifecycleLabel(plan.lifecycle_status)}</Text>
      </View>
      <View style={[styles.metaChip, RTL_ROW]}>
        <Text style={styles.metaIcon}>🏷️</Text>
        <Text style={styles.metaText}>
          {references !== undefined && references !== null ? "قیمت‌ها به‌روز و معتبر" : "استعلام قیمت"}
        </Text>
      </View>
      <View style={[styles.metaChip, RTL_ROW]}>
        <Text style={styles.metaIcon}>🍽️</Text>
        <Text style={styles.metaText}>چیدمان: {mainMealsLabel} وعده اصلی + {snacksLabel} میان‌وعده</Text>
      </View>
    </View>
  );
}

function PlanNotice({ message, title }: { readonly message: string; readonly title: string }) {
  return (
    <View style={styles.planNotice}>
      <Text style={styles.planNoticeTitle}>{title}</Text>
      <Text style={styles.planNoticeMessage}>{message}</Text>
    </View>
  );
}

function PlanChangeSummary({ changes }: { readonly changes: readonly { [key: string]: unknown }[] }) {
  return (
    <View style={styles.planNotice}>
      <Text style={styles.planNoticeTitle}>خلاصه تغییرات پزشک</Text>
      {changes.map((change, index) => (
        <View key={`${String(change.operation ?? change.action ?? "change")}-${index}`} style={[styles.changeRow, RTL_ROW]}>
          <Text style={styles.changeBullet}>•</Text>
          <Text style={styles.planNoticeMessage}>{String(change.operation ?? change.action ?? "تغییر برنامه")}</Text>
        </View>
      ))}
    </View>
  );
}

function BudgetLedger({ plan }: { readonly plan: WeeklyPlan }) {
  const status = plan.budget_status;
  const statusStyle = status === "within_budget"
    ? styles.ledgerValueWithin
    : status === "over_budget"
      ? styles.ledgerValueOver
      : status === "flexible_overage"
        ? styles.ledgerValueFlexible
        : styles.ledgerValue;
  const icon = status === "within_budget" ? "✅" : status === "over_budget" ? "⚠️" : "📊";
  return (
    <View accessibilityLabel="بودجه برنامه" style={styles.ledger}>
      <LedgerItem icon="🏷️" label="هزینه برآوردی هفته" value={formatNutritionPlanMoney(plan.weekly_cost_irr)} valueStyle={styles.ledgerValueCost} />
      <LedgerItem icon="👛" label="بودجه هفتگی" value={formatNutritionPlanMoney(plan.weekly_budget_irr)} valueStyle={styles.ledgerValue} />
      <LedgerItem icon={icon} label="وضعیت بودجه" value={budgetStatusLabel(status)} valueStyle={statusStyle} />
    </View>
  );
}

function LedgerItem({ icon, label, value, valueStyle }: { readonly icon: string; readonly label: string; readonly value: string; readonly valueStyle: object }) {
  return (
    <View style={[styles.ledgerItem, RTL_ROW]}>
      <Text style={styles.ledgerIcon}>{icon}</Text>
      <View style={styles.ledgerContent}>
        <Text style={styles.ledgerLabel}>{label}</Text>
        <Text style={[styles.ledgerValue, valueStyle]}>{value}</Text>
      </View>
    </View>
  );
}

function NutritionNutrientDisclosure({ currentPlan }: { readonly currentPlan: WeeklyPlan }) {
  return (
    <DisclosureCard defaultExpanded={false} style={styles.planDisclosure} title="هدف در برابر مقدار برنامه">
      <View style={styles.nutrientGrid}>
        {Object.values(currentPlan.nutrients).map((nutrient) => (
          <View key={nutrient.nutrient_code} style={styles.nutrientCard}>
            <Text style={styles.nutrientLabel}>{nutritionLabel(nutrient.nutrient_code)}</Text>
            <Text style={styles.nutrientValue}>{formatNutritionNumber(nutrient.planned)} {nutrient.unit}</Text>
            <Text style={[styles.nutrientStatus, nutrientStatusStyle(nutrient.status)]}>{nutritionStatusLabel(nutrient.status)}</Text>
            <Text style={styles.nutrientDetail}>
              {nutrient.reference_kind ? `مرجع: ${nutrient.reference_kind}` : "مرجع هدف برنامه"}
              {nutrient.data_confidence ? ` · اطمینان: ${nutrient.data_confidence}` : ""}
            </Text>
            {nutrient.difference_from_preferred !== null ? (
              <Text style={styles.nutrientDetail}>اختلاف با مقدار ترجیحی: {formatNutritionNumber(nutrient.difference_from_preferred)}</Text>
            ) : null}
          </View>
        ))}
      </View>
    </DisclosureCard>
  );
}

function snapshotNumber(snapshot: { [key: string]: unknown }, key: string): number | null {
  const value = snapshot[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function NutritionDayCard({
  actionsApi,
  api,
  canEdit,
  day,
  feedback,
  onFeedbackSaved,
  onLockChanged,
  onPlanUpdated,
  planId,
}: {
  readonly actionsApi: NutritionPlanActionsApi;
  readonly api: NutritionPlanApi;
  readonly canEdit: boolean;
  readonly day: WeeklyPlanDay;
  readonly feedback: WeeklyPlanFeedback["feedback"];
  readonly onFeedbackSaved: (result: MealFeedbackUpdateResponse) => void;
  readonly onLockChanged: (mealId: string, isLocked: boolean) => void;
  readonly onPlanUpdated: (plan: WeeklyPlan) => void;
  readonly planId: string;
}) {
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState<string | null>(null);

  async function regenerateUnlockedMeals() {
    if (!canEdit || regenerating) return;
    setRegenerating(true);
    setRegenerateError(null);
    try {
      const next = await api.partialRegenerate(planId, [day.day_index]);
      onPlanUpdated(next);
    } catch (error) {
      setRegenerateError(nutritionPlanErrorMessage(error));
    } finally {
      setRegenerating(false);
    }
  }

  return (
    <View style={styles.dayCard}>
      <View style={styles.dailySummary}>
        <View style={styles.dailySummaryItem}>
          <Text style={styles.dailySummaryValue}>
            {formatNutritionNumber(day.nutrient_totals.energy_kcal ?? 0)} kcal
          </Text>
          <Text style={styles.dailySummaryLabel}>جمع روز</Text>
        </View>
        <View style={styles.dailySummaryItem}>
          <Text style={styles.dailySummaryValue}>{formatNutritionPlanMoney(day.cost_irr)}</Text>
          <Text style={styles.dailySummaryLabel}>هزینه</Text>
        </View>
        <View style={styles.dailySummaryItem}>
          <Text style={styles.dailySummaryValue}>{formatNutritionNumber(day.nutrient_totals.protein_g ?? 0)} g</Text>
          <Text style={styles.dailySummaryLabel}>پروتئین</Text>
        </View>
        <View style={styles.dailySummaryItem}>
          <Text style={styles.dailySummaryValue}>{formatNutritionNumber(day.nutrient_totals.carbohydrate_g ?? 0)} g</Text>
          <Text style={styles.dailySummaryLabel}>کربوهیدرات</Text>
        </View>
      </View>
      {canEdit && day.meals.some((meal) => !meal.is_locked) ? (
        <Button
          disabled={regenerating}
          label="بازسازی وعده‌های باز این روز"
          loading={regenerating}
          onPress={() => void regenerateUnlockedMeals()}
          variant="secondary"
        />
      ) : null}
      {regenerateError !== null ? <Notice message={regenerateError} variant="danger" /> : null}
      <View style={styles.mealStack}>
        {day.meals.map((meal) => (
          <NutritionMealCard
            actionsApi={actionsApi}
            canEdit={canEdit}
            feedbackType={feedback[meal.id]}
            key={meal.id}
            meal={meal}
            onFeedbackSaved={onFeedbackSaved}
            onLockChanged={onLockChanged}
            onPlanUpdated={onPlanUpdated}
            planId={planId}
          />
        ))}
      </View>
    </View>
  );
}

type ReplacementSelector =
  | { readonly kind: "food"; readonly options: FoodReplacementOptions | null; readonly selectedId: string | null; readonly targetFoodId: string | null }
  | { readonly kind: "meal"; readonly options: MealReplacementOptions | null; readonly selectedId: string | null };

type PlanEditPreview =
  | { readonly data: MealRemovalPreview; readonly kind: "remove" }
  | { readonly data: MealReplacementPreview; readonly kind: "meal"; readonly replacementId: string }
  | { readonly data: FoodReplacementPreview; readonly foodId: string; readonly kind: "food"; readonly replacementId: string };

type MealAction = "confirm" | "feedback" | "lock" | "options";

function NutritionMealCard({
  actionsApi,
  canEdit,
  feedbackType,
  meal,
  onFeedbackSaved,
  onLockChanged,
  onPlanUpdated,
  planId,
}: {
  readonly actionsApi: NutritionPlanActionsApi;
  readonly canEdit: boolean;
  readonly feedbackType: WeeklyPlanFeedback["feedback"][string] | undefined;
  readonly meal: WeeklyPlanMeal;
  readonly onFeedbackSaved: (result: MealFeedbackUpdateResponse) => void;
  readonly onLockChanged: (mealId: string, isLocked: boolean) => void;
  readonly onPlanUpdated: (plan: WeeklyPlan) => void;
  readonly planId: string;
}) {
  const mealLabel = meal.name_fa ?? meal.name_en ?? "وعده غذایی";
  const mealName = meal.meal_code === null || meal.meal_code === undefined
    ? mealLabel
    : `${meal.meal_code} — ${mealLabel}`;
  const mealMacroEntries = ["energy_kcal", "protein_g", "carbohydrate_g", "fat_g", "total_fat_g", "fibre_g", "sodium_mg", "free_sugar_g", "saturated_fat_g"].flatMap((code) => {
    const value = meal.nutrient_totals[code];
    return typeof value === "number" ? [{ code, unit: code === "energy_kcal" ? "kcal" : code.endsWith("_mg") ? "mg" : "g", value }] : [];
  });
  const [busy, setBusy] = useState<MealAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selector, setSelector] = useState<ReplacementSelector | null>(null);
  const [preview, setPreview] = useState<PlanEditPreview | null>(null);
  const editable = canEdit && busy === null;

  async function toggleLock() {
    if (!canEdit || busy !== null) return;
    setBusy("lock");
    setError(null);
    try {
      const result = await actionsApi.setMealLock(planId, meal.id, !meal.is_locked);
      onLockChanged(result.meal_id, result.is_locked);
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function saveFeedback(feedback: "liked" | "disliked") {
    if (!canEdit || busy !== null) return;
    setBusy("feedback");
    setError(null);
    try {
      const result = await actionsApi.setMealFeedback(planId, meal.id, {
        feedback_type: feedback,
        notes: null,
      });
      onFeedbackSaved(result);
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function openMealReplacement() {
    if (!canEdit || meal.is_locked || busy !== null) return;
    setBusy("options");
    setError(null);
    setSelector({ kind: "meal", options: null, selectedId: null });
    try {
      const options = await actionsApi.getMealReplacementOptions(planId, meal.id);
      setSelector({ kind: "meal", options, selectedId: null });
    } catch (actionError) {
      setSelector(null);
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function openFoodReplacement() {
    if (!canEdit || meal.is_locked || busy !== null) return;
    setError(null);
    setSelector({ kind: "food", options: null, selectedId: null, targetFoodId: null });
  }

  async function loadFoodReplacementOptions(foodId: string) {
    if (selector?.kind !== "food" || busy !== null) return;
    setBusy("options");
    setError(null);
    try {
      const options = await actionsApi.getFoodReplacementOptions(planId, meal.id, foodId);
      setSelector({ ...selector, options, targetFoodId: foodId, selectedId: null });
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function previewSelectedReplacement() {
    if (selector === null || selector.selectedId === null || busy !== null) return;
    setBusy("options");
    setError(null);
    try {
      if (selector.kind === "meal" && selector.options !== null) {
        const replacement = selector.options.options.find((option) => option.id === selector.selectedId);
        if (replacement === undefined) return;
        const data = await actionsApi.previewReplaceMeal(planId, {
          expected_plan_revision_id: planId,
          meal_id: meal.id,
          replacement_meal_id: replacement.id,
        });
        setPreview({ data, kind: "meal", replacementId: replacement.id });
        setSelector(null);
      } else if (selector.kind === "food" && selector.options !== null && selector.targetFoodId !== null) {
        const replacement = selector.options.options.find((option) => option.food_id === selector.selectedId);
        if (replacement === undefined) return;
        const data = await actionsApi.previewReplaceFood(planId, {
          expected_plan_revision_id: planId,
          food_id: selector.targetFoodId,
          meal_id: meal.id,
          replacement_food_id: replacement.food_id,
        });
        setPreview({ data, foodId: selector.targetFoodId, kind: "food", replacementId: replacement.food_id });
        setSelector(null);
      }
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function previewRemoval() {
    if (!canEdit || meal.is_locked || busy !== null) return;
    setBusy("options");
    setError(null);
    try {
      const data = await actionsApi.previewRemoveMeal(planId, meal.id);
      setPreview({ data, kind: "remove" });
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  async function confirmPreview() {
    if (preview === null || busy !== null) return;
    setBusy("confirm");
    setError(null);
    try {
      const next = preview.kind === "remove"
        ? await actionsApi.confirmRemoveMeal(planId, {
          expected_plan_revision_id: preview.data.expected_plan_revision_id,
          meal_id: preview.data.meal_id,
        })
        : preview.kind === "meal"
          ? await actionsApi.confirmReplaceMeal(planId, {
            expected_plan_revision_id: preview.data.expected_plan_revision_id,
            meal_id: preview.data.meal_id,
            replacement_meal_id: preview.replacementId,
          })
          : await actionsApi.confirmReplaceFood(planId, {
            expected_plan_revision_id: preview.data.expected_plan_revision_id,
            food_id: preview.data.food_id,
            meal_id: preview.data.meal_id,
            replacement_food_id: preview.replacementId,
          });
      setPreview(null);
      setSelector(null);
      onPlanUpdated(next);
    } catch (actionError) {
      setError(nutritionPlanErrorMessage(actionError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <DisclosureCard
      leading={<NutritionThumbnail imageUrl={meal.image_url} name={mealName} style={styles.mealThumbnail} />}
      summary={`${mealRoleLabel(meal.slot_role)} · ${formatNutritionNumber(meal.slot_role === "free_meal" ? meal.target_distribution.goal_calories ?? 0 : meal.nutrient_totals.energy_kcal ?? 0)} kcal · ${formatNutritionPlanMoney(meal.cost_irr)}`}
      style={styles.mealCard}
      title={mealName}
    >
      {meal.is_locked ? <Text style={styles.lockedLabel}>این وعده قفل شده است</Text> : null}
      {meal.foods.length > 0 ? (
        <View style={styles.foodStack}>
          {meal.foods.map((food) => (
            <View key={`${food.slug}-${food.food_id ?? food.item_kind}`}>
              <View style={[styles.foodRow, RTL_ROW]}>
                <NutritionThumbnail
                  imageUrl={food.image_url}
                  name={food.name_fa || food.name_en}
                  style={styles.foodThumbnail}
                />
                <Text style={styles.foodName}>{food.name_fa || food.name_en}</Text>
                <Text style={styles.foodAmount}>{formatNutritionNumber(food.grams)} گرم · {foodMeasurementBasisLabel(food.measurement_basis)}</Text>
              </View>
              <PreparedRecipeSummary summary={preparedRecipePresentation(food)} />
            </View>
          ))}
        </View>
      ) : <Text style={styles.bodyText}>{meal.slot_role === "free_meal" ? "این مقدار سهم وعده آزاد توی برنامه‌ست. غذایی رو که واقعاً خوردی جدا ثبت کن." : "جزئیات این وعده هنوز در دسترس نیست."}</Text>}
      {mealMacroEntries.length > 0 ? (
        <View style={[styles.mealNutrients, RTL_ROW]}>
          {mealMacroEntries.map((nutrient) => (
            <View key={nutrient.code} style={styles.mealNutrient}>
              <Text style={styles.mealNutrientValue}>{formatNutritionNumber(nutrient.value)} {nutrient.unit}</Text>
              <Text style={styles.mealNutrientLabel}>{nutritionLabel(nutrient.code)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {error !== null ? <Notice message={error} variant="danger" /> : null}
      <View style={[styles.mealActions, RTL_ROW]}>
        <Button
          disabled={!editable}
          label={meal.is_locked ? "باز کردن قفل" : "قفل وعده"}
          loading={busy === "lock"}
          onPress={() => void toggleLock()}
          variant="ghost"
        />
        <Button
          disabled={!editable}
          label={feedbackType === "liked" ? "پسندیده شد" : "پسندیدم"}
          loading={busy === "feedback"}
          onPress={() => void saveFeedback("liked")}
          variant="ghost"
        />
        <Button
          disabled={!editable}
          label={feedbackType === "disliked" ? "کمتر پیشنهاد بده ✓" : "کمتر پیشنهاد بده"}
          loading={busy === "feedback"}
          onPress={() => void saveFeedback("disliked")}
          variant="ghost"
        />
        <Button
          disabled={!editable || meal.is_locked}
          label="تعویض وعده"
          loading={busy === "options" && selector?.kind === "meal"}
          onPress={() => void openMealReplacement()}
          variant="secondary"
        />
        {meal.foods.some((food) => food.food_id !== null) ? (
          <Button
            disabled={!editable || meal.is_locked}
            label="تعویض ماده غذایی"
            onPress={() => void openFoodReplacement()}
            variant="secondary"
          />
        ) : null}
        <Button
          disabled={!editable || meal.is_locked}
          label="حذف وعده"
          loading={busy === "options" && selector === null}
          onPress={() => void previewRemoval()}
          variant="danger"
        />
      </View>
      <ReplacementSheet
        busy={busy === "options"}
        onClose={() => setSelector(null)}
        onFoodTarget={loadFoodReplacementOptions}
        onSelect={(selectedId) => {
          if (selector === null) return;
          setSelector({ ...selector, selectedId });
        }}
        onSubmit={() => void previewSelectedReplacement()}
        selector={selector}
        meal={meal}
      />
      <Dialog
        confirmLabel="تأیید تغییر"
        destructive={preview?.kind === "remove"}
        message={previewMessage(preview)}
        onClose={() => setPreview(null)}
        onConfirm={() => void confirmPreview()}
        title="تأیید تغییر برنامه"
        visible={preview !== null}
      >
        {previewRequiresReview(preview) ? <Notice message="این تغییر نیازمند بررسی دوباره پزشک است." variant="warning" /> : null}
      </Dialog>
    </DisclosureCard>
  );
}

function ReplacementSheet({
  busy,
  meal,
  onClose,
  onFoodTarget,
  onSelect,
  onSubmit,
  selector,
}: {
  readonly busy: boolean;
  readonly meal: WeeklyPlanMeal;
  readonly onClose: () => void;
  readonly onFoodTarget: (foodId: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onSubmit: () => void;
  readonly selector: ReplacementSelector | null;
}) {
  const visible = selector !== null;
  const options = selector?.options;
  const targetFood = selector?.kind === "food" ? meal.foods.find((food) => food.food_id === selector.targetFoodId) : undefined;
  return (
    <Sheet onClose={onClose} title={selector?.kind === "food" ? "تعویض ماده غذایی" : "تعویض وعده"} visible={visible}>
      {selector?.kind === "food" && selector.targetFoodId === null ? (
        <View style={styles.optionStack}>
          <Text style={styles.bodyText}>ابتدا ماده غذایی موردنظر را انتخاب کن.</Text>
          {meal.foods.filter((food) => food.food_id !== null).map((food) => (
            <Button
              key={food.food_id}
              label={food.name_fa || food.name_en}
              onPress={() => onFoodTarget(food.food_id as string)}
              variant="secondary"
            />
          ))}
        </View>
      ) : options === null ? (
        <Skeleton height={160} />
      ) : selector !== null && options !== undefined ? (
        <View style={styles.optionStack}>
          <Text style={styles.bodyText}>
            {targetFood ? `جایگزین‌های ${targetFood.name_fa || targetFood.name_en}` : "یک جایگزین سازگار را انتخاب کن."}
          </Text>
          {options.options.length === 0 ? <Notice message="جایگزین سازگاری در دسترس نیست." variant="info" /> : null}
          {options.options.map((option) => {
            const id = "food_id" in option ? option.food_id : option.id;
            const name = option.name_fa || option.name_en;
            const selected = selector.selectedId === id;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                key={id}
                onPress={() => onSelect(id)}
                style={[styles.option, RTL_ROW, selected && styles.optionSelected]}
              >
                <NutritionThumbnail imageUrl={option.image_url} name={name} style={styles.optionThumbnail} />
                <Text style={[styles.optionName, selected && styles.optionNameSelected]}>{name}</Text>
                <Text style={styles.optionMeta}>{formatNutritionPlanMoney(option.cost_irr)}</Text>
              </Pressable>
            );
          })}
          <Button disabled={busy || selector.selectedId === null} label="بررسی تغییر" loading={busy} onPress={onSubmit} />
        </View>
      ) : null}
    </Sheet>
  );
}

function previewMessage(preview: PlanEditPreview | null): string {
  if (preview === null) return "";
  if (preview.kind === "remove") {
    return `حذف این وعده حدود ${formatNutritionPlanMoney(Math.abs(preview.data.weekly_cost_delta_irr))} تغییر هزینه دارد. این عملیات قابل بازگشت خودکار نیست.`;
  }
  const delta = preview.kind === "meal" ? preview.data.weekly_cost_delta_irr : preview.data.cost_delta_irr;
  return `این تغییر ${delta >= 0 ? "حدود " : "حدود "}${formatNutritionPlanMoney(Math.abs(delta))} در هزینه اثر می‌گذارد. قبل از ثبت، خلاصه تغییر را بررسی کن.`;
}

function previewRequiresReview(preview: PlanEditPreview | null): boolean {
  if (preview === null) return false;
  return preview.data.requires_physician_review;
}

function updateMealLock(plan: WeeklyPlan, mealId: string, isLocked: boolean): WeeklyPlan {
  return {
    ...plan,
    days: plan.days.map((day) => ({
      ...day,
      meals: day.meals.map((meal) => meal.id === mealId ? { ...meal, is_locked: isLocked } : meal),
    })),
  };
}

function PreparedRecipeSummary({ summary }: { readonly summary: PreparedRecipePresentation | null }) {
  if (summary === null) return null;
  return (
    <View style={styles.preparedRecipeCard}>
      <View style={styles.preparedRecipeHeading}>
        <Text style={styles.preparedRecipeTitle}>خلاصه دستور آماده</Text>
        <Text style={[styles.preparedRecipeStatus, summary.status === "estimated" && styles.preparedRecipeEstimated]}>
          {summary.status === "estimated" ? "تخمینی" : "تأیید شده"}
        </Text>
      </View>
      {summary.nutrients.length > 0 ? (
        <View style={styles.preparedRecipeNutrients}>
          {summary.nutrients.map((nutrient) => (
            <Text key={nutrient.code} style={styles.preparedRecipeNutrient}>
              {nutritionLabel(nutrient.code)}: {formatNutritionNumber(nutrient.value)}
            </Text>
          ))}
        </View>
      ) : null}
      {summary.costIrrPer100g !== null ? (
        <Text style={styles.preparedRecipeCost}>
          {formatNutritionPlanMoney(summary.costIrrPer100g)} در ۱۰۰ گرم
        </Text>
      ) : null}
    </View>
  );
}

function LockedPlanAction({ title, detail, accessibilityLabel = title, onPress }: {
  readonly title: string;
  readonly detail: string;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="مشاهده اشتراک‌ها"
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.pdfCta, styles.lockedAction, RTL_ROW]}
    >
      <AppIcon color={fiticianTokens.colors.amber} name="lock" size={fiticianTokens.iconSize.md} />
      <View style={styles.pdfContent}>
        <Text style={styles.pdfTitle}>{title}</Text>
        <Text style={styles.pdfSubtitle}>{detail}</Text>
      </View>
    </Pressable>
  );
}

function NutritionPlanPdf({
  api,
  connectivityStatus,
  pdfStore,
  planId,
}: {
  readonly api: NutritionPlanApi;
  readonly connectivityStatus: ConnectivityStatus;
  readonly pdfStore: ExpoNutritionPlanPdfStore;
  readonly planId: string;
}) {
  const { openPicker } = usePlanPicker();
  const { refresh } = useMobileEntitlements();
  const [status, setStatus] = useState<PdfStatus>("checking");
  const [stored, setStored] = useState<StoredNutritionPlanPdf | null>(null);
  const [error, setError] = useState<unknown | null>(null);
  const currentRequest = useRef<object | null>(null);
  useLayoutEffect(() => {
    currentRequest.current = {};
    return () => { currentRequest.current = null; };
  }, [planId, pdfStore]);

  useEffect(() => {
    let mounted = true;
    setStatus("checking");
    setStored(null);
    setError(null);
    void pdfStore.get(planId).then((value) => {
      if (!mounted) return;
      setStored(value);
      setStatus(value === null ? "idle" : "ready");
    }).catch(() => {
      if (mounted) setStatus("idle");
    });
    return () => {
      mounted = false;
    };
  }, [pdfStore, planId]);

  async function openOrDownload() {
    const request = currentRequest.current;
    if (request === null || connectivityStatus === "offline") return;
    setStatus("downloading");
    setError(null);
    try {
      if (stored === null) {
        const result = await api.downloadPdf(planId);
        if (currentRequest.current !== request) return;
        const file = await pdfStore.save(planId, result);
        if (currentRequest.current !== request) return;
        setStored(file);
      } else {
        const plan = await api.get(planId);
        if (currentRequest.current !== request) return;
        if (plan.id !== planId || plan.is_preview !== false) {
          await loseAccess(request);
          return;
        }
        await pdfStore.open(stored, () => currentRequest.current === request);
      }
      setStatus("ready");
    } catch (requestError) {
      if (currentRequest.current !== request) return;
      if (requestError instanceof ApiError && requestError.code === "ENTITLEMENT_REQUIRED") {
        await loseAccess(request);
        return;
      }
      if (requestError instanceof ApiError && [401, 403, 404].includes(requestError.status)) {
        await pdfStore.remove(planId).catch(() => undefined);
        setStored(null);
      }
      setError(requestError);
      setStatus("error");
    }
  }

  async function loseAccess(request: object) {
    await pdfStore.remove(planId).catch(() => undefined);
    if (currentRequest.current !== request) return;
    setStored(null);
    setStatus("idle");
    refresh();
    openPicker({ product: "nutrition", planId, reason: "pdf" });
  }

  const disabled = status === "checking" || status === "downloading" || connectivityStatus === "offline";
  return (
    <View style={styles.pdfCta}>
      <Pressable
        accessibilityLabel="دانلود نسخه PDF برنامه غذایی"
        accessibilityRole="button"
        accessibilityState={{ busy: status === "downloading", disabled }}
        disabled={disabled}
        onPress={() => void openOrDownload()}
        style={({ pressed }) => [styles.pdfPressable, RTL_ROW, pressed && styles.pdfPressed]}
      >
        <View style={styles.pdfIcon}>
          <AppIcon color={fiticianTokens.colors.aqua} name="document" size={fiticianTokens.iconSize.lg} />
        </View>
        <View style={styles.pdfContent}>
          <Text style={styles.pdfTitle}>دانلود نسخه PDF برنامه غذایی</Text>
          <Text style={styles.pdfSubtitle}>{stored === null ? "دریافت فایل چاپی کامل با روزها، عکس غذاها و جدول ماکروها" : "برای باز کردن فایل ذخیره‌شده لمس کن"}</Text>
        </View>
      </Pressable>
      {status === "checking" ? <Skeleton height={4} /> : null}
      {connectivityStatus === "offline" ? (
        <Text style={styles.pdfOffline}>برای دریافت PDF به اینترنت وصل شو.</Text>
      ) : null}
      {status === "error" ? (
        <Notice
          message={mobileRequestErrorMessage(
            error,
            "نتونستیم PDF رو بگیریم یا باز کنیم. دوباره امتحان کن.",
            { audience: "member", context: "nutrition" },
          )}
          variant="danger"
        />
      ) : null}
    </View>
  );
}

function BundleChoice({
  bundle,
  disabled,
  onSelect,
  selectedPlanId,
}: {
  readonly bundle: WeeklyPlanGeneration | null | undefined;
  readonly disabled: boolean;
  readonly onSelect: (role: BundleRole) => void;
  readonly selectedPlanId: string | null;
}) {
  if (
    bundle === undefined
    || bundle === null
    || bundle.bundle_id === null
    || bundle.budget_plan === null
    || bundle.budget_plan === undefined
    || bundle.ideal_plan === null
    || bundle.ideal_plan === undefined
    || bundle.comparison?.show_ideal_plan !== true
  ) return null;

  const selectedRole = bundle.selected_plan_role === "ideal"
    || bundle.selected_plan_id === bundle.ideal_plan.id
    || selectedPlanId === bundle.ideal_plan.id
    ? "ideal"
    : bundle.selected_plan_role === "budget" || selectedPlanId === bundle.budget_plan.id
      ? "budget"
      : null;

  return (
    <Card style={styles.sectionCard}>
      <Text accessibilityRole="header" style={styles.cardTitle}>مقایسه و انتخاب نسخه</Text>
      <Text style={styles.bodyText}>{comparisonExplanation(bundle.comparison)}</Text>
      {bundle.comparison.monthly_cost_gap_irr !== null && bundle.comparison.monthly_cost_gap_irr !== undefined ? (
        <Text style={styles.comparisonCost}>
          اختلاف هزینه ماهانه: {formatNutritionPlanMoney(bundle.comparison.monthly_cost_gap_irr)}
        </Text>
      ) : null}
      <View style={styles.choiceStack}>
        <PlanChoice
          disabled={disabled}
          label="نسخه اقتصادی"
          plan={bundle.budget_plan}
          selected={selectedRole === "budget"}
          onPress={() => onSelect("budget")}
        />
        <PlanChoice
          disabled={disabled}
          label="نسخه ایده‌آل"
          plan={bundle.ideal_plan}
          selected={selectedRole === "ideal"}
          onPress={() => onSelect("ideal")}
        />
      </View>
    </Card>
  );
}

function PlanChoice({
  disabled,
  label,
  onPress,
  plan,
  selected,
}: {
  readonly disabled: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly plan: WeeklyPlan;
  readonly selected: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={selected ? `${label}، برنامه فعال شما` : label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.planChoice, selected && styles.planChoiceSelected]}
    >
      <View style={[styles.planChoiceHeading, RTL_ROW]}>
        <Text style={[styles.planChoiceLabel, selected && styles.planChoiceLabelSelected]}>{label}</Text>
        {selected ? <Text style={styles.planChoiceActive}>برنامه فعلی‌ات</Text> : null}
      </View>
      <Text style={[styles.planChoiceSubtitle, selected && styles.planChoiceSubtitleSelected]}>
        {formatNutritionPlanMoney(plan.weekly_cost_irr)} در هفته
      </Text>
      <View style={[styles.planChoiceMetrics, RTL_ROW]}>
        <PlanChoiceMetric label="کالری" value={planMetricLabel(plan, "goal_calories")} />
        <PlanChoiceMetric label="پروتئین" value={planMetricLabel(plan, "protein")} />
        <PlanChoiceMetric label="کربوهیدرات" value={planMetricLabel(plan, "carbohydrate")} />
      </View>
    </Pressable>
  );
}

function PlanChoiceMetric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.planChoiceMetric}>
      <Text style={styles.planChoiceMetricValue}>{value}</Text>
      <Text style={styles.planChoiceMetricLabel}>{label}</Text>
    </View>
  );
}

function NutritionPlanHistory({
  activePlanId,
  history,
  onRetry,
  onSelect,
  selectedPlanId,
  state,
}: {
  readonly activePlanId: string | null;
  readonly history: readonly WeeklyPlanHistoryItem[];
  readonly onRetry: () => void;
  readonly onSelect: (version: WeeklyPlanHistoryItem) => void;
  readonly selectedPlanId: string | null;
  readonly state: MobileViewState<WeeklyPlanHistoryItem[]>;
}) {
  if (state.status === "loading") return <Skeleton height={120} />;
  if (state.status === "error" && history.length === 0) {
    return <Notice actionLabel="تلاش دوباره" message={state.error.message} onAction={onRetry} variant="danger" />;
  }
  if (state.status === "offline" && history.length === 0) {
    return <Notice message="تاریخچه برنامه در حالت آفلاین در دسترس نیست." variant="offline" />;
  }
  if (history.length === 0) return null;

  return (
    <View style={styles.historySection}>
      <Text style={styles.historyHeading}>تاریخچه نسخه‌ها</Text>
      {state.status === "offline" ? <Notice message="فهرست تاریخچه تازه‌سازی نشده است." variant="offline" /> : null}
      {history.map((version) => (
        <Card
          key={version.id}
          onPress={() => onSelect(version)}
          style={styles.historyCard}
          variant={version.id === selectedPlanId || version.id === activePlanId ? "raised" : "interactive"}
        >
          <View style={[styles.historyRow, RTL_ROW]}>
            <View style={styles.historyCopy}>
              <Text style={styles.historyTitle}>{historyTitle(version)}</Text>
              <Text style={styles.historyDate}>{formatPlanDateTime(version.created_at)}</Text>
            </View>
            <Text style={styles.historyRevision}>نسخه {formatNutritionNumber(version.revision)}</Text>
          </View>
        </Card>
      ))}
    </View>
  );
}

function DaySelector({
  plan,
  onSelect,
  selectedDayIndex,
}: {
  readonly plan: WeeklyPlan;
  readonly onSelect: (index: number, locked: boolean) => void;
  readonly selectedDayIndex: number;
}) {
  return (
    <ScrollView
      horizontal
      directionalLockEnabled
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.daySelector, RTL_ROW]}
    >
      {nutritionPlanDayTabs(plan).map(({ index, isLocked, date }) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityHint={isLocked ? "برای باز کردن، اشتراک را فعال کن" : undefined}
          accessibilityState={{ selected: index === selectedDayIndex }}
          key={index}
          onPress={() => onSelect(index, isLocked)}
          style={[styles.dayTab, isLocked && styles.lockedDayTab, index === selectedDayIndex && styles.dayTabSelected]}
        >
          <Text style={[styles.dayTabLabel, index === selectedDayIndex && styles.dayTabLabelSelected]}>
            {plan.is_preview ? `روز ${formatNutritionNumber(index + 1)}` : FITICIAN_WEEKDAY_LABELS_FA[index]}
          </Text>
          {isLocked ? <AppIcon color={fiticianTokens.colors.amber} name="lock" size={16} /> : date && (
            <Text style={[styles.dayTabDate, index === selectedDayIndex && styles.dayTabDateSelected]}>{formatPlanDate(date)}</Text>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}

function planHeadingEyebrow(_plan: WeeklyPlan, historical: boolean): string {
  if (historical) return "نسخه قبلی";
  return "برنامه هفتگی اختصاصی";
}

function lifecycleLabel(status: string): string {
  const values: Readonly<Record<string, string>> = {
    active: "فعال",
    archived: "بایگانی‌شده",
    awaiting_lab_information: "در انتظار اطلاعات آزمایش",
    changes_requested: "نیازمند تغییر",
    pending_physician_review: "در انتظار بررسی",
    physician_approved: "تأییدشده",
    physician_review_in_progress: "در حال بررسی پزشک",
    ready_to_start: "آماده شروع",
    rejected: "ردشده",
  };
  return values[status] ?? status;
}

function planTitle(plan: WeeklyPlan): string {
  if (plan.plan_role === "ideal") return "برنامه ایده‌آل";
  return "برنامه غذایی تو";
}

function planMetricLabel(plan: WeeklyPlan, code: string): string {
  const metric = plan.nutrients[code];
  if (metric === undefined || !Number.isFinite(metric.planned)) return "—";
  const unit = metric.unit === "kcal/day" ? "کیلوکالری" : metric.unit === "g/day" ? "گرم" : metric.unit;
  return `${formatNutritionNumber(metric.planned)} ${unit}`;
}

function comparisonExplanation(
  comparison: NonNullable<WeeklyPlanGeneration["comparison"]>,
): string {
  if (comparison.meaningful_quality_improvement) {
    return "نسخه ایده‌آل بهبود معناداری در کیفیت یا پوشش مواد مغذی دارد؛ نسخه اقتصادی همچنان بر اساس بودجه شما محاسبه شده است.";
  }
  if (comparison.monthly_cost_gap_irr !== null && comparison.monthly_cost_gap_irr !== undefined) {
    return "دو نسخه با داده‌های مرجع تأییدشده مقایسه شدن. قبل از فعال‌کردن، هزینه و مقدارهای اصلی رو کنار هم ببین.";
  }
  return "هر دو نسخه از داده‌های مرجع تأییدشده استفاده می‌کنن. یکی رو برای برنامه فعلی‌ات انتخاب کن.";
}

function PlanWarnings({ codes }: { readonly codes: readonly string[] }) {
  const messages = [...new Set(codes.map((code) => planWarningMessages[code]).filter((message): message is string => message !== undefined))];
  if (messages.length === 0) return null;
  return <Notice message={messages.join(" ")} title="هشدارهای برنامه" variant="warning" />;
}

function viewData<TData>(state: MobileViewState<TData>): TData | undefined {
  if (state.status === "loading") return undefined;
  return "data" in state ? state.data : undefined;
}

function budgetStatusLabel(value: string): string {
  if (value === "within_budget") return "در محدوده بودجه";
  if (value === "flexible_overage") return "کمی بالاتر از بودجه انعطاف‌پذیر";
  if (value === "over_budget") return "بالاتر از بودجه";
  return value;
}

function formatPlanDate(value: string): string {
  return formatPersianDate(value);
}

function formatPlanDateWithWeekday(value: string): string | null {
  try {
    return formatPersianDateWithWeekday(value);
  } catch {
    return null;
  }
}

function formatPlanDateTime(value: string): string {
  return formatTehranDateTime(value);
}

function historyTitle(version: WeeklyPlanHistoryItem): string {
  if (version.lifecycle_status === "active") return "نسخه فعال";
  if (version.lifecycle_status === "pending_physician_review") return "پیش‌نویس در انتظار پزشک";
  if (version.lifecycle_status === "rejected") return "نسخه ردشده";
  return "نسخه قبلی";
}

function mealRoleLabel(value: string): string {
  if (value === "main_meal") return "وعده اصلی";
  if (value === "snack") return "میان‌وعده";
  if (value === "free_meal") return "وعده آزاد";
  if (value === "post_workout") return "پس از تمرین";
  return "وعده غذایی";
}

function nutritionLabel(value: string): string {
  const values: Readonly<Record<string, string>> = {
    carbohydrate: "کربوهیدرات",
    carbohydrate_g: "کربوهیدرات",
    carbohydrates: "کربوهیدرات",
    calcium_mg: "کلسیم",
    energy: "انرژی",
    energy_kcal: "انرژی",
    fat: "چربی",
    fat_g: "چربی",
    fibre: "فیبر",
    fibre_g: "فیبر",
    fiber: "فیبر",
    free_sugar_g: "قند آزاد",
    goal_calories: "انرژی",
    protein: "پروتئین",
    protein_g: "پروتئین",
    saturated_fat_g: "چربی اشباع",
    sodium_mg: "سدیم",
    total_fat: "چربی کل",
    total_fat_g: "چربی کل",
  };
  return values[value] ?? value.replaceAll("_", " ");
}

function nutritionStatusLabel(value: string): string {
  const values: Readonly<Record<string, string>> = {
    above_applicable_limit: "بالاتر از حد مجاز",
    below_minimum: "کمتر از حداقل",
    below_preferred_but_acceptable: "کمتر از ترجیح، قابل‌قبول",
    below_reference_target: "شکاف نسبت به مرجع غذایی",
    data_incomplete: "داده ناکامل",
    within_target: "در محدوده",
  };
  return values[value] ?? value;
}

function nutrientStatusStyle(value: string) {
  if (value === "within_target") return styles.nutrientStatusPositive;
  if (value === "above_applicable_limit") return styles.nutrientStatusDanger;
  if (value === "data_incomplete" || value === "below_minimum" || value === "below_reference_target") {
    return styles.nutrientStatusWarning;
  }
  return styles.nutrientStatusNeutral;
}

function nutritionPlanErrorMessage(error: unknown): string {
  return mobileRequestErrorMessage(error, "عملیات برنامه غذایی انجام نشد؛ اتصال را بررسی کن و دوباره تلاش کن.");
}

function useConnectivityStatus(): ConnectivityStatus {
  const [status, setStatus] = useState<ConnectivityStatus>(connectivityMonitor.getSnapshot().status);
  useEffect(() => connectivityMonitor.subscribe((snapshot) => setStatus(snapshot.status)), []);
  return status;
}

const styles = StyleSheet.create({
  lockedAction: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.lineStrong,
    gap: fiticianTokens.spacing[3],
    padding: fiticianTokens.spacing[3],
  },
  lockedDayTab: { backgroundColor: fiticianTokens.colors.warningSurface },
  bodyText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 24,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  cardTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    lineHeight: 28,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  choiceStack: {
    gap: fiticianTokens.spacing[2],
  },
  safetyGuideContent: {
    gap: fiticianTokens.spacing[3],
  },
  comparisonCost: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  changeBullet: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  changeRow: {
    alignItems: "flex-start",
    gap: fiticianTokens.spacing[2],
  },
  dayCard: {
    gap: fiticianTokens.spacing[3],
  },
  dailySummary: {
    backgroundColor: fiticianTokens.colors.surfaceHighlight,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    direction: "rtl",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[3],
  },
  dailySummaryItem: {
    alignItems: "stretch",
    flexGrow: 1,
    flexShrink: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: "44%",
  },
  dailySummaryLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dailySummaryValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  daySelector: {
    direction: "rtl",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
    paddingBottom: fiticianTokens.spacing[1],
  },
  dayTab: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.teal,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 68,
    minHeight: 52,
    paddingHorizontal: fiticianTokens.spacing[3],
    paddingVertical: fiticianTokens.spacing[2],
  },
  dayTabDate: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayTabDateSelected: {
    color: fiticianTokens.colors.canvas,
  },
  dayTabLabel: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  dayTabLabelSelected: {
    color: fiticianTokens.colors.canvas,
  },
  dayTabSelected: {
    backgroundColor: fiticianTokens.colors.aqua,
    borderColor: fiticianTokens.colors.aqua,
  },
  executionBody: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 23,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  executionCard: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[3],
  },
  executionTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h3,
    lineHeight: 29,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  daysSection: {
    gap: fiticianTokens.spacing[3],
  },
  todayPlanLabel: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  doctorAvatar: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    flexShrink: 0,
    height: 56,
    justifyContent: "center",
    width: 56,
  },
  doctorEmoji: {
    fontSize: 28,
  },
  eyebrow: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  foodAmount: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  foodName: {
    color: fiticianTokens.colors.ink,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  foodRow: {
    alignItems: "center",
    borderBottomColor: fiticianTokens.colors.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
    paddingVertical: fiticianTokens.spacing[2],
  },
  foodStack: {
    gap: fiticianTokens.spacing[1],
  },
  foodThumbnail: {
    flexShrink: 0,
    height: 40,
    width: 40,
  },
  historyCard: {
    marginBottom: fiticianTokens.spacing[2],
  },
  historyCopy: {
    alignItems: "stretch",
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
  historyRevision: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  historyRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
  },
  historySection: {
    alignItems: "stretch",
    gap: fiticianTokens.spacing[2],
  },
  historyHeading: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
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
  lockedLabel: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  ledger: {
    alignItems: "stretch",
    gap: fiticianTokens.spacing[2],
    width: "100%",
  },
  ledgerContent: {
    alignItems: "stretch",
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  ledgerIcon: {
    fontSize: 16,
    lineHeight: 22,
  },
  ledgerItem: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingHorizontal: fiticianTokens.spacing[3],
    paddingVertical: fiticianTokens.spacing[2],
    width: "100%",
  },
  ledgerLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  ledgerValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  ledgerValueCost: {
    color: fiticianTokens.colors.aqua,
  },
  ledgerValueFlexible: {
    color: fiticianTokens.colors.amber,
  },
  ledgerValueOver: {
    color: fiticianTokens.colors.danger,
  },
  ledgerValueWithin: {
    color: fiticianTokens.colors.success,
  },
  mealCard: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: 0,
  },
  mealActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
  },
  mealThumbnail: {
    flexShrink: 0,
    height: 64,
    width: 64,
  },
  mealNutrient: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surface,
    borderRadius: fiticianTokens.radii.small,
    flexGrow: 0,
    flexShrink: 0,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[2],
    width: "47%",
  },
  mealNutrientLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  mealNutrients: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    paddingHorizontal: fiticianTokens.spacing[3],
  },
  mealNutrientValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  mealStack: {
    gap: fiticianTokens.spacing[2],
  },
  meta: {
    alignItems: "center",
    direction: "rtl",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
  },
  metaChip: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceHighlight,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    flexDirection: "row",
    flexGrow: 0,
    flexShrink: 1,
    gap: fiticianTokens.spacing[1],
    maxWidth: "100%",
    paddingHorizontal: fiticianTokens.spacing[3],
    paddingVertical: fiticianTokens.spacing[2],
  },
  metaIcon: {
    fontSize: 15,
    lineHeight: 18,
  },
  metaTag: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderRadius: fiticianTokens.radii.pill,
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    overflow: "hidden",
    paddingHorizontal: fiticianTokens.spacing[2],
    paddingVertical: 2,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  metaText: {
    color: fiticianTokens.colors.mist,
    flexShrink: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  metaValue: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  nutrientCard: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[3],
    width: "100%",
  },
  nutrientGrid: {
    alignItems: "stretch",
    flexDirection: "column",
    gap: fiticianTokens.spacing[2],
  },
  nutrientLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  nutrientDetail: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  nutrientStatus: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  nutrientStatusDanger: {
    color: fiticianTokens.colors.danger,
  },
  nutrientStatusNeutral: {
    color: fiticianTokens.colors.muted,
  },
  nutrientStatusPositive: {
    color: fiticianTokens.colors.success,
  },
  nutrientStatusWarning: {
    color: fiticianTokens.colors.amber,
  },
  nutrientValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  option: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    padding: fiticianTokens.spacing[3],
  },
  optionMeta: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  optionName: {
    color: fiticianTokens.colors.ink,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  optionNameSelected: {
    color: fiticianTokens.colors.aqua,
  },
  optionThumbnail: {
    height: 56,
    width: 56,
  },
  optionSelected: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.aqua,
  },
  optionStack: {
    gap: fiticianTokens.spacing[3],
  },
  pdfCta: {
    backgroundColor: fiticianTokens.colors.teal,
    borderColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    overflow: "hidden",
    width: "100%",
  },
  pdfContent: {
    alignItems: "stretch",
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  pdfIcon: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.aquaAtmosphere,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    height: 52,
    justifyContent: "center",
    width: 52,
  },
  pdfOffline: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingBottom: fiticianTokens.spacing[3],
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pdfPressed: {
    opacity: 0.82,
  },
  pdfPressable: {
    alignItems: "center",
    gap: fiticianTokens.spacing[3],
    minHeight: 104,
    padding: fiticianTokens.spacing[4],
  },
  pdfSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  pdfTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoice: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    padding: fiticianTokens.spacing[3],
  },
  planChoiceActive: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoiceHeading: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
    justifyContent: "space-between",
    width: "100%",
  },
  planChoiceMetric: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surface,
    borderRadius: fiticianTokens.radii.small,
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
    padding: fiticianTokens.spacing[2],
  },
  planChoiceMetricLabel: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoiceMetricValue: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoiceMetrics: {
    flexDirection: "row",
    gap: fiticianTokens.spacing[1],
    width: "100%",
  },
  planChoiceLabel: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoiceLabelSelected: {
    color: fiticianTokens.colors.aqua,
  },
  planChoiceSelected: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.aqua,
  },
  planChoiceSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planChoiceSubtitleSelected: {
    color: fiticianTokens.colors.ink,
  },
  planTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h1,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    lineHeight: 40,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planHeading: {
    alignItems: "stretch",
    gap: fiticianTokens.spacing[1],
  },
  planDisclosure: {
    backgroundColor: fiticianTokens.colors.surface,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.large,
    padding: 0,
  },
  planNotice: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.surfaceTranslucent,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[3],
  },
  planNoticeMessage: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 23,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planNoticeTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  planStack: {
    gap: fiticianTokens.spacing[3],
  },
  referenceNotice: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.infoSurface,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    padding: fiticianTokens.spacing[3],
  },
  referenceNoticeText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 23,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  reviewApproved: {
    backgroundColor: fiticianTokens.colors.successSurface,
    borderColor: fiticianTokens.colors.success,
  },
  doctorAvatarApproved: {
    backgroundColor: fiticianTokens.colors.successSurface,
    borderColor: fiticianTokens.colors.success,
  },
  doctorAvatarNotRequired: {
    backgroundColor: fiticianTokens.colors.infoSurface,
    borderColor: fiticianTokens.colors.aqua,
  },
  reviewBadge: {
    alignItems: "center",
    gap: fiticianTokens.spacing[3],
  },
  reviewCard: {
    alignItems: "stretch",
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
    borderRadius: fiticianTokens.radii.extraLarge,
    borderWidth: 1,
    padding: fiticianTokens.spacing[3],
  },
  reviewContent: {
    alignItems: "stretch",
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  reviewPending: {
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
  },
  reviewNotRequired: {
    backgroundColor: fiticianTokens.colors.infoSurface,
    borderColor: fiticianTokens.colors.aqua,
  },
  reviewSubtitle: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  reviewTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  reviewTitleApproved: {
    color: fiticianTokens.colors.success,
  },
  reviewTitlePending: {
    color: fiticianTokens.colors.amber,
  },
  preparedRecipeCard: {
    backgroundColor: fiticianTokens.colors.surface,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    marginTop: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[3],
  },
  preparedRecipeCost: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  preparedRecipeEstimated: {
    color: fiticianTokens.colors.amber,
  },
  preparedRecipeHeading: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  preparedRecipeNutrient: {
    color: fiticianTokens.colors.muted,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  preparedRecipeNutrients: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
  },
  preparedRecipeStatus: {
    color: fiticianTokens.colors.success,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  preparedRecipeTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  section: {
    alignItems: "stretch",
    gap: fiticianTokens.spacing[3],
    marginBottom: fiticianTokens.spacing[3],
  },
  sectionCard: {
    gap: fiticianTokens.spacing[3],
  },
});
