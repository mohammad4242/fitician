import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

import { localIsoDate, resolvedIanaTimeZone } from "@fitician/core/local-date";
import { ApiError, TransportError } from "@fitician/core";

const auth = vi.hoisted(() => ({
  user: {
    id: "1",
    email: "member@example.com",
    created_at: "2026-07-24T00:00:00Z",
    is_admin: false,
  },
}));
const profile = vi.hoisted(() => ({
  profile: { display_name: "محمد", plan_duration_weeks: 4 },
  productMode: "training" as "training" | "nutrition" | "both",
}));
const workoutApi = vi.hoisted(() => ({
  getActiveWorkoutPlan: vi.fn(),
  generateWorkoutPlan: vi.fn(),
  getProgramTimelineToday: vi.fn(),
}));
const nutritionApi = vi.hoisted(() => ({
  getLatestWeeklyNutritionPlan: vi.fn(),
  getDailyTracking: vi.fn(),
  getCurrentNutritionEstimate: vi.fn(),
}));
const entitlements = vi.hoisted(() => ({
  value: {
    snapshot: null,
    loading: false,
    error: null,
    retry: vi.fn(),
    hasEntitlement: vi.fn(() => true),
    quotaFor: vi.fn(() => null),
  },
}));

vi.mock("../features/auth/AuthContext", () => ({
  useAuth: () => auth,
  useAuthIdentity: () => auth.user.id,
}));
vi.mock("../features/profile/ProfileContext", () => ({
  useProfile: () => ({ ...profile, retryProfile: vi.fn() }),
}));
vi.mock("../features/workouts/api", () => workoutApi);
vi.mock("../features/programTimeline/api", () => ({
  getProgramTimelineToday: workoutApi.getProgramTimelineToday,
}));
vi.mock("../features/nutrition/api", () => nutritionApi);
vi.mock("../features/entitlements/EntitlementContext", () => ({
  useEntitlements: () => entitlements.value,
}));
vi.mock("../shared/AuthenticatedHeader", () => ({ AuthenticatedHeader: () => null }));

import "../i18n";
import { DashboardPage } from "./DashboardPage";

beforeEach(() => {
  workoutApi.getActiveWorkoutPlan.mockReset();
  workoutApi.generateWorkoutPlan.mockReset();
  workoutApi.getProgramTimelineToday.mockReset();
  nutritionApi.getLatestWeeklyNutritionPlan.mockReset();
  nutritionApi.getDailyTracking.mockReset();
  nutritionApi.getCurrentNutritionEstimate.mockReset();
  entitlements.value.hasEntitlement.mockReset();
  entitlements.value.hasEntitlement.mockReturnValue(true);
  nutritionApi.getLatestWeeklyNutritionPlan.mockResolvedValue(null);
  nutritionApi.getDailyTracking.mockRejectedValue(new Error("not tracked"));
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue(null);
  workoutApi.getProgramTimelineToday.mockResolvedValue(undefined);
  profile.productMode = "training";
});

const timelineSession = (overrides: Record<string, unknown> = {}) => ({
  id: "session-1",
  workout_day_id: "day-1",
  week_number: 1,
  session_number: 1,
  scheduled_date: localIsoDate(),
  status: "scheduled",
  day_number: 1,
  title_fa: "روز اول",
  title_en: "Day one",
  estimated_duration_minutes: 52,
  ...overrides,
});

function workoutTimeline(workout: Record<string, unknown>, nutrition: Record<string, unknown> = { state: "no_plan" }) {
  return {
    local_date: localIsoDate(),
    timezone: resolvedIanaTimeZone(),
    workout,
    nutrition,
  };
}

it("surfaces the real next session instead of generic workout copy", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue({
    id: "plan-1",
    days: [{ id: "day-1", day_number: 1, title_fa: "فشار بالاتنه", title_en: "Upper push", estimated_duration_minutes: 52, exercises: [] }],
  });
  workoutApi.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "workout_today",
    workout_plan_id: "plan-1",
    today_session: timelineSession(),
  }));

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "فشار بالاتنه" })).toBeInTheDocument();
  expect(screen.getByText(/۵۲ دقیقه/)).toBeInTheDocument();
});

