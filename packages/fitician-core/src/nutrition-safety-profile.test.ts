import { describe, expect, it } from "vitest";

import type { NutritionProfile, SafetyProfileResponse } from "./nutrition.js";
import {
  buildAllergyIntoleranceUpdateInput,
  emptySafetyEditorState,
  safetyEditorStateFromProfile,
  safetyInputFromEditorState,
} from "./nutrition-safety-profile.js";

describe("nutrition safety profile helpers", () => {
  it("preserves condition details and medication dosage/notes across round-trip edits", () => {
    const profile: SafetyProfileResponse = {
      revision: 3,
      updated_at: "2026-12-01T10:00:00Z",
      conditions: [
        { code: "lipid_disorder", details: "تحت کنترل آزمایش" },
        { code: "controlled_hypertension", details: null },
      ],
      medications: [
        { name: "آتورواستاتین", dosage: "۲۰ میلی‌گرم", notes: "مصرف شب" },
      ],
      dangerous_food_reaction_history: true,
      pregnant: false,
      breastfeeding: false,
      eating_disorder_diagnosed: false,
      eating_disorder_active_symptoms: false,
      emergency_or_danger_symptoms: false,
      complex_medication_food_interaction: false,
      physician_dietary_restrictions: "کاهش نمک",
      other_relevant_condition: "سابقه حساسیت قدیمی",
      decision: {
        id: "dec-3",
        outcome: "physician_manual_plan_required",
        policy_version: "medical-condition-v1",
        reason_codes: ["dangerous_food_reaction_history"],
        requires_physician_review: true,
        can_continue_onboarding: false,
        message: "برای حفظ ایمنی، برنامه غذایی باید توسط پزشک فیتیشن تنظیم شود.",
        created_at: "2026-12-01T10:00:00Z",
      },
    };

    const editor = safetyEditorStateFromProfile(profile);
    expect(editor.conditions).toEqual(["lipid_disorder", "controlled_hypertension"]);
    expect(editor.flags.dangerous_food_reaction_history).toBe(true);
    expect(editor.physician_dietary_restrictions).toBe("کاهش نمک");

    const updatedEditor = {
      ...editor,
      medicationsText: "آتورواستاتین، متفورمین",
      flags: { ...editor.flags, dangerous_food_reaction_history: false },
    };

    const payload = safetyInputFromEditorState(updatedEditor, profile.revision);
    expect(payload.expected_revision).toBe(3);
    expect(payload.dangerous_food_reaction_history).toBe(false);
    expect(payload.conditions).toEqual([
      { code: "lipid_disorder", details: "تحت کنترل آزمایش" },
      { code: "controlled_hypertension", details: null },
    ]);
    expect(payload.medications).toEqual([
      { name: "آتورواستاتین", dosage: "۲۰ میلی‌گرم", notes: "مصرف شب" },
      { name: "متفورمین", dosage: null, notes: null },
    ]);
  });

  it("uses expected_revision=0 when starting from an unrecorded state", () => {
    const empty = emptySafetyEditorState();
    const payload = safetyInputFromEditorState(empty, 0);
    expect(payload.expected_revision).toBe(0);
    expect(payload.conditions).toEqual([]);
    expect(payload.medications).toEqual([]);
  });

  it("updates only allergy and intolerance items without altering budget or other preferences", () => {
    const baseline: NutritionProfile = {
      user_id: "user-1",
      onboarding_status: "completed",
      currency: "IRR",
      weekly_budget_irr: 3_000_000,
      physician_review_required: false,
      created_at: "2026-10-01T10:00:00Z",
      updated_at: "2026-10-01T10:00:00Z",
      daily_activity_level: "moderate",
      individual_monthly_food_budget_irr: 13_000_000,
      budget_style: "strict",
      meals_per_day: 3,
      snacks_per_day: 1,
      main_meal_count_bucket: "three_main_meals",
      snack_count_bucket: "one_snack",
      preferred_plan_start_day: "saturday",
      dietary_pattern: "omnivore",
      favourite_foods: [],
      disliked_foods: [],
      allergies: [],
      intolerances: [],
      favourite_catalogue_items: [
        {
          target_type: "food",
          target_id: "food-rice",
          name_fa: "برنج",
          name_en: "Rice",
          category: "grains",
          image_url: null,
        },
      ],
      disliked_catalogue_items: [
        {
          target_type: "food",
          target_id: "food-liver",
          name_fa: "جگر",
          name_en: "Liver",
          category: "protein",
          image_url: null,
        },
      ],
      allergy_catalogue_items: [
        {
          target_type: "food",
          target_id: "food-peanut",
          name_fa: "بادام زمینی",
          name_en: "Peanut",
          category: "nuts",
          image_url: null,
          details: "شدید",
        },
      ],
      intolerance_catalogue_items: [],
      religious_cultural_exclusions: ["الکل"],
      work_shift_context: "شب‌کار",
      daily_check_in_enabled: true,
      preferred_check_in_time: "21:00:00",
      target_weight_change_kg_per_week: 0.5,
      weight_rate_mode: "safe",
    };

    const nextAllergies = [
      ...(baseline.allergy_catalogue_items ?? []),
    ];
    const nextIntolerances = [
      {
        target_type: "food" as const,
        target_id: "food-milk",
        name_fa: "شیر",
        name_en: "Milk",
        category: "dairy",
        image_url: null,
        details: "عدم تحمل لاکتوز",
      },
    ];

    const payload = buildAllergyIntoleranceUpdateInput(baseline, nextAllergies, nextIntolerances);
    expect(payload.individual_monthly_food_budget_irr).toBe(13_000_000);
    expect(payload.budget_style).toBe("strict");
    expect(payload.favourite_catalogue_items).toEqual([{ target_type: "food", target_id: "food-rice" }]);
    expect(payload.disliked_catalogue_items).toEqual([{ target_type: "food", target_id: "food-liver" }]);
    expect(payload.religious_cultural_exclusions).toEqual(["الکل"]);
    expect(payload.work_shift_context).toBe("شب‌کار");
    expect(payload.allergy_catalogue_items).toEqual([
      { target_type: "food", target_id: "food-peanut", details: "شدید" },
    ]);
    expect(payload.intolerance_catalogue_items).toEqual([
      { target_type: "food", target_id: "food-milk", details: "عدم تحمل لاکتوز" },
    ]);
  });
});
