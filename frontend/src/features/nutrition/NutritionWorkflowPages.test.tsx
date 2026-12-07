import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { ApiError } from "@fitician/core";
import * as api from "./api";
import { NutritionLabsPage } from "./NutritionLabsPage";
import { NutritionSupplementsPage } from "./NutritionSupplementsPage";
import { NutritionTrackingPage } from "./NutritionTrackingPage";
import { PhysicianNutritionReviewPage } from "./PhysicianNutritionReviewPage";
import type { DailyTrackingSummary, NutritionAdherence, WeeklyPlan } from "./types";

vi.mock("./api");
const entitlementAccess = vi.hoisted(() => ({ allowed: true }));
vi.mock("../entitlements/EntitlementContext", () => ({
  useEntitlements: () => ({
    snapshot: null,
    loading: false,
    error: null,
    retry: vi.fn(),
    hasEntitlement: () => entitlementAccess.allowed,
    quotaFor: () => null,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});
import { localIsoDate } from "@fitician/core/local-date";

const today = localIsoDate();

const summary: DailyTrackingSummary = {
  entry_date: today,
  check_in_status: "mostly_on_plan",
  plan_revision_id: "plan-1",
  data_status: "sufficient",
  actual_totals: { energy_kcal: 1750, protein_g: 92 },
  entries: [{
    id: "entry-1",
    entry_date: today,
    plan_revision_id: null,
    planned_meal_id: null,
    food_id: "food-1",
    display_name: "Chicken breast",
    quantity_grams: 100,
    source: "catalogue_manual",
    confidence: "high",
    nutrients: { energy_kcal: 165, protein_g: 31 },
    warning_codes: [],
  }],
};

const adherence: NutritionAdherence = {
  start: today,
  end: today,
  days: [{
    date: today,
    status: "sufficient",
    calorie_adherence: 88,
    protein_adherence: 92,
    meal_adherence: 75,
    tracking_completeness: 90,
    exact_entry_ratio: 1,
    composite_score: 87,
    formula_version: "adherence-v1",
    planned: { energy_kcal: 2000, protein_g: 100 },
    actual: { energy_kcal: 1750, protein_g: 92 },
  }],
  weight_trend: [],
  weight_causality_claimed: false,
};

const physicianPlan = {
  id: "plan-1",
  revision: 1,
  weekly_cost_irr: 7_000_000,
  budget_status: "within_budget",
  input_snapshot: { safety_reason_codes: [] },
  price_snapshot: { status: "fresh" },
  food_data_manifest: { catalogue_version: "v1" },
  profile_summary: {
    display_name: "Member One",
    height_cm: 165,
    weight_kg: "68.20",
    fitness_goal: "lose_weight",
    training_location: "gym",
    training_days_per_week: 3,
    physical_limitations: null,
    training_cautions: [],
    nutrition: { food_items: [{ kind: "favourite", name: "ماست", details: null }] },
    medical: { flags: {}, conditions: [], medications: [{ name: "ویتامین دی", dosage: "روزانه", notes: null }] },
  },
  nutrients: {
    protein: { nutrient_code: "protein", planned: 100, unit: "g/day", status: "adequate" },
  },
  days: [{
    day_index: 0,
    plan_date: today,
    meals: [{
      id: "meal-1",
      name_fa: "ناهار",
      name_en: "Lunch",
      foods: [{ food_id: "food-1", name_fa: "سینه مرغ", name_en: "Chicken breast", grams: 100 }],
    }],
  }],
} as unknown as WeeklyPlan;

beforeEach(async () => {
  vi.clearAllMocks();
  entitlementAccess.allowed = true;
  await i18n.changeLanguage("en");
  vi.mocked(api.getDailyTracking).mockResolvedValue(summary);
  vi.mocked(api.getNutritionAdherence).mockResolvedValue(adherence);
  vi.mocked(api.listCatalogueFoods).mockResolvedValue([
    { id: "food-1", slug: "chicken", name_fa: "سینه مرغ", name_en: "Chicken breast", canonical_unit: "g" },
    { id: "food-2", slug: "lentils", name_fa: "عدس", name_en: "Lentils", canonical_unit: "g" },
  ]);
  vi.mocked(api.listRecentFoods).mockResolvedValue([]);
  vi.mocked(api.listFoodPhotoEstimates).mockResolvedValue([]);
  vi.mocked(api.getFoodPhotoEstimate).mockResolvedValue({} as api.FoodPhotoEstimate);
  vi.mocked(api.getTrackingHistory).mockResolvedValue([summary]);
  vi.mocked(api.listLabDocuments).mockResolvedValue([]);
  vi.mocked(api.listLabRequests).mockResolvedValue([]);
  vi.mocked(api.listSupplementOrders).mockResolvedValue([]);
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([]);
  vi.mocked(api.listSupplementCatalogue).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
});

it("shows planned versus actual tracking and saves photo corrections before confirmation", async () => {
  vi.stubEnv("TZ", "UTC");
  const user = userEvent.setup();
  vi.mocked(api.listRecentFoods).mockResolvedValue([{ food_id: "food-1", display_name: "Chicken breast", last_quantity_grams: 120, last_entry_date: today }]);
  vi.mocked(api.estimateFoodPhoto).mockResolvedValue({
    id: "estimate-1",
    overall_confidence: 0.8,
    needs_user_confirmation: true,
    macro_totals: { calories: 200, protein_g: 25, carbohydrate_g: 0, fat_g: 5 },
    macro_totals_complete: true,
    created_at: "2026-09-13T20:45:00Z",
    items: [{ item_id: "item-1", food_id: "food-1", name_guess: "Chicken", estimated_amount: 120, unit: "g", mapping_status: "verified" }],
  });
  vi.mocked(api.correctFoodPhotoItem).mockResolvedValue({
    id: "estimate-1",
    overall_confidence: 0.8,
    needs_user_confirmation: true,
    macro_totals: { calories: 250, protein_g: 30, carbohydrate_g: 0, fat_g: 6 },
    macro_totals_complete: true,
    items: [{ item_id: "item-1", food_id: "food-1", name_guess: "Chicken", estimated_amount: 150, unit: "g", mapping_status: "verified" }],
  });
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  expect(await screen.findByText("Logged calories")).toBeInTheDocument();
  expect(screen.getByText("Planned calories")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Log manually/i }));
  expect(await screen.findByRole("button", { name: "Chicken breast · 120 g" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Food photo/i }));
  await user.click(screen.getByRole("checkbox", { name: /third-party image processing/i }));
  expect(screen.getByLabelText("Choose food photo")).toHaveAttribute(
    "accept",
    "image/jpeg,image/png,image/webp,image/heic,image/heif",
  );
  await user.upload(screen.getByLabelText("Choose food photo"), new File(["image"], "meal.jpg", { type: "image/jpeg" }));
  expect(await screen.findByRole("img", { name: "Meal photo preview" })).toBeInTheDocument();
  expect(screen.getByText("Sep 14, 2026")).toBeInTheDocument();
  expect(screen.getByText(/≈ 200/)).toBeInTheDocument();
  const amount = await screen.findByRole("spinbutton", { name: "Chicken amount" });
  await user.clear(amount);
  await user.type(amount, "150");
  await user.tab();

  await waitFor(() => expect(api.correctFoodPhotoItem).toHaveBeenCalledWith("estimate-1", "item-1", { estimated_amount: 150 }));
});

it("starts with both nutrition entry methods collapsed", async () => {
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  const manual = await screen.findByRole("button", { name: /Log manually/i });
  const photo = screen.getByRole("button", { name: /Food photo/i });

  expect(manual).toHaveAttribute("aria-expanded", "false");
  expect(photo).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Exact catalogue entry")).not.toBeInTheDocument();
  expect(screen.queryByText("Choose a meal photo")).not.toBeInTheDocument();
  expect(document.getElementById("nutrition-manual-entry-panel")).toBeNull();
  expect(document.getElementById("nutrition-photo-entry-panel")).toBeNull();
});

it("includes edited photo entries in the photo source filter", async () => {
  const user = userEvent.setup();
  vi.mocked(api.getDailyTracking).mockResolvedValue({
    ...summary,
    entries: [
      { ...summary.entries[0], id: "photo-confirmed", display_name: "Confirmed photo meal", source: "photo_estimated_confirmed" },
      { ...summary.entries[0], id: "photo-edited", display_name: "Edited photo meal", source: "photo_estimated_edited" },
    ],
  });
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  expect(await screen.findByText(/Confirmed photo meal/)).toBeInTheDocument();
  expect(screen.getByText(/Edited photo meal/)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Entry source"), "photo_estimated_confirmed");

  expect(screen.getByText(/Confirmed photo meal/)).toBeInTheDocument();
  expect(screen.getByText(/Edited photo meal/)).toBeInTheDocument();
});

it("keeps only the selected nutrition entry workflow open and toggles it closed", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  const manual = await screen.findByRole("button", { name: /Log manually/i });
  const photo = screen.getByRole("button", { name: /Food photo/i });

  await user.click(manual);
  expect(manual).toHaveAttribute("aria-expanded", "true");
  expect(photo).toHaveAttribute("aria-expanded", "false");
  expect(document.getElementById("nutrition-manual-entry-panel")).not.toBeNull();
  expect(document.getElementById("nutrition-photo-entry-panel")).toBeNull();

  await user.click(photo);
  expect(manual).toHaveAttribute("aria-expanded", "false");
  expect(photo).toHaveAttribute("aria-expanded", "true");
  expect(document.getElementById("nutrition-manual-entry-panel")).toBeNull();
  expect(document.getElementById("nutrition-photo-entry-panel")).not.toBeNull();

  await user.click(photo);
  expect(manual).toHaveAttribute("aria-expanded", "false");
  expect(photo).toHaveAttribute("aria-expanded", "false");
  expect(document.getElementById("nutrition-photo-entry-panel")).toBeNull();
});

it("keeps manual tracking available while locking food-photo analysis without access", async () => {
  const user = userEvent.setup();
  entitlementAccess.allowed = false;
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /Log manually/i }));
  expect(screen.getByRole("group", { name: "Exact catalogue entry" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Food photo/i }));
  expect(screen.getByText("AI photo analysis is not included in your current access.")).toBeInTheDocument();
  expect(screen.getByLabelText("Choose food photo")).toBeDisabled();
});

