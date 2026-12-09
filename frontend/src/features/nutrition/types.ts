import type { NutritionPlanLifecycleStatus } from "@fitician/core/nutrition";
import type { ReviewProfileSummary } from "@fitician/core/workout-reviews";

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
  profile_summary?: ReviewProfileSummary | null;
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
  source: "user_reported" | "training_profile" | "active_fitician_plan" | "active_fitsho_plan";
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

export type MealFeedbackType =
  | "liked"
  | "disliked"
  | "do_not_suggest_again"
  | "prefer_more_often"
  | "too_large"
  | "too_small";

export type PhysicianPlanChangeItem = {
  change_type:
    | "quantity_changed"
    | "food_replaced"
    | "food_added"
    | "food_removed"
    | "meal_removed"
    | "meal_added";
  day_index: number;
  day_label_fa: string;
  day_label_en: string;
  meal_label_fa: string;
  meal_label_en: string;
  before_food_name_fa?: string | null;
  before_food_name_en?: string | null;
  after_food_name_fa?: string | null;
  after_food_name_en?: string | null;
  before_amount?: number | null;
  after_amount?: number | null;
  unit_fa?: string | null;
  unit_en?: string | null;
  summary_fa: string;
  summary_en: string;
};

export type PhysicianPlanChanges = {
  plan_id: string;
  baseline_plan_id?: string | null;
  status: "pending_approval" | "changed" | "no_changes" | "baseline_unavailable";
  physician_display_name?: string | null;
  approved_at?: string | null;
  physician_note?: string | null;
  changes: PhysicianPlanChangeItem[];
};

export type WeeklyPlan = {
  is_preview?: boolean;
  locked_day_indexes?: number[];
  id: string;
  revision: number;
  lifecycle_status: NutritionPlanLifecycleStatus;
  is_user_visible: boolean;
  plan_role?: "budget" | "ideal" | string | null;
  physician_approved: boolean;
  physician_review_required: boolean;
  physician_supervision_eligible?: boolean;
  physician_review_status: string | null;
  review_status: string;
  physician_approved_at: string | null;
  physician_display_name: string | null;
  physician_user_visible_notes: string | null;
  physician_change_summary: Array<Record<string, unknown>>;
  profile_summary?: ReviewProfileSummary | null;
  supersedes_plan_id: string | null;
  start_date: string;
  started_at?: string | null;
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
};

export type WeeklyPlanHistoryItem = Pick<WeeklyPlan, "id" | "revision" | "lifecycle_status" | "review_status" | "weekly_cost_irr" | "weekly_budget_irr" | "budget_status" | "created_at">;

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
export type * from "@fitician/core/nutrition";
