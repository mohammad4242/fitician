import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Pressable, Text, useWindowDimensions, View } from "react-native";

import fa from "@fitician/core/i18n/fa";
import {
  equipmentForHomeTrainingSetup,
  homeTrainingSetups,
  sessionDurations,
  userSelectablePriorityMuscles,
  type HomeTrainingSetup,
  type ProfileFormValues,
  type TrainingCaution,
  type UserSelectablePriorityMuscle,
} from "@fitician/core/profile";

import { trainingLocationArtwork, trainingLocationChoices } from "../../../onboarding/trainingLocationPresentation";
import { Button, TextField } from "../../ui/components";
import { PublicChoiceCard, PublicQuestionFrame } from "./PublicQuestionFrame";
import { TrainingDaysChoices } from "./TrainingDaysChoices";
import { publicOnboardingStyles as styles } from "./publicOnboardingStyles";
import { usePublicAutoAdvance } from "./usePublicAutoAdvance";

const trainingLocationImage = require("../../../onboarding/F-home-gym.webp");
const locationLabels = fa.translation.onboarding.options.trainingLocation;
const artworkAspectRatio = trainingLocationArtwork.width / trainingLocationArtwork.height;

type TrainingField =
  | "experience_level"
  | "training_age_months"
  | "training_days_per_week"
  | "training_location"
  | "home_training_setup"
  | "available_equipment"
  | "session_duration_minutes"
  | "training_intensity"
  | "priority_muscle"
  | "training_cautions"
  | "plan_duration_weeks";

type TrainingQuestion =
  | "experience"
  | "trainingAge"
  | "days"
  | "location"
  | "home"
  | "duration"
  | "intensity"
  | "priority"
  | "cautions"
  | "weeks";

export interface GuidedTrainingQuestionsProps {
  readonly onBack: () => void;
  readonly onChange: (
    field: TrainingField,
    value: string | ProfileFormValues["training_cautions"] | ProfileFormValues["available_equipment"],
  ) => void;
  readonly onComplete: (values: ProfileFormValues) => void;
  readonly onQuestionChange?: (question: TrainingQuestion) => void;
  readonly onRegisterBack?: (handler: () => void) => () => void;
  readonly values: ProfileFormValues;
}

const stages = ["تجربه", "برنامه", "ایمنی"] as const;
const experienceOptions = [
  ["first_month", "ماه اولمه"],
  ["beginner", "مبتدی (زیر ۶ ماه)"],
  ["intermediate", "متوسط (۶ ماه تا ۲ سال)"],
  ["advanced", "پیشرفته (بیش از ۲ سال)"],
] as const;
const intensityOptions = [
  ["light", "سبک"],
  ["moderate", "متوسط"],
  ["vigorous", "شدید"],
] as const;
const cautionOptions: readonly TrainingCaution[] = [
  "lower_back",
  "knee",
  "shoulder",
  "neck",
  "wrist",
  "other",
];
const cautionLabels: Record<TrainingCaution, string> = {
  lower_back: "احتیاط برای کمر",
  knee: "احتیاط برای زانو",
  shoulder: "احتیاط برای شانه",
  neck: "احتیاط برای گردن",
  wrist: "احتیاط برای مچ",
  other: "مورد احتیاط دیگر",
};
const homeSetupLabels: Record<HomeTrainingSetup, string> = {
  bodyweight_only: "وزن بدن",
  dumbbells_available: "دمبل",
  resistance_bands_available: "کش",
  dumbbells_and_resistance_bands_available: "دمبل + کش",
};
const priorityLabels: Record<UserSelectablePriorityMuscle, string> = {
  back: "پشت",
  biceps: "جلو بازو",
  calves: "ساق",
  chest: "سینه",
  glutes: "سرینی",
  hamstrings: "همسترینگ",
  quadriceps: "چهارسر ران",
  shoulders: "سرشانه",
  triceps: "پشت بازو",
};

function faNumber(value: number): string {
  return new Intl.NumberFormat("fa-IR").format(value);
}