it("places the entry hub before totals and the check-in after adherence", async () => {
  const { container } = render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);
  await screen.findByText("Logged calories");

  const hub = container.querySelector(".nutrition-entry-hub");
  const dailyPanel = container.querySelector(".nutrition-daily-panel");
  const adherenceCard = container.querySelector(".nutrition-adherence-card");
  const checkIn = container.querySelector(".nutrition-checkin");

  expect(hub).not.toBeNull();
  expect(dailyPanel).not.toBeNull();
  expect(adherenceCard).not.toBeNull();
  expect(checkIn).not.toBeNull();
  if (hub && dailyPanel && adherenceCard && checkIn) {
    expect(hub.compareDocumentPosition(dailyPanel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(adherenceCard.compareDocumentPosition(checkIn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
});

it("keeps adherence rows collapsed while the date filter remains active", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  const toggle = await screen.findByRole("button", { name: "Adherence trend" });
  const date = screen.getByLabelText("From");
  const contentId = toggle.getAttribute("aria-controls");
  const content = contentId ? document.getElementById(contentId) : null;
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(content).toHaveAttribute("aria-hidden", "true");
  expect(date).toBeEnabled();

  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(content).toHaveAttribute("aria-hidden", "false");

  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");

  await waitFor(() => expect(api.getTrackingHistory).toHaveBeenCalled());
  vi.mocked(api.getNutritionAdherence).mockClear();
  vi.mocked(api.getTrackingHistory).mockClear();
  const selectedDate = new Date(`${today}T12:00:00`);
  selectedDate.setDate(selectedDate.getDate() - 10);
  const selectedStart = localIsoDate(selectedDate);
  fireEvent.change(date, { target: { value: selectedStart } });

  await waitFor(() => {
    expect(api.getNutritionAdherence).toHaveBeenCalledWith(selectedStart, today);
    expect(api.getTrackingHistory).toHaveBeenCalledWith(selectedStart, today);
  });
});

it("keeps exact catalogue and quick estimate submissions unchanged", async () => {
  const user = userEvent.setup();
  vi.mocked(api.addCatalogueFoodEntry).mockResolvedValue({});
  vi.mocked(api.addQuickApproximation).mockResolvedValue({});
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: /Log manually/i }));
  const catalogueGroup = screen.getByRole("group", { name: "Exact catalogue entry" });
  await user.selectOptions(within(catalogueGroup).getByRole("combobox", { name: "Food" }), "food-2");
  const grams = within(catalogueGroup).getByRole("spinbutton", { name: "Amount in grams" });
  await user.clear(grams);
  await user.type(grams, "175");
  await user.click(within(catalogueGroup).getByRole("button", { name: "Add catalogue food" }));

  await waitFor(() => expect(api.addCatalogueFoodEntry).toHaveBeenCalledWith({
    entry_date: today,
    food_id: "food-2",
    grams: 175,
    note: null,
  }));

  const estimateGroup = screen.getByRole("group", { name: "Quick estimate" });
  await user.type(within(estimateGroup).getByRole("textbox", { name: "Approximate calories" }), "430");
  await user.click(within(estimateGroup).getByRole("button", { name: "Add estimate" }));

  await waitFor(() => expect(api.addQuickApproximation).toHaveBeenCalledWith({
    entry_date: today,
    display_name: "Approximate meal",
    calories: 430,
    protein_g: null,
  }));
});

