import { afterEach, expect, it, vi } from "vitest";

import {
  createNutritionEstimate,
  createWeeklyNutritionPlan,
  deleteCatalogueFood,
  downloadNutritionPlanPdf,
  getCurrentNutritionEstimate,
  getActiveWeeklyNutritionPlan,
  getLatestWeeklyNutritionPlan,
  startNutritionPlan,
  getMealFeedback,
  getMealReplacementOptions,
  getFoodReplacementOptions,
  getNutritionCatalogueOptions,
  getFoodPhotoEstimate,
  getMealCatalogue,
  getSafetyDecision,
  getSafetyProfile,
  getStructuredExercise,
  listFoodPhotoEstimates,
  saveNutritionProfile,
  saveSafetyProfile,
  saveStructuredExercise,
  uploadCatalogueFoodImage,
} from "./api";
import type { NutritionProfileInput, SafetyProfileInput } from "./types";

const safetyInput: SafetyProfileInput = {
  conditions: [], medications: [], dangerous_food_reaction_history: false,
  pregnant: false, breastfeeding: false, eating_disorder_diagnosed: false,
  eating_disorder_active_symptoms: false, emergency_or_danger_symptoms: false,
  complex_medication_food_interaction: false, physician_dietary_restrictions: null,
  other_relevant_condition: null,
};

const nutritionInput = {
  daily_activity_level: "moderate",
  individual_monthly_food_budget_irr: 13_000_000, budget_style: "strict",
  meals_per_day: 3, snacks_per_day: 1, preferred_plan_start_day: "saturday",
  plan_style: "balanced", cooking_skill: "basic", maximum_cooking_time_minutes: 45,
  cooking_frequency_per_week: 4, meal_preparation_preference: "mixed",
  refrigerator_access: true, freezer_access: true, cooking_equipment: ["stove"],
  supplied_meals_per_week: 0, supplied_meal_source: null, foods_available_at_home: [],
  favourite_foods: [], disliked_foods: [], never_suggest_foods: [], refused_foods: [],
  allergies: [], intolerances: [], dietary_pattern: "omnivore", religious_cultural_exclusions: [],
  favourite_catalogue_items: [], disliked_catalogue_items: [], allergy_catalogue_items: [],
  intolerance_catalogue_items: [],
  preferred_variety: "medium", maximum_meal_repetition_per_week: 2,
  accepts_leftovers: true, accepts_batch_cooking: true, work_shift_context: null,
  daily_check_in_enabled: false, preferred_check_in_time: null,
} satisfies NutritionProfileInput;

afterEach(() => vi.restoreAllMocks());

