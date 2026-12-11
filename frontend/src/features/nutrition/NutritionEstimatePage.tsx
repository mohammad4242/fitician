import { PlanComparisonSection } from "./PlanComparisonSection";
import { bilingualCopy } from "../../shared/useBilingualCopy";
import { DoctorSupervision } from "./DoctorSupervision";
import { completePlanOperation, pendingPlanOperation } from "../billing/planUpgrade";
import { PlanPickerProvider, usePlanPicker, usePlanReturn } from "../billing/PlanPicker";
import { type ReactNode, type RefObject, useEffect, useRef, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import {
  formatIsoDate,
  formatPersianDateWithWeekday,
} from "@fitician/core";
import { localIsoDate, resolvedIanaTimeZone } from "@fitician/core/local-date";
import {
  dailyCalorieProgress,
  hasGeneratedPlan,
  memberNutritionPlan,
  resolveSharedNutritionGenerationFeedback,
  type NutritionGenerationAction,
  type NutritionGenerationFeedback,
} from "@fitician/core/nutrition";
import type { ProgramTimelineToday, TimelineNutrition } from "@fitician/core/program-timeline";

import { AppIcon } from "../../shared/AppIcon";
import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { DualProgressRing } from "../../shared/DualProgressRing";
import { PersianDatePicker } from "../../shared/PersianDatePicker";
import { ProgressRing } from "../../shared/ProgressRing";
import { useEntitlements } from "../entitlements/EntitlementContext";
import { useAuthIdentity, useAuthIsAdmin } from "../auth/AuthContext";
import * as nutritionApi from "./api";
import type {
  DailyTrackingSummary,
  NutritionEstimate,
  NutritionTarget,
  PlanComparison,
  SafetyDecision,
  WeeklyPlan,
  WeeklyPlanGeneration,
} from "./types";
import { useSynchronizedProgress } from "./useSynchronizedProgress";
import { NutritionGenerationCard, type NutritionGenerationCardStatus } from "./NutritionGenerationCard";
import { NutritionGenerationNotice } from "./NutritionGenerationNotice";
import { WeeklyNutritionPlan } from "./WeeklyNutritionPlan";
import { getProgramTimelineToday } from "../programTimeline/api";
import "./nutritionEstimate.css";

type ViewState = "loading" | "ready" | "empty" | "error";

export function NutritionEstimatePage() {
  const userId = useAuthIdentity();
  return <PlanPickerProvider key={userId ?? "guest"}><NutritionEstimatePageContent /></PlanPickerProvider>;
}

function NutritionEstimatePageContent() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const openPicker = usePlanPicker();
  const returned = usePlanReturn("nutrition");
  const resumedOperation = useRef<string | null>(null);
  const [searchParams] = useSearchParams();
  const returnPlanId = searchParams.get("planId");
  const { loading: entitlementsLoading, hasEntitlement, snapshot: entitlementSnapshot } = useEntitlements();
  const language = i18n.resolvedLanguage === "en" ? "en" : "fa";
  const isAdmin = useAuthIsAdmin();
  const hasFullAccess = isAdmin || hasEntitlement("nutrition.plan.generate");
  const canManagePlan = isAdmin || hasEntitlement("nutrition.plan.manage");
  const entitlementStateReady = isAdmin || !entitlementsLoading;
  const [state, setState] = useState<ViewState>("loading");
  const [loadError, setLoadError] = useState<unknown>(null);
  const [calculationError, setCalculationError] = useState<unknown>(null);
  const [selectionError, setSelectionError] = useState<unknown>(null);
  const [generationRequestError, setGenerationRequestError] = useState<unknown>(null);
  const [estimate, setEstimate] = useState<NutritionEstimate | null>(null);
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);
  const [safetyDecision, setSafetyDecision] = useState<SafetyDecision | null | undefined>(undefined);
  const [safetyGuideOpen, setSafetyGuideOpen] = useState(false);
  const [entitlementPrecheck, setEntitlementPrecheck] = useState<{ operationId?: string; planId: string | null } | null>(null);
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const canGeneratePlan = hasFullAccess || plan === null;
  const [effectivePlan, setEffectivePlan] = useState<WeeklyPlan | null>(null);
  const visiblePlan = useMemo(() => plan && memberNutritionPlan(plan, hasFullAccess), [plan, hasFullAccess]);
  const visibleEffectivePlan = useMemo(() => effectivePlan && memberNutritionPlan(effectivePlan, hasFullAccess), [effectivePlan, hasFullAccess]);
  const [budgetPlan, setBudgetPlan] = useState<WeeklyPlan | null>(null);
  const [idealPlan, setIdealPlan] = useState<WeeklyPlan | null>(null);
  const [bundleId, setBundleId] = useState<string | null>(null);
  const [selectedPlanRole, setSelectedPlanRole] = useState<"budget" | "ideal" | null>(null);
  const [isSelectingPlan, setIsSelectingPlan] = useState(false);
  const [comparison, setComparison] = useState<PlanComparison | null>(null);
  const [tracking, setTracking] = useState<DailyTrackingSummary | null>(null);
  const [planOutcome, setPlanOutcome] = useState<WeeklyPlanGeneration | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [generationStage, setGenerationStage] = useState<"idle" | NutritionGenerationCardStatus>("idle");
  const generationLockRef = useRef(false);
  const generationNoticeRef = useRef<HTMLElement | null>(null);
  const shouldScrollNoticeRef = useRef(false);
  const [startingPlan, setStartingPlan] = useState(false);
  const [startError, setStartError] = useState<unknown>(null);
  const [timeline, setTimeline] = useState<ProgramTimelineToday | null>(null);
  const [deviceTimezone] = useState(() => resolvedIanaTimeZone());
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const l = bilingualCopy(language === "en");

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
    let active = true;
    void Promise.all([
      nutritionApi.getCurrentNutritionEstimate(),
      returnPlanId === null ? nutritionApi.getLatestWeeklyNutritionPlan() : nutritionApi.getWeeklyNutritionPlan(returnPlanId),
      Promise.resolve(nutritionApi.getActiveWeeklyNutritionPlan()).catch(() => null),
      nutritionApi.getDailyTracking(localIsoDate()).catch(() => null),
      returnPlanId === null ? nutritionApi.getLatestPlanBundle().catch(() => null) : Promise.resolve(null),
      getProgramTimelineToday(deviceTimezone).catch(() => null),
      Promise.resolve(nutritionApi.getSafetyDecision?.()).catch(() => undefined),
    ])
      .then(([result, latestPlan, activePlan, dailyTracking, latestBundle, currentTimeline, savedSafety]) => {
        if (!active) return;
        setEstimate(result);
        setEffectivePlan(activePlan);
        setTracking(dailyTracking);
        setTimeline(currentTimeline ?? null);
        if (savedSafety !== undefined) {
          setSafetyDecision(savedSafety);
        }

        if (
          latestBundle &&
          latestBundle.bundle_id &&
          latestBundle.comparison?.show_ideal_plan &&
          latestBundle.ideal_plan &&
          latestBundle.budget_plan
        ) {
          setBundleId(latestBundle.bundle_id);
          setBudgetPlan(latestBundle.budget_plan);
          setIdealPlan(latestBundle.ideal_plan);
          setComparison(latestBundle.comparison);
          const resolvedRole: "budget" | "ideal" | null =
            latestBundle.selected_plan_role === "ideal" || latestBundle.selected_plan_role === "ideal_reference"
              ? "ideal"
              : latestBundle.selected_plan_role === "budget"
                ? "budget"
                : latestBundle.selected_plan_id
                  ? (latestBundle.selected_plan_id === latestBundle.ideal_plan.id ? "ideal" : "budget")
                  : null;
          setSelectedPlanRole(resolvedRole);
          setPlan(
            resolvedRole === "ideal"
              ? latestBundle.ideal_plan
              : (latestBundle.budget_plan ?? latestPlan)
          );
        } else {
          setBundleId(null);
          setBudgetPlan(null);
          setIdealPlan(null);
          setComparison(null);
          setPlan(latestPlan);
        }
        setLoadError(null);
        setState(result === null ? "empty" : "ready");
      })
      .catch((cause) => {
        if (active) {
          setLoadError(cause);
          setState("error");
        }
      });
    return () => { active = false; };
  }, [deviceTimezone, hasFullAccess, returnPlanId]);

  async function refreshTimeline() {
    try {
      setTimeline(await getProgramTimelineToday(deviceTimezone));
    } catch {
      // Timeline is a read-model enhancement; existing nutrition content remains usable.
    }
    try {
      setEffectivePlan(await nutritionApi.getActiveWeeklyNutritionPlan());
    } catch {
      // The selected plan remains usable when the effective-plan read is unavailable.
    }
  }

  function calculate() {
    setCalculating(true);
    setCalculationError(null);
    setState("loading");
    void nutritionApi.createNutritionEstimate()
      .then((result) => {
        setEstimate(result);
        setState("ready");
      })
      .catch((cause) => { setCalculationError(cause); setState("error"); })
      .finally(() => setCalculating(false));
  }

  function handleSelectPlan(role: "budget" | "ideal") {
    if (!bundleId || !canManagePlan) return;
    setIsSelectingPlan(true);
    void nutritionApi.selectBundlePlan(bundleId, {
      selected_plan_role: role,
    })
      .then((resp) => {
        setSelectedPlanRole(role);
        setPlan(resp.plan);
        setFeedbackMessage(
          role === "ideal"
            ? l("برنامه ایده‌آل به‌عنوان انتخابت ذخیره شد.", "Ideal plan selected.")
            : l("برنامه متناسب با بودجه‌ات به‌عنوان انتخابت ذخیره شد.", "Budget plan selected.")
        );
        void refreshTimeline();
      })
      .catch((cause) => {
        setSelectionError(cause);
      })
      .finally(() => setIsSelectingPlan(false));
  }

  async function startNutritionPlan(startDate: string) {
    if (startingPlan || plan === null) return;
    setStartingPlan(true);
    setStartError(null);
    try {
      const started = await nutritionApi.startNutritionPlan(plan.id, {
        start_date: startDate,
        timezone: deviceTimezone,
      });
      setPlan(started);
      if (budgetPlan?.id === started.id) setBudgetPlan(started);
      if (idealPlan?.id === started.id) setIdealPlan(started);
      await refreshTimeline();
    } catch (cause) {
      setStartError(cause);
    } finally {
      setStartingPlan(false);
    }
  }

  useEffect(() => {
    const operationId = pendingPlanOperation(returned);
    if (!operationId || !hasFullAccess
      || entitlementsLoading || state === "loading" || generatingPlan || resumedOperation.current === operationId) return;
    resumedOperation.current = operationId;
    generatePlan(operationId);
  });

  useEffect(() => {
    if (!returned || (returned.intent.planId && plan?.id !== returned.intent.planId)) return;
    if (returned.scrollY > 0) window.scrollTo(0, returned.scrollY);
  }, [plan?.id, returned]);

  function applySuccessfulGeneration(result: WeeklyPlanGeneration, resolvedPlan: WeeklyPlan, operationId?: string) {
    setGenerationStage("success");
    setPlanOutcome(result);
    setGenerationRequestError(null);
    setEntitlementPrecheck(null);
    shouldScrollNoticeRef.current = false;
    completePlanOperation(returned, operationId);
    setBundleId(result.bundle_id ?? null);
    const isTwoPlan = Boolean(result.comparison?.show_ideal_plan && result.ideal_plan);
    const resolvedRole = (result.selected_plan_role as "budget" | "ideal" | null) ?? (isTwoPlan ? null : "budget");
    setSelectedPlanRole(resolvedRole);
    setBudgetPlan(result.budget_plan ?? result.plan ?? null);
    setIdealPlan(result.ideal_plan ?? null);
    setPlan(result.plan ?? resolvedPlan);
    if ((result.plan ?? resolvedPlan).lifecycle_status === "active") setEffectivePlan(result.plan ?? resolvedPlan);
    setComparison(result.comparison ?? null);
    setFeedbackMessage(l("برنامه با اطلاعات جدیدت ساخته شد.", "Plan rebuilt with your latest details."));
    void nutritionApi.getCurrentNutritionEstimate()
      .then((updatedEstimate) => {
        if (updatedEstimate !== null) {
          setEstimate(updatedEstimate);
        }
      })
      .catch(() => {});
  }

  function executeGenerationRequest(newVersion: boolean, operationId?: string) {
    void Promise.resolve(nutritionApi.createWeeklyNutritionPlan(newVersion, operationId))
      .then(async (result) => {
        const resolvedPlan = [result?.budget_plan, result?.plan, result?.ideal_plan].find(hasValidWeeklyPlan) ?? null;
        if (result?.outcome === "success" && hasGeneratedPlan(result) && resolvedPlan !== null) {
          applySuccessfulGeneration(result, resolvedPlan, operationId);
          await refreshTimeline();
          return;
        }
        setGenerationStage("idle");
        shouldScrollNoticeRef.current = true;
        setGenerationRequestError(null);
        setPlanOutcome(result ?? {
          generation_id: "",
          outcome: "failed",
          reason_codes: ["REQUEST_FAILED"],
          warning_codes: [],
          plan: null,
        });
      })
      .catch((cause: unknown) => {
        setGenerationStage("idle");
        shouldScrollNoticeRef.current = true;
        setPlanOutcome(null);
        setGenerationRequestError(cause);
      })
      .finally(() => {
        generationLockRef.current = false;
        setGeneratingPlan(false);
        setGenerationStage("idle");
      });
  }

  function scrollNoticeIntoView() {
    const el = generationNoticeRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const reduced = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
  }

  function generatePlan(operationId = pendingPlanOperation(returned)) {
    if (generationLockRef.current || generatingPlan || entitlementsLoading) return;
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      setIsOffline(true);
      setGenerationRequestError(null);
      setPlanOutcome(null);
      shouldScrollNoticeRef.current = true;
      scrollNoticeIntoView();
      return;
    }
    if (
      safetyDecision === null
      || safetyDecision?.outcome === "physician_manual_plan_required"
      || (safetyDecision != null && !safetyDecision.can_continue_onboarding)
    ) {
      setGenerationRequestError(null);
      setPlanOutcome(null);
      shouldScrollNoticeRef.current = true;
      scrollNoticeIntoView();
      return;
    }
    if (plan && !hasFullAccess) {
      setGenerationRequestError(null);
      setPlanOutcome(null);
      setEntitlementPrecheck({ operationId, planId: plan.id });
      shouldScrollNoticeRef.current = true;
      return;
    }
    if (!canGeneratePlan && plan === null) return;
    setEntitlementPrecheck(null);
    shouldScrollNoticeRef.current = false;
    generationLockRef.current = true;
    setGeneratingPlan(true);
    setGenerationStage("generating");
    setPlanOutcome(null);
    setGenerationRequestError(null);
    setFeedbackMessage(null);
    const newVersion = operationId !== undefined || plan !== null;
    executeGenerationRequest(newVersion, operationId);
  }

  async function rebuildWithFreshInputs() {
    if (generationLockRef.current || generatingPlan || entitlementsLoading) return;
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      setIsOffline(true);
      shouldScrollNoticeRef.current = true;
      scrollNoticeIntoView();
      return;
    }
    if (plan && !hasFullAccess) {
      setGenerationRequestError(null);
      setPlanOutcome(null);
      setEntitlementPrecheck({ planId: plan.id });
      shouldScrollNoticeRef.current = true;
      return;
    }
    setEntitlementPrecheck(null);
    shouldScrollNoticeRef.current = false;
    generationLockRef.current = true;
    setGeneratingPlan(true);
    setGenerationStage("generating");
    setPlanOutcome(null);
    setGenerationRequestError(null);
    setFeedbackMessage(null);
    try {
      const [freshSafety, freshEstimate, , latestPlan, activePlanResult, latestBundle] = await Promise.all([
        Promise.resolve(nutritionApi.getSafetyDecision?.()).catch(() => undefined),
        nutritionApi.getCurrentNutritionEstimate().catch(() => null),
        Promise.resolve(nutritionApi.getNutritionProfile?.()).catch(() => undefined),
        nutritionApi.getLatestWeeklyNutritionPlan().catch(() => null),
        Promise.resolve(nutritionApi.getActiveWeeklyNutritionPlan()).catch(() => null),
        nutritionApi.getLatestPlanBundle().catch(() => null),
      ]);
      if (freshEstimate !== null) {
        setEstimate(freshEstimate);
      }
      if (activePlanResult !== undefined) {
        setEffectivePlan(activePlanResult ?? null);
      }
      if (latestBundle?.bundle_id && latestBundle.comparison?.show_ideal_plan && latestBundle.ideal_plan && latestBundle.budget_plan) {
        setBundleId(latestBundle.bundle_id);
        setBudgetPlan(latestBundle.budget_plan);
        setIdealPlan(latestBundle.ideal_plan);
        setComparison(latestBundle.comparison);
      }
      if (freshSafety !== undefined) {
        setSafetyDecision(freshSafety);
        if (
          freshSafety === null
          || freshSafety.outcome === "physician_manual_plan_required"
          || !freshSafety.can_continue_onboarding
        ) {
          generationLockRef.current = false;
          setGeneratingPlan(false);
          setGenerationStage("idle");
          shouldScrollNoticeRef.current = true;
          return;
        }
      }
      const hasExistingPlan = (latestPlan ?? plan) !== null;
      executeGenerationRequest(hasExistingPlan);
    } catch (cause) {
      generationLockRef.current = false;
      setGeneratingPlan(false);
      setGenerationStage("idle");
      shouldScrollNoticeRef.current = true;
      setGenerationRequestError(cause);
    }
  }

  function handleGenerationAction(action: NutritionGenerationAction) {
    if (generationLockRef.current || generatingPlan) return;
    switch (action.kind) {
      case "budget":
        navigate("/profile?section=nutrition");
        return;
      case "complete_info":
        navigate(`/profile?section=${action.targetSection ?? "nutrition"}`);
        return;
      case "complete_safety":
        navigate("/profile?section=nutrition&step=safety");
        return;
      case "safety_guide":
        setSafetyGuideOpen(true);
        return;
      case "view_plans":
        openPicker({
          product: "nutrition",
          planId: entitlementPrecheck?.planId ?? plan?.id ?? null,
          reason: "generation",
          operationId: entitlementPrecheck?.operationId,
        });
        return;
      case "rebuild_fresh":
        void rebuildWithFreshInputs();
        return;
      case "retry":
        generatePlan();
        return;
    }
  }

  const resolvedFeedback = useMemo(
    () => resolveSharedNutritionGenerationFeedback({
      entitlementRequiredPrecheck: Boolean(entitlementPrecheck && plan !== null && !hasFullAccess),
      entitlementStateReady,
      error: generationRequestError,
      hasFullAccess,
      isOffline,
      locale: language,
      result: planOutcome,
      safety: safetyDecision,
    }),
    [entitlementPrecheck, entitlementStateReady, generationRequestError, hasFullAccess, isOffline, language, plan, planOutcome, safetyDecision],
  );
  const generationFeedback = resolvedFeedback?.kind === "success" && resolvedFeedback.variant === "success"
    ? null
    : resolvedFeedback;

  useEffect(() => {
    if (shouldScrollNoticeRef.current && generationFeedback !== null) {
      shouldScrollNoticeRef.current = false;
      scrollNoticeIntoView();
    }
  }, [generationFeedback]);

  return (
    <main className="nutrition-estimate-page fitician-page" dir={language === "fa" ? "rtl" : "ltr"}>
      <section className="nutrition-estimate-hero">
        <div><p className="eyebrow eyebrow--accent">{l("امروز", "Today")}</p><h1 className="fitician-display">{l("تغذیه", "Nutrition")}</h1></div>
        <nav className="nutrition-estimate-tools" aria-label={l("ابزارهای تغذیه", "Nutrition tools")}>
          <Link className="nutrition-tool-link nutrition-tool-link--primary" to="/nutrition-tracking"><AppIcon name="nutrition" /><strong>{l("ثبت تغذیه", "Track food")}</strong><small>{l("دستی یا با عکس", "Manual or photo")}</small></Link>
          <Link className="nutrition-tool-link" to="/food-catalogue"><AppIcon name="catalogue" /><strong>{l("کاتالوگ غذا", "Food catalogue")}</strong><small>{l("جست‌وجوی مواد غذایی", "Search foods")}</small></Link>
        </nav>
      </section>

      {state === "loading" && <p className="nutrition-estimate-state" role="status">{calculating ? l("در حال محاسبه…", "Calculating…") : l("در حال دریافت برآورد…", "Loading estimate…")}</p>}
      {state === "empty" && <section className="nutrition-estimate-state"><h2>{l("هنوز برآوردی برای تغذیه‌ات نداریم", "No estimate yet")}</h2><p>{l("اطلاعات پروفایل فعلی را به یک برآورد شفاف تبدیل کن.", "Turn your current profile into a transparent estimate.")}</p><button className="primary-button" type="button" onClick={calculate}>{l("محاسبه هدف‌ها", "Calculate targets")}</button></section>}
      {state === "error" && <section className="nutrition-estimate-state"><AppErrorNotice audience="member" context="nutrition" error={calculationError ?? loadError} locale={language} onRetry={calculationError ? calculate : undefined} /><p>{l("اطلاعات ضروری یا وضعیت ایمنی را در پروفایل بررسی کن.", "Review required profile details and your safety status.")}</p><Link className="secondary-button" to="/profile">{l("رفتن به پروفایل", "Open profile")}</Link></section>}
      {state === "ready" && estimate !== null && (
        <EstimateContent effectivePlan={visibleEffectivePlan} estimate={estimate} language={language} onRefresh={calculate} plan={visiblePlan} timeline={timeline} tracking={tracking} hasFullAccess={hasFullAccess}>
          <PlanArea
            key={String(hasFullAccess)}
            bundleId={bundleId}
            budgetPlan={hasFullAccess ? budgetPlan : null}
            comparison={hasFullAccess ? comparison : null}
            feedbackMessage={feedbackMessage}
            generating={generatingPlan}
            generationFeedback={generationFeedback}
            generationNoticeRef={generationNoticeRef}
            generationStage={generationStage}
            idealPlan={hasFullAccess ? idealPlan : null}
            isSelectingPlan={isSelectingPlan}
            language={language}
            onGenerate={() => generatePlan()}
            onGenerationAction={handleGenerationAction}
            onSelectPlan={handleSelectPlan}
            selectionError={selectionError}
            plan={visiblePlan}
            timeline={timeline?.nutrition ?? null}
            localDate={timeline?.local_date ?? localIsoDate()}
            onStart={startNutritionPlan}
            startError={startError}
            starting={startingPlan}
            canManagePlan={canManagePlan}
            entitlementsLoading={entitlementsLoading}
            selectedPlanRole={selectedPlanRole}
            setBudgetPlan={setBudgetPlan}
            setIdealPlan={setIdealPlan}
            setPlan={setPlan}
            refreshTimeline={refreshTimeline}
          />
          <DoctorSupervision key={visiblePlan?.id ?? "no-plan"} entitlementSnapshot={entitlementSnapshot} language={language} plan={visiblePlan} />
        </EstimateContent>
      )}
      {safetyGuideOpen && (
        <NutritionSafetyGuideModal
          language={language}
          safety={safetyDecision ?? null}
          onClose={() => setSafetyGuideOpen(false)}
          onOpenSafety={() => {
            setSafetyGuideOpen(false);
            navigate("/profile?section=nutrition&step=safety");
          }}
        />
      )}
    </main>
  );
}