it("uses the shared resolver for a backend check-in error", async () => {
  await i18n.changeLanguage("fa");
  const user = userEvent.setup();
  vi.mocked(api.saveDailyCheckIn).mockRejectedValueOnce(new ApiError(
    403,
    "private backend detail",
    null,
    "ACTIVE_PLAN_REQUIRED",
  ));
  render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

  await user.click(await screen.findByRole("button", { name: "طبق برنامه" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("فعال");
  expect(alert).not.toHaveTextContent("private backend detail");
});

it("uploads laboratory metadata and can delete an owned document", async () => {
  const user = userEvent.setup();
  const document = { id: "lab-1", original_filename: "cbc.pdf", content_type: "application/pdf", byte_size: 10, test_date: today, laboratory_name: "Lab", user_note: "Annual panel", category: "CBC", review_status: "uploaded", review_notes: null, request_id: null, request_ids: [], uploaded_at: `${today}T12:00:00Z` };
  vi.mocked(api.listLabDocuments)
    .mockResolvedValueOnce([document])
    .mockResolvedValueOnce([document])
    .mockResolvedValueOnce([]);
  vi.mocked(api.uploadLabDocument).mockResolvedValue({});
  vi.mocked(api.deleteLabDocument).mockResolvedValue();
  render(<MemoryRouter><NutritionLabsPage /></MemoryRouter>);

  expect(await screen.findByText("cbc.pdf")).toBeInTheDocument();
  await user.type(screen.getByLabelText("Laboratory name"), "Fitician Lab");
  await user.type(screen.getByLabelText("Category"), "Blood panel");
  await user.type(screen.getByLabelText("Note"), "Annual panel");
  await user.upload(screen.getByLabelText("Choose lab file"), new File(["pdf"], "result.pdf", { type: "application/pdf" }));
  expect(screen.getByText("result.pdf")).toBeInTheDocument();
  const labCard = screen.getByText("cbc.pdf").closest("article");
  expect(labCard).not.toBeNull();
  if (labCard) {
    expect(within(labCard).getByText("CBC")).toBeInTheDocument();
    expect(within(labCard).getByText("Annual panel")).toBeInTheDocument();
    expect(within(labCard).getByText("Uploaded")).toBeInTheDocument();
  }
  await waitFor(() => expect(api.uploadLabDocument).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ laboratoryName: "Fitician Lab", category: "Blood panel" })));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(api.deleteLabDocument).toHaveBeenCalledWith("lab-1"));
});

it("links one lab upload to each selected physician request", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listLabRequests).mockResolvedValue([
    {
      id: "lab-request-cbc",
      plan_id: "plan-1",
      status: "requested",
      requested_tests: ["CBC"],
      user_visible_reason: null,
      created_at: `${today}T12:00:00Z`,
    },
    {
      id: "lab-request-ferritin",
      plan_id: "plan-2",
      status: "requested",
      requested_tests: ["Ferritin"],
      user_visible_reason: null,
      created_at: `${today}T12:01:00Z`,
    },
  ]);
  vi.mocked(api.uploadLabDocument).mockResolvedValue({});
  render(<MemoryRouter><NutritionLabsPage /></MemoryRouter>);

  const firstRequest = await screen.findByRole("checkbox", { name: /CBC/ });
  const secondRequest = screen.getByRole("checkbox", { name: /Ferritin/ });
  expect(firstRequest).toBeChecked();
  await user.click(secondRequest);
  await user.upload(
    screen.getByLabelText("Choose lab file"),
    new File(["pdf"], "combined-panel.pdf", { type: "application/pdf" }),
  );

  await waitFor(() => expect(api.uploadLabDocument).toHaveBeenCalledWith(
    expect.any(File),
    expect.objectContaining({ requestIds: ["lab-request-cbc", "lab-request-ferritin"] }),
  ));
});

it("keeps existing lab records readable while locking new uploads without access", async () => {
  entitlementAccess.allowed = false;
  vi.mocked(api.listLabDocuments).mockResolvedValue([{
    id: "lab-1", original_filename: "cbc.pdf", content_type: "application/pdf", byte_size: 10,
    test_date: today, laboratory_name: "Lab", user_note: null, category: "CBC", review_status: "uploaded",
    review_notes: null, request_id: null, request_ids: [], uploaded_at: `${today}T12:00:00Z`,
  }]);
  render(<MemoryRouter><NutritionLabsPage /></MemoryRouter>);

  expect(await screen.findByText("cbc.pdf")).toBeInTheDocument();
  expect(screen.getByLabelText("Choose lab file")).toBeDisabled();
  expect(screen.getByText(/Lab management access is required/)).toBeInTheDocument();
});

it("filters the member supplement history without exposing dose editing", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listSupplementOrders).mockResolvedValue([
    { id: "order-1", plan_id: "plan-1", supplement_id: "supplement-1", name: "Vitamin D", dose_amount: 1, dose_unit: "unit", daily_units: 1, frequency: "daily", duration_days: 30, instructions: "After food", rationale: null, status: "active", acknowledged_at: null, supplement_nutrient_contribution: {}, combined_exposure_safety: {} },
    { id: "order-2", plan_id: "plan-0", supplement_id: "supplement-2", name: "Iron", dose_amount: 1, dose_unit: "unit", daily_units: 1, frequency: "daily", duration_days: 14, instructions: "As directed", rationale: null, status: "completed", acknowledged_at: today, supplement_nutrient_contribution: {}, combined_exposure_safety: {} },
  ]);
  render(<MemoryRouter><NutritionSupplementsPage /></MemoryRouter>);

  expect(await screen.findByText("Vitamin D")).toBeInTheDocument();
  await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "completed");
  expect(screen.queryByText("Vitamin D")).not.toBeInTheDocument();
  expect(screen.getByText("Iron")).toBeInTheDocument();
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
});

