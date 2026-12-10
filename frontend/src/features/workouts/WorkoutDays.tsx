import { workoutWeek } from "@fitician/core/workouts";
import { usePlanPicker, usePlanReturn } from "../billing/PlanPicker";
import { bilingualCopy } from "../../shared/useBilingualCopy";
import { cardioGuidance, workoutExecutionGuidance } from "@fitician/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { AppIcon } from "../../shared/AppIcon";
import { ExerciseMedia } from "../exercises/ExerciseMedia";
import type { WorkoutTimelineState } from "../programTimeline/types";
import { recordExerciseReplacement } from "./api";
import { formatPrescriptionTarget } from "./prescriptionFormatter";
import type {
  WorkoutExerciseReplacementReason,
  WorkoutExerciseReplacementScope,
  WorkoutPlan,
  WorkoutPlanExercise,
} from "./types";

type WorkoutDaysPresentation = {
  focusedWorkoutDayId?: string | null;
  nextWorkoutDayId?: string | null;
  state?: WorkoutTimelineState;
};

export function WorkoutDays({ plan, isEnglish, titleId, interactive, presentation, firstDay }: { plan: WorkoutPlan; isEnglish: boolean; titleId: string; interactive: boolean; presentation?: WorkoutDaysPresentation; firstDay?: boolean }) {
  const { t } = useTranslation();
  const l = bilingualCopy(isEnglish);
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
  const l = bilingualCopy(isEnglish);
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

export function WorkoutExecutionGuide({ plan, isEnglish }: { plan: WorkoutPlan; isEnglish: boolean }) {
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