function PlanArea({
  bundleId,
  budgetPlan,
  comparison,
  feedbackMessage,
  generating,
  generationFeedback,
  generationNoticeRef,
  generationStage,
  idealPlan,
  isSelectingPlan,
  language,
  onGenerate,
  onGenerationAction,
  onSelectPlan,
  plan,
  timeline,
  localDate,
  onStart,
  startError,
  selectionError,
  starting,
  canManagePlan,
  entitlementsLoading,
  selectedPlanRole = null,
  setBudgetPlan,
  setIdealPlan,
  setPlan,
  refreshTimeline,
}: {
  bundleId?: string | null;
  budgetPlan?: WeeklyPlan | null;
  comparison: PlanComparison | null;
  feedbackMessage?: string | null;
  generating: boolean;
  generationFeedback: NutritionGenerationFeedback | null;
  generationNoticeRef: RefObject<HTMLElement | null>;
  generationStage: "idle" | NutritionGenerationCardStatus;
  idealPlan: WeeklyPlan | null;
  isSelectingPlan?: boolean;
  language: "fa" | "en";
  onGenerate: () => void;
  onGenerationAction: (action: NutritionGenerationAction) => void;
  onSelectPlan?: (role: "budget" | "ideal") => void;
  plan: WeeklyPlan | null;
  timeline: TimelineNutrition | null;
  localDate: string;
  onStart: (startDate: string) => void;
  startError: unknown;
  selectionError: unknown;
  starting: boolean;
  canManagePlan: boolean;
  entitlementsLoading: boolean;
  selectedPlanRole?: "budget" | "ideal" | null;
  setBudgetPlan?: (plan: WeeklyPlan | null) => void;
  setIdealPlan?: (plan: WeeklyPlan | null) => void;
  setPlan?: (plan: WeeklyPlan | null) => void;
  refreshTimeline?: () => Promise<void>;
}) {
  const l = bilingualCopy(language === "en");

  if (plan !== null) {
    const isTwoPlan = comparison?.show_ideal_plan && idealPlan !== null;
    const activeBudgetPlan = budgetPlan ?? plan;
    const startCard = isNutritionPlanStartable(plan, timeline) && (
      <NutritionPlanStartCard
        language={language}
        localDate={localDate}
        onStart={onStart}
        startError={startError}
        starting={starting}
      />
    );
    return (
      <div className="weekly-plan-area-container">
        {plan.preference_refresh_required && (
          <p className="weekly-plan__preference-refresh" role="status">
            {l(
              "ترجیحات غذایی تغییر کرده؛ برای اعمال آن‌ها برنامه را دوباره بساز.",
              "Your nutrition preferences changed. Rebuild the plan to apply them.",
            )}
          </p>
        )}
        {timeline?.plan_id === plan.id && timeline.state === "scheduled_start" && timeline.start_date && (
          <p className="weekly-plan-scheduled-start" role="status">
            {l(
              `برنامه بعدی از ${formatPersianDateWithWeekday(timeline.start_date)} اجرا می‌شود.`,
              `Next plan starts ${formatIsoDate(timeline.start_date, "en-US")}.`,
            )}
          </p>
        )}
        {isTwoPlan && startCard}
        {comparison && (
          <PlanComparisonSection
            budgetPlan={activeBudgetPlan}
            bundleId={bundleId}
            comparison={comparison}
            idealPlan={idealPlan}
            canManagePlan={canManagePlan}
            isSelectingPlan={isSelectingPlan}
            language={language}
            onSelectPlan={onSelectPlan}
            selectedPlanRole={selectedPlanRole}
          />
        )}
        <AppErrorNotice audience="member" context="nutrition" error={selectionError} locale={language} />
        {isTwoPlan ? (
          <div className="weekly-plans-dual-container">
            <details className="weekly-plan-accordion" open={selectedPlanRole === "budget" || selectedPlanRole === null}>
              <summary className="weekly-plan-accordion__summary">
                <span>
                  {l("برنامه پیشنهادی با بودجه تو", "Recommended Plan with Your Budget")}
                  {selectedPlanRole === "budget" && ` (${l("برنامه فعلی‌ات", "Active Plan")})`}
                </span>
                <span className="weekly-plan-accordion__chevron" aria-hidden="true">▾</span>
              </summary>
              <WeeklyNutritionPlan
                isReferencePlan={selectedPlanRole === "ideal"}
                language={language}
                plan={activeBudgetPlan}
                timeline={timeline}
                onPlanUpdated={(next) => {
                  setBudgetPlan?.(next);
                  setPlan?.(next);
                  void refreshTimeline?.();
                }}
                title={l("برنامه پیشنهادی با بودجه تو", "Recommended Plan with Your Budget")}
              />
            </details>
            <details className="weekly-plan-accordion" open={selectedPlanRole === "ideal"}>
              <summary className="weekly-plan-accordion__summary">
                <span>
                  {l("برنامه ایده‌آل", "Ideal Plan")}
                  {selectedPlanRole === "ideal" && ` (${l("برنامه فعلی‌ات", "Active Plan")})`}
                </span>
                <span className="weekly-plan-accordion__chevron" aria-hidden="true">▾</span>
              </summary>
              <WeeklyNutritionPlan
                isReferencePlan={selectedPlanRole !== "ideal"}
                language={language}
                plan={idealPlan}
                timeline={timeline}
                onPlanUpdated={(next) => {
                  setIdealPlan?.(next);
                  setPlan?.(next);
                  void refreshTimeline?.();
                }}
                title={l("برنامه ایده‌آل", "Ideal Plan")}
              />
            </details>
          </div>
        ) : (
          <WeeklyNutritionPlan
            language={language}
            plan={plan}
            startCard={startCard}
            timeline={timeline}
            onPlanUpdated={(next) => {
              setPlan?.(next);
              void refreshTimeline?.();
            }}
            title={plan.plan_role === "ideal" ? l("برنامه ایده‌آل", "Ideal Plan") : (comparison ? l("برنامه پیشنهادی با بودجه تو", "Recommended Plan with Your Budget") : undefined)}
          />
        )}
        {plan.is_preview && (
          <div className="weekly-plan-preview-regenerate">
            {generationStage !== "idle" && <NutritionGenerationCard language={language} status={generationStage} />}
            {generationFeedback !== null && (
              <NutritionGenerationNotice
                feedback={generationFeedback}
                language={language}
                actionDisabled={generating || entitlementsLoading}
                onAction={onGenerationAction}
                noticeRef={generationNoticeRef}
              />
            )}
            <button className="secondary-button" disabled={generating || entitlementsLoading} onClick={onGenerate} type="button">
              {generating ? l("در حال ساخت برنامه…", "Building plan…") : l("به‌روزرسانی برنامه غذایی", "Update nutrition plan")}
            </button>
          </div>
        )}
        {!plan.is_preview && (
          <PlanRegenerateAction
            feedbackMessage={feedbackMessage}
            generating={generating}
            generationFeedback={generationFeedback}
            generationNoticeRef={generationNoticeRef}
            generationStage={generationStage}
            entitlementsLoading={entitlementsLoading}
            language={language}
            onGenerate={onGenerate}
            onGenerationAction={onGenerationAction}
          />
        )}
      </div>
    );
  }

  return (
    <section className="weekly-plan-empty" aria-label={l("ساخت برنامه تغذیه هفتگی", "Build weekly nutrition plan")}>
      <header className="weekly-plan-empty__heading">
        <p className="eyebrow eyebrow--accent">{l("برنامه هفتگی اختصاصی", "Personal weekly plan")}</p>
        <h2>{l("برنامه غذایی تو", "Your nutrition plan")}</h2>
      </header>
      {generationStage !== "idle" && <NutritionGenerationCard language={language} status={generationStage} />}
      {generationFeedback !== null && (
        <NutritionGenerationNotice
          feedback={generationFeedback}
          language={language}
          actionDisabled={generating || entitlementsLoading}
          onAction={onGenerationAction}
          noticeRef={generationNoticeRef}
        />
      )}
      <button aria-label={generating ? l("در حال ساخت برنامه…", "Building plan…") : l("ساخت برنامه تغذیه هفتگی", "Build weekly nutrition plan")} className="primary-button" disabled={generating || entitlementsLoading} onClick={onGenerate} type="button">
        {generating ? l("در حال ساخت برنامه…", "Building plan…") : l("ساخت برنامه غذایی", "Build weekly nutrition plan")}
      </button>
    </section>
  );
}

