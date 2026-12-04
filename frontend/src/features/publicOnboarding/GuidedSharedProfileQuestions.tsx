import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { getProfileBirthDateBounds } from "@fitician/core/profile-validation";

import goalAnimation from "../../../../onboarding/F-goal.gif";
import goalPoster from "../../../../onboarding/F-goal-poster.webp";
import {
  trainingGoalIcons,
  trainingGoalOrder,
  type TrainingGoalOption,
} from "../../../../onboarding/trainingGoalPresentation";
import { AppIcon } from "../../shared/AppIcon";
import { OnboardingBackAction } from "./OnboardingHeader";
import { PersianDatePicker } from "../../shared/PersianDatePicker";
import type { ProfileValidationErrors } from "../profile/profileValidation";
import type { ProfileFormValues } from "../profile/types";
import { useAutoAdvance } from "./useAutoAdvance";
import "./trainingGoal.css";

type Props = {
  values: ProfileFormValues;
  onChange: (field: keyof ProfileFormValues, value: string) => void;
  onBack?: () => void;
  onComplete: (values: ProfileFormValues) => ProfileValidationErrors | void;
};

const sexes = ["female", "male"] as const;

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(reducedMotionQuery);
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

function prefersReducedMotion() {
  return window.matchMedia?.(reducedMotionQuery).matches ?? false;
}

function TrainingGoalArtwork({ language }: { language: "fa" | "en" }) {
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => true);
  return (
    <div className="training-goal-hero">
      <img
        className="training-goal-art"
        src={reducedMotion ? goalPoster : goalAnimation}
        alt={language === "fa" ? "فیتیشن کنار هدف و سه سیلوئت بدن" : "Fitician beside a target and three body silhouettes"}
        width={557}
        height={697}
        decoding="async"
      />
    </div>
  );
}

function TrainingGoalNeonIcon({ goal }: { goal: TrainingGoalOption }) {
  const icon = trainingGoalIcons[goal];
  return (
    <span
      className="training-goal-card__icon"
      aria-hidden="true"
      style={{ filter: `drop-shadow(0 0 4px ${icon.glowColor}66)` }}
    >
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {icon.layers.map((layer, index) => (
          <g key={index}>
            {layer.glow && (
              <path
                d={layer.d}
                stroke={layer.stroke}
                strokeOpacity={0.22}
                strokeWidth={(layer.strokeWidth ?? 1.75) + 2.2}
              />
            )}
            <path
              d={layer.d}
              fill={layer.fill ?? "none"}
              stroke={layer.stroke}
              strokeWidth={layer.strokeWidth ?? 1.75}
            />
          </g>
        ))}
      </svg>
    </span>
  );
}

