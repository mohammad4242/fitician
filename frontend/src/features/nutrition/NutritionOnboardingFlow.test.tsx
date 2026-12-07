import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { ApiError } from "@fitician/core";
import * as profileApi from "../profile/api";
import * as nutritionApi from "./api";
import type { NutritionProfile, SafetyDecision, SafetyProfileResponse } from "./types";
import type { SharedProfile } from "../profile/types";
import i18n from "../../i18n";

vi.mock("../profile/api", () => ({
  getSharedProfile: vi.fn(),
  saveSharedProfile: vi.fn(),
}));
vi.mock("./api", () => ({
  getSafetyDecision: vi.fn(),
  getSafetyProfile: vi.fn(),
  getNutritionProfile: vi.fn(),
  getNutritionCatalogueOptions: vi.fn(),
  getStructuredExercise: vi.fn(),
  saveSafetyProfile: vi.fn(),
  saveNutritionProfile: vi.fn(),
  saveStructuredExercise: vi.fn(),
  createNutritionEstimate: vi.fn(),
}));

import { NutritionOnboardingFlow } from "./NutritionOnboardingFlow";

const standardDecision: SafetyDecision = {
  id: "decision-1",
  outcome: "standard_automatic",
  policy_version: "medical-condition-v1",
  reason_codes: ["no_review_condition_declared"],
  requires_physician_review: false,
  can_continue_onboarding: true,
  message: "عالی، می‌توانیم اطلاعات تغذیه‌ات را کامل کنیم.",
  created_at: "2026-08-05T12:00:00Z",
};

const makeSharedProfile = (fitnessGoal: SharedProfile["fitness_goal"]): SharedProfile => ({
  user_id: "user-1", product_mode: "nutrition", display_name: "سارا",
  birth_date: "2000-05-14", sex: "female", height_cm: 165,
  current_weight_kg: 62.5, fitness_goal: fitnessGoal,
  weight_measured_at: "2026-08-05T12:00:00Z",
});

const makeNutritionProfile = (overrides: Partial<NutritionProfile> = {}): NutritionProfile => ({
  daily_activity_level: "moderate",
  individual_monthly_food_budget_irr: 13_000_000,
  target_weight_change_kg_per_week: 0.5,
  weight_rate_mode: "safe",
  budget_style: "strict",
  meals_per_day: 3,
  snacks_per_day: 1,
  preferred_plan_start_day: "saturday",
  favourite_foods: [],
  disliked_foods: [],
  allergies: [],
  intolerances: [],
  dietary_pattern: "omnivore",
  religious_cultural_exclusions: [],
  work_shift_context: null,
  daily_check_in_enabled: false,
  preferred_check_in_time: null,
  user_id: "user-1",
  onboarding_status: "completed",
  currency: "IRR",
  weekly_budget_irr: 3_000_000,
  physician_review_required: false,
  created_at: "2026-08-05T12:00:00Z",
  updated_at: "2026-08-05T12:00:00Z",
  ...overrides,
});

async function renderExistingNutrition(
  fitnessGoal: SharedProfile["fitness_goal"] = "fat_loss",
  nutritionOverrides: Partial<NutritionProfile> = {},
) {
  vi.mocked(profileApi.getSharedProfile).mockResolvedValue(makeSharedProfile(fitnessGoal));
  vi.mocked(nutritionApi.getNutritionProfile).mockResolvedValue(makeNutritionProfile(nutritionOverrides));
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      editExisting
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );
  await screen.findByRole("heading", { name: "اطلاعات تغذیه" });
}

beforeEach(async () => {
  await i18n.changeLanguage("fa");
  vi.clearAllMocks();
  vi.mocked(nutritionApi.getSafetyProfile).mockReset();
  vi.mocked(nutritionApi.saveSafetyProfile).mockReset();
  vi.mocked(profileApi.getSharedProfile).mockResolvedValue(null);
  vi.mocked(nutritionApi.getSafetyDecision).mockResolvedValue(null);
  vi.mocked(nutritionApi.getSafetyProfile).mockResolvedValue(null);
  vi.mocked(nutritionApi.getNutritionCatalogueOptions).mockResolvedValue({ items: [] });
  vi.mocked(nutritionApi.getNutritionProfile).mockResolvedValue(null);
  vi.mocked(nutritionApi.getStructuredExercise).mockResolvedValue(null);
  vi.mocked(profileApi.saveSharedProfile).mockResolvedValue({
    user_id: "user-1", product_mode: "nutrition", display_name: "سارا",
    birth_date: "2000-05-14", sex: "female", height_cm: 165,
    current_weight_kg: 62.5, fitness_goal: "maintain_weight",
    weight_measured_at: "2026-08-05T12:00:00Z",
  });
  vi.mocked(nutritionApi.saveSafetyProfile).mockResolvedValue(standardDecision);
  vi.mocked(nutritionApi.saveStructuredExercise).mockResolvedValue({} as never);
  vi.mocked(nutritionApi.createNutritionEstimate).mockResolvedValue({} as never);
});