function isNutritionPlanStartable(plan: WeeklyPlan, timeline: TimelineNutrition | null): boolean {
  if (timeline?.plan_id === plan.id) return timeline.state === "ready_to_start";
  if (timeline !== null && timeline.plan_id !== null && timeline.plan_id !== undefined) return false;
  return plan.lifecycle_status === "ready_to_start" || plan.lifecycle_status === "physician_approved";
}

function NutritionPlanStartCard({
  language,
  localDate,
  onStart,
  startError,
  starting,
}: {
  language: "fa" | "en";
  localDate: string;
  onStart: (startDate: string) => void;
  startError: unknown;
  starting: boolean;
}) {
  const l = bilingualCopy(language === "en");
  const [startDate, setStartDate] = useState(localDate);

  useEffect(() => {
    setStartDate(localDate);
  }, [localDate]);

  return (
    <section className="nutrition-plan-start-card" aria-label={l("شروع برنامه تغذیه", "Start nutrition plan")}>
      <div>
        <p className="nutrition-plan-start-card__eyebrow">{l("آماده اجرا", "Ready to follow")}</p>
        <h2>{l("برنامه تغذیه‌ات آماده شروع است", "Your nutrition plan is ready")}</h2>
        <p>{l("تاریخ شروع را انتخاب کن تا برنامه هفتگی‌ات از همان روز دنبال شود.", "Choose a start date and your weekly plan will begin from that day.")}</p>
      </div>
      <PersianDatePicker
        ariaLabel={l("تاریخ شروع برنامه تغذیه", "Nutrition plan start date")}
        label={l("تاریخ شروع", "Start date")}
        onChange={setStartDate}
        value={startDate}
      />
      <button className="primary-button" disabled={starting || startDate === ""} onClick={() => onStart(startDate)} type="button" aria-busy={starting}>
        {starting ? l("در حال شروع…", "Starting…") : l("شروع برنامه تغذیه", "Start nutrition plan")}
      </button>
      <AppErrorNotice audience="member" context="nutrition" error={startError} locale={language} onRetry={() => onStart(startDate)} />
    </section>
  );
}

