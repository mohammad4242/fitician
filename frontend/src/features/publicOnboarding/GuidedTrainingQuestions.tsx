import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import trainingLocationImage from "../../../../onboarding/F-home-gym.webp";
import { trainingLocationArtwork, trainingLocationChoices } from "../../../../onboarding/trainingLocationPresentation";
import { OnboardingBackAction } from "./OnboardingHeader";
import {
  equipmentForHomeTrainingSetup,
  homeTrainingSetups,
  sessionDurations,
} from "@fitician/core/profile";
import {
  userSelectablePriorityMuscles,
  type ProfileFormValue,
  type ProfileFormValues,
  type TrainingCaution,
  type UserSelectablePriorityMuscle,
} from "../profile/types";
import { useAutoAdvance } from "./useAutoAdvance";
import { TrainingDaysChoices } from "./TrainingDaysChoices";
import "./trainingLocation.css";

type Props = {
  values: ProfileFormValues;
  onChange: (
    field: keyof ProfileFormValues,
    value: ProfileFormValue,
  ) => void;
  onBack: () => void;
  onComplete: () => void;
  allowNoTraining?: boolean;
  onNoTraining?: () => void;
};

export function GuidedTrainingQuestions({ values, onChange, onBack, onComplete, allowNoTraining = false, onNoTraining }: Props) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage === "en" ? "en" : "fa";
  const questions = useMemo(() => ["experience", "trainingAge", "days", "location", ...(values.training_location === "home" ? ["home"] : []), "duration", "intensity", "priority", "cautions", "weeks"] as const, [values.training_location]);
  const [index, setIndex] = useState(0);
  const [noTrainingSelected, setNoTrainingSelected] = useState(false);
  const { selectAndAdvance, resetAdvancing } = useAutoAdvance();
  const onCompleteRef = useRef(onComplete);
  const onNoTrainingRef = useRef(onNoTraining);
  useEffect(() => {
    onCompleteRef.current = onComplete;
    onNoTrainingRef.current = onNoTraining;
  });

  const question = questions[Math.min(index, questions.length - 1)];

  useEffect(() => {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [question]);
  const title = ({
    experience: language === "en" ? "How much consistent training experience do you have?" : "چقدر تجربه تمرین داری؟",
    trainingAge: language === "en" ? "How many months have you trained consistently?" : "چند ماهه منظم تمرین می‌کنی؟",
    days: language === "en" ? "How many days can you train?" : "چند روز در هفته تمرین می‌کنی؟",
    location: language === "en" ? "Where will you train?" : "معمولاً کجا تمرین می‌کنی؟",
    home: language === "en" ? "What do you have at home?" : "چه وسایلی برای تمرین در اختیار داری؟",
    duration: language === "en" ? "How long is each workout?" : "برای هر جلسه چقدر زمان داری؟",
    intensity: language === "en" ? "What is your usual training intensity?" : "معمولاً چقدر پرفشار تمرین می‌کنی؟",
    priority: language === "en" ? t("onboarding.questions.priorityMuscle") : "دوست داری روی کدوم عضله بیشتر کار کنی؟",
    cautions: language === "en" ? "Any training considerations?" : "درد، آسیب‌دیدگی یا محدودیت خاصی داری؟",
    weeks: language === "en" ? "How long should this plan run?" : "دوست داری برنامه چند هفته باشه؟",
  })[question];

  function submit(event: FormEvent) {
    event.preventDefault();
    if (question === "experience" && noTrainingSelected) {
      onNoTraining?.();
      return;
    }
    if (question === "cautions" && values.training_cautions === null) {
      onChange("training_cautions", []);
    }
    if (index === questions.length - 1) onComplete();
    else setIndex((current) => current + 1);
  }

  function handleBack() {
    resetAdvancing();
    if (index === 0) onBack();
    else setIndex((current) => current - 1);
  }

  const cautions = values.training_cautions ?? [];
  function toggle(caution: TrainingCaution) {
    onChange("training_cautions", cautions.includes(caution) ? cautions.filter((item) => item !== caution) : [...cautions, caution]);
  }

  const ready = ({
    experience: values.experience_level !== "" || noTrainingSelected,
    trainingAge: true,
    days: Number(values.training_days_per_week) >= 2 && Number(values.training_days_per_week) <= 6,
    location: values.training_location !== "",
    home: values.home_training_setup !== "",
    duration: values.session_duration_minutes !== "",
    intensity: values.training_intensity !== "",
    priority: true,
    cautions: true,
    weeks: values.plan_duration_weeks !== "",
  })[question];
  const activeStage = ["experience", "trainingAge"].includes(question) ? 0 : ["days", "location", "home", "duration", "intensity", "priority"].includes(question) ? 1 : 2;
  const stages = language === "en" ? ["Experience", "Routine", "Safety"] : ["تجربه", "برنامه", "ایمنی"];
  const backLabel = language === "en" ? "Back" : "برگشت";
  const showContinue = question === "trainingAge" || question === "cautions";
  const questionClass = question === "days" ? "guided-question--training-days"
    : question === "location" ? "guided-question--training-location" : "";

  return (
    <section className={["guided-question", questionClass].filter(Boolean).join(" ")} aria-labelledby="guided-training-title">
      <OnboardingBackAction label={backLabel} onBack={handleBack} />
      <ol className="guided-stage-track" aria-label={language === "en" ? "Training sections" : "بخش‌های تمرین"}>{stages.map((stage, stageIndex) => <li className={stageIndex < activeStage ? "is-complete" : stageIndex === activeStage ? "is-active" : ""} key={stage}><span aria-hidden="true">{stageIndex < activeStage ? "✓" : language === "fa" ? (stageIndex + 1).toLocaleString("fa-IR") : stageIndex + 1}</span>{stage}</li>)}</ol>
      <div className="public-onboarding-progress">
        <span>{language === "en" ? `Training ${index + 1} of ${questions.length}` : `تمرین ${(index + 1).toLocaleString("fa-IR")} از ${questions.length.toLocaleString("fa-IR")}`}</span>
        <progress className={question === "days" ? "training-days__native-progress" : undefined} value={index + 1} max={questions.length} />
        {question === "days" && (
          <div className="training-days__progress-track" aria-hidden="true">
            <span
              className="training-days__progress-fill"
              style={{ width: `${Math.max(0, Math.min(100, ((index + 1) / questions.length) * 100))}%` }}
            />
          </div>
        )}
      </div>
      <h1 className="fitician-display" id="guided-training-title">{title}</h1>
      <form className="guided-question__form" onSubmit={submit}>
        {question === "experience" && (
          <div className="guided-choice-grid">
            {([
              ["first_month", language === "en" ? "It is my first month" : "ماه اولمه"],
              ["beginner", language === "en" ? "Beginner (under 6 months)" : "مبتدی (زیر ۶ ماه)"],
              ["intermediate", language === "en" ? "Intermediate (6 months to 2 years)" : "متوسط (۶ ماه تا ۲ سال)"],
              ["advanced", language === "en" ? "Advanced (over 2 years)" : "پیشرفته (بیش از ۲ سال)"],
            ] as const).map(([value, label]) => (
              <button
                className={values.experience_level === value ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => selectAndAdvance(
                  () => {
                    setNoTrainingSelected(false);
                    onChange("experience_level", value);
                  },
                  () => setIndex((current) => current + 1),
                )}
              >
                {label}
              </button>
            ))}
            {allowNoTraining && (
              <button
                className={noTrainingSelected ? "is-selected" : ""}
                type="button"
                onClick={() => selectAndAdvance(
                  () => {
                    setNoTrainingSelected(true);
                    onChange("experience_level", "");
                  },
                  () => onNoTrainingRef.current?.(),
                )}
              >
                {language === "en" ? "I do not train" : "تمرین نمی‌کنم"}
              </button>
            )}

          </div>
        )}
        {question === "trainingAge" && (
          <div className="guided-number-field">
            <label htmlFor="guided-training-age">{language === "en" ? "Training history in months" : "سابقه تمرین به ماه"}</label>
            <input id="guided-training-age" name="training_age_months" type="number" inputMode="numeric" min={0} max={900} step={1} value={values.training_age_months} onChange={(event) => onChange("training_age_months", event.target.value)} />
            <small>{language === "en" ? "Optional — leave blank if unsure." : "اختیاریه. اگه مطمئن نیستی، خالی بذار."}</small>
          </div>
        )}
        {question === "days" && (
          <TrainingDaysChoices
            language={language}
            selected={values.training_days_per_week}
            onSelect={(value) => selectAndAdvance(
              () => onChange("training_days_per_week", value),
              () => setIndex((current) => current + 1),
            )}
          />
        )}
        {question === "location" && (
          <div className="training-location-hero">
            <img
              src={trainingLocationImage}
              alt={language === "en" ? "Fitician beside the gym and home illustrations" : "فیتیشن در کنار تصویر باشگاه و خانه"}
              width={trainingLocationArtwork.width}
              height={trainingLocationArtwork.height}
              decoding="async"
            />
            {trainingLocationChoices.map(({ value, start, ...area }) => (
              <button
                aria-pressed={values.training_location === value}
                className="training-location-choice"
                key={value}
                style={{ insetInlineStart: start, ...area }}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("training_location", value),
                  () => setIndex((current) => current + 1),
                )}
              >
                <span className="training-location-choice__label">
                  {t(`onboarding.options.trainingLocation.${value}`)}
                  {values.training_location === value && <span aria-hidden="true">✓</span>}
                </span>
              </button>
            ))}
          </div>
        )}
        {question === "home" && (
          <div className="guided-choice-grid">
            {homeTrainingSetups.map((value) => (
              <button
                className={values.home_training_setup === value ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => selectAndAdvance(
                  () => {
                    onChange("home_training_setup", value);
                    onChange("available_equipment", equipmentForHomeTrainingSetup(value));
                  },
                  () => setIndex((current) => current + 1),
                )}
              >
                {t(`onboarding.options.homeTrainingSetup.${value}`)}
              </button>
            ))}
          </div>
        )}
        {question === "duration" && (
          <div className="guided-choice-grid">
            {sessionDurations.map((value) => (
              <button
                className={values.session_duration_minutes === String(value) ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("session_duration_minutes", String(value)),
                  () => setIndex((current) => current + 1),
                )}
              >
                {t(`onboarding.options.sessionDuration.${value}`)}
              </button>
            ))}
          </div>
        )}
        {question === "intensity" && (
          <div className="guided-choice-grid">
            {([
              ["light", language === "en" ? "Light" : "سبک"],
              ["moderate", language === "en" ? "Moderate" : "متوسط"],
              ["vigorous", language === "en" ? "Vigorous" : "شدید"],
            ] as const).map(([value, label]) => (
              <button
                className={values.training_intensity === value ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("training_intensity", value),
                  () => setIndex((current) => current + 1),
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {question === "priority" && (
          <div className="guided-choice-grid">
            <button
              className={values.priority_muscle === "" ? "is-selected" : ""}
              type="button"
              onClick={() => selectAndAdvance(
                () => onChange("priority_muscle", ""),
                () => setIndex((current) => current + 1),
              )}
            >
              {language === "en" ? t("onboarding.options.muscle.none") : "عضله خاصی مدنظرم نیست"}
            </button>
            {userSelectablePriorityMuscles.map((muscle: UserSelectablePriorityMuscle) => (
              <button
                className={values.priority_muscle === muscle ? "is-selected" : ""}
                key={muscle}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("priority_muscle", muscle),
                  () => setIndex((current) => current + 1),
                )}
              >
                {t(`onboarding.options.muscle.${muscle}`)}
              </button>
            ))}
          </div>
        )}
        {question === "cautions" && (
          <div className="guided-choice-grid">
            {(["lower_back", "knee", "shoulder", "neck", "wrist", "other"] as TrainingCaution[]).map((value) => (
              <button
                className={cautions.includes(value) ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => toggle(value)}
              >
                {t(`onboarding.options.trainingCaution.${value}`)}
              </button>
            ))}
          </div>
        )}
        {question === "weeks" && (
          <div className="guided-choice-grid">
            {[4, 6, 8].map((value) => (
              <button
                className={values.plan_duration_weeks === String(value) ? "is-selected" : ""}
                key={value}
                type="button"
                onClick={() => selectAndAdvance(
                  () => onChange("plan_duration_weeks", String(value)),
                  () => onCompleteRef.current(),
                )}

              >
                {t(`onboarding.options.planDuration.${value}`)}
              </button>
            ))}
          </div>
        )}
        {question === "cautions" && <button className="text-button" type="submit">{language === "en" ? "Skip this question" : "فعلاً ردش کن"}</button>}
        {showContinue && (
          <div className="profile-actions">
            <button className="primary-button" type="submit" disabled={!ready}>{language === "en" ? "Continue" : "ادامه"}</button>
          </div>
        )}
      </form>
    </section>
  );
}
