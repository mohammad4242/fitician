import type {
  MedicalConditionCode,
  NutritionCatalogueConstraint,
  NutritionCatalogueConstraintInput,
  NutritionCatalogueTargetInput,
  NutritionProfile,
  NutritionProfileInput,
  SafetyOutcome,
  SafetyProfileInput,
  SafetyProfileResponse,
} from "./nutrition.js";

export type SafetyFlagKey =
  | "dangerous_food_reaction_history"
  | "pregnant"
  | "breastfeeding"
  | "eating_disorder_diagnosed"
  | "eating_disorder_active_symptoms"
  | "complex_medication_food_interaction"
  | "emergency_or_danger_symptoms";

export type SafetyFlagsState = Record<SafetyFlagKey, boolean>;

export type SafetyMedicationMeta = {
  readonly dosage: string | null;
  readonly notes: string | null;
};

export type SafetyProfileEditorState = {
  readonly conditions: MedicalConditionCode[];
  readonly conditionDetails: Partial<Record<MedicalConditionCode, string | null>>;
  readonly medicationsText: string;
  readonly medicationMetadata: Record<string, SafetyMedicationMeta>;
  readonly flags: SafetyFlagsState;
  readonly physician_dietary_restrictions: string;
  readonly other_relevant_condition: string;
};

export const NUTRITION_MEDICAL_CONDITION_OPTIONS: ReadonlyArray<
  readonly [MedicalConditionCode, string, string]
> = [
  ["controlled_hypertension", "فشار خون کنترل‌شده", "Controlled high blood pressure"],
  ["lipid_disorder", "اختلال چربی خون", "Lipid disorder"],
  ["type_2_diabetes_non_insulin", "دیابت نوع ۲ بدون انسولین", "Type 2 diabetes without insulin"],
  ["stable_gastrointestinal", "مشکل پایدار گوارشی", "Stable gastrointestinal condition"],
  ["kidney_disease", "بیماری کلیه", "Kidney disease"],
  ["dialysis", "دیالیز", "Dialysis"],
  ["liver_disease", "بیماری کبد", "Liver disease"],
  ["insulin_treated_diabetes", "دیابت با درمان انسولین", "Insulin-treated diabetes"],
  ["other", "بیماری یا شرایط دیگر", "Other condition"],
];

export const NUTRITION_SAFETY_FLAG_OPTIONS: ReadonlyArray<
  readonly [SafetyFlagKey, string, string]
> = [
  [
    "dangerous_food_reaction_history",
    "سابقهٔ واکنش شدید یا خطرناک به غذا",
    "History of severe or dangerous food reaction",
  ],
  ["pregnant", "بارداری", "Pregnant"],
  ["breastfeeding", "شیردهی", "Breastfeeding"],
  ["eating_disorder_diagnosed", "تشخیص اختلال خوردن", "Diagnosed eating disorder"],
  ["eating_disorder_active_symptoms", "علائم فعال اختلال خوردن", "Active eating-disorder symptoms"],
  [
    "complex_medication_food_interaction",
    "تداخل پیچیده دارو و غذا",
    "Complex medication-food interaction",
  ],
  [
    "emergency_or_danger_symptoms",
    "علائم خطر یا وضعیت اورژانسی",
    "Emergency or danger symptoms",
  ],
];

export type SafetyOutcomeCopy = {
  readonly badgeFa: string;
  readonly badgeEn: string;
  readonly planStatusFa: string;
  readonly planStatusEn: string;
  readonly tone: "success" | "warning" | "danger";
};