function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function GuidedSharedProfileQuestions({ values, onChange, onBack, onComplete }: Props) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage === "en" ? "en" : "fa";
  const [question, setQuestion] = useState(0);
  const [birthError, setBirthError] = useState<string | null>(null);
  const [showBodyConfirmation, setShowBodyConfirmation] = useState(false);
  const [bodyValuesConfirmed, setBodyValuesConfirmed] = useState(false);
  const { selectAndAdvance, resetAdvancing } = useAutoAdvance();
  const onCompleteRef = useRef(onComplete);
  const birthDateBounds = getProfileBirthDateBounds(new Date());
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const labels = language === "en"
    ? ["What should we call you?", "When were you born?", "What is your sex?", "What are your height and weight?", "What is your main goal?"]
    : ["چی صدات کنم؟", "کی به دنیا اومدی؟", "جنسیتت چیه؟", "قد و وزنت چقدره؟", "هدفت از تمرین چیه؟"];
  const number = new Intl.NumberFormat("fa-IR");
  const nameLabel = language === "fa" ? labels[0] : t("onboarding.fields.displayName");
  const heightLabel = language === "fa" ? "قد" : t("onboarding.fields.height");
  const weightLabel = language === "fa" ? "وزن" : t("onboarding.fields.weight");
  const invalidBirthDate = language === "fa" ? "تاریخ تولدت درست نیست." : t("onboarding.validation.birthDateInvalid");
  const birthDateOutOfRange = language === "fa" ? "تاریخ تولدت باید با سن ۱۸ تا ۱۰۰ سال جور دربیاد." : t("onboarding.validation.birthDateOutOfRange");
  const next = language === "en" ? "Continue" : "ادامه";
  const back = language === "en" ? "Back" : "برگشت";
  const activeStage = question <= 2 ? 0 : question === 3 ? 1 : 2;
  const stages = language === "en" ? ["Personal", "Body", "Goal"] : ["اطلاعات اولیه", "اطلاعات بدنی", "هدفت"];
  const ready = [
    values.display_name.trim().length >= 2,
    true,
    values.sex !== "",
    Number(values.height_cm) >= 120 && Number(values.height_cm) <= 230
      && Number(values.current_weight_kg) >= 35 && Number(values.current_weight_kg) <= 300,
    values.fitness_goal !== "",
  ][question];
  const needsBodyConfirmation = Number(values.height_cm) < 140 || Number(values.height_cm) > 210
    || Number(values.current_weight_kg) < 40 || Number(values.current_weight_kg) > 180;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (question === 1) {
      const birthError = getBirthDateError(values.birth_date);
      setBirthError(birthError);
      if (birthError !== null) return;
    }
    if (question === 3 && needsBodyConfirmation && !bodyValuesConfirmed) {
      setShowBodyConfirmation(true);
      return;
    }
    if (question === labels.length - 1) {
      const completionErrors = onCompleteRef.current(values);
      if (completionErrors && completionErrors.birth_date !== undefined) {
        setBirthError(getBirthDateError(values.birth_date) ?? invalidBirthDate);
        setQuestion(1);
      }
      return;
    }
    setQuestion((current) => current + 1);
  }

  function getBirthDateError(value: string): string | null {
    const trimmedValue = value.trim();
    if (parseIsoDate(trimmedValue) === null) return invalidBirthDate;
    if (trimmedValue > birthDateBounds.max) return t("onboarding.validation.birthDateUnder18");
    if (trimmedValue < birthDateBounds.min) return birthDateOutOfRange;
    return null;
  }

  function handleBack() {
    resetAdvancing();
    if (question === 0) onBack?.();
    else setQuestion((current) => current - 1);
  }

  function updateBodyValue(field: "height_cm" | "current_weight_kg", value: string) {
    setShowBodyConfirmation(false);
    setBodyValuesConfirmed(false);
    onChange(field, value);
  }

  const showContinue = question === 0 || question === 1 || question === 3;

  return (
    <section className={question === 4 ? "guided-question guided-question--goal" : "guided-question"} aria-labelledby="guided-question-title">
      {(question > 0 || onBack !== undefined) && (
        <OnboardingBackAction label={back} onBack={handleBack} />
      )}
      <ol className="guided-stage-track" aria-label={language === "en" ? "Profile sections" : "بخش‌های پروفایل"}>{stages.map((stage, index) => <li className={index < activeStage ? "is-complete" : index === activeStage ? "is-active" : ""} key={stage}><span aria-hidden="true">{index < activeStage ? "✓" : language === "fa" ? number.format(index + 1) : index + 1}</span>{stage}</li>)}</ol>
      <div className="public-onboarding-progress" aria-label={language === "en" ? "Personal details progress" : "پیشرفت اطلاعات شخصی"}>
        <span>{language === "en" ? `Step ${question + 1} of ${labels.length}` : `مرحله ${number.format(question + 1)} از ${number.format(labels.length)}`}</span>
        <progress value={question + 1} max={labels.length} />
      </div>
      <h1 className="fitician-display" id="guided-question-title">{labels[question]}</h1>
      {question === 4 && <TrainingGoalArtwork language={language} />}
      {language === "fa" && question === 0 && <p>اسمت رو بنویس تا با هم شخصی‌تر جلو بریم.</p>}
      <form className="guided-question__form" onSubmit={submit}>
        {question === 0 && <label>{nameLabel}<input name="display_name" placeholder={language === "fa" ? "اسمت رو اینجا بنویس" : undefined} autoFocus required minLength={2} maxLength={80} value={values.display_name} onChange={(event) => onChange("display_name", event.target.value)} /></label>}
        {question === 1 && (
          <div className="birth-date-picker">
            <PersianDatePicker
              variant="birth-date"
              ariaLabel={t("onboarding.fields.birthDate")}
              label={t("onboarding.fields.birthDate")}
              max={birthDateBounds.max}
              maxError={t("onboarding.validation.birthDateUnder18")}
              min={birthDateBounds.min}
              minError={birthDateOutOfRange}
              onChange={(value) => {
                setBirthError(null);
                onChange("birth_date", value);
              }}
              error={birthError ?? undefined}
              value={values.birth_date}
            />
          </div>
        )}
        {question === 2 && (
          <div className="guided-choice-grid guided-choice-grid--sex">
            {sexes.map((sex) => (
              <button
                className={`guided-choice-card ${values.sex === sex ? "is-selected" : ""}`}
                key={sex}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("sex", sex),
                  () => setQuestion(3),
                )}
              >
                <span className="guided-choice-card__icon" aria-hidden="true">
                  <AppIcon name={sex === "male" ? "male" : "female"} />
                </span>
                <span className="guided-choice-card__label">
                  {t(`onboarding.options.sex.${sex}`)}
                </span>
              </button>
            ))}
          </div>
        )}
        {question === 3 && <div className="guided-body-fields">
          <label>{heightLabel}<input aria-label={heightLabel} name="height_cm" placeholder={language === "fa" ? "قدت چقدره؟" : undefined} type="number" inputMode="numeric" required min={120} max={230} value={values.height_cm} onChange={(event) => updateBodyValue("height_cm", event.target.value)} /><small>{language === "en" ? "120–230 cm" : "۱۲۰ تا ۲۳۰ سانتی‌متر"}</small></label>
          <label>{weightLabel}<input aria-label={weightLabel} name="current_weight_kg" placeholder={language === "fa" ? "الان چند کیلویی؟" : undefined} type="number" inputMode="decimal" required min={35} max={300} step="0.01" value={values.current_weight_kg} onChange={(event) => updateBodyValue("current_weight_kg", event.target.value)} /><small>{language === "en" ? "35–300 kg" : "۳۵ تا ۳۰۰ کیلوگرم"}</small></label>
          {showBodyConfirmation && <label className="guided-body-confirmation"><input type="checkbox" checked={bodyValuesConfirmed} onChange={(event) => setBodyValuesConfirmed(event.target.checked)} />{language === "en" ? "These values are correct." : "قد و وزنم درسته."}</label>}
        </div>}
        {question === 4 && (
          <div className="training-goal-choices">
            {trainingGoalOrder.map((goal) => (
              <button
                className="training-goal-card"
                aria-pressed={values.fitness_goal === goal}
                key={goal}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("fitness_goal", goal),
                  () => {
                    const completionErrors = onCompleteRef.current({ ...values, fitness_goal: goal });
                    if (completionErrors && completionErrors.birth_date !== undefined) {
                      setBirthError(getBirthDateError(values.birth_date) ?? invalidBirthDate);
                      setQuestion(1);
                    }
                  },
                )}
              >
                <TrainingGoalNeonIcon goal={goal} />
                <span className="training-goal-card__label" dir={language === "fa" ? "rtl" : "ltr"}>
                  {t(`onboarding.options.fitnessGoal.${goal}`)}
                </span>
                <span className="training-goal-card__spacer" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {showContinue && (
          <div className="profile-actions">
            <button className="primary-button" type="submit" disabled={!ready}>{next}</button>
          </div>
        )}
      </form>
    </section>
  );
}