it("keeps the selected English language in the nutrition path", async () => {
  await i18n.changeLanguage("en");
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      draftMode
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );

  expect(screen.getByRole("heading", { name: "What should we call you?" })).toBeInTheDocument();
  expect(screen.getByLabelText("Display name")).toBeInTheDocument();
  expect(screen.getByLabelText("Personal details progress")).toBeInTheDocument();
});

it("asks training status and medical questions before account creation", async () => {
  await i18n.changeLanguage("en");
  const user = userEvent.setup();
  const onDraftComplete = vi.fn();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      draftMode
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
      onDraftComplete={onDraftComplete}
    />,
  );

  await user.type(screen.getByLabelText("Display name"), "Sara");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Birth date"), { target: { value: "2000-05-14" } });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(screen.getByRole("button", { name: "Female" }));
  await user.type(await screen.findByLabelText("Height (centimeters)"), "165");
  await user.type(screen.getByLabelText("Current weight (kilograms)"), "62.5");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(await screen.findByRole("button", { name: "Fat loss" }));
  await user.click(await screen.findByRole("button", { name: "I do not train" }));

  expect(await screen.findByRole("heading", { name: "Do you have any medical conditions?" })).toBeInTheDocument();
});

async function completeSharedQuestions(
  user: ReturnType<typeof userEvent.setup>,
  expectTransition = true,
) {
  await user.type(screen.getByRole("textbox", { name: "چی صدات کنم؟" }), "سارا");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "تاریخ تولد" }));
  await user.click(screen.getByRole("option", { name: "۲۵" }));
  await user.click(screen.getByRole("option", { name: "اردیبهشت" }));
  await user.click(screen.getByRole("option", { name: "۱۳۷۹" }));
  await user.click(screen.getByRole("button", { name: "انتخاب" }));
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "زن" }));
  await user.type(await screen.findByLabelText("قد"), "165");
  await user.type(screen.getByLabelText("وزن"), "62.5");
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(await screen.findByRole("button", { name: "چربی‌سوزی" }));
  if (expectTransition) {
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "هدفت از تمرین چیه؟" })).not.toBeInTheDocument();
    });
  }
}

async function reachSafety() {
  const user = userEvent.setup();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );
  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user);
  await screen.findByRole("heading", { name: "بیماری یا مشکل پزشکی خاصی داری؟" });
  return user;
}

async function completeSafetyQuestions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
}

it("saves shared data before showing the early safety screen", async () => {
  await reachSafety();

  expect(profileApi.saveSharedProfile).toHaveBeenCalledWith({
    display_name: "سارا", birth_date: "2000-05-14", sex: "female",
    height_cm: 165, current_weight_kg: 62.5, fitness_goal: "fat_loss",
  });
});

it("shows the shared resolver message when saving the shared profile fails", async () => {
  vi.mocked(profileApi.saveSharedProfile).mockRejectedValueOnce(new ApiError(
    422,
    "raw backend detail",
    null,
    "PROFILE_WEIGHT_REQUIRED",
  ));
  const user = userEvent.setup();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );

  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user, false);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("وزن");
  expect(alert).not.toHaveTextContent("raw backend detail");
});

it("stops unnecessary questions for a manual-only safety outcome", async () => {
  vi.mocked(nutritionApi.saveSafetyProfile).mockResolvedValue({
    ...standardDecision,
    outcome: "physician_manual_plan_required",
    requires_physician_review: true,
    can_continue_onboarding: false,
    message: "برای حفظ ایمنی، برنامه غذایی باید توسط پزشک فیتیشن تنظیم شود.",
  });
  const user = await reachSafety();
  await user.click(screen.getByLabelText("بیماری کلیه"));
  await completeSafetyQuestions(user);

  expect(await screen.findByRole("heading", { name: "اینجا پزشک فیتیشن کمکت می‌کنه" })).toBeInTheDocument();
  expect(screen.queryByLabelText("بودجه ماهانه غذا (تومان)")).not.toBeInTheDocument();
});