it("uses the shared safe presentation when the workout plan load fails", async () => {
  workoutApi.getActiveWorkoutPlan.mockRejectedValueOnce(
    new ApiError(503, "private provider detail", null, "SERVICE_UNAVAILABLE", {
      requestId: "dashboard-plan-request-1",
    }),
  );

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("سرویس موقتاً در دسترس نیست");
  expect(alert).not.toHaveTextContent("private provider detail");
  expect(alert).not.toHaveTextContent("dashboard-plan-request-1");
});

it("shows a rest day and the next real session without using the first plan day", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue({
    id: "plan-1",
    days: [
      { id: "day-1", day_number: 1, title_fa: "روز اول", title_en: "Day one", estimated_duration_minutes: 45, exercises: [] },
      { id: "day-2", day_number: 2, title_fa: "روز دوم", title_en: "Day two", estimated_duration_minutes: 52, exercises: [] },
    ],
  });
  workoutApi.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "rest_day",
    workout_plan_id: "plan-1",
    next_session: timelineSession({
      id: "session-2",
      workout_day_id: "day-2",
      session_number: 2,
      scheduled_date: "2026-09-15",
    }),
  }));

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const workout = await screen.findByRole("region", { name: "روز استراحت" });
  expect(workout).toHaveTextContent("جلسه بعد");
  expect(workout).not.toHaveTextContent("روز اول");
});

it("uses the next workout's first real exercise media in the hero", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue({
    id: "plan-1",
    days: [{
      id: "day-1",
      day_number: 1,
      title_fa: "فشار بالاتنه",
      title_en: "Upper push",
      estimated_duration_minutes: 52,
      exercises: [{
        order_index: 1,
        exercise: {
          id: "exercise-1",
          slug: "bench-press",
          name_fa: "پرس سینه",
          name_en: "Bench press",
          media_path: "/media/bench.webp",
          media_type: "image",
        },
      }],
    }],
  });
  workoutApi.getProgramTimelineToday.mockResolvedValue(workoutTimeline({
    state: "workout_today",
    workout_plan_id: "plan-1",
    today_session: timelineSession(),
  }));

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByRole("img", { name: "نمایش حرکت پرس سینه" })).toHaveAttribute(
    "src",
    "/media/bench.webp",
  );
});

it("uses the current scientific estimate when no weekly plan exists", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 2200 },
      tdee: { preferred: 2557 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: null, minimum: 280 },
      total_fat: { preferred: 68 },
    },
  });
  nutritionApi.getDailyTracking.mockResolvedValue({
    data_status: "sufficient",
    actual_totals: { energy_kcal: 1100, protein_g: 65, carbohydrate_g: 140, total_fat_g: 34 },
    entries: [{}],
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("۲٬۲۰۰")).toBeInTheDocument();
  expect(screen.getByText("۱۳۰")).toBeInTheDocument();
  expect(screen.getByText("۲۸۰")).toBeInTheDocument();
  expect(screen.getByText("۶۸")).toBeInTheDocument();
  expect(screen.getByText("کالری هدف")).toBeInTheDocument();
  expect(screen.queryByText("۱٬۱۰۰")).not.toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute(
    "aria-valuenow",
    "1100",
  );
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute(
    "aria-valuemax",
    "2200",
  );
});

it("shows planned macro targets while using tracked calories for progress", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getLatestWeeklyNutritionPlan.mockResolvedValue({
    lifecycle_status: "active",
    physician_approved: true,
    days: [{ plan_date: localIsoDate(), nutrient_totals: { energy_kcal: 2400, protein_g: 160, carbohydrate_g: 250, total_fat_g: 70 }, meals: [] }],
  });
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: { tdee: { preferred: 2800 } },
  });
  nutritionApi.getDailyTracking.mockResolvedValue({ actual_totals: { energy_kcal: 1200, protein_g: 80, carbohydrate_g: 125, total_fat_g: 35 } });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("۲٬۴۰۰")).toBeInTheDocument();
  expect(screen.queryByText("۱٬۲۰۰")).not.toBeInTheDocument();
  expect(screen.getByText("۱۶۰")).toBeInTheDocument();
  expect(screen.getByText("۲۵۰")).toBeInTheDocument();
  expect(screen.getByText("۷۰")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute("aria-valuemax", "2400");
});

