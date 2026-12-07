import type { TimelineNutrition } from "./program-timeline.js";

export type MedicalConditionCode =
  | "controlled_hypertension"
  | "lipid_disorder"
  | "type_2_diabetes_non_insulin"
  | "stable_gastrointestinal"
  | "kidney_disease"
  | "dialysis"
  | "liver_disease"
  | "insulin_treated_diabetes"
  | "other";

export type SafetyOutcome =
  | "standard_automatic"
  | "automatic_draft_requires_physician_review"
  | "physician_manual_plan_required"
  | "unsupported_or_hard_blocked";

export type SafetyProfileInput = {
  conditions: Array<{ code: MedicalConditionCode; details: string | null }>;
  medications: Array<{ name: string; dosage: string | null; notes: string | null }>;
  dangerous_food_reaction_history: boolean;
  pregnant: boolean;
  breastfeeding: boolean;
  eating_disorder_diagnosed: boolean;
  eating_disorder_active_symptoms: boolean;
  emergency_or_danger_symptoms: boolean;
  complex_medication_food_interaction: boolean;
  physician_dietary_restrictions: string | null;
  other_relevant_condition: string | null;
  expected_revision?: number | null;
};

export type SafetyDecision = {
  id: string;
  outcome: SafetyOutcome;
  policy_version: string;
  reason_codes: string[];
  requires_physician_review: boolean;
  can_continue_onboarding: boolean;
  message: string;
  created_at: string;
};

export type SafetyProfileResponse = Omit<SafetyProfileInput, "expected_revision"> & {
  revision: number;
  updated_at: string;
  decision: SafetyDecision;
};

export type SafetyEvaluation = Omit<SafetyDecision, "id" | "created_at">;

export type NutritionCatalogueTargetType = "food" | "meal";

export type NutritionCatalogueTarget = {
  target_type: NutritionCatalogueTargetType;
  target_id: string;
  name_fa: string;
  name_en: string;
  category: string | null;
  image_url: string | null;
};

export type NutritionCatalogueTargetInput = Pick<
  NutritionCatalogueTarget,
  "target_type" | "target_id"
>;

export type NutritionCatalogueConstraint = NutritionCatalogueTarget & {
  details: string | null;
};

export type NutritionCatalogueConstraintInput = NutritionCatalogueTargetInput & {
  details: string | null;
};

/** Deprecated compatibility shape for legacy physician or cultural text. */
export type FoodConstraint = { name: string; details: string | null };

export type TrainingIntensity = "light" | "moderate" | "vigorous";
export type StructuredExerciseType = "resistance" | "endurance" | "mixed" | "other";
export type StructuredExerciseInput =
  | { trains: false }
  | {
      trains: true;
      exercise_type: StructuredExerciseType;
      days_per_week: number;
      minutes_per_session: number;
      intensity: TrainingIntensity;
    };

export type StructuredExercise = {
  trains: boolean;
  exercise_type: StructuredExerciseType | null;
  days_per_week: number | null;
  minutes_per_session: number | null;
  intensity: TrainingIntensity | null;
  source: "user_reported" | "training_profile" | "active_fitician_plan";
};

export type EstimateConfidence = "high" | "medium" | "low";
export type NutritionTarget = {
  unit: string;
  minimum: number | null;
  preferred: number | null;
  preferred_maximum: number | null;
  maximum: number | null;
  confidence: EstimateConfidence;
  source_ids: string[];
  explanation_codes: string[];
};

export type NutritionMicronutrientTarget = {
  reference_kind: string;
  target_value: number;
  unit: string;
  unit_form: string;
  upper_limit_value: number | null;
  upper_limit_kind: string | null;
  upper_limit_scope: string;
  aggregation_window: string;
  policy_version: string;
  source_reference: string;
  applicable_population: string;
  confidence: EstimateConfidence;
  explanation_codes: string[];
};