it("starts a nutrition plan with an explicit local date and timezone", async () => {
  const plan = { id: "plan-1", lifecycle_status: "active", start_date: "2026-09-14" };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(plan));

  await expect(startNutritionPlan(plan.id, {
    start_date: plan.start_date,
    timezone: "Asia/Tehran",
  })).resolves.toEqual(plan);
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/nutrition/plans/${plan.id}/start`,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ start_date: plan.start_date, timezone: "Asia/Tehran" }),
    }),
  );
});

it("reads the effective active nutrition plan separately from the latest plan", async () => {
  const plan = { id: "active-plan", lifecycle_status: "active", start_date: "2026-09-01" };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(plan));

  await expect(getActiveWeeklyNutritionPlan()).resolves.toEqual(plan);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/plans/active",
    expect.objectContaining({ credentials: "include" }),
  );
});

it("uses the dedicated safety and nutrition endpoints", async () => {
  const decision = { id: "1", outcome: "standard_automatic" };
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(decision))
    .mockResolvedValueOnce(Response.json(decision))
    .mockResolvedValueOnce(Response.json({ ...nutritionInput, currency: "IRR" }))
    .mockResolvedValueOnce(Response.json({ trains: false, source: "user_reported" }))
    .mockResolvedValueOnce(Response.json({ trains: false, source: "user_reported" }))
    .mockResolvedValueOnce(Response.json({ id: "estimate-1" }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ id: "estimate-1" }))
    .mockResolvedValueOnce(Response.json({ outcome: "success", plan: { id: "plan-1" } }))
    .mockResolvedValueOnce(Response.json({ id: "plan-1" }));

  await saveSafetyProfile(safetyInput);
  await getSafetyDecision();
  await saveNutritionProfile(nutritionInput);
  await saveStructuredExercise({ trains: false });
  await getStructuredExercise();
  await createNutritionEstimate();
  await getCurrentNutritionEstimate();
  await createWeeklyNutritionPlan();
  await getLatestWeeklyNutritionPlan();

  expect(fetch).toHaveBeenNthCalledWith(1, "/api/v1/nutrition/safety", expect.objectContaining({ method: "PUT" }));
  expect(fetch).toHaveBeenNthCalledWith(2, "/api/v1/nutrition/safety", expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(3, "/api/v1/nutrition/profile", expect.objectContaining({ method: "PUT" }));
  expect(fetch).toHaveBeenNthCalledWith(4, "/api/v1/nutrition/structured-exercise", expect.objectContaining({ method: "PUT" }));
  expect(fetch).toHaveBeenNthCalledWith(5, "/api/v1/nutrition/structured-exercise", expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(6, "/api/v1/nutrition/estimates", expect.objectContaining({ method: "POST" }));
  expect(fetch).toHaveBeenNthCalledWith(7, "/api/v1/nutrition/estimates/current", expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(8, "/api/v1/nutrition/plans", expect.objectContaining({ method: "POST" }));
  expect(fetch).toHaveBeenNthCalledWith(9, "/api/v1/nutrition/plans/latest", expect.objectContaining({ credentials: "include" }));
});

it("reads saved safety answers with no-store cache and treats only 404 as unrecorded", async () => {
  const savedProfile = {
    revision: 2,
    updated_at: "2026-12-01T10:00:00Z",
    ...safetyInput,
    decision: {
      id: "1",
      outcome: "standard_automatic",
      policy_version: "medical-condition-v1",
      reason_codes: [],
      requires_physician_review: false,
      can_continue_onboarding: true,
      message: "عالی",
      created_at: "2026-12-01T10:00:00Z",
    },
  };
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(savedProfile))
    .mockResolvedValueOnce(Response.json({ detail: { code: "SAFETY_DECISION_NOT_FOUND" } }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ detail: { code: "INTERNAL_SERVER_ERROR" } }, { status: 500 }));

  await expect(getSafetyProfile()).resolves.toEqual(savedProfile);
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    "/api/v1/nutrition/safety/profile",
    expect.objectContaining({ credentials: "include", method: "GET" }),
  );
  await expect(getSafetyProfile()).resolves.toBeNull();
  await expect(getSafetyProfile()).rejects.toMatchObject({ status: 500 });
});

it("uploads a catalogue food image as multipart form data", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({ image_url: "/media/food-catalogue/chicken.png" }),
  );
  const file = new File(["image"], "chicken.png", { type: "image/png" });

  await uploadCatalogueFoodImage("chicken-breast", file);

  const requestInit = vi.mocked(fetch).mock.calls[0]?.[1];
  expect(requestInit).toBeDefined();
  if (!requestInit) throw new Error("Expected upload request options");
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/admin/foods/chicken-breast/image",
    expect.objectContaining({ method: "POST", credentials: "include" }),
  );
  expect(requestInit.body).toBeInstanceOf(FormData);
  expect((requestInit.body as FormData).get("file")).toBe(file);
  expect(new Headers(requestInit.headers).has("Content-Type")).toBe(false);
});

it("fetches persisted food photo status and history", async () => {
  const queued = { id: "estimate/1", status: "queued" };
  const history = [queued];
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(queued))
    .mockResolvedValueOnce(Response.json(history));

  await expect(getFoodPhotoEstimate("estimate/1")).resolves.toEqual(queued);
  await expect(listFoodPhotoEstimates(12)).resolves.toEqual(history);

  expect(fetch).toHaveBeenNthCalledWith(
    1,
    "/api/v1/nutrition/tracking/photo-estimates/estimate%2F1",
    expect.objectContaining({ method: "GET", credentials: "include" }),
  );
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    "/api/v1/nutrition/tracking/photo-estimates?limit=12",
    expect.objectContaining({ method: "GET", credentials: "include" }),
  );
});

it("deletes a catalogue food through the admin endpoint", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));

  await deleteCatalogueFood("chicken-breast");

  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/admin/foods/chicken-breast",
    expect.objectContaining({ method: "DELETE", credentials: "include" }),
  );
  const requestInit = vi.mocked(fetch).mock.calls[0]?.[1];
  expect(requestInit?.body).toBeUndefined();
});

it("fetches the member meal catalogue without category filter", async () => {
  const fakeResponse = { items: [], categories: ["breakfast", "lunch"] };
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(fakeResponse));

  const result = await getMealCatalogue();

  expect(result).toEqual(fakeResponse);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/meal-catalogue",
    expect.objectContaining({ credentials: "include" }),
  );
});

it("searches the public combined nutrition catalogue options", async () => {
  const response = { items: [{
    target_type: "food", target_id: "food-1", name_fa: "مرغ", name_en: "Chicken",
    category: "poultry", image_url: null,
  }] };
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(response));

  await expect(getNutritionCatalogueOptions({ query: "مرغ", limit: 20 })).resolves.toEqual(response);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/catalogue-options?q=%D9%85%D8%B1%D8%BA&limit=20",
    expect.objectContaining({ credentials: "include" }),
  );
});

it("fetches the member meal catalogue with category query parameter", async () => {
  const fakeResponse = { items: [], categories: ["breakfast", "lunch"] };
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(fakeResponse));

  const result = await getMealCatalogue("breakfast");

  expect(result).toEqual(fakeResponse);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/meal-catalogue?category=breakfast",
    expect.objectContaining({ credentials: "include" }),
  );
});

it("fetches persisted feedback and explicit replacement candidates", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ feedback: { "meal-1": "liked" } }))
    .mockResolvedValueOnce(Response.json({ target_meal_id: "meal-1", options: [] }))
    .mockResolvedValueOnce(Response.json({ target_meal_id: "meal-1", target_food_id: "food-1", options: [] }));

  await getMealFeedback("plan-1");
  await getMealReplacementOptions("plan-1", "meal-1");
  await getFoodReplacementOptions("plan-1", "meal-1", "food-1");

  expect(fetch).toHaveBeenNthCalledWith(1, "/api/v1/nutrition/plans/plan-1/feedback", expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(2, "/api/v1/nutrition/plans/plan-1/meal-replacement-options?meal_id=meal-1", expect.objectContaining({ credentials: "include" }));
  expect(fetch).toHaveBeenNthCalledWith(3, "/api/v1/nutrition/plans/plan-1/food-replacement-options?meal_id=meal-1&food_id=food-1", expect.objectContaining({ credentials: "include" }));
});

it("downloads nutrition plan PDF blob", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response("%PDF-mock", {
      headers: { "Content-Type": "application/pdf" },
    }),
  );

  const result = await downloadNutritionPlanPdf("plan-999");

  expect(result.type).toBe("application/pdf");
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/nutrition/plans/plan-999/pdf",
    expect.objectContaining({ credentials: "include" }),
  );
});
