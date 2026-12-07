import {
  formatIsoDate,
  formatPersianDateWithWeekday,
  nutritionProgressTone,
  nutritionIntakeToTargetRatio,
  type NutritionProgressTone,
} from "@fitician/core";
import { localIsoDate, resolvedIanaTimeZone } from "@fitician/core/local-date";
import { dailyNutritionGoals, recordedNutritionCalories } from "@fitician/core/nutrition";
import type { ProgramTimelineToday, TimelineWorkoutSession, WorkoutTimelineState } from "@fitician/core/program-timeline";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import bodyAnalysisImage from "../assets/landing/body.webp";
import foodAnalysisImage from "../assets/landing/food.webp";
import { resolveSharedWorkoutGenerationFeedback, type WorkoutGenerationAction } from "@fitician/core/workouts";
import { useAuth } from "../features/auth/AuthContext";
import { useEntitlements } from "../features/entitlements/EntitlementContext";
import { ExerciseMedia } from "../features/exercises/ExerciseMedia";
import { getCurrentNutritionEstimate, getDailyTracking, getLatestWeeklyNutritionPlan } from "../features/nutrition/api";
import type { DailyTrackingSummary, NutritionEstimate, WeeklyPlan } from "../features/nutrition/types";
import { getProgramTimelineToday } from "../features/programTimeline/api";
import { useProfile } from "../features/profile/ProfileContext";
import { generateWorkoutPlan, getActiveWorkoutPlan } from "../features/workouts/api";
import { WorkoutGenerationNotice } from "../features/workouts/WorkoutGenerationNotice";
import type { WorkoutPlan } from "../features/workouts/types";
import "../features/workouts/workoutPlan.css";
import { AppErrorNotice } from "../shared/AppErrorNotice";
import { ProgressRing } from "../shared/ProgressRing";
import "./dashboard.css";

type PlanState = "loading" | "empty" | "ready" | "error";
type NutritionState = "loading" | "pending" | "empty";