it("keeps supplement history readable while locking member acknowledgement without access", async () => {
  entitlementAccess.allowed = false;
  vi.mocked(api.listSupplementOrders).mockResolvedValue([{
    id: "order-1", plan_id: "plan-1", supplement_id: "supplement-1", name: "Vitamin D", dose_amount: 1,
    dose_unit: "unit", daily_units: 1, frequency: "daily", duration_days: 30, instructions: "After food",
    rationale: null, status: "active", acknowledged_at: null, supplement_nutrient_contribution: {},
    combined_exposure_safety: {},
  }]);
  render(<MemoryRouter><NutritionSupplementsPage /></MemoryRouter>);

  expect(await screen.findByText("Vitamin D")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Acknowledge" })).toBeDisabled();
  expect(screen.getByText(/Supplement management access is required/)).toBeInTheDocument();
});

it("uses the shared resolver when lab history cannot be loaded", async () => {
  await i18n.changeLanguage("fa");
  vi.mocked(api.listLabDocuments).mockRejectedValueOnce(new ApiError(
    503,
    "database password=secret",
    null,
    "SERVICE_UNAVAILABLE",
  ));
  render(<MemoryRouter><NutritionLabsPage /></MemoryRouter>);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("سرویس موقتاً در دسترس نیست");
  expect(alert).not.toHaveTextContent("database");
  expect(alert).not.toHaveTextContent("secret");
});

it("lets a physician claim an exact revision and choose replacements from the canonical catalogue", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.replacePhysicianFood).mockResolvedValue(physicianPlan);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(await screen.findByRole("button", { name: "Claim and view revision" }));
  expect(await screen.findByTestId("physician-review-case-header")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Plan review" }));
  expect(screen.getByText("Nutrient validation")).toBeInTheDocument();
  await user.click(screen.getByText(/Day 1/));
  await user.click(screen.getByText("Lunch"));
  await user.selectOptions(screen.getByRole("combobox", { name: "Replace Chicken breast" }), "food-2");
  await waitFor(() => expect(api.replacePhysicianFood).toHaveBeenCalledWith("plan-1", "meal-1", "food-1", "food-2"));
});

it("presents physician lab request failures through the shared resolver", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  vi.mocked(api.requestPhysicianLabs).mockRejectedValueOnce(new ApiError(
    409,
    "private workflow detail",
    null,
    "REVIEW_INVALID_STATE",
  ));
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(await screen.findByRole("button", { name: "Claim and view revision" }));
  await user.click(await screen.findByRole("tab", { name: "Laboratory review" }));
  await user.type(screen.getByLabelText("Requested tests"), "CBC");
  await user.click(screen.getByRole("button", { name: "Request labs" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This review is no longer in an actionable state");
  expect(alert).not.toHaveTextContent("private workflow detail");
});

it("refreshes the physician case and queue after reviewing a lab", async () => {
  const user = userEvent.setup();
  const review: api.PhysicianReviewQueueItem = {
    review_id: "review-1",
    plan_id: "plan-1",
    user_id: "user-1",
    member_display_name: "Member One",
    status: "pending",
    priority: 1,
    physician_user_id: "physician-1",
    requested_at: today,
    target_review_by: null,
    reviewed_at: null,
    overdue: false,
  };
  const lab = {
    id: "lab-1",
    original_filename: "cbc.pdf",
    content_type: "application/pdf",
    byte_size: 10,
    test_date: today,
    laboratory_name: "Lab",
    user_note: null,
    category: "CBC",
    review_status: "uploaded",
    review_notes: null,
    request_id: null,
    request_ids: [],
    uploaded_at: `${today}T12:00:00Z`,
  } satisfies api.LabDocument;
  const reviewedLab = { ...lab, review_status: "reviewed" } satisfies api.LabDocument;
  const updatedPlan = { ...physicianPlan, physician_review_status: "in_review", lifecycle_status: "physician_review_in_progress" } as WeeklyPlan;
  let queueReads = 0;
  vi.mocked(api.listPhysicianReviews).mockImplementation(async () => {
    queueReads += 1;
    return [{ ...review, status: queueReads >= 5 ? "in_review" : "pending" }];
  });
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan)
    .mockResolvedValueOnce({ ...physicianPlan, physician_review_status: "awaiting_lab_information" } as WeeklyPlan)
    .mockResolvedValueOnce(updatedPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValueOnce([lab]).mockResolvedValueOnce([reviewedLab]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  vi.mocked(api.reviewPhysicianLab).mockResolvedValue(reviewedLab);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(await screen.findByRole("button", { name: "Claim and view revision" }));
  await user.click(screen.getByRole("tab", { name: "Laboratory review" }));
  await user.click(await screen.findByRole("button", { name: "Mark reviewed" }));

  await waitFor(() => expect(api.reviewPhysicianLab).toHaveBeenCalledWith("lab-1", "reviewed", null));
  await waitFor(() => expect(api.getPhysicianPlan).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(api.listPhysicianLabs).toHaveBeenCalledTimes(2));
  expect(within(screen.getByTestId("physician-review-case-header")).getByText("In review")).toBeInTheDocument();
  expect(screen.getByText("Reviewed")).toBeInTheDocument();
});

it("opens the physician workbench dashboard with aggregate queue counts and overdue attention", async () => {
  const pending: api.PhysicianReviewQueueItem[] = [
    { review_id: "pending-old", plan_id: "pending-old-plan", user_id: "pending-old-user", member_display_name: "Old Patient", status: "pending", priority: 1, physician_user_id: null, requested_at: new Date(Date.now() - 3 * 86400000).toISOString(), target_review_by: new Date(Date.now() - 86400000).toISOString(), reviewed_at: null, overdue: true },
    { review_id: "pending-new", plan_id: "pending-new-plan", user_id: "pending-new-user", member_display_name: "New Patient", status: "pending", priority: 2, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
  ];
  const claimed: api.PhysicianReviewQueueItem[] = [
    { review_id: "claimed-1", plan_id: "claimed-plan", user_id: "claimed-user", member_display_name: "Claimed Patient", status: "in_review", priority: 3, physician_user_id: "physician-1", requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
  ];
  const approved: api.PhysicianReviewQueueItem[] = [
    { review_id: "approved-1", plan_id: "approved-plan", user_id: "approved-user", member_display_name: "Approved Patient", status: "approved", priority: 1, physician_user_id: "physician-1", requested_at: today, target_review_by: null, reviewed_at: today, overdue: false },
  ];
  vi.mocked(api.listPhysicianReviews).mockImplementation(async (view = "pending") => ({ pending, claimed, approved })[view]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  expect(await screen.findByTestId("physician-dashboard")).toBeInTheDocument();
  expect(screen.getAllByText("Waiting for review").length).toBeGreaterThan(0);
  expect(screen.getByText("In my review")).toBeInTheDocument();
  expect(screen.getAllByText("Needs attention").length).toBeGreaterThan(0);
  expect(screen.getByText("Approved today")).toBeInTheDocument();
  expect(screen.getByText("Old Patient")).toBeInTheDocument();
  expect(screen.getByText("Overdue")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /^Review queue/ })).toHaveTextContent("2");
  expect(screen.getByRole("tab", { name: /^My cases/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /^History/ })).toHaveTextContent("1");
});

it("switches physician sections and filters and sorts the compact queue client-side", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockImplementation(async (view = "pending") => view === "pending" ? [
    { review_id: "new", plan_id: "new-plan", user_id: "new-user", member_display_name: "New Patient", status: "pending", priority: 1, physician_user_id: null, requested_at: new Date().toISOString(), target_review_by: null, reviewed_at: null, overdue: false },
    { review_id: "old", plan_id: "old-plan", user_id: "old-user", member_display_name: "Old Patient", status: "pending", priority: 3, physician_user_id: null, requested_at: new Date(Date.now() - 86400000).toISOString(), target_review_by: null, reviewed_at: null, overdue: false },
  ] : []);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  const rows = () => screen.getAllByTestId("physician-review-case-row");
  expect(rows()[0]).toHaveTextContent("Old Patient");
  await user.selectOptions(screen.getByLabelText("Sort cases"), "newest");
  expect(rows()[0]).toHaveTextContent("New Patient");
  await user.selectOptions(screen.getByLabelText("Sort cases"), "oldest");
  expect(rows()[0]).toHaveTextContent("Old Patient");
  await user.type(screen.getByLabelText("Search member"), "New");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toHaveTextContent("New Patient");
  await user.click(screen.getByRole("tab", { name: /^My cases/ }));
  expect(screen.getByText("This queue is clear")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: /^History/ }));
  expect(screen.getByText("This queue is clear")).toBeInTheDocument();
});

it("opens a physician case view with five readable tabs and no raw status or JSON", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(screen.getByRole("button", { name: "Claim and view revision" }));
  expect(await screen.findByTestId("physician-review-case-header")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Summary" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Plan review" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Laboratory review" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Supplements" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Notes" })).toBeInTheDocument();
  expect(screen.getByText("Member profile summary")).toBeInTheDocument();
  expect(screen.getByText("Input snapshot")).toBeInTheDocument();
  expect(screen.queryByText("pending")).not.toBeInTheDocument();
  expect(screen.queryByText("in_review")).not.toBeInTheDocument();
  expect(screen.queryByRole("pre")).not.toBeInTheDocument();
  expect(screen.queryByText(/"input_snapshot"/)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Back to queue" }));
  expect(screen.getByTestId("physician-review-queue")).toBeInTheDocument();
});

it("keeps physician final actions wired to approve, request changes, and reject", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  vi.mocked(api.actOnPhysicianPlan).mockResolvedValue(physicianPlan);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(screen.getByRole("button", { name: "Claim and view revision" }));
  await user.click(await screen.findByRole("tab", { name: "Notes" }));
  await user.type(screen.getByLabelText("User-visible note"), "Review note");
  await user.click(screen.getByRole("button", { name: "Approve this revision" }));
  await user.click(screen.getByRole("button", { name: "Request changes" }));
  await user.click(screen.getByRole("button", { name: "Reject" }));

  await waitFor(() => expect(api.actOnPhysicianPlan).toHaveBeenCalledWith("plan-1", "approve", "Review note", null));
  expect(api.actOnPhysicianPlan).toHaveBeenCalledWith("plan-1", "request_changes", "Review note", null);
  expect(api.actOnPhysicianPlan).toHaveBeenCalledWith("plan-1", "reject", "Review note", null);
});

it("keeps physician plan days and meals closed until opened", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  await user.click(await screen.findByRole("button", { name: "Claim and view revision" }));

  const profileSummary = screen.getByText("Body and training");
  expect(profileSummary.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("Gym")).not.toBeVisible();
  await user.click(profileSummary);
  expect(screen.getByText("Gym")).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "Plan review" }));
  const daySummary = screen.getByText(/Day 1/);
  expect(daySummary.closest("details")).not.toBeNull();
  expect(daySummary.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("Chicken breast", { selector: ".physician-plan-foods span" })).not.toBeVisible();

  await user.click(daySummary);

  const mealSummary = screen.getByText("Lunch");
  expect(mealSummary.closest("details")).not.toHaveAttribute("open");
  await user.click(mealSummary);
  expect(screen.getByText("Chicken breast", { selector: ".physician-plan-foods span" })).toBeVisible();
});