export type NutritionEstimate = {
  id: string;
  revision: number;
  status: "active" | "review_required";
  policy_version: string;
  formula_version: string;
  confidence: EstimateConfidence;
  confidence_reasons: string[];
  is_stale: boolean;
  targets: Record<string, NutritionTarget>;
  micronutrients?: Record<string, NutritionMicronutrientTarget>;
  input_snapshot?: Record<string, unknown>;
  created_at: string;
};

export type WeeklyPlanNutrient = {
  nutrient_code: string;
  unit: string;
  reference_kind: string | null;
  preferred: number | null;
  minimum_or_maximum: number | null;
  planned: number;
  difference_from_preferred: number | null;
  difference_from_limit: number | null;
  status: string;
  reason_codes: string[];
  data_confidence: string;
  explanation_codes: string[];
};

export type WeeklyPlanFood = {
  food_id: string | null;
  item_kind?: "food" | "prepared_recipe";
  slug: string;
  name_fa: string;
  name_en: string;
  grams: number;
  measurement_basis?: "raw" | "dry" | "cooked" | "as_purchased" | null;
  cost_irr: number;
  nutrients: Record<string, number>;
  prepared_recipe?: {
    status: "estimated" | "verified";
    nutrients_per_100g: Record<string, number>;
    cost_irr_per_100g: number;
  } | null;
};

export function foodMeasurementBasisLabel(basis: string | null | undefined, language: "fa" | "en" = "fa"): string {
  const labels: Record<string, [string, string]> = {
    raw: ["وزن خام", "Raw weight"], dry: ["وزن خشک", "Dry weight"],
    cooked: ["وزن پخته", "Cooked weight"], as_purchased: ["وزن هنگام خرید", "As purchased weight"],
  };
  const label = basis ? labels[basis] : undefined;
  return label?.[language === "en" ? 1 : 0] ?? (language === "en" ? "Weight basis unknown" : "مبنای وزن نامشخص");
}

export type MealFeedbackType =
  | "liked"
  | "disliked"
  | "do_not_suggest_again"
  | "prefer_more_often"
  | "too_large"
  | "too_small";

export type NutritionPlanLifecycleStatus =
  | "draft"
  | "generated"
  | "pending_physician_review"
  | "physician_review_in_progress"
  | "awaiting_lab_information"
  | "changes_requested"
  | "physician_approved"
  | "ready_to_start"
  | "active"
  | "archived"
  | "rejected";

export type WeeklyPlan = {
  id: string;
  is_preview?: boolean;
  locked_day_indexes?: number[];
  revision: number;
  lifecycle_status: NutritionPlanLifecycleStatus;
  is_user_visible: boolean;
  plan_role?: "budget" | "ideal" | string | null;
  physician_approved: boolean;
  physician_review_required: boolean;
  physician_review_status: string | null;
  review_status: string;
  physician_approved_at: string | null;
  physician_display_name: string | null;
  physician_user_visible_notes: string | null;
  physician_change_summary: Array<Record<string, unknown>>;
  supersedes_plan_id: string | null;
  start_date: string;
  planner_policy_version: string;
  planner_version: string;
  scientific_policy_version: string;
  formula_version: string;
  weekly_cost_irr: number;
  weekly_budget_irr: number;
  budget_status: string;
  warning_codes: string[];
  explanation_codes: string[];
  preference_refresh_required?: boolean;
  input_snapshot: Record<string, unknown>;
  price_snapshot: Record<string, unknown>;
  food_data_manifest: Record<string, unknown>;
  repair_actions: Array<Record<string, unknown>>;
  nutrients: Record<string, WeeklyPlanNutrient>;
  days: Array<{
    day_index: number;
    is_locked?: boolean;
    plan_date: string;
    nutrient_totals: Record<string, number>;
    cost_irr: number;
    meals: Array<{
      id: string;
      catalogue_meal_id?: string | null;
      catalogue_meal_category?: string | null;
      name_fa: string | null;
      name_en: string | null;
      meal_code: string | null;
      image_url: string | null;
      slot_role: "main_meal" | "snack" | "free_meal" | "post_workout";
      slot_index: number;
      target_distribution: Record<string, number>;
      nutrient_totals: Record<string, number>;
      cost_irr: number;
      is_locked: boolean;
      foods: WeeklyPlanFood[];
    }>;
  }>;
  created_at: string;
  started_at: string | null;
};