it("asks safety before training in combined mode", async () => {
  const user = userEvent.setup();
  render(
    <NutritionOnboardingFlow
      productMode="both"
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );
  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user);
  expect(await screen.findByRole("heading", { name: "بیماری یا مشکل پزشکی خاصی داری؟" })).toBeInTheDocument();

  await completeSafetyQuestions(user);
  expect(await screen.findByRole("heading", { name: "چقدر تجربه تمرین داری؟" })).toBeInTheDocument();
});

it("lets nutrition-only members opt out of training before medical questions", async () => {
  const user = userEvent.setup();
  render(<NutritionOnboardingFlow productMode="nutrition" draftMode onCreateTrainingProfile={vi.fn()} onComplete={vi.fn()} />);
  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user);

  expect(await screen.findByRole("heading", { name: "این روزها منظم تمرین می‌کنی؟" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "تمرین نمی‌کنم" }));
  expect(await screen.findByRole("heading", { name: "بیماری یا مشکل پزشکی خاصی داری؟" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "چند روز در هفته تمرین می‌کنی؟" })).not.toBeInTheDocument();

  expect(screen.queryByText("کدوم یکی از این موارد درباره تو صدق می‌کنه؟")).not.toBeInTheDocument();
  expect(screen.queryByText("حساسیت یا عدم‌تحمل غذایی داری؟")).not.toBeInTheDocument();
  await user.click(screen.getByLabelText("بیماری کلیه"));
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  expect(await screen.findByRole("heading", { name: "روزت معمولاً چقدر پرتحرکه؟" })).toBeInTheDocument();
});

it("resumes moved safety and allergy questions after registration", async () => {
  vi.mocked(profileApi.getSharedProfile).mockResolvedValue({
    user_id: "user-1", product_mode: "nutrition", display_name: "سارا",
    birth_date: "2000-05-14", sex: "female", height_cm: 165,
    current_weight_kg: 62.5, fitness_goal: "fat_loss",
    weight_measured_at: "2026-08-05T12:00:00Z",
  });
  const user = userEvent.setup();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      initialDraft={{
        mode: "nutrition",
        safety: {
          conditions: [{ code: "kidney_disease", details: null }], medications: [],
          dangerous_food_reaction_history: false, pregnant: false, breastfeeding: false,
          eating_disorder_diagnosed: false, eating_disorder_active_symptoms: false,
          emergency_or_danger_symptoms: false, complex_medication_food_interaction: false,
          physician_dietary_restrictions: null, other_relevant_condition: null,
        },
      }}
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "کدوم یکی از این موارد درباره تو صدق می‌کنه؟" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "بیماری یا مشکل پزشکی خاصی داری؟" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  await user.click(screen.getByRole("button", { name: "فعلاً ردش کن" }));

  expect(await screen.findByRole("heading", { name: "حساسیت یا عدم‌تحمل غذایی داری؟" })).toBeInTheDocument();
  expect(screen.getByLabelText(/حساسیت‌های غذایی/)).toHaveClass("catalogue-target-picker__input");
  expect(screen.getByLabelText(/غذاهایی که بدنت باهاشون سازگار نیست/)).toHaveClass("catalogue-target-picker__input");
});