it("switches from the physician queue into the selected case", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([{ review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false }]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  expect(screen.getByTestId("physician-review-queue")).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Claim and view revision" }));

  expect(await screen.findByTestId("physician-review-case-header")).toBeInTheDocument();
  expect(screen.queryByTestId("physician-review-queue")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Back to queue" }));
  expect(screen.getByTestId("physician-review-queue")).toBeInTheDocument();
});

it("separates physician queue views and keeps approved revisions read-only", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockImplementation(async (view = "pending") => view === "approved"
    ? [{ review_id: "approved-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "approved", priority: 1, physician_user_id: "physician-1", requested_at: today, target_review_by: null, reviewed_at: today, overdue: false }]
    : []);
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await waitFor(() => expect(screen.getByRole("tab", { name: /^History/ })).toHaveTextContent("1"));
  await user.click(screen.getByRole("tab", { name: /^History/ }));
  await user.click(screen.getByRole("button", { name: "View revision" }));
  expect(await screen.findByTestId("physician-review-case-header")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve this revision" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Plan review" }));
  await user.click(screen.getByText(/Day 1/));
  await user.click(screen.getByText("Lunch"));
  expect(screen.getByRole("spinbutton", { name: "Chicken breast quantity" })).toBeDisabled();
});

it("sorts physician queue rows and keeps every workbench section available", async () => {
  const user = userEvent.setup();
  const newerRequestedAt = new Date().toISOString();
  const olderRequestedAt = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
  const queues: Record<api.PhysicianQueueView, api.PhysicianReviewQueueItem[]> = {
    pending: [
      { review_id: "old-pending", plan_id: "old-plan", user_id: "old-user", member_display_name: "Old Member", status: "pending", priority: 1, physician_user_id: null, requested_at: olderRequestedAt, target_review_by: null, reviewed_at: null, overdue: false },
      { review_id: "new-pending", plan_id: "new-plan", user_id: "new-user", member_display_name: "New Member", status: "pending", priority: 1, physician_user_id: null, requested_at: newerRequestedAt, target_review_by: null, reviewed_at: null, overdue: false },
    ],
    claimed: [
      { review_id: "old-claimed", plan_id: "old-plan", user_id: "old-user", member_display_name: "Old Member", status: "in_review", priority: 1, physician_user_id: "physician-1", requested_at: olderRequestedAt, target_review_by: null, reviewed_at: null, overdue: false },
      { review_id: "new-claimed", plan_id: "new-plan", user_id: "new-user", member_display_name: "New Member", status: "in_review", priority: 1, physician_user_id: "physician-1", requested_at: newerRequestedAt, target_review_by: null, reviewed_at: null, overdue: false },
    ],
    approved: [
      { review_id: "old-approved", plan_id: "old-plan", user_id: "old-user", member_display_name: "Old Member", status: "approved", priority: 1, physician_user_id: "physician-1", requested_at: olderRequestedAt, target_review_by: null, reviewed_at: newerRequestedAt, overdue: false },
      { review_id: "new-approved", plan_id: "new-plan", user_id: "new-user", member_display_name: "New Member", status: "approved", priority: 1, physician_user_id: "physician-1", requested_at: newerRequestedAt, target_review_by: null, reviewed_at: newerRequestedAt, overdue: false },
    ],
  };
  vi.mocked(api.listPhysicianReviews).mockImplementation(async (view = "pending") => queues[view]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  const rows = () => screen.getAllByTestId("physician-review-case-row");
  await user.selectOptions(screen.getByLabelText("Sort cases"), "newest");
  expect(rows().map((row) => row.textContent)).toEqual([
    expect.stringContaining("New Member"),
    expect.stringContaining("Old Member"),
  ]);
  await user.click(screen.getByRole("tab", { name: /^My cases/ }));
  expect(rows().map((row) => row.textContent)).toEqual([
    expect.stringContaining("New Member"),
    expect.stringContaining("Old Member"),
  ]);
  await user.click(screen.getByRole("tab", { name: /^History/ }));
  expect(rows().map((row) => row.textContent)).toEqual([
    expect.stringContaining("New Member"),
    expect.stringContaining("Old Member"),
  ]);
});

it("renders physician queues as compact rows without expandable date-card groups", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([
    { review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
  ]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  expect(screen.getByTestId("physician-review-case-row")).toBeInTheDocument();
  expect(screen.queryByTestId("physician-review-case-group")).not.toBeInTheDocument();
});

it("localizes physician workbench navigation in Persian", async () => {
  await i18n.changeLanguage("fa");
  const now = new Date().toISOString();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([
    { review_id: "today", plan_id: "today-plan", user_id: "today-user", member_display_name: "کاربر امروز", status: "pending", priority: 1, physician_user_id: null, requested_at: now, target_review_by: null, reviewed_at: null, overdue: false },
    { review_id: "month", plan_id: "month-plan", user_id: "month-user", member_display_name: "کاربر قدیمی", status: "pending", priority: 1, physician_user_id: null, requested_at: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString(), target_review_by: null, reviewed_at: null, overdue: false },
  ]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "میز کار پزشک" })).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("tab", { name: /^صف بررسی/ }));
  expect(screen.getByRole("heading", { name: "صف بررسی" })).toBeInTheDocument();
});