const previewLockedDays = [1, 2, 3, 4, 5, 6];

type PlanCalendar = {
  is_preview?: boolean;
  locked_day_indexes?: number[];
  days: { day_index: number; is_locked?: boolean; plan_date: string }[];
};

export function nutritionPlanDayTabs(plan: PlanCalendar) {
  const locked = new Set(plan.is_preview ? plan.locked_day_indexes ?? previewLockedDays : []);
  const days = new Map(plan.days.map((day) => [day.day_index, day]));
  return [...new Set([...days.keys(), ...locked])].sort((a, b) => a - b).map((index) => {
    const day = days.get(index);
    const isLocked = locked.has(index) || day?.is_locked === true;
    return { index, isLocked, date: isLocked ? null : day?.plan_date ?? null };
  });
}

/** Limit previously fetched plans while a subscription is expired or unverified. */
export function memberNutritionPlan<T extends PlanCalendar>(plan: T, hasFullAccess: boolean): T {
  if (hasFullAccess && !plan.is_preview) return plan;
  return {
    ...plan,
    is_preview: true,
    locked_day_indexes: previewLockedDays,
    days: plan.days.filter((day) => day.day_index === 0 && !day.is_locked),
    weekly_cost_irr: 0,
    budget_status: "unavailable",
    input_snapshot: {},
    price_snapshot: {},
    food_data_manifest: {},
    repair_actions: [],
    nutrients: {},
    physician_user_visible_notes: null,
    physician_change_summary: [],
  };
}

type NutritionTotals = Readonly<Record<string, number | null | undefined>>;
type DailyGoalPlan = Pick<WeeklyPlan, "is_preview" | "locked_day_indexes"> & {
  lifecycle_status: string;
  days: readonly (Pick<WeeklyPlan["days"][number], "day_index" | "plan_date" | "is_locked"> & {
    nutrient_totals: NutritionTotals;
  })[];
};

export function dailyNutritionGoals({ date, estimate, latestPlan, timeline, hasFullAccess }: {
  date: string;
  estimate?: Pick<NutritionEstimate, "targets"> & Partial<Pick<NutritionEstimate, "is_stale" | "status">> | null;
  latestPlan?: DailyGoalPlan | null;
  timeline?: TimelineNutrition | null;
  hasFullAccess: boolean;
}) {
  // The timeline resolves the plan that is active on this date, including during handoffs.
  const effective = timeline?.effective_today;
  const effectiveTotals = effective && (hasFullAccess || effective.absolute_day_number === 1)
    ? effective.nutrient_totals : undefined;
  const timelineTotals = timeline?.state === "active"
    && (effective == null || effective.plan_id === timeline.plan_id)
    && (hasFullAccess || timeline.absolute_day_number === 1)
    ? timeline.nutrient_totals : undefined;
  const planTotals = timeline == null && latestPlan?.lifecycle_status === "active"
    ? latestPlan.days.find((day) => day.plan_date === date
      && !day.is_locked
      && !latestPlan.locked_day_indexes?.includes(day.day_index)
      && ((hasFullAccess && !latestPlan.is_preview) || day.day_index === 0))?.nutrient_totals
    : undefined;
  const estimateTargets = estimate?.is_stale === true ? undefined : estimate?.targets;
  const goals = estimate?.status === "review_required" ? undefined : estimateTargets;

  function planned(code: string) {
    return positiveNutritionValue(effectiveTotals?.[code])
      ?? positiveNutritionValue(timelineTotals?.[code])
      ?? positiveNutritionValue(planTotals?.[code]);
  }

  return {
    energy_kcal: planned("energy_kcal") ?? preferredDailyTarget(goals?.goal_calories),
    protein_g: planned("protein_g") ?? preferredDailyTarget(goals?.protein),
    carbohydrate_g: planned("carbohydrate_g") ?? preferredDailyTarget(goals?.carbohydrate),
    total_fat_g: planned("total_fat_g") ?? preferredDailyTarget(goals?.total_fat),
    estimatedDailyExpenditureCalories: preferredDailyTarget(estimateTargets?.tdee),
  };
}

