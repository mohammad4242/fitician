
import { bilingualCopy } from "../../shared/useBilingualCopy";
import { irrToRoundedToman } from "./money";
import type { PlanComparison, WeeklyPlan } from "./types";

function formatTomanOrMillion(
  irr: number,
  language: "fa" | "en",
  numberFormatter: Intl.NumberFormat,
): string {
  const toman = irrToRoundedToman(irr);
  if (toman >= 1_000_000) {
    const millions = toman / 1_000_000;
    const formatted = numberFormatter.format(millions);
    return language === "en" ? `${formatted} million Toman` : `${formatted} میلیون تومان`;
  }
  return language === "en" ? `${numberFormatter.format(toman)} Toman` : `${numberFormatter.format(toman)} تومان`;
}

function extractPlanMacroAverages(plan?: WeeklyPlan | null) {
  if (!plan) return null;
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let daysCount = 0;

  if (plan.days && plan.days.length > 0) {
    daysCount = plan.days.length;
    for (const day of plan.days) {
      calories += day.nutrient_totals?.energy_kcal ?? 0;
      protein += day.nutrient_totals?.protein_g ?? 0;
      carbs += day.nutrient_totals?.carbohydrate_g ?? 0;
      fat += day.nutrient_totals?.total_fat_g ?? (day.nutrient_totals?.fat_g ?? 0);
    }
  }

  const nutrientCal = plan.nutrients?.energy_kcal?.planned ?? plan.nutrients?.goal_calories?.planned;
  const nutrientProt = plan.nutrients?.protein_g?.planned ?? plan.nutrients?.protein?.planned;
  const nutrientCarb = plan.nutrients?.carbohydrate_g?.planned ?? plan.nutrients?.carbohydrate?.planned;
  const nutrientFat = plan.nutrients?.total_fat_g?.planned ?? plan.nutrients?.total_fat?.planned;

  const avgCalories =
    daysCount > 0 && calories > 0
      ? Math.round(calories / daysCount)
      : (nutrientCal != null ? Math.round(nutrientCal) : null);
  const avgProtein =
    daysCount > 0 && protein > 0
      ? Math.round((protein / daysCount) * 10) / 10
      : (nutrientProt != null ? Math.round(nutrientProt * 10) / 10 : null);
  const avgCarbs =
    daysCount > 0 && carbs > 0
      ? Math.round(carbs / daysCount)
      : (nutrientCarb != null ? Math.round(nutrientCarb * 10) / 10 : null);
  const avgFat =
    daysCount > 0 && fat > 0
      ? Math.round(fat / daysCount)
      : (nutrientFat != null ? Math.round(nutrientFat * 10) / 10 : null);

  return {
    calories: avgCalories,
    protein: avgProtein,
    carbs: avgCarbs,
    fat: avgFat,
  };
}

