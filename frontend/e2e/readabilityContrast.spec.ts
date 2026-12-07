import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function measureContrast(locator: Locator, property: "color" | "placeholder" = "color"): Promise<number> {
  return locator.evaluate((el, prop) => {
    const isLight = document.documentElement.getAttribute("data-fitician-theme") === "light";
    const baseBg: [number, number, number] = isLight ? [245, 250, 248] : [2, 6, 7];
    function parseColor(raw: string): [number, number, number, number] {
      const match = raw.match(/rgba?\(([^)]+)\)/i);
      if (!match) return [0, 0, 0, 0];
      const parts = match[1].replace(/\s*\/\s*/, " ").trim().split(/[\s,]+/).map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    }
    function blendOver(fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] {
      const alpha = Math.max(0, Math.min(1, fg[3]));
      return [
        fg[0] * alpha + bg[0] * (1 - alpha),
        fg[1] * alpha + bg[1] * (1 - alpha),
        fg[2] * alpha + bg[2] * (1 - alpha),
      ];
    }
    const layers: Array<[number, number, number, number]> = [];
    let cur: Element | null = el;
    while (cur) {
      const p = parseColor(getComputedStyle(cur).backgroundColor);
      if (p[3] > 0) layers.push(p);
      cur = cur.parentElement;
    }
    let bg = baseBg;
    for (let i = layers.length - 1; i >= 0; i -= 1) bg = blendOver(layers[i], bg);
    const rawFg = prop === "placeholder"
      ? getComputedStyle(el, "::placeholder").color
      : getComputedStyle(el).color;
    const fg = blendOver(parseColor(rawFg), bg);
    const lum = (rgb: [number, number, number]) => {
      const [r, g, b] = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const l1 = lum(fg);
    const l2 = lum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }, property);
}

async function mockProfileSession(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({}),
  }));
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({
    status: 200,
    json: {
      id: "018f0000-0000-7000-8000-000000000001",
      email: "member@example.com",
      phone_number: null,
      created_at: "2026-07-24T00:00:00Z",
      is_admin: false,
    },
  }));
  await page.route("**/api/v1/profile/status", (route) => route.fulfill({
    status: 200,
    json: {
      user_id: "018f0000-0000-7000-8000-000000000001",
      product_mode: "both",
      completion_state: "both_ready",
    },
  }));
  await page.route("**/api/v1/entitlements/me", (route) => route.fulfill({
    status: 200,
    json: {
      primary_package: "complete_care",
      active_packages: ["complete_care"],
      trial: { active: false, ends_at: null },
      grants: [],
      entitlements: { granted: ["training.plan.generate", "nutrition.plan.generate", "body_analysis.run"], quotas: [] },
    },
  }));
  await page.route("**/api/v1/body-analysis/sessions**", (route) => route.fulfill({
    status: 200,
    json: { items: [] },
  }));
  await page.route("**/api/v1/profile", async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        user_id: "018f0000-0000-7000-8000-000000000001",
        display_name: "نگین رضایی",
        birth_date: "1996-05-14",
        sex: "female",
        height_cm: 168,
        current_weight_kg: 62,
        shoulder_circumference_cm: null,
        waist_circumference_cm: null,
        hip_circumference_cm: null,
        fitness_goal: "build_muscle",
        experience_level: "beginner",
        training_days_per_week: 3,
        training_location: "gym",
        home_training_setup: null,
        session_duration_minutes: 60,
        preferred_weekdays: [0, 2, 4],
        training_intensity: "moderate",
        priority_muscles: [],
        training_cautions: ["lower_back"],
        plan_duration_weeks: 4,
        physical_limitations: null,
        weight_measured_at: "2026-07-27T10:30:00Z",
        circumferences_measured_at: null,
        created_at: "2026-07-27T10:30:00Z",
        updated_at: "2026-07-27T10:30:00Z",
      },
    });
  });
  await page.route("**/api/v1/nutrition/profile", async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        id: "np-1",
        user_id: "018f0000-0000-7000-8000-000000000001",
        onboarding_status: "completed",
        physician_review_required: false,
        activity_level: "moderate",
        weekly_budget_irr: 3000000,
        individual_monthly_food_budget_irr: 13000000,
        currency: "IRR",
        main_meal_count_bucket: "three_main_meals",
        snack_count_bucket: "one_snack",
        meals_per_day: 4,
        dietary_pattern: "omnivore",
        target_weight_change_kg_per_week: 0.5,
        training_goal_mode: "build_muscle",
        favourite_catalogue_items: [
          { target_type: "food", target_id: "f1", name_fa: "تخم‌مرغ", name_en: "Egg", category: "protein", image_url: null },
          { target_type: "meal", target_id: "m1", name_fa: "عدسی", name_en: "Adasi", category: "breakfast", image_url: null },
        ],
        disliked_catalogue_items: [],
        allergy_catalogue_items: [],
        intolerance_catalogue_items: [],
        favourite_foods: [],
        disliked_foods: [],
        allergies: [],
        intolerances: [],
        religious_cultural_exclusions: ["بدون الکل"],
        foods_available_at_home: [],
        never_suggest_foods: [],
        refused_foods: [],
        cooking_skill: "basic",
        meal_preparation_preference: "self_cooked",
        supplied_meal_source: null,
        preferred_variety: "medium",
        maximum_meal_repetition_per_week: 2,
        accepts_leftovers: true,
        accepts_batch_cooking: true,
        work_shift_context: null,
        daily_check_in_enabled: false,
        preferred_check_in_time: null,
        safety: {
          medical_conditions: [],
          other_condition_detail: null,
          takes_medications: false,
          medications_detail: null,
          pregnant_or_lactating: false,
          history_of_disordered_eating: false,
          doctor_supervision_acknowledged: false,
        },
        created_at: "2026-08-05T12:00:00Z",
        updated_at: "2026-08-05T12:00:00Z",
      },
    });
  });
  await page.route("**/api/v1/nutrition/safety/profile", async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        revision: 1,
        updated_at: "2026-08-05T12:00:00Z",
        conditions: [],
        medications: [],
        dangerous_food_reaction_history: false,
        pregnant: false,
        breastfeeding: false,
        eating_disorder_diagnosed: false,
        eating_disorder_active_symptoms: false,
        emergency_or_danger_symptoms: false,
        complex_medication_food_interaction: false,
        physician_dietary_restrictions: null,
        other_relevant_condition: null,
        decision: {
          id: "safety-dec-1",
          outcome: "standard_automatic",
          policy_version: "medical-condition-v1",
          reason_codes: [],
          requires_physician_review: false,
          can_continue_onboarding: true,
          message: "عالی، می‌توانیم اطلاعات تغذیه‌ات را کامل کنیم.",
          created_at: "2026-08-05T12:00:00Z",
        },
      },
    });
  });
  await page.route("**/api/v1/nutrition/catalogue-options**", (route) => route.fulfill({
    status: 200,
    json: {
      items: [
        { target_type: "food", target_id: "f1", name_fa: "تخم‌مرغ", name_en: "Egg", category: "protein", image_url: null },
        { target_type: "meal", target_id: "m1", name_fa: "عدسی", name_en: "Adasi", category: "breakfast", image_url: null },
      ],
    },
  }));
}