it("shows essential and remaining nutrition details together after account creation", async () => {
  vi.mocked(nutritionApi.getStructuredExercise).mockResolvedValue({
    trains: false, exercise_type: null, days_per_week: null,
    minutes_per_session: null, intensity: null, source: "user_reported",
  });
  vi.mocked(nutritionApi.getNutritionProfile).mockResolvedValue({
    daily_activity_level: "moderate", individual_monthly_food_budget_irr: 13_000_000,
    budget_style: "strict", meals_per_day: 3, snacks_per_day: 1,
    preferred_plan_start_day: "saturday", plan_style: "balanced", cooking_skill: "basic",
    maximum_cooking_time_minutes: 45, cooking_frequency_per_week: 4,
    meal_preparation_preference: "mixed", refrigerator_access: true, freezer_access: true,
    cooking_equipment: ["stove", "refrigerator"], supplied_meals_per_week: 0,
    supplied_meal_source: null, foods_available_at_home: [], favourite_foods: [],
    disliked_foods: [], never_suggest_foods: [], refused_foods: [], allergies: [], intolerances: [],
    dietary_pattern: "omnivore", religious_cultural_exclusions: [], preferred_variety: "medium",
    maximum_meal_repetition_per_week: 2, accepts_leftovers: true, accepts_batch_cooking: true,
    work_shift_context: null, daily_check_in_enabled: false, preferred_check_in_time: null,
    user_id: "user-1", onboarding_status: "completed", currency: "IRR", weekly_budget_irr: 3_000_000,
    physician_review_required: false, created_at: "2026-08-05T12:00:00Z", updated_at: "2026-08-05T12:00:00Z",
  });

  render(<NutritionOnboardingFlow productMode="nutrition" editExisting onCreateTrainingProfile={vi.fn()} onComplete={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "اطلاعات تغذیه" })).toBeInTheDocument();
  expect(screen.getByLabelText("میزان فعالیت روزانه")).toHaveValue("moderate");
  expect(screen.getByLabelText("بودجه ماهانه غذا (تومان)")).toHaveValue("1,300,000");
  expect(screen.getByLabelText("نوع تغذیه")).toHaveValue("omnivore");
  expect(screen.getByLabelText("وعده اصلی در روز")).toHaveValue("3");
  expect(screen.queryByLabelText("ترجیح آماده‌سازی غذا")).not.toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "تجهیزات آشپزی" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("تنوع برنامه غذایی")).not.toBeInTheDocument();
  expect(screen.getByLabelText("غذاهایی که دوست داری (اختیاری)")).toBeInTheDocument();
  expect(screen.getByLabelText("غذاهایی که دوست نداری (اختیاری)")).toBeInTheDocument();
});

it("converts a grouped Toman budget to the existing IRR payload", async () => {
  vi.mocked(nutritionApi.saveNutritionProfile).mockResolvedValue({} as never);
  const onComplete = vi.fn();
  const user = userEvent.setup();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      onCreateTrainingProfile={vi.fn()}
      onComplete={onComplete}
    />,
  );
  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user);
  await completeSafetyQuestions(user);

  await user.click(await screen.findByRole("button", { name: "تمرین نمی‌کنم" }));
  await user.type(await screen.findByLabelText("بودجه ماهانه غذا (تومان)"), "1300000");
  for (let index = 0; index < 6; index += 1) await user.click(screen.getByRole("button", { name: "ادامه" }));
  await user.click(screen.getByRole("button", { name: "ثبت اطلاعات" }));

  await waitFor(() => expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledOnce());
  expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledWith(
    expect.objectContaining({
      individual_monthly_food_budget_irr: 13_000_000,
      main_meal_count_bucket: "three_main_meals",
      snack_count_bucket: "one_snack",
      target_weight_change_kg_per_week: 0.5,
    }),
  );
  const submitted = vi.mocked(nutritionApi.saveNutritionProfile).mock.calls[0][0];
  expect(submitted).not.toHaveProperty("cooking_skill");
  expect(submitted).not.toHaveProperty("meal_preparation_preference");
  expect(submitted).not.toHaveProperty("foods_available_at_home");
  expect(submitted).not.toHaveProperty("preferred_variety");
  expect(onComplete).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "همه‌چی ثبت شد." })).toBeInTheDocument();
});

it("shows warning when target weight change rate is above 1.0 kg/week", async () => {
  vi.mocked(nutritionApi.getNutritionProfile).mockResolvedValue({
    daily_activity_level: "moderate",
    individual_monthly_food_budget_irr: 13_000_000,
    budget_style: "strict",
    meals_per_day: 3,
    snacks_per_day: 1,
    target_weight_change_kg_per_week: 1.5,
    preferred_plan_start_day: "saturday",
    favourite_foods: [],
    disliked_foods: [],
    allergies: [],
    intolerances: [],
    dietary_pattern: "omnivore",
    religious_cultural_exclusions: [],
    work_shift_context: null,
    daily_check_in_enabled: false,
    preferred_check_in_time: null,
    user_id: "user-1",
    onboarding_status: "completed",
    currency: "IRR",
    weekly_budget_irr: 3_000_000,
    physician_review_required: false,
    created_at: "2026-08-05T12:00:00Z",
    updated_at: "2026-08-05T12:00:00Z",
  });
  vi.mocked(profileApi.getSharedProfile).mockResolvedValue({
    user_id: "user-1", product_mode: "nutrition", display_name: "سارا",
    birth_date: "2000-05-14", sex: "female", height_cm: 165,
    current_weight_kg: 62.5, fitness_goal: "fat_loss",
    weight_measured_at: "2026-08-05T12:00:00Z",
  });

  render(<NutritionOnboardingFlow productMode="nutrition" editExisting onCreateTrainingProfile={vi.fn()} onComplete={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "اطلاعات تغذیه" })).toBeInTheDocument();
  expect(screen.getByText("بیشتر از ۱ کیلوگرم در هفته رو پیشنهاد نمی‌کنیم.")).toBeInTheDocument();
});