export const NUTRITION_SAFETY_OUTCOME_COPY: Record<SafetyOutcome, SafetyOutcomeCopy> = {
  standard_automatic: {
    badgeFa: "ساخت خودکار برنامه مجاز است",
    badgeEn: "Automatic plan generation allowed",
    planStatusFa: "با ارزیابی فعلی، ساخت خودکار برنامهٔ غذایی مجاز است.",
    planStatusEn: "Automatic nutrition plan generation is allowed under the current assessment.",
    tone: "success",
  },
  automatic_draft_requires_physician_review: {
    badgeFa: "پیش‌نویس خودکار با بررسی پزشک",
    badgeEn: "Automatic draft requires physician review",
    planStatusFa:
      "پیش‌نویس برنامه ساخته می‌شود، اما پیش از اجرا به تأیید پزشک فیتیشن نیاز دارد.",
    planStatusEn: "An automatic draft can be prepared, but a Fitician physician must review it first.",
    tone: "warning",
  },
  physician_manual_plan_required: {
    badgeFa: "نیاز به تنظیم دستی پزشک",
    badgeEn: "Physician manual plan required",
    planStatusFa:
      "پاسخ‌ها ذخیره شده‌اند، اما ساخت خودکار برنامه مجاز نیست و برنامه باید توسط پزشک تنظیم شود.",
    planStatusEn:
      "Answers are saved, but automatic plan generation is not allowed; a physician must build the plan.",
    tone: "warning",
  },
  unsupported_or_hard_blocked: {
    badgeFa: "ساخت خودکار برنامه متوقف است",
    badgeEn: "Automatic plan generation blocked",
    planStatusFa:
      "پاسخ‌ها ذخیره شده‌اند، اما با شرایط فعلی ساخت خودکار برنامهٔ غذایی ایمن نیست.",
    planStatusEn:
      "Answers are saved, but automatic nutrition plan generation is blocked for safety.",
    tone: "danger",
  },
};

export function emptySafetyFlagsState(): SafetyFlagsState {
  return {
    dangerous_food_reaction_history: false,
    pregnant: false,
    breastfeeding: false,
    eating_disorder_diagnosed: false,
    eating_disorder_active_symptoms: false,
    complex_medication_food_interaction: false,
    emergency_or_danger_symptoms: false,
  };
}

export function emptySafetyEditorState(): SafetyProfileEditorState {
  return {
    conditions: [],
    conditionDetails: {},
    medicationsText: "",
    medicationMetadata: {},
    flags: emptySafetyFlagsState(),
    physician_dietary_restrictions: "",
    other_relevant_condition: "",
  };
}

export function normalizeMedicationKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

export function splitSafetyMedicationNames(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[،,\n]/u)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = normalizeMedicationKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function safetyEditorStateFromProfile(
  profile: SafetyProfileResponse,
): SafetyProfileEditorState {
  const conditionDetails: Partial<Record<MedicalConditionCode, string | null>> = {};
  for (const condition of profile.conditions) {
    conditionDetails[condition.code] = condition.details;
  }
  const medicationMetadata: Record<string, SafetyMedicationMeta> = {};
  for (const medication of profile.medications) {
    medicationMetadata[normalizeMedicationKey(medication.name)] = {
      dosage: medication.dosage,
      notes: medication.notes,
    };
  }
  return {
    conditions: profile.conditions.map((item) => item.code),
    conditionDetails,
    medicationsText: profile.medications.map((item) => item.name).join("، "),
    medicationMetadata,
    flags: {
      dangerous_food_reaction_history: profile.dangerous_food_reaction_history,
      pregnant: profile.pregnant,
      breastfeeding: profile.breastfeeding,
      eating_disorder_diagnosed: profile.eating_disorder_diagnosed,
      eating_disorder_active_symptoms: profile.eating_disorder_active_symptoms,
      complex_medication_food_interaction: profile.complex_medication_food_interaction,
      emergency_or_danger_symptoms: profile.emergency_or_danger_symptoms,
    },
    physician_dietary_restrictions: profile.physician_dietary_restrictions ?? "",
    other_relevant_condition: profile.other_relevant_condition ?? "",
  };
}

export function safetyInputFromEditorState(
  state: SafetyProfileEditorState,
  expectedRevision: number | null,
): SafetyProfileInput {
  const medNames = splitSafetyMedicationNames(state.medicationsText);
  return {
    conditions: state.conditions.map((code) => ({
      code,
      details: state.conditionDetails[code] ?? null,
    })),
    medications: medNames.map((name) => {
      const meta = state.medicationMetadata[normalizeMedicationKey(name)];
      return {
        name,
        dosage: meta?.dosage ?? null,
        notes: meta?.notes ?? null,
      };
    }),
    ...state.flags,
    physician_dietary_restrictions: state.physician_dietary_restrictions.trim() || null,
    other_relevant_condition: state.other_relevant_condition.trim() || null,
    ...(expectedRevision !== null ? { expected_revision: expectedRevision } : {}),
  };
}