export function GuidedTrainingQuestions({
  onBack,
  onChange,
  onComplete,
  onQuestionChange,
  onRegisterBack,
  values,
}: GuidedTrainingQuestionsProps) {
  const { height } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const [trainingAgeError, setTrainingAgeError] = useState<string | null>(null);
  const { resetAdvancing, selectAndAdvance } = usePublicAutoAdvance();
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const questions = useMemo<readonly TrainingQuestion[]>(
    () => [
      "experience",
      "trainingAge",
      "days",
      "location",
      ...(values.training_location === "home" ? ["home" as const] : []),
      "duration",
      "intensity",
      "priority",
      "cautions",
      "weeks",
    ],
    [values.training_location],
  );
  const safeIndex = Math.min(index, questions.length - 1);
  const question = questions[safeIndex];

  useEffect(() => {
    onQuestionChange?.(question);
  }, [onQuestionChange, question]);
  const activeStage = ["experience", "trainingAge"].includes(question)
    ? 0
    : ["days", "location", "home", "duration", "intensity", "priority"].includes(question)
      ? 1
      : 2;
  const cautions = values.training_cautions ?? [];

  function advance() {
    if (safeIndex === questions.length - 1) onCompleteRef.current(values);
    else setIndex((current) => current + 1);
  }

  function submit() {
    if (question === "trainingAge") {
      const raw = values.training_age_months.trim();
      if (raw !== "" && (!/^\d+$/u.test(raw) || Number(raw) > 900)) {
        setTrainingAgeError("سابقه تمرینت رو به ماه بنویس. حداکثر ۹۰۰ ماه.");
        return;
      }
      setTrainingAgeError(null);
    }
    if (question === "cautions" && values.training_cautions === null) {
      onChange("training_cautions", []);
    }
    advance();
  }

  function handleBack() {
    resetAdvancing();
    if (safeIndex === 0) onBack();
    else setIndex((current) => Math.max(0, current - 1));
  }

  function toggleCaution(value: TrainingCaution) {
    onChange(
      "training_cautions",
      cautions.includes(value)
        ? cautions.filter((item) => item !== value)
        : [...cautions, value],
    );
  }

  const continueButton = (
    <Button
      disabled={question === "trainingAge" ? false : question === "cautions" ? false : question === "experience" ? values.experience_level === "" : false}
      label="ادامه"
      onPress={submit}
    />
  );

  return (
    <PublicQuestionFrame
      activeStage={activeStage}
      compact={question === "days" || question === "location"}
      footer={question === "trainingAge" || question === "cautions" ? (
        <>
          {question === "cautions" ? (
            <Pressable accessibilityRole="button" onPress={submit}>
              <Text style={styles.textButton}>فعلاً ردش کن</Text>
            </Pressable>
          ) : null}
          {continueButton}
        </>
      ) : undefined}
      onBack={handleBack}
      onRegisterBack={onRegisterBack}
      progressLabel={`تمرین ${faNumber(safeIndex + 1)} از ${faNumber(questions.length)}`}
      question={safeIndex}
      stageLabel="بخش‌های تمرین"
      stages={stages}
      testID="public-training-questions"
      title={questionTitle(question)}
      totalQuestions={questions.length}
      variant={question === "days" ? "trainingDays" : "default"}
    >
      {question === "experience" ? (
        <View style={styles.choiceGrid}>
          {experienceOptions.map(([value, label]) => (
            <PublicChoiceCard
              label={label}
              key={value}
              onPress={() => selectAndAdvance(
                () => onChange("experience_level", value),
                () => setIndex((current) => current + 1),
              )}
              selected={values.experience_level === value}
              value={value}
            />
          ))}
        </View>
      ) : null}
      {question === "trainingAge" ? (
        <TextField
          error={trainingAgeError ?? undefined}
          hint="اختیاریه. اگه مطمئن نیستی، خالی بذار."
          inputMode="numeric"
          keyboardType="number-pad"
          label="سابقه تمرین به ماه"
          maxLength={3}
          onChangeText={(value) => {
            setTrainingAgeError(null);
            onChange("training_age_months", value);
          }}
          textDirection="ltr"
          value={values.training_age_months}
        />
      ) : null}
      {question === "days" ? (
        <TrainingDaysChoices
          selected={values.training_days_per_week}
          onSelect={(value) => selectAndAdvance(
            () => onChange("training_days_per_week", value),
            () => setIndex((current) => current + 1),
          )}
        />
      ) : null}
      {question === "location" ? (
        <View style={[
          styles.trainingLocationHero,
          { maxWidth: Math.max(216, (height - 318) * artworkAspectRatio) },
        ]}>
          <View style={[styles.trainingLocationPanel, { aspectRatio: artworkAspectRatio }]}>
            <Image
              accessible
              accessibilityLabel="فیتیشن در کنار تصویر باشگاه و خانه"
              accessibilityRole="image"
              fadeDuration={0}
              resizeMode="contain"
              source={trainingLocationImage}
              style={styles.trainingLocationArtwork}
            />
            {trainingLocationChoices.map(({ value, ...area }) => {
              const selected = values.training_location === value;
              return (
                <Pressable
                  accessibilityLabel={locationLabels[value]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  key={value}
                  onPress={() => selectAndAdvance(
                    () => onChange("training_location", value),
                    () => setIndex((current) => current + 1),
                  )}
                  style={({ pressed }) => [
                    styles.trainingLocationChoice,
                    area,
                    (pressed || selected) && styles.trainingLocationChoiceActive,
                  ]}
                >
                  <Text style={[styles.trainingLocationLabel, selected && styles.trainingLocationLabelSelected]}>
                    {selected ? `${locationLabels[value]} ✓` : locationLabels[value]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {question === "home" ? (
        <View style={styles.choiceGrid}>
          {homeTrainingSetups.map((setup) => (
            <PublicChoiceCard
              label={homeSetupLabels[setup]}
              key={setup}
              onPress={() => selectAndAdvance(
                () => {
                  onChange("home_training_setup", setup);
                  onChange("available_equipment", equipmentForHomeTrainingSetup(setup));
                },
                () => setIndex((current) => current + 1),
              )}
              selected={values.home_training_setup === setup}
              value={setup}
            />
          ))}
        </View>
      ) : null}
      {question === "duration" ? (
        <View style={styles.choiceGrid}>
          {sessionDurations.map((duration) => {
            const value = String(duration);
            const label = duration === 120 ? "بیش از ۹۰ دقیقه" : `${faNumber(duration)} دقیقه`;
            return (
              <PublicChoiceCard
                label={label}
                key={value}
                onPress={() => selectAndAdvance(
                  () => onChange("session_duration_minutes", value),
                  () => setIndex((current) => current + 1),
                )}
                selected={values.session_duration_minutes === value}
                value={value}
              />
            );
          })}
        </View>
      ) : null}
      {question === "intensity" ? (
        <View style={styles.choiceGrid}>
          {intensityOptions.map(([value, label]) => (
            <PublicChoiceCard
              label={label}
              key={value}
              onPress={() => selectAndAdvance(
                () => onChange("training_intensity", value),
                () => setIndex((current) => current + 1),
              )}
              selected={values.training_intensity === value}
              value={value}
            />
          ))}
        </View>
      ) : null}
      {question === "priority" ? (
        <View style={styles.choiceGrid}>
          <PublicChoiceCard
            label="عضله خاصی مدنظرم نیست"
            onPress={() => selectAndAdvance(
              () => onChange("priority_muscle", ""),
              () => setIndex((current) => current + 1),
            )}
            selected={values.priority_muscle === ""}
            value="none"
          />
          {userSelectablePriorityMuscles.map((value) => (
            <PublicChoiceCard
              label={priorityLabels[value]}
              key={value}
              onPress={() => selectAndAdvance(
                () => onChange("priority_muscle", value),
                () => setIndex((current) => current + 1),
              )}
              selected={values.priority_muscle === value}
              value={value}
            />
          ))}
        </View>
      ) : null}
      {question === "cautions" ? (
        <View style={styles.choiceGrid}>
          {cautionOptions.map((value) => (
            <PublicChoiceCard
              label={cautionLabels[value]}
              key={value}
              onPress={() => toggleCaution(value)}
              selectionRole="checkbox"
              selected={cautions.includes(value)}
              value={value}
            />
          ))}
        </View>
      ) : null}
      {question === "weeks" ? (
        <View style={styles.choiceGrid}>
          {[4, 6, 8].map((value) => (
            <PublicChoiceCard
              label={`${faNumber(value)} هفته`}
              key={value}
              onPress={() => selectAndAdvance(
                () => onChange("plan_duration_weeks", String(value)),
                () => onCompleteRef.current({ ...values, plan_duration_weeks: String(value) }),
              )}
              selected={values.plan_duration_weeks === String(value)}
              value={String(value)}
            />
          ))}
        </View>
      ) : null}
    </PublicQuestionFrame>
  );
}

function questionTitle(question: TrainingQuestion): string {
  return {
    cautions: "درد، آسیب‌دیدگی یا محدودیت خاصی داری؟",
    days: "چند روز در هفته تمرین می‌کنی؟",
    duration: "برای هر جلسه چقدر زمان داری؟",
    experience: "چقدر تجربه تمرین داری؟",
    home: "چه وسایلی برای تمرین در اختیار داری؟",
    intensity: "معمولاً چقدر پرفشار تمرین می‌کنی؟",
    location: "معمولاً کجا تمرین می‌کنی؟",
    priority: "دوست داری روی کدوم عضله بیشتر کار کنی؟",
    trainingAge: "چند ماهه منظم تمرین می‌کنی؟",
    weeks: "دوست داری برنامه چند هفته باشه؟",
  }[question];
}