it("renders the authenticated nutrition information page with the goal-aware rate title", async () => {
  await renderExistingNutrition();

  expect(screen.getByRole("heading", { name: "نرخ کاهش وزن هفتگی" })).toBeInTheDocument();
  expect(screen.getByText("تنظیم ایمن پیشنهادی")).toBeInTheDocument();
  expect(screen.getByText("اعمال نرخ دلخواه من")).toBeInTheDocument();
});

it("selects weight-rate modes as accessible cards without changing their backend values", async () => {
  const user = userEvent.setup();
  await renderExistingNutrition();

  const safe = screen.getByRole("radio", { name: /تنظیم ایمن پیشنهادی/ });
  const override = screen.getByRole("radio", { name: /اعمال نرخ دلخواه من/ });
  expect(safe).toHaveAttribute("aria-checked", "true");
  expect(override).toHaveAttribute("aria-checked", "false");

  await user.click(override);
  expect(override).toHaveAttribute("aria-checked", "true");
  expect(safe).toHaveAttribute("aria-checked", "false");

  await user.click(safe);
  expect(safe).toHaveAttribute("aria-checked", "true");
  expect(override).toHaveAttribute("aria-checked", "false");
});

it("opens a custom rate listbox with every backend-supported value and closes after selection", async () => {
  const user = userEvent.setup();
  await renderExistingNutrition();

  const trigger = screen.getByRole("button", { name: /۰٫۵ کیلوگرم در هفته/ });
  await user.click(trigger);

  const listbox = screen.getByRole("listbox");
  expect(listbox).toBeInTheDocument();
  expect(within(listbox).getAllByRole("option")).toHaveLength(18);
  expect(within(listbox).getByRole("option", { name: /۰٫۳ کیلوگرم در هفته/ })).toBeInTheDocument();
  expect(within(listbox).getByRole("option", { name: /۲٫۰ کیلوگرم در هفته/ })).toHaveTextContent("بالا");

  await user.click(within(listbox).getByRole("option", { name: /۰٫۸ کیلوگرم در هفته/ }));
  expect(screen.getByRole("button", { name: /۰٫۸ کیلوگرم در هفته/ })).toBeInTheDocument();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("saves the selected safe rate through the existing nutrition payload", async () => {
  const user = userEvent.setup();
  vi.mocked(nutritionApi.saveNutritionProfile).mockResolvedValue(makeNutritionProfile());
  await renderExistingNutrition("fat_loss", { target_weight_change_kg_per_week: 0.5, weight_rate_mode: "safe" });

  await user.click(screen.getByRole("button", { name: "ذخیره" }));

  await waitFor(() => expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledOnce());
  expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledWith(expect.objectContaining({
    target_weight_change_kg_per_week: 0.5,
    weight_rate_mode: "safe",
  }));
});

it("saves a direct override rate through the existing nutrition payload", async () => {
  const user = userEvent.setup();
  vi.mocked(nutritionApi.saveNutritionProfile).mockResolvedValue(makeNutritionProfile());
  await renderExistingNutrition("fat_loss", { target_weight_change_kg_per_week: 0.5, weight_rate_mode: "safe" });

  await user.click(screen.getByRole("radio", { name: /اعمال نرخ دلخواه من/ }));
  await user.click(screen.getByRole("button", { name: /۰٫۵ کیلوگرم در هفته/ }));
  await user.click(screen.getByRole("option", { name: /۱٫۵ کیلوگرم در هفته/ }));
  await user.click(screen.getByRole("button", { name: "ذخیره" }));

  await waitFor(() => expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledOnce());
  expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledWith(expect.objectContaining({
    target_weight_change_kg_per_week: 1.5,
    weight_rate_mode: "user_override",
  }));
});

it("restores a saved rate and override mode when authenticated nutrition details reopen", async () => {
  await renderExistingNutrition("fat_loss", {
    target_weight_change_kg_per_week: 0.8,
    weight_rate_mode: "user_override",
  });

  expect(screen.getByRole("button", { name: /۰٫۸ کیلوگرم در هفته/ })).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /اعمال نرخ دلخواه من/ })).toHaveAttribute("aria-checked", "true");
});