export function catalogueTargetInputFromTarget(
  item: Pick<NutritionCatalogueTargetInput, "target_type" | "target_id">,
): NutritionCatalogueTargetInput {
  return {
    target_type: item.target_type,
    target_id: item.target_id,
  };
}

export function catalogueConstraintInputFromConstraint(
  item: Pick<NutritionCatalogueConstraintInput, "target_type" | "target_id" | "details">,
): NutritionCatalogueConstraintInput {
  return {
    target_type: item.target_type,
    target_id: item.target_id,
    details: item.details ?? null,
  };
}

/**
 * Builds a complete NutritionProfileInput from the authoritative loaded profile,
 * updating only allergy_catalogue_items and intolerance_catalogue_items so budget,
 * meal counts, other preferences, and legacy fields remain untouched.
 */
export function buildAllergyIntoleranceUpdateInput(
  baseline: NutritionProfile,
  allergies: readonly NutritionCatalogueConstraint[],
  intolerances: readonly NutritionCatalogueConstraint[],
): NutritionProfileInput {
  return {
    daily_activity_level: baseline.daily_activity_level,
    metabolic_basis: baseline.metabolic_basis ?? null,
    individual_monthly_food_budget_irr: baseline.individual_monthly_food_budget_irr,
    budget_style: baseline.budget_style,
    main_meal_count_bucket: baseline.main_meal_count_bucket,
    snack_count_bucket: baseline.snack_count_bucket,
    meals_per_day: baseline.effective_main_meal_slots ?? baseline.meals_per_day,
    snacks_per_day: baseline.effective_snack_slots ?? baseline.snacks_per_day,
    preferred_plan_start_day: baseline.preferred_plan_start_day,
    plan_style: baseline.plan_style,
    cooking_skill: baseline.cooking_skill,
    maximum_cooking_time_minutes: baseline.maximum_cooking_time_minutes,
    cooking_frequency_per_week: baseline.cooking_frequency_per_week,
    meal_preparation_preference: baseline.meal_preparation_preference,
    refrigerator_access: baseline.refrigerator_access,
    freezer_access: baseline.freezer_access,
    cooking_equipment: baseline.cooking_equipment,
    supplied_meals_per_week: baseline.supplied_meals_per_week,
    supplied_meal_source: baseline.supplied_meal_source,
    foods_available_at_home: baseline.foods_available_at_home,
    favourite_foods: [],
    disliked_foods: [],
    never_suggest_foods: baseline.never_suggest_foods,
    refused_foods: baseline.refused_foods,
    allergies: [],
    intolerances: [],
    favourite_catalogue_items: (baseline.favourite_catalogue_items ?? []).map(
      catalogueTargetInputFromTarget,
    ),
    disliked_catalogue_items: (baseline.disliked_catalogue_items ?? []).map(
      catalogueTargetInputFromTarget,
    ),
    allergy_catalogue_items: allergies.map(catalogueConstraintInputFromConstraint),
    intolerance_catalogue_items: intolerances.map(catalogueConstraintInputFromConstraint),
    dietary_pattern: baseline.dietary_pattern,
    religious_cultural_exclusions: baseline.religious_cultural_exclusions,
    preferred_variety: baseline.preferred_variety,
    maximum_meal_repetition_per_week: baseline.maximum_meal_repetition_per_week,
    accepts_leftovers: baseline.accepts_leftovers,
    accepts_batch_cooking: baseline.accepts_batch_cooking,
    work_shift_context: baseline.work_shift_context,
    daily_check_in_enabled: baseline.daily_check_in_enabled,
    preferred_check_in_time: baseline.preferred_check_in_time,
    target_weight_change_kg_per_week: baseline.target_weight_change_kg_per_week ?? null,
    weight_rate_mode: baseline.weight_rate_mode ?? "safe",
  };
}