function PlanRegenerateAction({
  entitlementsLoading,
  feedbackMessage,
  generating,
  generationFeedback,
  generationNoticeRef,
  generationStage,
  language,
  onGenerate,
  onGenerationAction,
}: {
  entitlementsLoading: boolean;
  feedbackMessage?: string | null;
  generating: boolean;
  generationFeedback: NutritionGenerationFeedback | null;
  generationNoticeRef: RefObject<HTMLElement | null>;
  generationStage: "idle" | NutritionGenerationCardStatus;
  language: "fa" | "en";
  onGenerate: () => void;
  onGenerationAction: (action: NutritionGenerationAction) => void;
}) {
  const l = bilingualCopy(language === "en");

  return (
    <section
      className="nutrition-plan-regenerate"
      aria-label={l("ساخت مجدد برنامه غذایی", "Rebuild weekly nutrition plan")}
    >
      <div className="nutrition-plan-regenerate__content">
        <div className="nutrition-plan-regenerate__header">
          <span className="nutrition-plan-regenerate__icon-wrap" aria-hidden="true">
            <AppIcon
              name="refresh"
              className={`nutrition-plan-regenerate__icon ${generating ? "is-spinning" : ""}`}
            />
          </span>
          <div className="nutrition-plan-regenerate__text">
            <h3>{l("ساخت مجدد برنامه غذایی", "Rebuild weekly nutrition plan")}</h3>
            <p>
              {l(
                "اگر اطلاعاتت را تغییر داده‌ای، برنامه با اطلاعات جدیدت دوباره ساخته می‌شود.",
                "If you updated your details, the plan will be rebuilt with your latest information.",
              )}
            </p>
          </div>
        </div>
        <button
          className={`nutrition-plan-regenerate__button ${generating ? "is-loading" : ""}`}
          disabled={generating || entitlementsLoading}
          onClick={onGenerate}
          type="button"
          aria-busy={generating}
        >
          <AppIcon
            name="refresh"
            className={`nutrition-plan-regenerate__btn-icon ${generating ? "is-spinning" : ""}`}
          />
          <span>
            {generating
              ? l("در حال ساخت مجدد برنامه…", "Rebuilding plan…")
              : l("ساخت مجدد برنامه", "Rebuild plan")}
          </span>
        </button>
      </div>

      {generationStage !== "idle" && <NutritionGenerationCard language={language} status={generationStage} />}

      {feedbackMessage && (
        <p className="nutrition-plan-regenerate__feedback" role="status">
          {feedbackMessage}
        </p>
      )}

      {generationFeedback !== null && (
        <div className="nutrition-plan-regenerate__notice-wrap">
          {generationFeedback.kind !== "success" && (
            <p className="nutrition-plan-regenerate__feedback" role="status">
              {l(
                "این بار برنامه جدید ساخته نشد. برنامه فعلی‌ات سر جاشه.",
                "Could not complete new plan; your current plan remains unchanged.",
              )}
            </p>
          )}
          <NutritionGenerationNotice
            feedback={generationFeedback}
            language={language}
            actionDisabled={generating || entitlementsLoading}
            onAction={onGenerationAction}
            noticeRef={generationNoticeRef}
          />
        </div>
      )}
    </section>
  );
}