it("uses the gain title for a gain-weight authenticated profile", async () => {
  await renderExistingNutrition("gain_weight", {
    target_weight_change_kg_per_week: 0.3,
  });

  expect(screen.getByRole("heading", { name: "نرخ افزایش وزن هفتگی" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "نرخ کاهش وزن هفتگی" })).not.toBeInTheDocument();
});

it("advances to account creation when selecting omnivore on the last pre-account question", async () => {
  const user = userEvent.setup();
  const onDraftComplete = vi.fn();
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      draftMode
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
      onDraftComplete={onDraftComplete}
    />,
  );

  await screen.findByRole("heading", { name: "چی صدات کنم؟" });
  await completeSharedQuestions(user);

  expect(await screen.findByRole("heading", { name: "این روزها منظم تمرین می‌کنی؟" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "تمرین نمی‌کنم" }));

  // Q0: Medical conditions
  expect(await screen.findByRole("heading", { name: "بیماری یا مشکل پزشکی خاصی داری؟" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  // Q1: Daily activity level
  expect(await screen.findByRole("heading", { name: "روزت معمولاً چقدر پرتحرکه؟" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /کم‌تحرک/ }));

  // Q2: Monthly food budget
  expect(await screen.findByRole("heading", { name: "ماهی چقدر برای غذا کنار می‌ذاری؟" })).toBeInTheDocument();
  await user.type(screen.getByLabelText("بودجه ماهانه غذا (تومان)"), "5000000");
  await user.click(screen.getByRole("button", { name: "ادامه" }));

  // Q3: Food style / dietary pattern
  expect(await screen.findByRole("heading", { name: "معمولاً چه سبک غذایی‌ای داری؟" })).toBeInTheDocument();
  const omnivoreButton = screen.getByRole("button", { name: /همه‌چیزخوار/ });
  expect(omnivoreButton).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "ادامه و ساخت حساب" })).toBeInTheDocument();

  // Click omnivore choice card to advance
  await user.click(omnivoreButton);

  await waitFor(() => {
    expect(onDraftComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        nutritionBasics: expect.objectContaining({
          dietary_pattern: "omnivore",
          individual_monthly_food_budget_irr: 50_000_000,
          daily_activity_level: "sedentary",
        }),
      }),
    );
  });
});

it("does not render an inert back action on authenticated shared-profile onboarding", async () => {
  render(
    <NutritionOnboardingFlow
      productMode="nutrition"
      onCreateTrainingProfile={vi.fn()}
      onComplete={vi.fn()}
    />,
  );

  expect(
    await screen.findByRole("heading", { name: "چی صدات کنم؟" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "برگشت" })).not.toBeInTheDocument();
});

const savedLegacySafetyProfile: SafetyProfileResponse = {
  revision: 2,
  updated_at: "2026-10-01T10:00:00Z",
  conditions: [{ code: "lipid_disorder", details: "پایش شش‌ماهه" }],
  medications: [{ name: "آتورواستاتین", dosage: "۲۰ میلی‌گرم", notes: "شب‌ها" }],
  dangerous_food_reaction_history: true,
  pregnant: false,
  breastfeeding: false,
  eating_disorder_diagnosed: false,
  eating_disorder_active_symptoms: false,
  emergency_or_danger_symptoms: false,
  complex_medication_food_interaction: false,
  physician_dietary_restrictions: "کاهش نمک",
  other_relevant_condition: "سابقه قدیمی",
  decision: {
    id: "decision-2",
    outcome: "physician_manual_plan_required",
    policy_version: "medical-condition-v1",
    reason_codes: ["dangerous_food_reaction_history"],
    requires_physician_review: true,
    can_continue_onboarding: false,
    message: "برای حفظ ایمنی، برنامه غذایی باید توسط پزشک فیتیشن تنظیم شود.",
    created_at: "2026-10-01T10:00:00Z",
  },
};