function preferredDailyTarget(target: NutritionTarget | null | undefined): number | null {
  return positiveNutritionValue(target?.preferred) ?? positiveNutritionValue(target?.minimum);
}

function positiveNutritionValue(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function recordedNutritionCalories(totals: NutritionTotals | null | undefined): number | null {
  const value = totals?.energy_kcal;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function dailyCalorieProgress(actual: number | null, target: number | null) {
  const consumed = actual === null || !Number.isFinite(actual) ? null : Math.max(0, actual);
  const goal = target !== null && Number.isFinite(target) && target > 0 ? target : null;
  const difference = consumed !== null && goal !== null ? goal - consumed : null;
  return {
    consumed,
    progress: consumed === null || goal === null ? 0 : Math.min(1, consumed / goal),
    remaining: difference === null ? null : Math.max(0, difference),
    excess: difference === null ? 0 : Math.max(0, -difference),
  };
}

export const nutritionPlanPreviewCopy = {
  fa: "برنامه‌ات آماده‌ست! روز اول رو رایگان برات باز گذاشتیم. با فعال‌کردن اشتراک، ۶ روز بعدی، لیست خرید و نسخه کامل PDF برات باز می‌شن.",
  en: "Your plan is ready! Day one is free. Unlock the next six days, shopping list, and complete PDF with a subscription.",
} as const;

export type WeeklyPlanHistoryItem = Pick<
  WeeklyPlan,
  | "id"
  | "revision"
  | "lifecycle_status"
  | "review_status"
  | "weekly_cost_irr"
  | "weekly_budget_irr"
  | "budget_status"
  | "created_at"
>;

export type ShoppingList = {
  plan_id: string;
  plan_revision: number;
  approval_status: string;
  warning_codes: string[];
  total_cost_irr: number;
  items: Array<{
    food_id: string;
    slug: string;
    name_fa: string;
    name_en: string;
    required_quantity: number;
    canonical_unit: string;
    cost_irr: number;
  }>;
};

export type PlanComparisonMetric = {
  budget_value: number | null;
  ideal_value: number | null;
  difference: number | null;
  unit: string;
  target_value?: number | null;
};

export type PlanComparison = {
  user_monthly_budget_irr: number;
  budget_plan_monthly_cost_irr: number | null;
  ideal_plan_monthly_cost_irr: number | null;
  minimum_feasible_monthly_cost_irr: number | null;
  monthly_cost_gap_irr: number | null;
  calorie_gap?: PlanComparisonMetric | null;
  protein_gap?: PlanComparisonMetric | null;
  carbohydrate_gap?: PlanComparisonMetric | null;
  fat_gap?: PlanComparisonMetric | null;
  fibre_gap?: PlanComparisonMetric | null;
  calorie_gap_kcal_per_day?: number | null;
  protein_gap_g_per_day?: number | null;
  carbohydrate_gap_g_per_day?: number | null;
  fat_gap_g_per_day?: number | null;
  fibre_gap_g_per_day?: number | null;
  micronutrient_gaps_improved: string[];
  unique_meal_count_budget: number | null;
  unique_meal_count_ideal: number | null;
  unique_protein_sources_budget: number | null;
  unique_protein_sources_ideal: number | null;
  meaningful_quality_improvement: boolean;
  show_ideal_plan: boolean;
  reason_codes: string[];
  policy_version: string;
};

export type WeeklyPlanGeneration = {
  generation_id: string;
  outcome:
    | "success"
    | "failed"
    | "safety_blocked"
    | "infeasible"
    | "target_infeasible"
    | "live_price_unavailable";
  reason_codes: string[];
  warning_codes: string[];
  plan: WeeklyPlan | null;
  budget_plan?: WeeklyPlan | null;
  ideal_plan?: WeeklyPlan | null;
  comparison?: PlanComparison | null;
  bundle_id?: string | null;
  selected_plan_id?: string | null;
  selected_plan_role?: string | null;
  blueprint_signature?: string | null;
  nutrition_program_id?: string | null;
  nutrition_program_code?: string | null;
};

export type PlanBundleSelectResponse = {
  bundle_id: string;
  selected_plan_id: string;
  selected_plan_role: string;
  selected_at: string;
  plan: WeeklyPlan;
};

export type DailyTrackingSummary = {
  entry_date: string;
  check_in_status: "on_plan" | "mostly_on_plan" | "off_plan" | "not_recorded";
  plan_revision_id: string | null;
  data_status: "sufficient" | "insufficient_data";
  actual_totals: Record<string, number>;
  entries: Array<{
    id: string;
    entry_date: string;
    plan_revision_id: string | null;
    planned_meal_id: string | null;
    food_id: string | null;
    display_name: string;
    quantity_grams: number | null;
    source: string;
    confidence: "high" | "medium" | "low";
    nutrients: Record<string, number>;
    warning_codes: string[];
  }>;
};

export type NutritionAdherence = {
  start: string;
  end: string;
  days: Array<{
    date: string;
    status: "sufficient" | "insufficient_data";
    calorie_adherence: number | null;
    protein_adherence: number | null;
    meal_adherence: number | null;
    tracking_completeness: number;
    exact_entry_ratio: number | null;
    composite_score: number | null;
    formula_version: string;
    planned: Record<string, number>;
    actual: Record<string, number>;
  }>;
  weight_trend: Array<{ measured_at: string; weight_kg: number }>;
  weight_causality_claimed: false;
};

export type NutritionProfileInput = {
  daily_activity_level: "sedentary" | "light" | "moderate" | "very_active";
  metabolic_basis?: "female_coefficient" | "male_coefficient" | null;
  target_weight_change_kg_per_week?: number | null;
  weight_rate_mode?: "safe" | "user_override";
  individual_monthly_food_budget_irr: number;
  budget_style: "strict" | "flexible";
  main_meal_count_bucket?: "two_main_meals" | "three_main_meals" | "four_or_more_main_meals";
  snack_count_bucket?: "zero_snacks" | "one_snack" | "two_snacks" | "three_or_more_snacks";
  meals_per_day: number;
  snacks_per_day: number;
  preferred_plan_start_day: "saturday" | "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday";
  /** Deprecated compatibility input; current Nutrition flows do not submit it. */
  plan_style?: "economical" | "balanced" | "simple";
  cooking_skill?: "none" | "basic" | "confident";
  maximum_cooking_time_minutes?: number;
  cooking_frequency_per_week?: number;
  meal_preparation_preference?: "daily" | "batch" | "mixed" | "no_cooking";
  refrigerator_access?: boolean;
  freezer_access?: boolean;
  cooking_equipment?: Array<"stove" | "oven" | "microwave" | "air_fryer" | "rice_cooker" | "blender" | "refrigerator">;
  supplied_meals_per_week?: number;
  supplied_meal_source?: string | null;
  foods_available_at_home?: string[];
  never_suggest_foods?: string[];
  refused_foods?: string[];
  preferred_variety?: "low" | "medium" | "high";
  maximum_meal_repetition_per_week?: number;
  accepts_leftovers?: boolean;
  accepts_batch_cooking?: boolean;
  favourite_catalogue_items?: NutritionCatalogueTargetInput[];
  disliked_catalogue_items?: NutritionCatalogueTargetInput[];
  allergy_catalogue_items?: NutritionCatalogueConstraintInput[];
  intolerance_catalogue_items?: NutritionCatalogueConstraintInput[];
  /** @deprecated Use favourite_catalogue_items. */
  favourite_foods: string[];
  /** @deprecated Use disliked_catalogue_items. */
  disliked_foods: string[];
  /** @deprecated Use allergy_catalogue_items. */
  allergies: FoodConstraint[];
  /** @deprecated Use intolerance_catalogue_items. */
  intolerances: FoodConstraint[];
  dietary_pattern: "omnivore" | "vegetarian" | "vegan";
  religious_cultural_exclusions: string[];
  work_shift_context: string | null;
  daily_check_in_enabled: boolean;
  preferred_check_in_time: string | null;
};

export type NutritionProfile = Omit<
  NutritionProfileInput,
  | "favourite_catalogue_items"
  | "disliked_catalogue_items"
  | "allergy_catalogue_items"
  | "intolerance_catalogue_items"
> & {
  favourite_catalogue_items?: NutritionCatalogueTarget[];
  disliked_catalogue_items?: NutritionCatalogueTarget[];
  allergy_catalogue_items?: NutritionCatalogueConstraint[];
  intolerance_catalogue_items?: NutritionCatalogueConstraint[];
  user_id: string;
  onboarding_status: "in_progress" | "completed";
  currency: "IRR";
  weekly_budget_irr: number;
  effective_main_meal_slots?: number;
  effective_snack_slots?: number;
  physician_review_required: boolean;
  created_at: string;
  updated_at: string;
};

import {
  NUTRITION_GENERATION_COMPLETE_COPY,
  NUTRITION_GENERATION_FOOTNOTE_COPY,
  NUTRITION_GENERATION_STAGE_COPY,
  formatGenerationPercent,
  generationRingColor,
  generationStageMessageForKind,
  generationStepDelayMs,
  type GenerationStageCopy,
} from "./generation-progress.js";

export type NutritionGenerationStageCopy = GenerationStageCopy;
export {
  NUTRITION_GENERATION_COMPLETE_COPY,
  NUTRITION_GENERATION_FOOTNOTE_COPY,
  NUTRITION_GENERATION_STAGE_COPY,
  formatGenerationPercent as formatNutritionGenerationPercent,
  generationRingColor as nutritionGenerationRingColor,
  generationStepDelayMs as nutritionGenerationStepDelayMs,
};

export function nutritionGenerationStageMessage(percent: number, language: "fa" | "en" = "fa"): string {
  return generationStageMessageForKind("nutrition", percent, language);
}

export {
  formatMonthlyTomanFromIrr,
  hasGeneratedPlan,
  hasPlanId,
  isGenerationTimeoutError,
  resolveSharedNutritionGenerationFeedback,
  safeTrackingId,
} from "./nutrition-generation-feedback.js";
export type {
  NutritionGenerationAction,
  NutritionGenerationActionKind,
  NutritionGenerationFeedback,
  NutritionGenerationFeedbackKind,
  NutritionGenerationPlanShape,
  NutritionGenerationResultShape,
  NutritionGenerationSafetyShape,
  NutritionProfileTargetSection,
  SharedNutritionGenerationFeedbackInput,
} from "./nutrition-generation-feedback.js";

export {
  NUTRITION_MEDICAL_CONDITION_OPTIONS,
  NUTRITION_SAFETY_FLAG_OPTIONS,
  NUTRITION_SAFETY_OUTCOME_COPY,
  buildAllergyIntoleranceUpdateInput,
  catalogueConstraintInputFromConstraint,
  catalogueTargetInputFromTarget,
  emptySafetyEditorState,
  emptySafetyFlagsState,
  normalizeMedicationKey,
  safetyEditorStateFromProfile,
  safetyInputFromEditorState,
  splitSafetyMedicationNames,
} from "./nutrition-safety-profile.js";
export type {
  SafetyFlagKey,
  SafetyFlagsState,
  SafetyMedicationMeta,
  SafetyOutcomeCopy,
  SafetyProfileEditorState,
} from "./nutrition-safety-profile.js";