it("keeps active nutrition goals when returning from recording and deleting food", async () => {
  profile.productMode = "nutrition";
  workoutApi.getProgramTimelineToday.mockResolvedValue(workoutTimeline({ state: "no_plan" }, {
    state: "active",
    effective_today: {
      plan_id: "active-plan",
      absolute_day_number: 8,
      nutrient_totals: { energy_kcal: 2622, protein_g: 150, carbohydrate_g: 290, total_fat_g: 78 },
    },
  }));
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({ targets: { tdee: { preferred: 3049 } } });
  const emptyTracking = { actual_totals: {}, entries: [], data_status: "insufficient_data" };
  nutritionApi.getDailyTracking.mockResolvedValue(emptyTracking);
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={["/dashboard"]}><Routes>
    <Route path="/dashboard" element={<DashboardPage />} />
    <Route path="/nutrition-tracking" element={<Link to="/dashboard">بازگشت به امروز</Link>} />
  </Routes></MemoryRouter>);

  const ringName = { name: "پیشرفت کالری امروز" };
  expect(await screen.findByRole("progressbar", ringName)).toHaveTextContent("0%");
  expect(screen.getByText("۲٬۶۲۲")).toBeInTheDocument();
  expect(screen.getByText("۱۵۰")).toBeInTheDocument();
  expect(screen.getByText("۲۹۰")).toBeInTheDocument();
  expect(screen.getByText("۷۸")).toBeInTheDocument();
  expect(await screen.findByText("۳٬۰۴۹")).toBeInTheDocument();
  expect(screen.getByText("کالری مورد نیاز فعلی")).toBeInTheDocument();

  await user.click(screen.getByRole("link", { name: /food analys/i }));
  nutritionApi.getDailyTracking.mockResolvedValue({
    actual_totals: { energy_kcal: 1311 }, entries: [{ id: "logged-food" }], data_status: "sufficient",
  });
  await user.click(screen.getByRole("link", { name: "بازگشت به امروز" }));
  expect(await screen.findByRole("progressbar", ringName)).toHaveTextContent("50%");
  expect(screen.getByText(/ثبت‌شده: ۱٬۳۱۱/)).toBeInTheDocument();
  expect(screen.getByText("۱۵۰")).toBeInTheDocument();

  await user.click(screen.getByRole("link", { name: /food analys/i }));
  nutritionApi.getDailyTracking.mockResolvedValue(emptyTracking);
  await user.click(screen.getByRole("link", { name: "بازگشت به امروز" }));
  expect(await screen.findByRole("progressbar", ringName)).toHaveTextContent("0%");
  expect(screen.getByText("۱۵۰")).toBeInTheDocument();
});

it("does not render a fabricated target from an inactive plan or a missing estimate", async () => {
  profile.productMode = "nutrition";
  nutritionApi.getLatestWeeklyNutritionPlan.mockResolvedValue({
    lifecycle_status: "ready_to_start",
    days: [{ plan_date: localIsoDate(), nutrient_totals: { energy_kcal: 2500, protein_g: 150 } }],
  });
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({ targets: { goal_calories: { preferred: 0 } } });
  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("آمادهٔ ساخت")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar", { name: "پیشرفت کالری امروز" })).not.toBeInTheDocument();
  expect(screen.queryByText("۲٬۵۰۰")).not.toBeInTheDocument();
  expect(screen.queryByText("۰")).not.toBeInTheDocument();
});

it("uses the effective nutrition plan for today during a future handoff", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getLatestWeeklyNutritionPlan.mockResolvedValue({
    id: "future-plan",
    physician_approved: true,
    days: [{ plan_date: "2026-09-17", nutrient_totals: { energy_kcal: 3000 }, meals: [] }],
  });
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: { tdee: { preferred: 2800 } },
  });
  workoutApi.getProgramTimelineToday.mockResolvedValue(workoutTimeline(
    { state: "no_plan" },
    {
      state: "scheduled_start",
      plan_id: "future-plan",
      start_date: "2026-09-17",
      nutrient_totals: { energy_kcal: 3000 },
      effective_today: {
        plan_id: "old-plan",
        start_date: "2026-09-01",
        absolute_day_number: 14,
        pattern_day_index: 6,
        day_id: "old-day",
        nutrient_totals: { energy_kcal: 2200 },
      },
    },
  ));

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("۲٬۲۰۰")).toBeInTheDocument();
  expect(screen.queryByText("۳٬۰۰۰")).not.toBeInTheDocument();
});