it("separates food allergies/intolerances from preferences and edits them independently", async () => {
  const user = userEvent.setup();
  const initialProfile = makeNutritionProfile({
    individual_monthly_food_budget_irr: 15_000_000,
    favourite_catalogue_items: [
      { target_type: "food", target_id: "food-rice", name_fa: "برنج", name_en: "Rice", category: "grains", image_url: null },
    ],
    allergy_catalogue_items: [
      { target_type: "food", target_id: "food-peanut", name_fa: "بادام زمینی", name_en: "Peanut", category: "nuts", image_url: null, details: "شدید" },
    ],
    intolerance_catalogue_items: [],
  });
  vi.mocked(nutritionApi.getNutritionCatalogueOptions).mockResolvedValue({
    items: [
      { target_type: "food", target_id: "food-milk", name_fa: "شیر", name_en: "Milk", category: "dairy", image_url: null },
    ],
  });
  vi.mocked(nutritionApi.saveNutritionProfile).mockResolvedValue({
    ...initialProfile,
    allergy_catalogue_items: initialProfile.allergy_catalogue_items,
    intolerance_catalogue_items: [
      { target_type: "food", target_id: "food-milk", name_fa: "شیر", name_en: "Milk", category: "dairy", image_url: null, details: null },
    ],
  });
  vi.mocked(nutritionApi.getSafetyProfile).mockResolvedValue(savedLegacySafetyProfile);

  await renderExistingNutrition("fat_loss", initialProfile);

  const preferencesGroup = screen.getByRole("group", { name: "سلیقه غذایی" });
  expect(within(preferencesGroup).queryByLabelText(/حساسیت/)).not.toBeInTheDocument();
  expect(within(preferencesGroup).queryByLabelText(/عدم‌تحمل/)).not.toBeInTheDocument();

  const allergiesSection = screen.getByRole("form", { name: "حساسیت و عدم‌تحمل غذایی" });
  expect(within(allergiesSection).getAllByText("بادام زمینی").length).toBeGreaterThanOrEqual(1);
  expect(within(allergiesSection).getByText("شدید")).toBeInTheDocument();

  await user.click(within(allergiesSection).getByLabelText(/عدم‌تحمل غذایی/));
  await user.click(await within(allergiesSection).findByRole("button", { name: /شیر/ }));
  await user.click(within(allergiesSection).getByRole("button", { name: "ذخیره حساسیت و عدم‌تحمل" }));

  await waitFor(() => expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledOnce());
  expect(nutritionApi.saveNutritionProfile).toHaveBeenCalledWith(expect.objectContaining({
    individual_monthly_food_budget_irr: 15_000_000,
    favourite_catalogue_items: [{ target_type: "food", target_id: "food-rice" }],
    allergy_catalogue_items: [{ target_type: "food", target_id: "food-peanut", details: "شدید" }],
    intolerance_catalogue_items: [{ target_type: "food", target_id: "food-milk", details: null }],
  }));
  expect(nutritionApi.saveSafetyProfile).not.toHaveBeenCalled();
  expect(await within(allergiesSection).findByText("حساسیت‌ها و موارد عدم‌تحمل غذایی ذخیره شد.")).toBeInTheDocument();
});