const nutritionRingColors: Record<NutritionProgressTone, string> = {
  blue: "var(--fitician-blue)",
  green: "var(--fitician-success)",
  red: "var(--fitician-danger)",
};

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { profile, productMode, retryProfile } = useProfile();
  const { loading: entitlementsLoading, hasEntitlement } = useEntitlements();
  const fullNutritionAccess = user?.is_admin === true || hasEntitlement("nutrition.plan.generate");
  const fullTrainingAccess = user?.is_admin === true || hasEntitlement("training.plan.generate");

  const hasTraining = productMode === undefined || productMode === "training" || productMode === "both";
  const hasNutrition = productMode === "nutrition" || productMode === "both";
  const [planState, setPlanState] = useState<PlanState>("loading");
  const [plan, setPlan] = useState<WorkoutPlan | null>(null);
  const [planError, setPlanError] = useState<unknown | null>(null);
  const [generating, setGenerating] = useState(false);
  const generationLockRef = useRef(false);
  const [generationError, setGenerationError] = useState<unknown | null>(null);
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const [nutritionState, setNutritionState] = useState<NutritionState>("loading");
  const [nutritionPlan, setNutritionPlan] = useState<WeeklyPlan | null>(null);
  const [nutritionEstimate, setNutritionEstimate] = useState<NutritionEstimate | null>(null);
  const [nutritionError, setNutritionError] = useState<unknown | null>(null);
  const [dailyTracking, setDailyTracking] = useState<DailyTrackingSummary | null>(null);
  const [dailyTrackingError, setDailyTrackingError] = useState<unknown | null>(null);
  const [timeline, setTimeline] = useState<ProgramTimelineToday | null>(null);
  const [timelineError, setTimelineError] = useState<unknown | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [deviceTimezone] = useState(() => resolvedIanaTimeZone());
  const currentDate = timeline?.local_date ?? localIsoDate();

  useEffect(() => {
    if (!hasTraining) {
      setPlanError(null);
      setPlanState("empty");
      return;
    }
    let active = true;
    void getActiveWorkoutPlan()
      .then((activePlan) => {
        if (!active) return;
        setPlan(activePlan);
        setPlanError(null);
        setPlanState(activePlan === null ? "empty" : "ready");
      })
      .catch((cause: unknown) => {
        if (active) {
          setPlanError(cause);
          setPlanState("error");
        }
      });
    return () => { active = false; };
  }, [hasTraining, retryAttempt]);

  useEffect(() => {
    let active = true;
    void getProgramTimelineToday(deviceTimezone)
      .then((loadedTimeline) => {
        if (active) {
          if (loadedTimeline !== undefined) setTimeline(loadedTimeline);
          setTimelineError(null);
        }
      })
      .catch((cause: unknown) => {
        if (active) setTimelineError(cause);
      });
    return () => { active = false; };
  }, [deviceTimezone, fullNutritionAccess, retryAttempt]);

  useEffect(() => {
    if (!hasNutrition) {
      setNutritionError(null);
      setNutritionState("empty");
      return;
    }
    let active = true;
    void Promise.allSettled([
      getLatestWeeklyNutritionPlan(),
      getCurrentNutritionEstimate(),
    ])
      .then(([planResult, estimateResult]) => {
        if (!active) return;
        const latestPlan = planResult.status === "fulfilled" ? planResult.value : null;
        const estimate = estimateResult.status === "fulfilled" ? estimateResult.value : null;
        setNutritionPlan(latestPlan);
        setNutritionEstimate(estimate);
        setNutritionError(planResult.status === "rejected" ? planResult.reason
          : estimateResult.status === "rejected" ? estimateResult.reason : null);
        setNutritionState(latestPlan?.physician_review_required === true && !latestPlan.physician_approved
          ? "pending" : "empty");
      });
    return () => { active = false; };
  }, [fullNutritionAccess, hasNutrition, retryAttempt]);

  useEffect(() => {
    if (!hasNutrition) {
      setDailyTrackingError(null);
      return;
    }
    let active = true;
    void getDailyTracking(currentDate)
      .then((tracking) => {
        if (active) {
          setDailyTracking(tracking);
          setDailyTrackingError(null);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setDailyTracking(null);
          setDailyTrackingError(cause);
        }
      });
    return () => { active = false; };
  }, [currentDate, hasNutrition, retryAttempt]);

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

  const english = i18n.resolvedLanguage === "en";
  const workoutFeedback = useMemo(
    () => resolveSharedWorkoutGenerationFeedback({
      error: generationError,
      hasFullAccess: fullTrainingAccess,
      isOffline,
      locale: english ? "en" : "fa",
    }),
    [english, fullTrainingAccess, generationError, isOffline],
  );

  if (user === null) return null;

  function startWorkout() {
    if (entitlementsLoading || generating || generationLockRef.current) return;
    if (isOffline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setIsOffline(true);
      setGenerationError(null);
      return;
    }
    generationLockRef.current = true;
    setGenerating(true);
    setGenerationError(null);
    void Promise.resolve(generateWorkoutPlan())
      .then((result) => {
        if (result?.plan != null) {
          navigate("/workout-plan");
          return;
        }
        setGenerationError(new Error("Workout generation returned no plan"));
      })
      .catch((cause: unknown) => setGenerationError(cause))
      .finally(() => {
        generationLockRef.current = false;
        setGenerating(false);
      });
  }

  async function rebuildWorkoutWithFreshInputs() {
    if (entitlementsLoading || generating || generationLockRef.current) return;
    if (isOffline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setIsOffline(true);
      setGenerationError(null);
      return;
    }
    generationLockRef.current = true;
    setGenerating(true);
    setGenerationError(null);
    try {
      retryProfile?.();
      const freshActivePlan = await getActiveWorkoutPlan().catch(() => null);
      if (freshActivePlan !== null) {
        setPlan(freshActivePlan);
        setPlanState("ready");
      }
      const result = await generateWorkoutPlan(freshActivePlan !== null);
      if (result?.plan != null) {
        navigate("/workout-plan");
        return;
      }
      setGenerationError(new Error("Workout generation returned no plan"));
    } catch (cause: unknown) {
      setGenerationError(cause);
    } finally {
      generationLockRef.current = false;
      setGenerating(false);
    }
  }

  function handleWorkoutFeedbackAction(action: WorkoutGenerationAction) {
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
        navigate("/plans");
        return;
      case "rebuild_fresh":
        void rebuildWorkoutWithFreshInputs();
        return;
      case "retry":
        startWorkout();
        return;
    }
  }

  const planDuration = profile?.plan_duration_weeks;
  const locale = english ? "en-US" : "fa-IR";
  const timelineWorkout = timeline !== null
    && plan !== null
    && timeline.workout.workout_plan_id === plan.id
    ? timeline.workout
    : null;
  const workoutState: WorkoutTimelineState = plan === null
    ? "no_plan"
    : timelineWorkout?.state ?? "ready_to_start";
  const workoutSession = workoutState === "overdue"
    ? timelineWorkout?.overdue_session
    : workoutState === "workout_today" || workoutState === "completed_today"
      ? timelineWorkout?.today_session
      : null;
  const workoutDay = workoutSession === undefined || workoutSession === null
    ? undefined
    : plan?.days.find((day) => day.id === workoutSession.workout_day_id);
  const nutritionTarget = dailyNutritionGoals({
    date: currentDate,
    estimate: nutritionEstimate,
    latestPlan: nutritionPlan,
    timeline: timeline?.nutrition,
    hasFullAccess: fullNutritionAccess,
  });
  const targetCalories = nutritionTarget.energy_kcal;
  const tdeeTarget = nutritionTarget.estimatedDailyExpenditureCalories;
  const consumedCalories = dailyTracking?.entry_date !== undefined && dailyTracking.entry_date !== currentDate
    ? null : recordedNutritionCalories(dailyTracking?.actual_totals);
  const hasMacroTargets = nutritionTarget.protein_g !== null || nutritionTarget.carbohydrate_g !== null || nutritionTarget.total_fat_g !== null;
  const nutritionProgress = nutritionIntakeToTargetRatio(consumedCalories, targetCalories);
  const nutritionTone = nutritionProgressTone(nutritionProgress);

  const format = (value: number) => Math.round(value).toLocaleString(locale);
  const displayName = profile?.display_name ?? (english ? "there" : "دوست");
  const avatarInitial = displayName.trim().charAt(0).toLocaleUpperCase(locale);
  const retryDashboard = () => setRetryAttempt((attempt) => attempt + 1);

  return (
    <main className="command-center fitician-page">
      <div className="command-center__container">
        <header className="command-center__welcome">
          <Link className="command-center__avatar" to="/profile" aria-label={t("header.profile")}>
            {avatarInitial}
          </Link>
          <div>
            <h1 className="fitician-display">{t("dashboard.greeting", { name: displayName })}</h1>
            <p>{english ? "Ready for today?" : "آماده‌ای شروع کنیم؟"}</p>
          </div>
          <span className="command-center__live" aria-hidden="true" />
        </header>

        {profile === null && (
          <Link className="fitician-button" to="/onboarding">{t("dashboard.completeProfile")}</Link>
        )}
        {nutritionError !== null && (
          <AppErrorNotice
            audience="member"
            context="nutrition"
            error={nutritionError}
            locale={english ? "en" : "fa"}
            onRetry={retryDashboard}
          />
        )}
        {dailyTrackingError !== null && (
          <AppErrorNotice
            audience="member"
            context="nutrition"
            error={dailyTrackingError}
            locale={english ? "en" : "fa"}
            onRetry={retryDashboard}
          />
        )}

        <section className="command-center__grid" aria-label={t("dashboard.statusLabel")}>
          {hasTraining && (
            <article className="command-card command-card--primary" role="region" aria-labelledby="dashboard-today-workout">
              {planError !== null && (
                <AppErrorNotice
                  audience="member"
                  context="workout"
                  error={planError}
                  locale={english ? "en" : "fa"}
                  onRetry={retryDashboard}
                />
              )}
              {workoutFeedback !== null && (
                <WorkoutGenerationNotice
                  feedback={workoutFeedback}
                  language={english ? "en" : "fa"}
                  actionDisabled={generating || entitlementsLoading}
                  onAction={handleWorkoutFeedbackAction}
                />
              )}
              {timelineError !== null && (
                <AppErrorNotice
                  audience="member"
                  context="workout"
                  error={timelineError}
                  locale={english ? "en" : "fa"}
                  onRetry={retryDashboard}
                />
              )}
              <div className="command-card__head">
                <div>
                  <p>{t("dashboard.trainingEyebrow")}</p>
                  <h2 id="dashboard-today-workout">
                    {workoutState === "ready_to_start" && t("dashboard.programReady")}
                    {workoutState === "scheduled_start" && t("dashboard.programScheduled")}
                    {workoutState === "workout_today" && t("dashboard.todayWorkout")}
                    {workoutState === "rest_day" && t("dashboard.restDay")}
                    {workoutState === "overdue" && t("dashboard.overdue")}
                    {workoutState === "completed_today" && t("dashboard.completedToday")}
                    {workoutState === "legacy_cycle" && t("dashboard.legacyCycle")}
                    {workoutState === "cycle_completed" && t("dashboard.cycleCompleted")}
                    {workoutState === "no_plan" && t("dashboard.todayWorkout")}
                  </h2>
                </div>
                <span className={"fitician-status fitician-status--" + (workoutState === "workout_today" || workoutState === "completed_today" ? "success" : "neutral")}>
                  {workoutState === "no_plan" ? t(`dashboard.planState.${planState}`) : t(`dashboard.workoutState.${workoutState}`)}
                </span>
              </div>
              {workoutDay !== undefined && workoutSession !== null && workoutSession !== undefined ? (
                <>
                  <div className="command-card__workout">
                    <span>{String(workoutDay.day_number).padStart(2, "0")}</span>
                    <div>
                      <h3>{english ? workoutDay.title_en : workoutDay.title_fa}</h3>
                      <p>{t("dashboard.sessionMinutes", { count: format(workoutDay.estimated_duration_minutes) })} · {t("dashboard.sessionNumber", { count: workoutSession.session_number })}</p>
                    </div>
                  </div>
                  {workoutDay.exercises[0]?.exercise.media_path && <div className="command-card__media"><ExerciseMedia ambient path={workoutDay.exercises[0].exercise.media_path} name={english ? workoutDay.exercises[0].exercise.name_en : workoutDay.exercises[0].exercise.name_fa} mediaType={workoutDay.exercises[0].exercise.media_type} /></div>}
                </>
              ) : workoutState === "rest_day" ? (
                <>
                  <p className="command-card__context">{t("dashboard.restDayBody")}</p>
                  {timelineWorkout?.next_session && <p className="command-card__context">{nextSessionCopy(timelineWorkout.next_session, english)}</p>}
                </>
              ) : workoutState === "overdue" ? (
                <>
                  <p className="command-card__context">{t("dashboard.overdueBody")}</p>
                  {timelineWorkout?.overdue_session && <p className="command-card__context">{t("dashboard.originallyScheduled", { date: formatTimelineDate(timelineWorkout.overdue_session.scheduled_date, english), session: timelineWorkout.overdue_session.session_number })}</p>}
                </>
              ) : workoutState === "completed_today" ? (
                <>
                  <p className="command-card__context">{t("dashboard.completedTodayBody")}</p>
                  {timelineWorkout?.next_session && <p className="command-card__context">{nextSessionCopy(timelineWorkout.next_session, english)}</p>}
                </>
              ) : workoutState === "scheduled_start" && timelineWorkout?.start_date ? (
                <p className="command-card__context">{t("dashboard.programStartsOn", { date: formatTimelineDate(timelineWorkout.start_date, english) })}</p>
              ) : workoutState === "ready_to_start" ? (
                <p className="command-card__context">{t("dashboard.programReadyBody")}</p>
              ) : workoutState === "legacy_cycle" ? (
                <p className="command-card__context">{t("dashboard.legacyCycleBody")}</p>
              ) : workoutState === "cycle_completed" ? (
                <p className="command-card__context">{t("dashboard.cycleCompletedBody")}</p>
              ) : planDuration !== undefined ? <p className="command-card__context">{t("dashboard.planDuration", { count: planDuration.toLocaleString(locale) })}</p> : null}
              <PrimaryAction
                accessLoading={entitlementsLoading}
                state={planState}
                hasPlan={plan !== null}
                timelineState={workoutState}
                generating={generating}
                onStart={startWorkout}
              />
            </article>
          )}

          {hasNutrition && (
            <Link
              className="command-card command-card--nutrition"
              to="/nutrition-estimate"
              aria-label={t("dashboard.nutritionAria")}
            >
              <div className="command-card__head"><div><p>{t("dashboard.nutritionEyebrow")}</p><h2>{t("dashboard.nutritionTitle")}</h2></div><span className="command-card__arrow" aria-hidden="true">←</span></div>
              {targetCalories !== null && <>
                <div className="command-card__calories">
                  <div className="command-card__calorie-values">
                    <div className="command-card__calorie-target">
                      <strong>{format(targetCalories)}</strong>
                      <span>{english ? "Calorie target" : "کالری هدف"}</span>
                    </div>
                    {tdeeTarget !== null && (
                      <div className="command-card__calorie-requirement">
                        <strong>{format(tdeeTarget)}</strong>
                        <span>{english ? "Current calorie needs" : "کالری مورد نیاز فعلی"}</span>
                      </div>
                    )}
                  </div>
                  <ProgressRing
                    animateOnMount
                    color={nutritionRingColors[nutritionTone]}
                    value={consumedCalories ?? 0}
                    max={targetCalories}
                    label={english ? "Today's calorie progress" : "پیشرفت کالری امروز"}
                  />
                </div>
                <p>{consumedCalories === null ? (english ? "You haven’t logged any food today." : "هنوز غذایی برای امروز ثبت نکردی.") : `${english ? "Logged" : "ثبت‌شده"}: ${format(consumedCalories)} kcal · ${english ? "Remaining" : "باقی‌مانده"}: ${format(Math.max(0, targetCalories - consumedCalories))} kcal · ${english ? "Above target" : "بالاتر از هدف"}: ${format(Math.max(0, consumedCalories - targetCalories))} kcal`}</p>
              </>}
              {targetCalories !== null || hasMacroTargets ? (
                <dl className="command-card__macros">
                  <NutritionMacro label={english ? "Protein" : "پروتئین"} value={nutritionTarget.protein_g} format={format} />
                  <NutritionMacro label={english ? "Carbs" : "کربوهیدرات"} value={nutritionTarget.carbohydrate_g} format={format} />
                  <NutritionMacro label={english ? "Fat" : "چربی"} value={nutritionTarget.total_fat_g} format={format} />
                </dl>
              ) : <span className="command-card__empty">{t(`dashboard.nutritionState.${nutritionState}`)}</span>}
            </Link>
          )}

        </section>

        <nav className="command-center__quick" aria-label={t("dashboard.quickActions") }>
          <DashboardQuickAction
            image={bodyAnalysisImage}
            title="body analys"
            to="/body-progress"
          />
          {hasNutrition && (
            <DashboardQuickAction
              image={foodAnalysisImage}
              title="food analys"
              to="/nutrition-tracking"
            />
          )}
        </nav>
      </div>
    </main>
  );
}