export function PlanComparisonSection({
  budgetPlan,
  bundleId,
  canManagePlan,
  comparison,
  idealPlan,
  isSelectingPlan,
  language,
  onSelectPlan,
  selectedPlanRole = null,
}: {
  budgetPlan?: WeeklyPlan | null;
  bundleId?: string | null;
  canManagePlan: boolean;
  comparison: PlanComparison;
  idealPlan?: WeeklyPlan | null;
  isSelectingPlan?: boolean;
  language: "fa" | "en";
  onSelectPlan?: (role: "budget" | "ideal") => void;
  selectedPlanRole?: "budget" | "ideal" | null;
}) {
  const l = bilingualCopy(language === "en");
  const number = new Intl.NumberFormat(language === "en" ? "en-US" : "fa-IR", {
    maximumFractionDigits: 1,
  });

  const budgetMacros = extractPlanMacroAverages(budgetPlan);
  const idealMacros = extractPlanMacroAverages(idealPlan);

  const proteinBudgetVal = comparison.protein_gap?.budget_value ?? budgetMacros?.protein ?? null;
  const proteinIdealVal = comparison.protein_gap?.ideal_value ?? idealMacros?.protein ?? null;
  const proteinTargetVal =
    comparison.protein_gap?.target_value ??
    proteinIdealVal ??
    idealPlan?.nutrients?.protein?.preferred ??
    budgetPlan?.nutrients?.protein?.preferred ??
    null;
  const proteinDifference =
    comparison.protein_gap?.difference ??
    (proteinIdealVal != null && proteinBudgetVal != null ? proteinIdealVal - proteinBudgetVal : null);

  const calorieBudgetVal = comparison.calorie_gap?.budget_value ?? budgetMacros?.calories ?? null;
  const calorieIdealVal = comparison.calorie_gap?.ideal_value ?? idealMacros?.calories ?? null;
  const calorieTargetVal =
    comparison.calorie_gap?.target_value ??
    idealPlan?.nutrients?.goal_calories?.preferred ??
    budgetPlan?.nutrients?.goal_calories?.preferred ??
    null;

  const carbBudgetVal = comparison.carbohydrate_gap?.budget_value ?? budgetMacros?.carbs ?? null;
  const carbIdealVal = comparison.carbohydrate_gap?.ideal_value ?? idealMacros?.carbs ?? null;
  const carbTargetVal =
    comparison.carbohydrate_gap?.target_value ??
    idealPlan?.nutrients?.carbohydrate?.preferred ??
    budgetPlan?.nutrients?.carbohydrate?.preferred ??
    null;

  const fatBudgetVal = comparison.fat_gap?.budget_value ?? budgetMacros?.fat ?? null;
  const fatIdealVal = comparison.fat_gap?.ideal_value ?? idealMacros?.fat ?? null;
  const fatTargetVal =
    comparison.fat_gap?.target_value ??
    idealPlan?.nutrients?.total_fat?.preferred ??
    budgetPlan?.nutrients?.total_fat?.preferred ??
    null;

  const budgetMonthlyCost =
    comparison.budget_plan_monthly_cost_irr ??
    (budgetPlan?.weekly_cost_irr ? Math.round((budgetPlan.weekly_cost_irr * 30) / 7) : null);
  const idealMonthlyCost =
    comparison.ideal_plan_monthly_cost_irr ??
    (idealPlan?.weekly_cost_irr ? Math.round((idealPlan.weekly_cost_irr * 30) / 7) : null);

  return (
    <section className="nutrition-plan-comparison-card" aria-label={l("مقایسه و انتخاب برنامه‌ها", "Plan comparison and selection")}>
      <header className="nutrition-plan-comparison-header">
        <div className="nutrition-plan-comparison-title-wrap">
          <span className="nutrition-plan-comparison-icon" aria-hidden="true">📊</span>
          <div>
            <h3>{l("مقایسه و انتخاب برنامه تغذیه", "Nutrition Plan Comparison & Selection")}</h3>
            <p className="nutrition-plan-comparison-subtitle">
              {l(
                "هزینه، کالری و پروتئین دو برنامه رو مقایسه کن و ببین کدوم برای اجرا مناسب‌تره.",
                "Review differences in cost, calories, and protein between both plans and select your active plan."
              )}
            </p>
          </div>
        </div>
        {comparison.show_ideal_plan && (
          <span className="nutrition-plan-comparison-badge">
            {l("۲ برنامه محاسبه‌شده", "2 Computed Plans")}
          </span>
        )}
      </header>

      {comparison.show_ideal_plan && Boolean(bundleId) && Boolean(onSelectPlan) && (
        <div className="nutrition-bundle-selection-area">
          {!canManagePlan && <p className="nutrition-bundle-selection-prompt" role="status">{l("برای انتخاب نسخه نهایی، دسترسی مدیریت برنامه تغذیه لازم است.", "Nutrition plan management access is required to select the final version.")}</p>}
          {selectedPlanRole === null && (
            <div className="nutrition-bundle-selection-prompt" role="status">
              <span className="nutrition-bundle-selection-prompt__icon" aria-hidden="true">👉</span>
              <strong>
                {l(
                  "دو نسخه از برنامه‌ات آماده‌ست. یکی رو برای فعال‌کردن انتخاب کن.",
                  "Two plan versions are ready. Please select one of the options below to activate it:"
                )}
              </strong>
            </div>
          )}

          <div className="nutrition-bundle-selection-cards">
            {/* Card 1: Budget Plan */}
            <div
              className={`nutrition-bundle-card nutrition-bundle-card--budget ${selectedPlanRole === "budget" ? "is-selected" : ""}`}
            >
              <div className="nutrition-bundle-card__top-bar">
                <span className="nutrition-bundle-card__tag nutrition-bundle-card__tag--budget">
                  {l("متناسب با جیب شما", "Matches Your Budget")}
                </span>
                {selectedPlanRole === "budget" && (
                  <span className="nutrition-bundle-card__badge">
                    <span className="nutrition-bundle-card__badge-dot" aria-hidden="true" />
                    {l("برنامه فعلی‌ات", "Active Plan")}
                  </span>
                )}
              </div>

              <div className="nutrition-bundle-card__header">
                <div className="nutrition-bundle-card__title-group">
                  <h4 className="nutrition-bundle-card__title">{l("برنامه با بودجه شما", "Plan with Your Budget")}</h4>
                  <p className="nutrition-bundle-card__subtitle">
                    {l("بهترین کیفیت و رعایت کف علمی دقیقاً داخل سقف بودجه شما", "Best quality meeting scientific baseline within your budget")}
                  </p>
                </div>
              </div>

              <div className="nutrition-bundle-card__cost-block">
                <span className="nutrition-bundle-card__cost-label">{l("هزینه ماهیانه:", "Monthly cost:")}</span>
                <strong className="nutrition-bundle-card__cost-val">
                  {budgetMonthlyCost != null
                    ? formatTomanOrMillion(budgetMonthlyCost, language, number)
                    : "—"}
                </strong>
                <span className="nutrition-bundle-card__cost-sub">
                  {l("کاملاً داخل سقف بودجه تعیین‌شده", "Strictly within your monthly budget")}
                </span>
              </div>

              <div className="nutrition-bundle-card__macros">
                <div className="nutrition-bundle-card__macro-box nutrition-bundle-card__macro-box--protein">
                  <span className="macro-box-label">🥩 {l("پروتئین روزانه", "Daily Protein")}</span>
                  <strong className="macro-box-val">
                    {proteinBudgetVal != null ? `${number.format(proteinBudgetVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("کف استاندارد سلامت", "Scientific baseline")}</span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🔥 {l("کالری روزانه", "Calories")}</span>
                  <strong className="macro-box-val">
                    {calorieBudgetVal != null ? `${number.format(calorieBudgetVal)} kcal` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("نیاز پایه بدن", "Baseline demand")}</span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🌾 {l("کربوهیدرات", "Carbs")}</span>
                  <strong className="macro-box-val">
                    {carbBudgetVal != null ? `${number.format(carbBudgetVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("تأمین انرژی", "Energy supply")}</span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🥑 {l("چربی مفید", "Fat")}</span>
                  <strong className="macro-box-val">
                    {fatBudgetVal != null ? `${number.format(fatBudgetVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("سلامت هورمونی", "Hormonal health")}</span>
                </div>
              </div>

              <ul className="nutrition-bundle-card__features" aria-label={l("مزایای برنامه بودجه‌ای", "Budget plan advantages")}>
                <li>✔️ {l("رعایت ۱۰۰٪ حداقل‌های بیولوژیک و کف ایمنی سلامت", "100% compliant with metabolic & safety floors")}</li>
                <li>✔️ {l("مدیریت دقیق هزینه‌ها بدون ایجاد هرگونه فشار مالی", "Strict cost management with zero financial pressure")}</li>
                <li>✔️ {l("استفاده از به‌صرفه‌ترین مواد غذایی غنی از ریزمغذی‌ها", "Most cost-effective nutrient-dense whole foods")}</li>
              </ul>

              <button
                className={selectedPlanRole === "budget" ? "secondary-button is-active nutrition-bundle-card__action" : "primary-button nutrition-bundle-card__action"}
                disabled={!canManagePlan || selectedPlanRole === "budget" || isSelectingPlan}
                onClick={() => onSelectPlan?.("budget")}
                type="button"
              >
                {selectedPlanRole === "budget" ? `✓ ${l("برنامه فعلی‌ات", "Active Plan")}` : l("انتخاب این برنامه", "Select this plan")}
              </button>
            </div>

            {/* Card 2: Ideal Plan */}
            <div
              className={`nutrition-bundle-card nutrition-bundle-card--ideal ${selectedPlanRole === "ideal" ? "is-selected" : ""}`}
            >
              <div className="nutrition-bundle-card__top-bar">
                <span className="nutrition-bundle-card__tag nutrition-bundle-card__tag--ideal">
                  {l("پیشنهاد حرفه‌ای ورزشی", "Athletic & Performance")}
                </span>
                {selectedPlanRole === "ideal" && (
                  <span className="nutrition-bundle-card__badge">
                    <span className="nutrition-bundle-card__badge-dot" aria-hidden="true" />
                    {l("برنامه فعلی‌ات", "Active Plan")}
                  </span>
                )}
              </div>

              <div className="nutrition-bundle-card__header">
                <div className="nutrition-bundle-card__title-group">
                  <h4 className="nutrition-bundle-card__title">{l("برنامه ایده‌آل", "Ideal Plan")}</h4>
                  <p className="nutrition-bundle-card__subtitle">
                    {l("پروتئین بالاتر، تنوع بیشتر و تطابق کامل با اهداف ورزشی", "Higher protein, greater variety, optimal goal attainment")}
                  </p>
                </div>
              </div>

              <div className="nutrition-bundle-card__cost-block">
                <span className="nutrition-bundle-card__cost-label">{l("هزینه ماهیانه:", "Monthly cost:")}</span>
                <strong className="nutrition-bundle-card__cost-val nutrition-bundle-card__cost-val--ideal">
                  {idealMonthlyCost != null
                    ? formatTomanOrMillion(idealMonthlyCost, language, number)
                    : "—"}
                </strong>
                <span className="nutrition-bundle-card__cost-sub">
                  {comparison.monthly_cost_gap_irr != null
                    ? `+${formatTomanOrMillion(comparison.monthly_cost_gap_irr, language, number)} ${l("بیشتر از بودجه ماهانه", "above monthly budget")}`
                    : l("سرمایه‌گذاری روی تناسب‌اندام", "Investment in your physique")}
                </span>
              </div>

              <div className="nutrition-bundle-card__macros">
                <div className="nutrition-bundle-card__macro-box nutrition-bundle-card__macro-box--protein nutrition-bundle-card__macro-box--ideal">
                  <span className="macro-box-label">🥩 {l("پروتئین روزانه", "Daily Protein")}</span>
                  <strong className="macro-box-val">
                    {proteinIdealVal != null ? `${number.format(proteinIdealVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">
                    {proteinTargetVal != null ? `${l("پوشش هدف", "Goal met")} (${number.format(proteinTargetVal)} g)` : l("پروتئین حداکثری", "Max protein")}
                  </span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🔥 {l("کالری روزانه", "Calories")}</span>
                  <strong className="macro-box-val">
                    {calorieIdealVal != null ? `${number.format(calorieIdealVal)} kcal` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("هدف ایده‌آل", "Target")}</span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🌾 {l("کربوهیدرات", "Carbs")}</span>
                  <strong className="macro-box-val">
                    {carbIdealVal != null ? `${number.format(carbIdealVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("سوخت تمرین", "Workout fuel")}</span>
                </div>
                <div className="nutrition-bundle-card__macro-box">
                  <span className="macro-box-label">🥑 {l("چربی مفید", "Fat")}</span>
                  <strong className="macro-box-val">
                    {fatIdealVal != null ? `${number.format(fatIdealVal)} g` : "—"}
                  </strong>
                  <span className="macro-box-note">{l("کیفیت بالاتر", "Higher quality")}</span>
                </div>
              </div>

              <ul className="nutrition-bundle-card__features" aria-label={l("مزایای برنامه ایده‌آل", "Ideal plan advantages")}>
                <li>🚀 {l("پروتئین بالاتر برای ریکاوری سریع‌تر و عضله‌سازی بهتر", "Higher protein for faster muscular recovery & hypertrophy")}</li>
                <li>🥗 {l("تنوع غذایی بیشتر و استفاده از منابع پروتئینی مرغوب‌تر", "Greater meal variety & premium protein selections")}</li>
                <li>🎯 {l("دستیابی کامل به اهداف ورزشی بدون محدودیت بودجه", "Full goal attainment with zero financial compromise")}</li>
              </ul>

              <button
                className={selectedPlanRole === "ideal" ? "secondary-button is-active nutrition-bundle-card__action" : "primary-button nutrition-bundle-card__action"}
                disabled={!canManagePlan || selectedPlanRole === "ideal" || isSelectingPlan}
                onClick={() => onSelectPlan?.("ideal")}
                type="button"
              >
                {selectedPlanRole === "ideal" ? `✓ ${l("برنامه فعلی‌ات", "Active Plan")}` : l("انتخاب این برنامه", "Select this plan")}
              </button>
            </div>
          </div>
        </div>
      )}

      {comparison.show_ideal_plan ? (
        <div className="nutrition-plan-comparison-dual-content">
          <div className="nutrition-plan-comparison-table-wrap">
            <h4 className="nutrition-plan-comparison-section-subtitle">
              {l("جدول مقایسه دقیق شاخص‌ها", "Detailed Metric Comparison Table")}
            </h4>
            <table className="nutrition-plan-comparison-table">
              <thead>
                <tr>
                  <th scope="col">{l("شاخص", "Metric")}</th>
                  <th scope="col">{l("هدف / بودجه شما", "Your Target / Budget")}</th>
                  <th scope="col">{l("برنامه با بودجه شما", "Plan with Your Budget")}</th>
                  <th scope="col">{l("برنامه ایده‌آل", "Ideal Plan")}</th>
                </tr>
              </thead>
              <tbody>
                {/* Row 1: Monthly Cost */}
                <tr>
                  <td className="nutrition-comparison-table__metric-cell">
                    <span className="metric-icon" aria-hidden="true">💰</span>
                    <span>{l("هزینه ماهیانه", "Monthly Cost")}</span>
                  </td>
                  <td>
                    <span className="comparison-table__target-badge">
                      {formatTomanOrMillion(comparison.user_monthly_budget_irr, language, number)}
                    </span>
                  </td>
                  <td>
                    <strong className="comparison-table__val">
                      {budgetMonthlyCost != null
                        ? formatTomanOrMillion(budgetMonthlyCost, language, number)
                        : "—"}
                    </strong>
                  </td>
                  <td>
                    <strong className="comparison-table__val comparison-table__val--ideal">
                      {idealMonthlyCost != null
                        ? formatTomanOrMillion(idealMonthlyCost, language, number)
                        : "—"}
                    </strong>
                  </td>
                </tr>

                {/* Row 2: Daily Protein (Highlighted) */}
                <tr className="nutrition-comparison-table__row--protein">
                  <td className="nutrition-comparison-table__metric-cell">
                    <span className="metric-icon" aria-hidden="true">🥩</span>
                    <strong>{l("پروتئین روزانه", "Daily Protein")}</strong>
                  </td>
                  <td>
                    <span className="comparison-table__target-badge comparison-table__target-badge--protein">
                      {proteinTargetVal != null
                        ? `${number.format(proteinTargetVal)} ${l("گرم/روز", "g/day")}`
                        : (proteinIdealVal != null ? `${number.format(proteinIdealVal)} ${l("گرم/روز", "g/day")}` : "—")}
                    </span>
                  </td>
                  <td>
                    <strong className="comparison-table__val">
                      {proteinBudgetVal != null ? `${number.format(proteinBudgetVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                  <td>
                    <strong className="comparison-table__val comparison-table__val--ideal">
                      {proteinIdealVal != null ? `${number.format(proteinIdealVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                </tr>

                {/* Row 3: Daily Calories */}
                <tr>
                  <td className="nutrition-comparison-table__metric-cell">
                    <span className="metric-icon" aria-hidden="true">🔥</span>
                    <span>{l("کالری روزانه", "Daily Calories")}</span>
                  </td>
                  <td>
                    <span className="comparison-table__target-badge">
                      {calorieTargetVal != null
                        ? `${number.format(calorieTargetVal)} ${l("کیلوکالری", "kcal")}`
                        : "—"}
                    </span>
                  </td>
                  <td>
                    <strong className="comparison-table__val">
                      {calorieBudgetVal != null ? `${number.format(calorieBudgetVal)} ${l("کیلوکالری", "kcal")}` : "—"}
                    </strong>
                  </td>
                  <td>
                    <strong className="comparison-table__val comparison-table__val--ideal">
                      {calorieIdealVal != null ? `${number.format(calorieIdealVal)} ${l("کیلوکالری", "kcal")}` : "—"}
                    </strong>
                  </td>
                </tr>

                {/* Row 4: Daily Carbohydrate */}
                <tr>
                  <td className="nutrition-comparison-table__metric-cell">
                    <span className="metric-icon" aria-hidden="true">🌾</span>
                    <span>{l("کربوهیدرات روزانه", "Daily Carbs")}</span>
                  </td>
                  <td>
                    <span className="comparison-table__target-badge">
                      {carbTargetVal != null
                        ? `${number.format(carbTargetVal)} ${l("گرم/روز", "g/day")}`
                        : "—"}
                    </span>
                  </td>
                  <td>
                    <strong className="comparison-table__val">
                      {carbBudgetVal != null ? `${number.format(carbBudgetVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                  <td>
                    <strong className="comparison-table__val comparison-table__val--ideal">
                      {carbIdealVal != null ? `${number.format(carbIdealVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                </tr>

                {/* Row 5: Daily Fat */}
                <tr>
                  <td className="nutrition-comparison-table__metric-cell">
                    <span className="metric-icon" aria-hidden="true">🥑</span>
                    <span>{l("چربی روزانه", "Daily Fat")}</span>
                  </td>
                  <td>
                    <span className="comparison-table__target-badge">
                      {fatTargetVal != null
                        ? `${number.format(fatTargetVal)} ${l("گرم/روز", "g/day")}`
                        : "—"}
                    </span>
                  </td>
                  <td>
                    <strong className="comparison-table__val">
                      {fatBudgetVal != null ? `${number.format(fatBudgetVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                  <td>
                    <strong className="comparison-table__val comparison-table__val--ideal">
                      {fatIdealVal != null ? `${number.format(fatIdealVal)} ${l("گرم/روز", "g/day")}` : "—"}
                    </strong>
                  </td>
                </tr>

                {/* Row 6: Meal Variety (if available) */}
                {(comparison.unique_meal_count_budget != null || comparison.unique_meal_count_ideal != null) && (
                  <tr>
                    <td className="nutrition-comparison-table__metric-cell">
                      <span className="metric-icon" aria-hidden="true">🥗</span>
                      <span>{l("تنوع وعده‌ها", "Meal Variety")}</span>
                    </td>
                    <td>
                      <span className="comparison-table__muted">—</span>
                    </td>
                    <td>
                      <strong className="comparison-table__val">
                        {comparison.unique_meal_count_budget != null
                          ? `${number.format(comparison.unique_meal_count_budget)} ${l("وعده", "meals")}`
                          : "—"}
                      </strong>
                    </td>
                    <td>
                      <strong className="comparison-table__val comparison-table__val--ideal">
                        {comparison.unique_meal_count_ideal != null
                          ? `${number.format(comparison.unique_meal_count_ideal)} ${l("وعده", "meals")}`
                          : "—"}
                      </strong>
                    </td>
                  </tr>
                )}

                {/* Row 7: Protein Sources (if available) */}
                {(comparison.unique_protein_sources_budget != null || comparison.unique_protein_sources_ideal != null) && (
                  <tr>
                    <td className="nutrition-comparison-table__metric-cell">
                      <span className="metric-icon" aria-hidden="true">🐟</span>
                      <span>{l("منابع پروتئینی", "Protein Sources")}</span>
                    </td>
                    <td>
                      <span className="comparison-table__muted">—</span>
                    </td>
                    <td>
                      <strong className="comparison-table__val">
                        {comparison.unique_protein_sources_budget != null
                          ? `${number.format(comparison.unique_protein_sources_budget)} ${l("منبع", "sources")}`
                          : "—"}
                      </strong>
                    </td>
                    <td>
                      <strong className="comparison-table__val comparison-table__val--ideal">
                        {comparison.unique_protein_sources_ideal != null
                          ? `${number.format(comparison.unique_protein_sources_ideal)} ${l("منبع", "sources")}`
                          : "—"}
                      </strong>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="nutrition-comparison-detailed-explanation">
            <div className="comparison-detail-card comparison-detail-card--budget">
              <div className="comparison-detail-card__header">
                <span className="comparison-detail-card__icon" aria-hidden="true">🛡️</span>
                <h4>{l("رعایت استانداردها و حداقل‌های علمی در برنامه بودجه‌ای", "Safety Baselines & Minimums in Budget Plan")}</h4>
              </div>
              <p>
                {l(
                  `برنامه با بودجه با دقت داخل سقف ${formatTomanOrMillion(comparison.user_monthly_budget_irr, language, number)} شما بهینه شده است. در این برنامه تمامی حداقل‌های علمی و بیولوژیک ضروری (شامل کف استاندارد پروتئین روزانه${proteinBudgetVal != null ? ` به میزان ${number.format(proteinBudgetVal)} گرم` : ""}، کالری مورد نیاز پایه و نیازهای ضروری سوخت‌وساز) کاملاً رعایت شده‌اند تا بدون هرگونه ریسک سلامتی یا افت کیفیت بیولوژیک، برنامه‌ای سالم، پایدار و اقتصادی داشته باشید.`,
                  `The budget plan is precisely optimized within your ${formatTomanOrMillion(comparison.user_monthly_budget_irr, language, number)} ceiling. All essential scientific baselines—including the required daily protein floor${proteinBudgetVal != null ? ` of ${number.format(proteinBudgetVal)} g` : ""}, baseline caloric demand, and metabolic safety needs—are strictly satisfied, ensuring a healthy, sustainable, and risk-free nutritional foundation without financial strain.`
                )}
              </p>
            </div>

            <div className="comparison-detail-card comparison-detail-card--ideal">
              <div className="comparison-detail-card__header">
                <span className="comparison-detail-card__icon" aria-hidden="true">🚀</span>
                <h4>{l("تفاوت‌ها و مزیت‌های برنامه ایده‌آل (مرجع)", "Advantages & Differences in Ideal Plan")}</h4>
              </div>
              <p>
                {l(
                  `برنامه ایده‌آل با هزینه ماهانه حدود ${comparison.ideal_plan_monthly_cost_irr != null ? formatTomanOrMillion(comparison.ideal_plan_monthly_cost_irr, language, number) : "—"} (حدود ${comparison.monthly_cost_gap_irr != null ? formatTomanOrMillion(comparison.monthly_cost_gap_irr, language, number) : "—"} تفاوت با بودجه شما)، روی اوج بهره‌وری و شتاب ورزشی تمرکز دارد. این برنامه پروتئین روزانه را به ${proteinIdealVal != null ? `${number.format(proteinIdealVal)} گرم` : "—"}${proteinTargetVal != null ? ` (منطبق بر هدف کامل ${number.format(proteinTargetVal)} گرم)` : ""}${proteinDifference != null && proteinDifference > 0 ? ` و حدود ${number.format(proteinDifference)} گرم بیشتر از برنامه بودجه‌ای` : ""} می‌رساند و با بهره‌گیری از منابع پروتئینی مرغوب‌تر و تنوع بیشتر وعده‌ها، مسیر دستیابی به هدف را سریع‌تر و پایبندی غذایی را لذت‌بخش‌تر می‌کند.`,
                  `The ideal reference plan costs ~${comparison.ideal_plan_monthly_cost_irr != null ? formatTomanOrMillion(comparison.ideal_plan_monthly_cost_irr, language, number) : "—"} (a ~${comparison.monthly_cost_gap_irr != null ? formatTomanOrMillion(comparison.monthly_cost_gap_irr, language, number) : "—"} monthly difference), focusing on optimal athletic velocity. It lifts daily protein intake to ${proteinIdealVal != null ? `${number.format(proteinIdealVal)} g` : "—"}${proteinTargetVal != null ? ` (fully matching your target of ${number.format(proteinTargetVal)} g)` : ""}${proteinDifference != null && proteinDifference > 0 ? ` (~${number.format(proteinDifference)} g more than budget plan)` : ""}, using premium protein sources and broader variety to accelerate recovery and make long-term consistency effortless.`
                )}
              </p>
            </div>

            <div className="comparison-detail-card comparison-detail-card--guidance">
              <div className="comparison-detail-card__header">
                <span className="comparison-detail-card__icon" aria-hidden="true">💡</span>
                <h4>{l("راهنمای انتخاب برای شما", "Decision Guidance for You")}</h4>
              </div>
              <p>
                {l(
                  "اگر حفظ دقیق سقف بودجه اولویت اصلی شماست، برنامه با بودجه کاملاً پاسخگوی نیازهای فیزیکی و ورزشی شما خواهد بود و جای نگرانی ندارد. در صورتی که امکان افزایش بودجه را دارید و به دنبال ریکاوری سریع‌تر، حداکثر رشد عضلانی و تنوع بالاتر غذایی هستید، می‌توانید برنامه ایده‌آل را انتخاب نمایید.",
                  "If budget predictability is your primary priority, the budget plan completely satisfies your physiological and training requirements. If your financial leeway allows higher investment and you aim for accelerated recovery, maximal muscle synthesis, and richer variety, you can choose the ideal plan with confidence."
                )}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="nutrition-plan-comparison-bottom-row">
          <div className="nutrition-plan-comparison-metrics-col">
            <div className="nutrition-plan-comparison-grid">
              <div className="nutrition-plan-comparison-item">
                <span className="comparison-item-label">{l("بودجه ماهانه شما", "Your monthly budget")}</span>
                <strong className="comparison-item-val">{formatTomanOrMillion(comparison.user_monthly_budget_irr, language, number)}</strong>
              </div>
              <div className="nutrition-plan-comparison-item">
                <span className="comparison-item-label">{l("هزینه تقریبی برنامه", "Estimated plan cost")}</span>
                <strong className="comparison-item-val">
                  {comparison.budget_plan_monthly_cost_irr != null
                    ? formatTomanOrMillion(comparison.budget_plan_monthly_cost_irr, language, number)
                    : "—"}
                </strong>
              </div>
            </div>
          </div>

          <div className="plan-comparison-explanation">
            <div className="plan-comparison-explanation__header">
              <span className="plan-comparison-explanation__icon" aria-hidden="true">⚡</span>
              <h4>{l("تفاوت برنامه‌ها", "Plan difference")}</h4>
            </div>
            {comparison.monthly_cost_gap_irr != null && comparison.monthly_cost_gap_irr < 10_000_000 ? (
              <p className="plan-comparison-explanation__body">
                {l(
                  "بودجه شما با برنامه ایده‌آل فاصله کمی دارد؛ یک برنامه نمایش داده می‌شود.",
                  "Your budget is close to the ideal plan cost — only one plan shown.",
                )}
              </p>
            ) : (
              <p className="plan-comparison-explanation__body">
                {l(
                  "اختلاف کیفیت چشمگیر نبود؛ بهترین گزینه با بودجه شما نمایش داده می‌شود.",
                  "No meaningful quality gap — the best option within your budget is shown.",
                )}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