it("shows nutrition targets and skips workout loading for nutrition-only members", async () => {
  profile.productMode = "nutrition";
  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByRole("link", { name: /هدف روزانه تغذیه/ })).toHaveAttribute(
    "href",
    "/nutrition-estimate",
  );
  expect(workoutApi.getActiveWorkoutPlan).not.toHaveBeenCalled();
  expect(screen.queryByRole("link", { name: "برنامه تمرینی" })).not.toBeInTheDocument();
});

it("starts generating a plan when the member has no active plan", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  workoutApi.generateWorkoutPlan.mockResolvedValue({ plan: {}, reused: false });
  const user = userEvent.setup();

  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );

  await user.click(await screen.findByRole("button", { name: "شروع کن" }));

  expect(workoutApi.generateWorkoutPlan).toHaveBeenCalledOnce();
});

it("lets a free member request a workout preview from the dashboard", async () => {
  entitlements.value.hasEntitlement.mockReturnValue(false);
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  workoutApi.generateWorkoutPlan.mockResolvedValue({ plan: { id: "preview", is_preview: true } });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  await userEvent.setup().click(await screen.findByRole("button", { name: "شروع کن" }));
  expect(workoutApi.generateWorkoutPlan).toHaveBeenCalledOnce();
});

it("links the primary CTA to the active workout plan", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue({ id: "plan-1" });

  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );

  expect(await screen.findByRole("link", { name: "شروع برنامه" })).toHaveAttribute(
    "href",
    "/workout-plan",
  );
});

it("presents a focused command center without cinematic media", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);

  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );

  await screen.findByRole("heading", { name: "سلام، محمد" });
  expect(screen.getByRole("region", { name: "وضعیت امروز" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "تمرین امروز" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "تمرین امروز" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "body analys" })).toHaveAttribute(
    "href",
    "/body-progress",
  );
  expect(document.querySelector("video")).not.toBeInTheDocument();
});

it("shows real profile context in the workout status", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);

  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );

  await screen.findByRole("heading", { name: "سلام، محمد" });
  expect(screen.getByText("دوره ۴ هفته‌ای")).toBeInTheDocument();
});

it("keeps workout, nutrition, and quick actions in the required priority", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue({
    id: "plan-1",
    days: [{ id: "day-1", day_number: 1, title_fa: "فشار بالاتنه", title_en: "Upper push", estimated_duration_minutes: 52, exercises: [] }],
  });
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 2200 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const workout = await screen.findByRole("region", { name: "تمرین امروز" });
  const nutrition = await screen.findByRole("link", { name: "هدف روزانه تغذیه" });
  const quickActions = screen.getByRole("navigation", { name: "دسترسی سریع" });

  expect(workout.compareDocumentPosition(nutrition) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(nutrition.compareDocumentPosition(quickActions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("shows zero progress when no intake is recorded", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 2200 },
      tdee: { preferred: 2600 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute(
    "aria-valuemax",
    "2200",
  );
});

it("uses the blue tone at the exact 60 percent boundary and animates Home entry", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 1800 },
      tdee: { preferred: 3000 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });
  nutritionApi.getDailyTracking.mockResolvedValue({
    data_status: "sufficient",
    actual_totals: { energy_kcal: 1080, protein_g: 65, carbohydrate_g: 140, total_fat_g: 34 },
    entries: [{ id: "entry-1" }],
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const ring = await screen.findByRole("progressbar", { name: "پیشرفت کالری امروز" });
  expect(ring).toHaveClass("fitician-progress-ring--mount-animated");
  expect(ring.style.getPropertyValue("--ring-color")).toBe("var(--fitician-blue)");
  expect(ring).toHaveAttribute("aria-valuenow", "1080");
  expect(ring).toHaveAttribute("aria-valuemax", "1800");
});

it("caps actual intake progress and displays calories above target", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 3000 },
      tdee: { preferred: 2400 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });
  nutritionApi.getDailyTracking.mockResolvedValue({
    data_status: "sufficient",
    actual_totals: { energy_kcal: 3300, protein_g: 145, carbohydrate_g: 300, total_fat_g: 76 },
    entries: [{ id: "entry-1" }],
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const ring = await screen.findByRole("progressbar", { name: "پیشرفت کالری امروز" });
  expect(ring).toHaveTextContent("100%");
  expect(ring).toHaveAttribute("aria-valuenow", "3300");
  expect(ring).toHaveAttribute("aria-valuemax", "3000");
  expect(ring.style.getPropertyValue("--ring-color")).toBe("var(--fitician-danger)");
  expect(screen.getByText(/بالاتر از هدف: ۳۰۰/)).toBeInTheDocument();
});

it("shows estimated daily expenditure beside the calorie goal", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 2567 },
      tdee: { preferred: 2834 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("۲٬۸۳۴")).toBeInTheDocument();
  const calorieGoal = screen.getByText("کالری هدف");
  const energyNeed = screen.getByText("کالری مورد نیاز فعلی");
  expect(calorieGoal.parentElement).toHaveTextContent("۲٬۵۶۷");
  expect(energyNeed.parentElement).toHaveTextContent("۲٬۸۳۴");
  const protein = screen.getByText("پروتئین", { selector: "dt" });
  const macros = Array.from(protein.closest("dl")!.children);
  expect(macros.map((cell) => cell.querySelector("dt")?.textContent)).toEqual(["پروتئین", "کربوهیدرات", "چربی"]);
  expect(macros.map((cell) => cell.querySelector("dd")?.textContent?.replace(/\s+/g, ""))).toEqual(["۱۳۰g", "۲۸۰g", "۶۸g"]);
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute("aria-valuenow", "0");
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" })).toHaveAttribute("aria-valuemax", "2567");
});