function NutritionSafetyGuideModal({
  language,
  safety,
  onClose,
  onOpenSafety,
}: {
  language: "fa" | "en";
  safety: SafetyDecision | null;
  onClose: () => void;
  onOpenSafety: () => void;
}) {
  const l = bilingualCopy(language === "en");
  return (
    <div className="weekly-plan__modal-backdrop" role="presentation">
      <div
        className="weekly-plan__modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nutrition-safety-guide-title"
      >
        <button
          type="button"
          className="weekly-plan__modal-close"
          onClick={onClose}
          aria-label={l("بستن", "Close")}
        >
          ✕
        </button>
        <h3 id="nutrition-safety-guide-title">{l("راهنمای ایمنی تغذیه", "Nutrition safety guide")}</h3>
        <p>
          {safety?.message
            || l(
              "با شرایط ثبت‌شده، ساخت خودکار برنامهٔ غذایی ایمن نیست. اگر اطلاعات ایمنی تغییر کرده، اول ارزیابی ایمنی را به‌روز کن.",
              "Automatic nutrition plan generation is not safe for your recorded conditions. Update your safety evaluation if your situation has changed.",
            )}
        </p>
        <ul className="nutrition-safety-guide-list">
          <li>{l("وضعیت بیماری‌ها، داروها یا حساسیت‌های ثبت‌شده را در ارزیابی ایمنی بررسی کن.", "Review recorded conditions, medications, and allergies in the safety evaluation.")}</li>
          <li>{l("در صورت نیاز به بررسی تخصصی، از مسیر بررسی پزشک یا پشتیبانی راهنمایی بگیر.", "For clinical review requirements, follow physician supervision guidance.")}</li>
        </ul>
        <div className="weekly-plan__modal-actions">
          <button type="button" onClick={onOpenSafety}>
            {l("بررسی ارزیابی ایمنی", "Review safety evaluation")}
          </button>
          <button type="button" onClick={onClose}>
            {l("بستن", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}

function hasValidWeeklyPlan(value: WeeklyPlan | null | undefined): value is WeeklyPlan {
  return value != null && typeof value.id === "string" && value.id.length > 0;
}

function EstimateContent({ children, effectivePlan, estimate, hasFullAccess, language, onRefresh, plan, timeline, tracking }: { children: ReactNode; effectivePlan: WeeklyPlan | null; estimate: NutritionEstimate; hasFullAccess: boolean; language: "fa" | "en"; onRefresh: () => void; plan: WeeklyPlan | null; timeline: ProgramTimelineToday | null; tracking: DailyTrackingSummary | null }) {
  const l = bilingualCopy(language === "en");
  const number = new Intl.NumberFormat(language === "en" ? "en-US" : "fa-IR", { maximumFractionDigits: 1 });
  const target = (metric: string) => estimate.targets[metric];
  const preferred = (metric: string) => formatValue(target(metric)?.preferred, target(metric)?.unit, number, language);
  const range = (metric: string) => formatRange(target(metric), number, language);
  const maximum = (metric: string) => formatValue(target(metric)?.maximum, target(metric)?.unit, number, language);
  const confidence = { high: l("اطمینان بالا", "High confidence"), medium: l("اطمینان متوسط", "Medium confidence"), low: l("اطمینان پایین", "Low confidence") }[estimate.confidence];
  const currentDate = timeline?.local_date ?? localIsoDate();
  const effectiveToday = timeline?.nutrition.effective_today ?? null;
  const todaySourcePlan = effectiveToday === null
    ? effectivePlan ?? plan
    : effectiveToday.plan_id === plan?.id
      ? plan
      : effectivePlan?.id === effectiveToday.plan_id
        ? effectivePlan
        : null;
  const todayPlan = todaySourcePlan === null || todaySourcePlan === undefined
    ? undefined
    : effectiveToday?.pattern_day_index !== null && effectiveToday?.pattern_day_index !== undefined
      ? todaySourcePlan.days.find((day) => day.day_index === effectiveToday.pattern_day_index)
      : todaySourcePlan.days.find((day) => day.plan_date === currentDate);
  const plannedTotals = (hasFullAccess ? effectiveToday?.nutrient_totals : undefined) ?? todayPlan?.nutrient_totals;
  const energyTarget = plannedTotals?.energy_kcal
    ?? target("goal_calories")?.preferred
    ?? null;
  const tdeeTarget = target("tdee")?.preferred ?? target("tdee")?.minimum ?? null;
  const bmrTarget = target("bmr")?.preferred ?? target("bmr")?.minimum ?? null;
  const activityTarget = tdeeTarget !== null && bmrTarget !== null ? Math.max(0, tdeeTarget - bmrTarget) : null;
  const animationProgress = useSynchronizedProgress();
  const animatedEnergyTarget = energyTarget === null ? null : energyTarget * animationProgress;
  const animatedTdee = tdeeTarget === null ? null : tdeeTarget * animationProgress;
  const animatedBmr = bmrTarget === null ? null : bmrTarget * animationProgress;
  const animatedActivity = activityTarget === null ? null : activityTarget * animationProgress;
  const tracked = tracking?.actual_totals;
  const calories = dailyCalorieProgress(tracked ? tracked.energy_kcal ?? 0 : null, energyTarget);
  const hasTrackedData = tracked !== undefined && (
    tracking?.data_status === "sufficient"
    || (tracking?.entries.length ?? 0) > 0
    || Object.values(tracked).some((value) => value > 0)
  );
  const macro = (key: string, estimateMetric: string) => hasTrackedData && tracked[key] !== undefined
    ? formatValue(tracked[key], "g/day", number, language)
    : plannedTotals?.[key] !== undefined
      ? formatValue(plannedTotals[key], "g/day", number, language)
    : preferred(estimateMetric) !== (language === "en" ? "Not set" : "تعیین نشده")
      ? preferred(estimateMetric)
      : range(estimateMetric);
  const macroNote = (key: string) => {
    if (hasTrackedData && tracked[key] !== undefined) return l("ثبت‌شده", "Logged");
    return tracked !== undefined && !hasTrackedData ? l("هدف · ۰ گرم ثبت‌شده", "Goal · 0 g logged") : l("هدف", "Goal");
  };

  return <>
    <section className="nutrition-today-panel" aria-label={l("خلاصه هدف‌ها", "Target summary")}>
      <div className="nutrition-today-panel__top">
        <div className="nutrition-calorie-group">
          <div className="nutrition-calorie-item">
            <article className="nutrition-calorie-card" aria-label={l("کالری هدف روزانه", "Daily calorie goal")} role="region">
              <span>{l("کالری هدف", "Calorie goal")}</span>
              <strong>{animatedEnergyTarget === null ? l("تعیین نشده", "Not set") : number.format(animatedEnergyTarget)}</strong>
              <small>{calories.consumed === null ? l("کیلوکالری روزانه", "daily kcal") : l(`دریافت امروز ${number.format(calories.consumed)} کیلوکالری`, `Consumed today ${number.format(calories.consumed)} kcal`)}</small>
              {calories.remaining !== null && <small className={calories.excess > 0 ? "nutrition-calorie-over-goal" : undefined}>{calories.excess > 0
                ? l(`${number.format(calories.excess)} کیلوکالری بیشتر از هدف`, `${number.format(calories.excess)} kcal over goal`)
                : l(`${number.format(calories.remaining)} کیلوکالری باقی‌مانده`, `${number.format(calories.remaining)} kcal remaining`)}</small>}
            </article>
            {energyTarget !== null && <ProgressRing value={Math.min(calories.consumed ?? 0, Math.max(0, energyTarget))} max={energyTarget} color={calories.excess > 0 ? "var(--fitician-amber)" : undefined} label={l("پیشرفت کالری هدف", "Calorie goal progress")} />}
          </div>

          {tdeeTarget !== null && (
            <div className="nutrition-calorie-item nutrition-calorie-item--tdee">
              <article className="nutrition-calorie-card nutrition-calorie-card--tdee" aria-label={l("کل مصرف روزانه انرژی (TDEE)", "Total daily energy expenditure (TDEE)")} role="region">
                <span>{l("TDEE (کل مصرف روزانه)", "TDEE (Daily expenditure)")}</span>
                <strong>{animatedTdee === null ? l("تعیین نشده", "Not set") : number.format(animatedTdee)}</strong>
                <div className="nutrition-breakdown-legend" aria-label={l("تفکیک متابولیسم پایه و فعالیت", "BMR and activity breakdown")}>
                  <span className="nutrition-breakdown-pill nutrition-breakdown-pill--bmr">
                    <i className="nutrition-breakdown-dot nutrition-breakdown-dot--bmr" />
                    {l("پایه", "BMR")}: {animatedBmr === null ? "—" : number.format(animatedBmr)}
                  </span>
                  <span className="nutrition-breakdown-pill nutrition-breakdown-pill--activity">
                    <i className="nutrition-breakdown-dot nutrition-breakdown-dot--activity" />
                    {l("فعالیت", "Activity")}: {animatedActivity === null ? "—" : number.format(animatedActivity)}
                  </span>
                </div>
              </article>
              <DualProgressRing
                primaryValue={animatedBmr ?? 0}
                secondaryValue={animatedActivity ?? 0}
                total={tdeeTarget}
                label={l("تفکیک مصرف انرژی روزانه", "Daily energy expenditure breakdown")}
              />
            </div>
          )}
        </div>
        <div className="nutrition-confidence-card">
          <span className={`nutrition-confidence nutrition-confidence--${estimate.confidence}`}>{confidence}</span>
          {estimate.is_stale && <button className="text-button" type="button" onClick={onRefresh}>{l("به‌روزرسانی", "Refresh")}</button>}
        </div>
      </div>
      <div className="nutrition-target-grid nutrition-target-grid--primary fitician-metric-strip" aria-label={l("درشت‌مغذی‌های اصلی", "Primary macronutrient targets")}>
        <TargetCard title={l("پروتئین", "Protein")} value={macro("protein_g", "protein")} note={macroNote("protein_g")} />
        <TargetCard title={l("کربوهیدرات", "Carbohydrate")} value={macro("carbohydrate_g", "carbohydrate")} note={macroNote("carbohydrate_g")} />
        <TargetCard title={l("چربی", "Fat")} value={macro("total_fat_g", "total_fat")} note={macroNote("total_fat_g")} />
      </div>
    </section>

    {children}

    {todayPlan && <section className="nutrition-meal-summary" aria-label={l("وعده‌های امروز", "Today's meals")}>
      <header><h2>{l("وعده‌های امروز", "Today's meals")}</h2><Link to="/nutrition-tracking">{l("ثبت وعده", "Track meal")}</Link></header>
      <div>{todayPlan.meals.map((meal) => <article key={meal.id}><span>{mealLabel(meal.slot_role, meal.slot_index, language)}</span><strong>{meal.nutrient_totals.energy_kcal === undefined ? "—" : `${number.format(meal.nutrient_totals.energy_kcal)} ${l("کیلوکالری", "kcal")}`}</strong></article>)}</div>
    </section>}

    <WeightRateCard estimate={estimate} language={language} onRefresh={onRefresh} />

    <details className="nutrition-science-details">
      <summary>{l("جزئیات علمی و حدود ایمنی", "Scientific details and safety limits")}</summary>
      <nav className="nutrition-science-links" aria-label={l("ابزارهای علمی تغذیه", "Scientific nutrition tools")}>
        <Link to="/nutrition-labs">{l("آزمایش‌ها", "Labs")}</Link>
        <Link to="/nutrition-supplements">{l("مکمل‌ها", "Supplements")}</Link>
      </nav>
      <div className="nutrition-target-grid nutrition-target-grid--secondary" aria-label={l("هدف‌های تغذیه تکمیلی", "Secondary nutrition targets")}>
        <TargetCard title={l("فیبر", "Fibre")} value={preferred("fibre")} note={l(`حداقل مطلق ${formatValue(target("fibre")?.minimum, target("fibre")?.unit, number, language)}`, `Absolute minimum ${formatValue(target("fibre")?.minimum, target("fibre")?.unit, number, language)}`)} />
        <TargetCard title={l("قند آزاد", "Free sugar")} value={maximum("free_sugar")} note={l(`حد ترجیحی ${formatValue(target("free_sugar")?.preferred_maximum, target("free_sugar")?.unit, number, language)}`, `Preferred limit ${formatValue(target("free_sugar")?.preferred_maximum, target("free_sugar")?.unit, number, language)}`)} />
        <TargetCard title={l("چربی اشباع", "Saturated fat")} value={maximum("saturated_fat")} note={l("حداکثر روزانه", "Daily maximum")} />
        <TargetCard title={l("چربی ترانس", "Trans fat")} value={maximum("trans_fat")} note={l("حداکثر روزانه", "Daily maximum")} />
        <TargetCard title={l("سدیم", "Sodium")} value={maximum("sodium")} note={l("حداکثر روزانه", "Daily maximum")} />
      </div>

      {estimate.micronutrients && Object.keys(estimate.micronutrients).length > 0 && <section className="nutrition-estimate-notes"><h2>{l("مرجع ریزمغذی‌ها", "Micronutrient references")}</h2><p>{l("کمتر بودن دریافت غذایی از مقدار مرجع، تشخیص کمبود بالینی نیست؛ این بخش فقط برای سنجش کفایت رژیم و ترمیم برنامه است.", "Dietary intake below a reference is not a clinical deficiency diagnosis; it is used only to assess diet adequacy and guide plan repair.")}</p><div className="nutrition-micronutrient-grid">{Object.entries(estimate.micronutrients).map(([code, item]) => <article key={code}><strong>{nutrientDisplayName(code, language)}</strong><span>{number.format(item.target_value)} {item.unit}</span><small>{item.reference_kind} · {l("اطمینان", "Confidence")}: {item.confidence}</small></article>)}</div></section>}

      <section className="nutrition-estimate-notes">
        <h2>{l("این اعداد چه معنایی دارند؟", "What these numbers mean")}</h2>
        <p>{l("این یک برآورد علمی است، نه تشخیص یا نسخه پزشکی. نتیجه واقعی با پایش وزن، انرژی و عملکرد اصلاح می‌شود.", "This is a scientific estimate, not a diagnosis or medical prescription. Real outcomes should refine it through weight, energy, and performance monitoring.")}</p>
        <p>{l("هدف انرژی با توجه به هدف بدنی انتخاب‌شده و سهم فعالیت روزانه و تمرین ساختاریافته تنظیم می‌شود؛ پروتئین و درشت‌مغذی‌ها سپس در همان محدوده علمی هماهنگ می‌شوند.", "Energy is adjusted for the selected body goal, daily activity, and structured exercise; protein and other macronutrients are then coordinated within scientific bounds.")}</p>
        <p>{l("قند افزوده جداگانه ردیابی می‌شود؛ برای محدودیت سلامتی، سقف قند آزاد معیار کنترل است.", "Added sugar is tracked separately; the free-sugar ceiling is the controlling health limit.")}</p>
        <dl><div><dt>{l("نسخه سیاست", "Policy version")}</dt><dd>{estimate.policy_version}</dd></div><div><dt>{l("نسخه فرمول", "Formula version")}</dt><dd>{estimate.formula_version}</dd></div><div><dt>{l("بازبینی", "Revision")}</dt><dd>{new Intl.NumberFormat(language === "en" ? "en-US" : "fa-IR").format(estimate.revision)}</dd></div></dl>
      </section>
    </details>
  </>;
}

function mealLabel(role: "main_meal" | "snack" | "free_meal" | "post_workout", index: number, language: "fa" | "en") {
  if (role === "free_meal") return language === "en" ? "Free Meal" : "وعده آزاد";
  if (role === "post_workout") return language === "en" ? "Post-workout" : "پس از تمرین";
  if (role === "snack") return language === "en" ? `Snack ${index + 1}` : `میان‌وعده ${new Intl.NumberFormat("fa-IR").format(index + 1)}`;
  const labels = language === "en" ? ["Breakfast", "Lunch", "Dinner"] : ["صبحانه", "ناهار", "شام"];
  return labels[index] ?? (language === "en" ? `Meal ${index + 1}` : `وعده ${new Intl.NumberFormat("fa-IR").format(index + 1)}`);
}

function nutrientDisplayName(code: string, language: "fa" | "en") {
  const labels: Record<string, [string, string]> = { calcium_mg: ["کلسیم", "Calcium"], iron_mg: ["آهن", "Iron"], zinc_mg: ["روی", "Zinc"], vitamin_d_mcg: ["ویتامین D", "Vitamin D"], vitamin_b12_mcg: ["ویتامین B12", "Vitamin B12"], folate_mcg_dfe: ["فولات", "Folate"], potassium_mg: ["پتاسیم", "Potassium"], magnesium_mg: ["منیزیم", "Magnesium"] };
  return labels[code]?.[language === "en" ? 1 : 0] ?? code.replaceAll("_", " ");
}

function TargetCard({ title, value, note }: { title: string; value: string; note: string }) {
  return <article className="nutrition-target-card"><span>{title}</span><strong>{value}</strong><small>{note}</small></article>;
}

function formatValue(value: number | null | undefined, unit: string | undefined, number: Intl.NumberFormat, language: "fa" | "en"): string {
  if (value === null || value === undefined) return language === "en" ? "Not set" : "تعیین نشده";
  const localizedUnit = unit === "kcal/day" ? (language === "en" ? "kcal" : "کیلوکالری") : unit === "g/day" ? (language === "en" ? "g" : "گرم") : unit === "mg/day" ? (language === "en" ? "mg" : "میلی‌گرم") : unit ?? "";
  return `${number.format(value)} ${localizedUnit}`;
}

function formatRange(target: NutritionTarget | undefined, number: Intl.NumberFormat, language: "fa" | "en"): string {
  if (target?.minimum === null || target?.minimum === undefined || target.maximum === null) return language === "en" ? "Not set" : "تعیین نشده";
  const unit = target.unit === "g/day" ? (language === "en" ? "g" : "گرم") : target.unit;
  return `${number.format(target.minimum)}–${number.format(target.maximum)} ${unit}`;
}

function WeightRateCard({
  estimate,
  language,
  onRefresh,
}: {
  estimate: NutritionEstimate;
  language: "fa" | "en";
  onRefresh?: () => void;
}) {
  const [switching, setSwitching] = useState(false);
  const [modeError, setModeError] = useState<unknown>(null);
  const l = bilingualCopy(language === "en");
  const number = new Intl.NumberFormat(language === "en" ? "en-US" : "fa-IR", {
    maximumFractionDigits: 1,
  });
  const snapshot = estimate.input_snapshot;
  if (!snapshot) return null;

  const requested = snapshot["requested_weight_change_kg_per_week"] != null
    ? Number(snapshot["requested_weight_change_kg_per_week"])
    : null;
  const recommended = snapshot["recommended_weight_change_kg_per_week"] != null
    ? Number(snapshot["recommended_weight_change_kg_per_week"])
    : null;
  const applied = snapshot["applied_weight_change_kg_per_week"] != null
    ? Number(snapshot["applied_weight_change_kg_per_week"])
    : null;

  if (requested == null && recommended == null && applied == null) {
    return null;
  }

  const rateMode: "safe" | "user_override" =
    snapshot["weight_rate_mode"] === "user_override" ? "user_override" : "safe";
  const isClamped = estimate.confidence_reasons.includes("WEIGHT_RATE_CLAMPED_FOR_AUTOMATIC_SAFETY");
  const isOverride = !isClamped && (
    rateMode === "user_override" ||
    estimate.confidence_reasons.includes("WEIGHT_RATE_USER_OVERRIDE_APPLIED")
  );

  async function handleSwitchMode(newMode: "safe" | "user_override") {
    if (newMode === rateMode || switching) return;
    setSwitching(true);
    setModeError(null);
    try {
      const profile = await nutritionApi.getNutritionProfile();
      if (profile) {
        await nutritionApi.saveNutritionProfile({
          ...profile,
          weight_rate_mode: newMode,
        });
        await nutritionApi.createNutritionEstimate();
        onRefresh?.();
      }
    } catch (error) {
      setModeError(error);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <section className="nutrition-weight-rate-card" aria-label={l("نرخ تغییر وزن هفتگی", "Weekly weight change rate")}>
      <header className="nutrition-weight-rate-card__header">
        <div className="nutrition-weight-rate-card__title-group">
          <span className="nutrition-weight-rate-card__icon" aria-hidden="true">⚖️</span>
          <h3 className="nutrition-weight-rate-card__title">{l("نرخ تغییر وزن هفتگی", "Weekly Weight Change Rate")}</h3>
          {isOverride ? (
            <span className="nutrition-rate-badge--override">
              {l("نرخ دلخواه من", "User Override")}
            </span>
          ) : isClamped ? (
            <span className="nutrition-rate-badge--clamped">
              {l("تنظیم‌شده برای ایمنی خودکار", "Adjusted for safety")}
            </span>
          ) : (
            <span className="nutrition-rate-badge--safe">
              {l("تنظیم ایمن پیشنهادی", "Safe Recommended")}
            </span>
          )}
        </div>
        <div className="nutrition-weight-rate-modes">
          <button
            type="button"
            className={`nutrition-weight-rate-mode-btn ${rateMode === "safe" ? "is-active" : ""}`}
            onClick={() => void handleSwitchMode("safe")}
            disabled={switching}
          >
            <span>🛡️</span>
            <span>{l("تنظیم ایمن پیشنهادی", "Safe")}</span>
          </button>
          <button
            type="button"
            className={`nutrition-weight-rate-mode-btn ${rateMode === "user_override" ? "is-active is-override" : ""}`}
            onClick={() => void handleSwitchMode("user_override")}
            disabled={switching}
          >
            <span>⚡</span>
            <span>{l("اعمال نرخ دلخواه من", "Override")}</span>
          </button>
        </div>
      </header>
      <div className="nutrition-weight-rate-grid">
        <div className="nutrition-weight-rate-item nutrition-weight-rate-item--requested">
          <span className="nutrition-weight-rate-label">{l("نرخ درخواستی‌ات", "Your request")}</span>
          <strong className="nutrition-weight-rate-val">
            {requested != null ? `${number.format(requested)} ${l("کیلوگرم/هفته", "kg/week")}` : "—"}
          </strong>
        </div>
        <div className="nutrition-weight-rate-item nutrition-weight-rate-item--recommended">
          <span className="nutrition-weight-rate-label">{l("مقدار پیشنهادی", "Recommended")}</span>
          <strong className="nutrition-weight-rate-val">
            {recommended != null ? `${number.format(recommended)} ${l("کیلوگرم/هفته", "kg/week")}` : "—"}
          </strong>
        </div>
        <div
          className={`nutrition-weight-rate-item nutrition-weight-rate-item--applied ${
            isOverride
              ? "nutrition-weight-rate-item--override"
              : isClamped
                ? "nutrition-weight-rate-item--clamped"
                : ""
          }`}
        >
          <span className="nutrition-weight-rate-label">
            {isOverride
              ? l("مقدار اعمال‌شده (نرخ مستقیم)", "Applied (user override)")
              : isClamped
                ? l("مقدار اعمال‌شده (تنظیم ایمنی)", "Applied (safety clamped)")
                : l("مقدار اعمال‌شده", "Applied")}
          </span>
          <strong className="nutrition-weight-rate-val">
            {applied != null ? `${number.format(applied)} ${l("کیلوگرم/هفته", "kg/week")}` : "—"}
          </strong>
        </div>
      </div>
      <AppErrorNotice audience="member" context="nutrition" error={modeError} locale={language} />
      <details className="nutrition-weight-rate-details">
        <summary>{l("جزئیات تنظیم نرخ وزن", "Weight-rate settings")}</summary>
        <p>{l("نرخ درخواستی از پروفایل می‌آید. مقدار اعمال‌شده همان نرخی است که در محاسبه هدف کالری استفاده شده و ممکن است براساس حدود ایمنی تعدیل شود.", "The requested rate comes from your profile. The applied rate is used to calculate your calorie goal and can be adjusted within safety limits.")}</p>
      </details>
    </section>
  );
}