it("lays out physician cases in a desk sidebar with clinical workspace tabs", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([
    { review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
  ]);
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "Physician workbench" })).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: /^Review queue/ }));
  expect(screen.getByTestId("physician-review-queue")).toBeInTheDocument();
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockResolvedValue(physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  await user.click(screen.getByRole("button", { name: "Claim and view revision" }));
  expect(screen.getByRole("tab", { name: "Summary" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Plan review" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Laboratory review" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Supplements" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Notes" })).toBeInTheDocument();
});

it("resets case-scoped physician notes before requesting labs for another member", async () => {
  const user = userEvent.setup();
  const secondPlan = { ...physicianPlan, id: "plan-2", revision: 2 } as unknown as WeeklyPlan;
  vi.mocked(api.listPhysicianReviews).mockResolvedValue([
    { review_id: "review-1", plan_id: "plan-1", user_id: "user-1", member_display_name: "Member One", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
    { review_id: "review-2", plan_id: "plan-2", user_id: "user-2", member_display_name: "Member Two", status: "pending", priority: 1, physician_user_id: null, requested_at: today, target_review_by: null, reviewed_at: null, overdue: false },
  ]);
  vi.mocked(api.claimPhysicianReview).mockResolvedValue({});
  vi.mocked(api.getPhysicianPlan).mockImplementation(async (planId) => planId === "plan-2" ? secondPlan : physicianPlan);
  vi.mocked(api.listPhysicianLabs).mockResolvedValue([]);
  vi.mocked(api.listPhysicianSupplementOrders).mockResolvedValue([]);
  vi.mocked(api.requestPhysicianLabs).mockResolvedValue({});
  render(<MemoryRouter><PhysicianNutritionReviewPage /></MemoryRouter>);

  await user.click(await screen.findByRole("tab", { name: /^Review queue/ }));
  const firstCase = (await screen.findByText("Member One")).closest("li");
  expect(firstCase).not.toBeNull();
  if (!firstCase) throw new Error("Member One queue case was not rendered");
  await user.click(within(firstCase).getByRole("button", { name: "Claim and view revision" }));
  await user.click(await screen.findByRole("tab", { name: "Notes" }));
  await user.type(screen.getByLabelText("User-visible note"), "First member note");

  await user.click(screen.getByRole("button", { name: "Back to queue" }));
  const secondCase = (await screen.findByText("Member Two")).closest("li");
  expect(secondCase).not.toBeNull();
  if (!secondCase) throw new Error("Member Two queue case was not rendered");
  await user.click(within(secondCase).getByRole("button", { name: "Claim and view revision" }));
  expect(await screen.findByTestId("physician-review-case-header")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Notes" }));
  expect(screen.getByLabelText("User-visible note")).toHaveValue("");
  await user.click(screen.getByRole("tab", { name: "Laboratory review" }));
  await user.click(screen.getByRole("button", { name: "Request labs" }));

  await waitFor(() => expect(api.requestPhysicianLabs).toHaveBeenCalledWith(
    "plan-2",
    ["CBC"],
    "For a safer plan review",
  ));
});

describe("Food photo nutrition estimation redesigned flow", () => {
  const completeEstimate: api.FoodPhotoEstimate = {
    id: "estimate-1",
    overall_confidence: 0.85,
    needs_user_confirmation: true,
    macro_totals: { calories: 350, protein_g: 40, carbohydrate_g: 20, fat_g: 10 },
    macro_totals_complete: true,
    items: [
      {
        item_id: "item-1",
        food_id: "food-1",
        name_guess: "Chicken breast",
        estimated_amount: 150,
        unit: "g",
        mapping_status: "resolved",
      },
    ],
  };

  const incompleteEstimate: api.FoodPhotoEstimate = {
    id: "estimate-2",
    overall_confidence: 0.7,
    needs_user_confirmation: true,
    macro_totals: { calories: 200, protein_g: 25, carbohydrate_g: 0, fat_g: 5 },
    macro_totals_complete: false,
    items: [
      {
        item_id: "item-1",
        food_id: "food-1",
        name_guess: "Chicken breast",
        estimated_amount: 100,
        unit: "g",
        mapping_status: "resolved",
      },
      {
        item_id: "item-2",
        food_id: null,
        name_guess: "Unknown sauce",
        estimated_amount: 50,
        unit: "unknown",
        mapping_status: "unresolved",
      },
    ],
  };

  async function openAndUpload(user: ReturnType<typeof userEvent.setup>) {
    expect(await screen.findByText("Logged calories")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Food photo/i }));
    await user.click(screen.getByRole("checkbox", { name: /third-party image processing/i }));
    const fileInput = screen.getByLabelText("Choose food photo");
    await waitFor(() => expect(fileInput).toBeEnabled());
    await user.upload(
      fileInput,
      new File(["image"], "meal.jpg", { type: "image/jpeg" })
    );
    expect(await screen.findByRole("img", { name: "Meal photo preview" })).toBeInTheDocument();
  }

  it("A: renders calories prominently and macros immediately after upload", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);

    expect(await screen.findByText("Estimated calories")).toBeInTheDocument();
    expect(screen.getByText("≈ 350 kcal")).toBeInTheDocument();
    expect(screen.getByText("≈ 40 g")).toBeInTheDocument();
    expect(screen.getByText("≈ 20 g")).toBeInTheDocument();
    expect(screen.getByText("≈ 10 g")).toBeInTheDocument();
    expect(screen.queryByText(/Partial estimate/i)).not.toBeInTheDocument();
  });

  it("keeps queued analysis interactive and refreshes the result in the background", async () => {
    const user = userEvent.setup();
    const queuedEstimate: api.FoodPhotoEstimate = {
      id: "estimate-queued",
      status: "queued",
      error_code: "agent_network_unavailable",
      error_message: "اینترنت بین‌الملل در دسترس نیست",
      items: [],
      overall_confidence: null,
      needs_user_confirmation: true,
      macro_totals: { calories: 0, protein_g: 0, carbohydrate_g: 0, fat_g: 0 },
      macro_totals_complete: false,
    };
    const completedEstimate = { ...completeEstimate, id: "estimate-queued", status: "estimated" as const };
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(queuedEstimate);
    vi.mocked(api.getFoodPhotoEstimate).mockResolvedValue(completedEstimate);
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    await waitFor(() => expect(document.querySelector(".nutrition-photo-status")).toHaveTextContent("Photo analysis is queued"));
    expect(document.querySelector(".nutrition-photo-status")).toHaveTextContent("International internet is unavailable");
    expect(screen.queryByText("Estimated calories")).not.toBeInTheDocument();

    await waitFor(() => expect(api.getFoodPhotoEstimate).toHaveBeenCalledWith("estimate-queued"), { timeout: 4_000 });
    expect(await screen.findByText("Estimated calories")).toBeInTheDocument();
    expect(screen.queryByText("International internet is unavailable")).not.toBeInTheDocument();
    expect(screen.getByText("≈ 350 kcal")).toBeInTheDocument();
    expect(api.getFoodPhotoEstimate).toHaveBeenCalledWith("estimate-queued");
  });

  it("B: keeps detection details collapsed by default", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    const { container } = render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    await screen.findByText("Estimated calories");

    const details = container.querySelector("details.nutrition-photo-details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
  });

  it("C: allows updating item amount in detection details", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    vi.mocked(api.correctFoodPhotoItem).mockResolvedValue({
      ...completeEstimate,
      macro_totals: { calories: 420, protein_g: 48, carbohydrate_g: 20, fat_g: 12 },
      items: [{ ...completeEstimate.items[0], estimated_amount: 180 }],
    });
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    const amountInput = await screen.findByRole("spinbutton", { name: "Chicken breast amount" });
    await user.clear(amountInput);
    await user.type(amountInput, "180");
    await user.tab();

    await waitFor(() =>
      expect(api.correctFoodPhotoItem).toHaveBeenCalledWith("estimate-1", "item-1", {
        estimated_amount: 180,
      })
    );
  });

  it("D: allows removing an item from the estimate", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    vi.mocked(api.correctFoodPhotoItem).mockResolvedValue({
      ...completeEstimate,
      items: [],
      macro_totals: { calories: 0, protein_g: 0, carbohydrate_g: 0, fat_g: 0 },
    });
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    const removeBtn = await screen.findByRole("button", { name: "Remove" });
    await user.click(removeBtn);

    await waitFor(() =>
      expect(api.correctFoodPhotoItem).toHaveBeenCalledWith("estimate-1", "item-1", {
        remove: true,
      })
    );
  });

  it("E: displays Needs review and food catalogue selector for unresolved items", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(incompleteEstimate);
    vi.mocked(api.correctFoodPhotoItem).mockResolvedValue({
      ...completeEstimate,
      id: "estimate-2",
    });
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    expect(await screen.findByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("Matched")).toBeInTheDocument();

    const select = screen.getByRole("combobox", { name: "Choose food for Unknown sauce" });
    await user.selectOptions(select, "food-2");
    const gramInput = screen.getByRole("spinbutton", { name: "Unknown sauce amount in grams" });
    await user.type(gramInput, "60");

    const applyBtn = screen.getByRole("button", { name: "Apply" });
    expect(applyBtn).toBeEnabled();
    await user.click(applyBtn);

    await waitFor(() =>
      expect(api.correctFoodPhotoItem).toHaveBeenCalledWith("estimate-2", "item-2", {
        food_id: "food-2",
        estimated_amount: 60,
      })
    );
  });

  it("F: disables confirm button and displays guidance when estimate is incomplete", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(incompleteEstimate);
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    expect(await screen.findByText("Partial estimate — review the items below to complete the result.")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "Confirm and log" });
    expect(confirmBtn).toBeDisabled();
  });

  it("G: enables confirm button and logs food once estimate is complete", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    vi.mocked(api.confirmFoodPhoto).mockResolvedValue({});
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    const confirmBtn = await screen.findByRole("button", { name: "Confirm and log" });
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    await waitFor(() =>
      expect(api.confirmFoodPhoto).toHaveBeenCalledWith("estimate-1", today)
    );
  });

  it("H: confirms Free Meal preview and preserves return navigation", async () => {
    const user = userEvent.setup();
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(completeEstimate);
    vi.mocked(api.confirmFreeMealPhotoPreview).mockResolvedValue({
      calories: 350,
      protein_g: 40,
      carbohydrate_g: 20,
      fat_g: 10,
    });
    render(
      <MemoryRouter initialEntries={["/tracking?freeMealId=meal-42&return=/nutrition-estimate"]}>
        <NutritionTrackingPage />
      </MemoryRouter>
    );

    expect(await screen.findByText("Logged calories")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Food photo/i })).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("checkbox", { name: /third-party image processing/i }));
    const fileInput = screen.getByLabelText("Choose food photo");
    await waitFor(() => expect(fileInput).toBeEnabled());
    await user.upload(
      fileInput,
      new File(["image"], "meal.jpg", { type: "image/jpeg" })
    );
    expect(await screen.findByRole("img", { name: "Meal photo preview" })).toBeInTheDocument();

    const confirmBtn = await screen.findByRole("button", {
      name: "Confirm and return to Free Meal",
    });
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    await waitFor(() =>
      expect(api.confirmFreeMealPhotoPreview).toHaveBeenCalledWith("estimate-1")
    );
  });

  it("I: unmapped food with direct AI macros is considered ready without review and enables confirm immediately", async () => {
    const user = userEvent.setup();
    const directAiEstimate: api.FoodPhotoEstimate = {
      id: "estimate-direct",
      overall_confidence: 0.9,
      needs_user_confirmation: true,
      macro_totals: { calories: 610, protein_g: 57, carbohydrate_g: 60, fat_g: 15 },
      macro_totals_complete: true,
      items: [
        {
          item_id: "item-joojeh",
          food_id: null,
          name_guess: "Joojeh Kabab",
          estimated_amount: 250,
          unit: "g",
          mapping_status: "unresolved",
          calories: 350,
          protein_g: 52,
          carbohydrate_g: 2,
          fat_g: 14,
        },
      ],
    };
    vi.mocked(api.estimateFoodPhoto).mockResolvedValue(directAiEstimate);
    vi.mocked(api.confirmFoodPhoto).mockResolvedValue({});
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);

    await openAndUpload(user);
    expect(await screen.findByText("Estimated calories")).toBeInTheDocument();
    expect(screen.getByText("≈ 610 kcal")).toBeInTheDocument();
    expect(screen.queryByText(/Partial estimate/i)).not.toBeInTheDocument();
    expect(screen.getByText("AI estimated")).toBeInTheDocument();
    expect(screen.queryByText("Needs review")).not.toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "Confirm and log" });
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);
    await waitFor(() =>
      expect(api.confirmFoodPhoto).toHaveBeenCalledWith("estimate-direct", today)
    );
  });
});