it("hides estimated daily expenditure when TDEE is unavailable", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  nutritionApi.getCurrentNutritionEstimate.mockResolvedValue({
    confidence: "high",
    targets: {
      goal_calories: { preferred: 2567 },
      protein: { preferred: 130 },
      carbohydrate: { preferred: 280 },
      total_fat: { preferred: 68 },
    },
  });

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(await screen.findByText("۲٬۵۶۷")).toBeInTheDocument();
  expect(screen.queryByText("کالری مورد نیاز فعلی")).not.toBeInTheDocument();
});

it("routes the minimal body and food analysis shortcuts to their real flows", async () => {
  profile.productMode = "both";
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);

  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const body = await screen.findByRole("link", { name: "body analys" });
  const food = screen.getByRole("link", { name: "food analys" });

  expect(body).toHaveAttribute("href", "/body-progress");
  expect(food).toHaveAttribute("href", "/nutrition-tracking");
  expect(body.textContent).toBe("body analys");
  expect(food.textContent).toBe("food analys");
  expect(body.querySelector("img")).not.toBeNull();
  expect(food.querySelector("img")).not.toBeNull();
});

it("prevents double-tap POST and displays friendly workout generation feedback from dashboard", async () => {
  workoutApi.getActiveWorkoutPlan.mockResolvedValue(null);
  let rejectPending!: (error: unknown) => void;
  workoutApi.generateWorkoutPlan
    .mockReturnValueOnce(new Promise((_, reject) => { rejectPending = reject; }))
    .mockRejectedValueOnce(new ApiError(409, "inputs changed", null, "WORKOUT_GENERATION_INPUTS_CHANGED", { requestId: "req-dash-409" }))
    .mockRejectedValueOnce(new TransportError("timeout", "req-dash-timeout"));

  const user = userEvent.setup();
  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  const startBtn = await screen.findByRole("button", { name: "شروع کن" });
  await Promise.all([user.click(startBtn), user.click(startBtn)]);
  expect(workoutApi.generateWorkoutPlan).toHaveBeenCalledTimes(1);

  rejectPending(new ApiError(422, "equipment gap", null, "NO_AVAILABLE_EQUIPMENT_MATCH", { requestId: "req-dash-eq" }));
  expect(await screen.findByText("با تجهیزاتی که ثبت کردی، حرکت ایمنِ کافی پیدا نکردم.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "بررسی تجهیزات" })).toBeInTheDocument();
  expect(screen.getByTestId("workout-generation-tracking-id")).toHaveTextContent("req-dash-eq");

  // 409 inputs changed -> "ساخت با اطلاعات جدید" sends next POST
  await user.click(startBtn);
  expect(await screen.findByText("اطلاعات لازم برای ساخت وسط کار عوض شد. با اطلاعات جدید دوباره بساز.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "ساخت با اطلاعات جدید" }));

  // Timeout on subsequent attempt does not auto-POST a second time
  expect(await screen.findByText("هنوز نتیجهٔ ساخت رو نگرفتیم.")).toBeInTheDocument();
  expect(workoutApi.generateWorkoutPlan).toHaveBeenCalledTimes(3);
});