function DashboardQuickAction({ image, title, to }: { image: string; title: string; to: string }) {
  return (
    <Link className="command-quick-card" to={to} aria-label={title}>
      <img src={image} alt="" />
      <i className="command-quick-card__scan" aria-hidden="true" />
      <span dir="ltr">{title}</span>
    </Link>
  );
}

function formatTimelineDate(value: string, english: boolean): string {
  return english ? formatIsoDate(value, "en-US") : formatPersianDateWithWeekday(value);
}

function nextSessionCopy(session: TimelineWorkoutSession, english: boolean): string {
  const date = formatTimelineDate(session.scheduled_date, english);
  return english
    ? "Next: " + date + " · Session " + session.session_number
    : "جلسه بعد: " + date + " · جلسه " + session.session_number;
}

function NutritionMacro({ label, value, format }: { label: string; value: number | null; format: (value: number) => string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd dir="ltr">
        {value === null ? "—" : <><strong>{format(value)}</strong>{" "}<small>g</small></>}
      </dd>
    </div>
  );
}

function PrimaryAction({
  accessLoading,
  state,
  hasPlan,
  timelineState,
  generating,
  onStart,
}: {
  accessLoading: boolean;
  state: PlanState;
  hasPlan: boolean;
  timelineState: WorkoutTimelineState;
  generating: boolean;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  if (hasPlan) {
    return (
      <Link className="fitician-button command-card__action" to="/workout-plan">
        {t(timelineState === "ready_to_start" ? "dashboard.startProgram" : "dashboard.viewWorkout")}
      </Link>
    );
  }
  if (state === "ready") {
    return <Link className="fitician-button command-card__action" to="/workout-plan">{t("dashboard.start")}</Link>;
  }
  return (
    <button className="fitician-button command-card__action" type="button" onClick={onStart} disabled={accessLoading || state === "loading" || generating}>
      {generating ? t("dashboard.generating") : t("dashboard.start")}
    </button>
  );
}
