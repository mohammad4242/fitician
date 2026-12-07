import { expect, test, type Page } from "@playwright/test";

const estimatePayload = {
  id: "estimate-e2e-1",
  revision: 2,
  status: "active",
  policy_version: "nutrition-science-v1",
  formula_version: "mifflin-net-met-v1",
  confidence: "high",
  confidence_reasons: ["complete_anthropometrics"],
  is_stale: false,
  created_at: "2026-08-05T12:00:00Z",
  targets: {
    goal_calories: { unit: "kcal/day", minimum: null, preferred: 2100, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    tdee: { unit: "kcal/day", minimum: null, preferred: 2400, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    bmr: { unit: "kcal/day", minimum: null, preferred: 1600, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    activity_expenditure: { unit: "kcal/day", minimum: null, preferred: 800, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    protein: { unit: "g/day", minimum: 90, preferred: 120, preferred_maximum: 140, maximum: 160, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    carbohydrate: { unit: "g/day", minimum: 140, preferred: 210, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    fat: { unit: "g/day", minimum: 45, preferred: 68, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    saturated_fat: { unit: "g/day", minimum: null, preferred: null, preferred_maximum: null, maximum: 20, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    trans_fat: { unit: "g/day", minimum: null, preferred: null, preferred_maximum: null, maximum: 2, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    added_sugar: { unit: "g/day", minimum: null, preferred: null, preferred_maximum: null, maximum: 25, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    sodium: { unit: "mg/day", minimum: null, preferred: null, preferred_maximum: null, maximum: 2000, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    potassium: { unit: "mg/day", minimum: 3000, preferred: 3500, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    calcium: { unit: "mg/day", minimum: 800, preferred: 1000, preferred_maximum: null, maximum: 2500, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    iron: { unit: "mg/day", minimum: 8, preferred: 10, preferred_maximum: null, maximum: 45, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    vitamin_c: { unit: "mg/day", minimum: 75, preferred: 90, preferred_maximum: null, maximum: 2000, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    vitamin_d: { unit: "ug/day", minimum: 10, preferred: 15, preferred_maximum: null, maximum: 100, confidence: "high", source_ids: ["who"], explanation_codes: [] },
    fibre: { unit: "g/day", minimum: 25, preferred: 30, preferred_maximum: null, maximum: null, confidence: "high", source_ids: ["who"], explanation_codes: [] },
  },
  weekly_weight_rate: {
    requested_rate_kg_per_week: 0.4,
    recommended_rate_kg_per_week: 0.4,
    applied_rate_kg_per_week: 0.4,
    mode: "safe",
    daily_calorie_delta_kcal: -300,
    goal_direction: "lose",
    was_clamped: false,
    safety_floor_applied: false,
    safety_reason_codes: [],
    explanation_codes: [],
  },
  calorie_goal_note: "برآورد علمی لوکال",
  confidence_note: "اطلاعات کامل است.",
  disclaimers: [],
};

function makePlan(id: string, mealTitleFa: string, mealCode: string) {
  return {
    id,
    revision: 1,
    estimate_id: "estimate-e2e-1",
    nutrition_profile_id: "nut-prof-1",
    status: "active",
    lifecycle_status: "ready_to_start",
    review_status: "not_required",
    physician_approved: false,
    physician_review_required: false,
    physician_review_status: null,
    preference_refresh_required: false,
    physician_user_visible_notes: null,
    physician_change_summary: [],
    supersedes_plan_id: null,
    start_date: "2026-08-08",
    planner_policy_version: "weekly-planner-v1",
    planner_version: "deterministic-heuristic-v1",
    scientific_policy_version: "nutrition-science-v1",
    formula_version: "mifflin-net-met-v1",
    weekly_cost_irr: 8_200_000,
    weekly_budget_irr: 10_000_000,
    budget_status: "within_budget",
    warning_codes: [],
    explanation_codes: [],
    input_snapshot: {},
    price_snapshot: { currency: "IRR" },
    food_data_manifest: { catalogue_version: "test" },
    repair_actions: [],
    nutrients: {},
    days: Array.from({ length: 7 }, (_, index) => ({
      day_index: index,
      plan_date: `2026-08-${String(8 + index).padStart(2, "0")}`,
      nutrient_totals: { energy_kcal: 2100 },
      cost_irr: 1_000_000,
      meals: [{
        id: `meal-${id}-${index}`,
        catalogue_meal_id: "cat-1",
        catalogue_meal_category: "lunch",
        name_fa: mealTitleFa,
        name_en: mealTitleFa,
        meal_code: mealCode,
        image_url: null,
        slot_role: "main_meal",
        slot_index: 0,
        target_distribution: { goal_calories: 700 },
        nutrient_totals: { energy_kcal: 700 },
        cost_irr: 300_000,
        is_locked: false,
        foods: [],
      }],
    })),
    created_at: "2026-08-09T12:00:00Z",
  };
}

async function installIosPwaEnv(page: Page, theme: "dark" | "light") {
  await page.addInitScript((selectedTheme) => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1",
    });
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    const originalMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const result = originalMatchMedia(query);
      if (query === "(display-mode: standalone)") {
        Object.defineProperty(result, "matches", { configurable: true, value: true });
      }
      return result;
    };
    window.localStorage.setItem("fitician-theme", selectedTheme);
    document.documentElement.dataset.fiticianTheme = selectedTheme;
  }, theme);
}

test("iOS PWA WebKit flow covers first build double-tap, 201 empty, budget vs price, 409 refresh, timeout & rebuild preservation", async ({ page }) => {
  await installIosPwaEnv(page, "dark");

  let currentPlan: ReturnType<typeof makePlan> | null = null;
  let planPostCount = 0;
  let estimateReadCount = 0;
  let safetyReadCount = 0;
  let resolveFirstPendingPost: (() => void) | null = null;
  const plan1 = makePlan("plan-webkit-1", "جوجه کباب + برنج", "LU01");

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === "/api/v1/auth/me") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        id: "user-1", email: "member@example.com", phone_number: null, created_at: "2026-08-01T00:00:00Z", is_admin: false,
      }) });
    }
    if (path === "/api/v1/profile/status") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        user_id: "user-1", product_mode: "both", completion_state: "both_ready",
      }) });
    }
    if (path === "/api/v1/profile/timezone") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ timezone: "Asia/Tehran" }) });
    }
    if (path === "/api/v1/profile/shared") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        user_id: "user-1", product_mode: "both", display_name: "Test", birth_date: "1995-01-01",
        sex: "male", height_cm: 178, current_weight_kg: 76, fitness_goal: "lose_weight", weight_measured_at: null,
      }) });
    }
    if (path === "/api/v1/profile") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        user_id: "user-1", display_name: "Test", birth_date: "1995-01-01", sex: "male",
        height_cm: 178, current_weight_kg: 76, fitness_goal: "lose_weight", experience_level: "beginner",
        training_days_per_week: 3, training_location: "gym", available_equipment: ["barbell"],
        priority_muscles: [], session_duration_minutes: 60, training_intensity: "moderate",
        physical_limitations: null, training_cautions: [], plan_duration_weeks: 6,
      }) });
    }
    if (path === "/api/v1/entitlements/me") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        primary_package: "pro", active_packages: ["pro"],
        trial: { active: false, ends_at: null },
        entitlements: { granted: ["nutrition.plan.generate", "nutrition.plan.manage"], quotas: [] },
        grants: [],
      }) });
    }
    if (path === "/api/v1/products") {
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    }
    if (path === "/api/v1/nutrition/estimates/current") {
      estimateReadCount += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(estimatePayload) });
    }
    if (path === "/api/v1/nutrition/safety") {
      safetyReadCount += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        id: "safety-1", outcome: "eligible_standard_ai_plan", policy_version: "nutrition-safety-v1",
        reason_codes: [], requires_physician_review: false, can_continue_onboarding: true,
        message: "ایمن است.", created_at: "2026-08-01T00:00:00Z",
      }) });
    }
    if (path === "/api/v1/nutrition/profile") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        daily_activity_level: "moderate", individual_monthly_food_budget_irr: 80_000_000, budget_style: "strict",
      }) });
    }
    if (path === "/api/v1/nutrition/plans/latest" || path === "/api/v1/nutrition/plans/active") {
      if (currentPlan === null) {
        return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not found"}' });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(currentPlan) });
    }
    if (path === "/api/v1/nutrition/plan-bundles/latest") {
      return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not found"}' });
    }
    if (path.startsWith("/api/v1/nutrition/tracking/days/")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        entry_date: "2026-08-11", check_in_status: "not_recorded", plan_revision_id: null,
        data_status: "insufficient_data", actual_totals: {}, entries: [],
      }) });
    }
    if (path === "/api/v1/program-timeline/today") {
      return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"No timeline"}' });
    }
    if (path === "/api/v1/nutrition/plans" && method === "POST") {
      planPostCount += 1;
      const attempt = planPostCount;
      if (attempt === 1) {
        await new Promise<void>((resolve) => { resolveFirstPendingPost = resolve; });
        // 1) HTTP 201 without a plan
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            generation_id: "gen-empty-201",
            outcome: "success",
            reason_codes: [],
            warning_codes: [],
            plan: null,
          }),
        });
      }
      if (attempt === 2) {
        // 2) Budget failure
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            generation_id: "gen-budget-2",
            outcome: "infeasible",
            reason_codes: ["STRICT_BUDGET_EXCEEDED"],
            warning_codes: [],
            plan: null,
            comparison: { minimum_feasible_monthly_cost_irr: 84_000_000 },
          }),
        });
      }
      if (attempt === 3) {
        // 3) Price unavailability
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            generation_id: "gen-price-3",
            outcome: "live_price_unavailable",
            reason_codes: ["INSUFFICIENT_PRICE_COVERAGE"],
            warning_codes: [],
            plan: null,
          }),
        });
      }
      if (attempt === 4) {
        // 4) Real initial plan success
        currentPlan = plan1;
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            generation_id: "gen-success-4",
            outcome: "success",
            reason_codes: [],
            warning_codes: [],
            plan: plan1,
          }),
        });
      }
      if (attempt === 5) {
        // 5) 409 inputs changed during rebuild
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            detail: { code: "NUTRITION_GENERATION_INPUTS_CHANGED", message: "Inputs changed" },
          }),
        });
      }
      if (attempt === 6) {
        // 6) Aborted / dropped connection on rebuild -> must preserve plan1 and NOT retry
        return route.abort("failed");
      }
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not mocked"}' });
  });

  await page.goto("/nutrition-estimate");
  const buildButton = page.getByRole("button", { name: "ساخت برنامه تغذیه هفتگی" });
  await expect(buildButton).toBeVisible();

  // Rapid double-tap = single POST
  await buildButton.evaluate((el: HTMLButtonElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByTestId("nutrition-generation-card")).toBeVisible();
  expect(planPostCount).toBe(1);

  resolveFirstPendingPost?.();
  await expect(page.getByText("این بار نتونستم برنامه‌ات رو بسازم.")).toBeVisible();
  await expect(page.getByTestId("nutrition-generation-tracking-id")).toHaveText("gen-empty-201");
  await expect(page.getByTestId("nutrition-generation-card")).toHaveCount(0);

  // Switch to Light theme dynamically and verify Budget failure + minimum cost + RTL notice readable
  await page.evaluate(() => { document.documentElement.dataset.fiticianTheme = "light"; });
  await page.getByRole("button", { name: "ساخت برنامه تغذیه هفتگی" }).click();
  await expect(page.getByText("با بودجه‌ای که گفتی، نتونستم یه برنامهٔ مناسب برات بچینم 🥲")).toBeVisible();
  await expect(page.getByText("کم‌هزینه‌ترین گزینه‌ای که پیدا کردم، حدود ۸٬۴۰۰٬۰۰۰ تومن در ماهه.")).toBeVisible();
  await expect(page.getByRole("button", { name: "بررسی بودجه" })).toBeVisible();

  // Price unavailability must NOT show budget action
  await page.getByRole("button", { name: "ساخت برنامه تغذیه هفتگی" }).click();
  await expect(page.getByText("قیمت معتبرِ بعضی مواد غذایی رو ندارم. بعداً دوباره امتحان کن.")).toBeVisible();
  await expect(page.getByRole("button", { name: "تلاش دوباره" })).toBeVisible();
  await expect(page.getByRole("button", { name: "بررسی بودجه" })).toHaveCount(0);

  // Real initial plan creation via "تلاش دوباره"
  await page.getByRole("button", { name: "تلاش دوباره" }).click();
  const planSection = page.locator("details.weekly-plan__section").first();
  await expect(planSection).toBeVisible();
  if (!(await planSection.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await planSection.locator("> summary").click();
  }
  await expect(page.getByText("LU01 — جوجه کباب + برنج")).toBeVisible();

  // Rebuild hits 409 NUTRITION_GENERATION_INPUTS_CHANGED
  const rebuildBtn = page.getByRole("button", { name: "ساخت مجدد برنامه" });
  const estimateBefore409 = estimateReadCount;
  const safetyBefore409 = safetyReadCount;
  await rebuildBtn.click();
  await expect(page.getByText("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.")).toBeVisible();

  // Click "ساخت با اطلاعات جدید" -> reloads fresh inputs BEFORE 6th POST, which aborts without 2nd retry
  await page.getByRole("button", { name: "ساخت با اطلاعات جدید" }).click();
  await expect(page.getByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeVisible();
  expect(estimateReadCount).toBeGreaterThan(estimateBefore409);
  expect(safetyReadCount).toBeGreaterThan(safetyBefore409);
  expect(planPostCount).toBe(6);

  // Previous plan stays intact + RTL + safe-area bottom padding preserved
  await expect(page.getByText("LU01 — جوجه کباب + برنج")).toBeVisible();
  const dir = await page.locator("main.nutrition-estimate-page").getAttribute("dir");
  expect(dir).toBe("rtl");
  const bottomPad = await page.locator("main.nutrition-estimate-page").evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingBottom));
  expect(bottomPad).toBeGreaterThanOrEqual(80);
});