for (const theme of ["light", "dark"] as const) {
  test(`physical limitations cards maintain high contrast in ${theme} theme`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript((value) => {
      localStorage.setItem("fitician.theme", value);
      localStorage.setItem("fitician.lang", "fa");
    }, theme);

    await page.goto("/get-started", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "برنامه تمرینی" }).click();
    await page.getByRole("button", { name: "ادامه" }).click();

    await page.getByRole("textbox", { name: "چی صدات کنم؟" }).fill("سارا");
    expect(await measureContrast(page.locator("input[name='display_name']"), "placeholder")).toBeGreaterThanOrEqual(3);
    await page.getByRole("button", { name: "ادامه" }).click();

    await page.getByRole("button", { name: "تاریخ تولد" }).click();
    await page.getByRole("option", { name: "۲۵", exact: true }).click();
    await page.getByRole("option", { name: "اردیبهشت", exact: true }).click();
    await page.getByRole("option", { name: "۱۳۷۹", exact: true }).click();
    await page.getByRole("button", { name: "انتخاب", exact: true }).click();
    await page.getByRole("button", { name: "ادامه" }).click();

    await page.getByRole("button", { name: "زن" }).click();
    await page.locator("input[name='height_cm']").fill("168");
    await page.locator("input[name='current_weight_kg']").fill("62");
    await page.getByRole("button", { name: "ادامه" }).click();

    await expect(page.getByRole("heading", { name: "هدفت از تمرین چیه؟" })).toBeVisible();
    await page.getByRole("button", { name: "عضله‌سازی", exact: true }).click();

    await expect(page.getByRole("heading", { name: "چقدر تجربه تمرین داری؟" })).toBeVisible();
    await page.getByRole("button", { name: "مبتدی (زیر ۶ ماه)" }).click();

    await page.locator("input[name='training_age_months']").fill("12");
    await page.getByRole("button", { name: "ادامه" }).click();
    await page.getByRole("button", { name: "۳ روز در هفته" }).click();
    await page.getByRole("button", { name: "باشگاه" }).click();
    await page.getByRole("button", { name: "۴۵ دقیقه" }).click();
    await page.getByRole("button", { name: "متوسط" }).click();
    await page.getByRole("button", { name: "سینه" }).click();

    await expect(page.getByRole("heading", { name: "درد، آسیب‌دیدگی یا محدودیت خاصی داری؟" })).toBeVisible();

    await page.getByRole("button", { name: /کمر/ }).click();

    const selectedCard = page.locator(".guided-choice-grid > button.is-selected").first();
    const unselectedCard = page.locator(".guided-choice-grid > button:not(.is-selected)").first();
    await expect(selectedCard).toBeVisible();
    await expect(unselectedCard).toBeVisible();

    expect(await measureContrast(selectedCard)).toBeGreaterThanOrEqual(4.5);
    expect(await measureContrast(unselectedCard)).toBeGreaterThanOrEqual(4.5);

    await mkdir("artifacts/contrast-check", { recursive: true });
    await page.screenshot({
      path: `artifacts/contrast-check/${testInfo.project.name}-${theme}-cautions.png`,
      fullPage: true,
    });
  });

  test(`food preferences icons, tags, placeholders, and save message maintain contrast in ${theme} theme`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.addInitScript((value) => {
      localStorage.setItem("fitician.theme", value);
      localStorage.setItem("fitician.lang", "fa");
    }, theme);
    await mockProfileSession(page);

    await page.goto("/profile", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "اطلاعات شخصی" })).toBeVisible();

    await page.getByLabel("نام نمایشی").fill("نگین رضایی جدید");
    await page.getByRole("button", { name: "ذخیره تغییرات" }).click();
    const personalSaved = page.locator(".profile-save-message--success");
    await expect(personalSaved).toBeVisible();
    expect(await measureContrast(personalSaved)).toBeGreaterThanOrEqual(4.5);

    await page.getByRole("button", { name: "بعدی" }).click();
    await expect(page.getByRole("heading", { name: "اطلاعات تمرینی" })).toBeVisible();
    await page.getByRole("button", { name: "بعدی" }).click();
    await expect(page.getByText("سلیقه غذایی", { exact: true })).toBeVisible();

    const fieldIcons = page.locator(".profile-field__icon-badge svg");
    expect(await fieldIcons.count()).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < (await fieldIcons.count()); i += 1) {
      expect(await measureContrast(fieldIcons.nth(i))).toBeGreaterThanOrEqual(3);
    }

    const chip = page.locator(".catalogue-target-picker__chip").first();
    const chipSub = page.locator(".catalogue-target-picker__chip-text small").first();
    await expect(chip).toBeVisible();
    await expect(chipSub).toBeVisible();
    expect(await measureContrast(chip)).toBeGreaterThanOrEqual(4.5);
    expect(await measureContrast(chipSub)).toBeGreaterThanOrEqual(4.5);

    const pickerInput = page.locator(".catalogue-target-picker__input").first();
    expect(await measureContrast(pickerInput, "placeholder")).toBeGreaterThanOrEqual(3);
    await pickerInput.click();
    const typeBadge = page.locator(".catalogue-target-picker__type-badge").first();
    await expect(typeBadge).toBeVisible();
    expect(await measureContrast(typeBadge)).toBeGreaterThanOrEqual(4.5);
    await pickerInput.press("Escape");

    await page.getByRole("button", { name: "ذخیره", exact: true }).click();
    const nutritionSaved = page.locator(".nutrition-details-form .profile-save-message--success");
    await expect(nutritionSaved).toBeVisible();
    await expect(nutritionSaved).toContainText("همه‌چی ثبت شد.");
    expect(await measureContrast(nutritionSaved)).toBeGreaterThanOrEqual(4.5);

    const safetyCard = page.locator(".nutrition-safety-status-card");
    await expect(safetyCard).toBeVisible();
    expect(await measureContrast(safetyCard)).toBeGreaterThanOrEqual(4.5);

    await nutritionSaved.scrollIntoViewIfNeeded();
    await mkdir("artifacts/contrast-check", { recursive: true });
    await page.screenshot({
      path: `artifacts/contrast-check/${testInfo.project.name}-${theme}-nutrition-saved.png`,
      fullPage: false,
    });
    await page.getByText("سلیقه غذایی", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `artifacts/contrast-check/${testInfo.project.name}-${theme}-nutrition-preferences.png`,
      fullPage: true,
    });
  });
}