it("writes check-ins to the date currently displayed by tracking", async () => {
  vi.mocked(api.saveDailyCheckIn).mockResolvedValue(summary);
  render(<MemoryRouter initialEntries={["/nutrition-tracking?entryDate=2026-09-28"]}><NutritionTrackingPage /></MemoryRouter>);
  await waitFor(() => expect(api.getDailyTracking).toHaveBeenCalledWith("2026-09-28"));
  fireEvent.click(screen.getByRole("button", { name: "Off plan" }));
  await waitFor(() => expect(api.saveDailyCheckIn).toHaveBeenCalledWith("2026-09-28", "off_plan"));
});

it("refreshes the tracking date when the page returns after midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-09-29T12:00:00Z"));
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);
    await waitFor(() => expect(api.getDailyTracking).toHaveBeenCalledWith("2026-09-29"));
    vi.setSystemTime(new Date("2026-09-30T12:00:00Z"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(api.getDailyTracking).toHaveBeenCalledWith("2026-09-30"));
  } finally { vi.useRealTimers(); }
});

it("handles web food-photo unsuitable files, offline preservation, uncertain polling, 503, and unknown errors in Persian", async () => {
  await i18n.changeLanguage("fa");
  const user = userEvent.setup({ applyAccept: false });
  const onlineSpy = vi.spyOn(window.navigator, "onLine", "get");
  onlineSpy.mockReturnValue(true);

  try {
    render(<MemoryRouter><NutritionTrackingPage /></MemoryRouter>);
    await user.click(await screen.findByRole("button", { name: /عکس وعده/i }));
    await user.click(screen.getByRole("checkbox", { name: /با پردازش عکس توسط سرویس ثالث موافقم/i }));
    const fileInput = screen.getByLabelText("انتخاب عکس غذا");
    await waitFor(() => expect(fileInput).toBeEnabled());

    // 1. Unsupported format
    await user.upload(fileInput, new File(["gif"], "meal.gif", { type: "image/gif" }));
    expect(await screen.findByText(/فرمت این عکس پشتیبانی نمی‌شه/)).toBeInTheDocument();

    // 2. Offline before send preserves selected file without calling API
    onlineSpy.mockReturnValue(false);
    await user.upload(fileInput, new File(["img"], "meal.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText("انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.")).toBeInTheDocument();
    expect(api.estimateFoodPhoto).not.toHaveBeenCalled();

    // 3. Back online: server 503 -> unknown error -> uncertain queued poll check (GET only)
    onlineSpy.mockReturnValue(true);
    vi.mocked(api.estimateFoodPhoto)
      .mockRejectedValueOnce(new ApiError(503, "internal", null, "FOOD_PHOTO_PROVIDER_UNAVAILABLE"))
      .mockRejectedValueOnce(new Error("leaked /var/private/secret path"))
      .mockResolvedValueOnce({
        id: "est-uncertain",
        status: "queued",
        items: [],
        overall_confidence: null,
        needs_user_confirmation: true,
        macro_totals: { calories: 0, protein_g: 0, carbohydrate_g: 0, fat_g: 0 },
        macro_totals_complete: false,
      });

    await user.click(screen.getByRole("button", { name: "تلاش دوباره" }));
    expect(await screen.findByText("فعلاً نمی‌تونم به سرویس تحلیل وصل شم 🛠️ یه کم دیگه دوباره امتحان کن.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "تلاش دوباره" }));
    expect(await screen.findByText("این بار نتونستم عکس رو تحلیل کنم 🥲 دوباره امتحان کن.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("/var/private/secret");

    vi.mocked(api.getFoodPhotoEstimate).mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"));
    await user.click(screen.getByRole("button", { name: "تلاش دوباره" }));
    await waitFor(() => expect(api.estimateFoodPhoto).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole("status")).toHaveTextContent("تحلیل عکس در صف قرار گرفت");

    await waitFor(() => expect(screen.getByText("هنوز نتیجهٔ تحلیل رو نگرفتم ⏳")).toBeInTheDocument(), { timeout: 4_000 });
    expect(api.estimateFoodPhoto).toHaveBeenCalledTimes(3);
  } finally {
    onlineSpy.mockRestore();
    await i18n.changeLanguage("en");
  }
});