it("loads real safety answers, requires confirmation, preserves details, and distinguishes save from outcome", async () => {
  const user = userEvent.setup();
  const reassessed: SafetyProfileResponse = {
    ...savedLegacySafetyProfile,
    revision: 3,
    dangerous_food_reaction_history: false,
    decision: {
      id: "decision-3",
      outcome: "automatic_draft_requires_physician_review",
      policy_version: "medical-condition-v1",
      reason_codes: ["lipid_disorder"],
      requires_physician_review: true,
      can_continue_onboarding: true,
      message: "برنامه اولیه آماده می‌شود اما برای فعال‌شدن به بررسی پزشک فیتیشن نیاز دارد.",
      created_at: "2026-10-02T10:00:00Z",
    },
  };
  vi.mocked(nutritionApi.getSafetyProfile)
    .mockResolvedValueOnce(savedLegacySafetyProfile)
    .mockResolvedValueOnce(reassessed);
  vi.mocked(nutritionApi.saveSafetyProfile).mockResolvedValue(reassessed.decision);

  await renderExistingNutrition();

  const safetyForm = screen.getByRole("form", { name: "اطلاعات ایمنی و پزشکی" });
  expect(within(safetyForm).getByLabelText("سابقهٔ واکنش شدید یا خطرناک به غذا")).toBeChecked();
  expect(within(safetyForm).getByLabelText("اختلال چربی خون")).toBeChecked();
  expect(within(safetyForm).getByDisplayValue("آتورواستاتین")).toBeInTheDocument();
  expect(within(safetyForm).getByDisplayValue("کاهش نمک")).toBeInTheDocument();
  expect(within(safetyForm).getByDisplayValue("سابقه قدیمی")).toBeInTheDocument();
  expect(within(safetyForm).getByText("نیاز به تنظیم دستی پزشک")).toBeInTheDocument();

  const saveBtn = within(safetyForm).getByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" });
  expect(saveBtn).toBeDisabled();

  await user.click(within(safetyForm).getByLabelText("سابقهٔ واکنش شدید یا خطرناک به غذا"));
  await user.click(within(safetyForm).getByLabelText(/تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است/));
  expect(saveBtn).toBeEnabled();
  await user.click(saveBtn);

  await waitFor(() => expect(nutritionApi.saveSafetyProfile).toHaveBeenCalledOnce());
  expect(nutritionApi.saveSafetyProfile).toHaveBeenCalledWith(expect.objectContaining({
    expected_revision: 2,
    dangerous_food_reaction_history: false,
    conditions: [{ code: "lipid_disorder", details: "پایش شش‌ماهه" }],
    medications: [{ name: "آتورواستاتین", dosage: "۲۰ میلی‌گرم", notes: "شب‌ها" }],
    physician_dietary_restrictions: "کاهش نمک",
    other_relevant_condition: "سابقه قدیمی",
  }));
  expect(await within(safetyForm).findByText("پاسخ‌های ایمنی و پزشکی ذخیره و دوباره ارزیابی شد.")).toBeInTheDocument();
  expect(within(safetyForm).getByText("پیش‌نویس خودکار با بررسی پزشک")).toBeInTheDocument();
  expect(within(safetyForm).queryByText("ساخت خودکار برنامه مجاز است")).not.toBeInTheDocument();
});

it("blocks saving a default empty safety form when reading fails and handles 409 revision conflicts", async () => {
  const user = userEvent.setup();
  vi.mocked(nutritionApi.getSafetyProfile).mockRejectedValueOnce(new ApiError(500, "boom", null, "INTERNAL_SERVER_ERROR"));

  await renderExistingNutrition();

  const safetyForm = screen.getByRole("form", { name: "اطلاعات ایمنی و پزشکی" });
  expect(within(safetyForm).queryByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" })).not.toBeInTheDocument();
  expect(within(safetyForm).getByRole("button", { name: "بارگذاری مجدد اطلاعات ایمنی" })).toBeInTheDocument();

  vi.mocked(nutritionApi.getSafetyProfile).mockResolvedValueOnce(savedLegacySafetyProfile);
  await user.click(within(safetyForm).getByRole("button", { name: "بارگذاری مجدد اطلاعات ایمنی" }));
  expect(await within(safetyForm).findByDisplayValue("آتورواستاتین")).toBeInTheDocument();

  vi.mocked(nutritionApi.saveSafetyProfile).mockRejectedValueOnce(
    new ApiError(409, "conflict", null, "NUTRITION_SAFETY_REVISION_CONFLICT"),
  );
  await user.click(within(safetyForm).getByLabelText(/تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است/));
  await user.click(within(safetyForm).getByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" }));

  expect(await within(safetyForm).findByRole("button", { name: "بارگذاری مجدد اطلاعات فعلی" })).toBeInTheDocument();
});

it("distinguishes unrecorded safety state and lets the user explicitly initialize it", async () => {
  const user = userEvent.setup();
  vi.mocked(nutritionApi.getSafetyProfile).mockResolvedValueOnce(null);

  await renderExistingNutrition();

  const safetyForm = screen.getByRole("form", { name: "اطلاعات ایمنی و پزشکی" });
  expect(within(safetyForm).getByText("هنوز ارزیابی ایمنی و پزشکی ثبت نشده است.")).toBeInTheDocument();
  expect(within(safetyForm).queryByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" })).not.toBeInTheDocument();

  await user.click(within(safetyForm).getByRole("button", { name: "ثبت اطلاعات ایمنی و پزشکی" }));
  expect(within(safetyForm).getByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" })).toBeDisabled();
});
