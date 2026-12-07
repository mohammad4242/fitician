import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ScrollView } from "react-native";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ApiError } from "@fitician/core";
import type {
  NutritionProfile,
  SafetyDecision,
  SafetyProfileResponse,
} from "@fitician/core/nutrition";
import type { Profile, SharedProfile } from "@fitician/core/profile";
import { isoDateToJalaliParts } from "@fitician/core/iran-calendar";
import { getProfileBirthDateBounds } from "@fitician/core/profile-validation";

jest.mock("expo-router", () => ({ useRouter: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../ui/navigation/BackBehaviorProvider", () => ({ useAndroidBackHandler: jest.fn() }));
jest.mock("../ui/navigation/RouteGuards", () => ({
  useMobileRouteSnapshot: jest.fn(),
  useRefreshMobileProfileStatus: jest.fn(),
}));
jest.mock("./profileApi", () => ({ createProfileApi: jest.fn() }));
jest.mock("../nutrition/nutritionCatalogueApi", () => ({
  createNutritionCatalogueApi: jest.fn(() => ({
    getOptions: jest.fn<() => Promise<{ items: unknown[] }>>().mockResolvedValue({ items: [] }),
  })),
}));
jest.mock("./ProfilePhotoControl", () => ({ ProfilePhotoControl: () => null }));
jest.mock("../accountDeletion/AccountPrivacyLinks", () => ({ AccountPrivacyLinks: () => null }));

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useRouter } from "expo-router";
import { useMobileRouteSnapshot, useRefreshMobileProfileStatus } from "../ui/navigation/RouteGuards";
import { createNutritionCatalogueApi } from "../nutrition/nutritionCatalogueApi";
import { createProfileApi } from "./profileApi";
import { ProfileScreen } from "./ProfileScreen";

const mockUseMobileAuth = jest.mocked(useMobileAuth);
const mockUseRouter = jest.mocked(useRouter);
const mockUseRouteSnapshot = jest.mocked(useMobileRouteSnapshot);
const mockRefreshProfileStatus = jest.mocked(useRefreshMobileProfileStatus);
const mockCreateProfileApi = jest.mocked(createProfileApi);
const mockPush = jest.fn();

const shared = {
  birth_date: "1992-05-12",
  current_weight_kg: 64,
  display_name: "سارا احمدی",
  fitness_goal: "body_recomposition",
  height_cm: 168,
  product_mode: "both",
  profile_photo_url: null,
  sex: "female",
  user_id: "user-1",
  weight_measured_at: "2026-09-01T10:00:00Z",
} as SharedProfile;

const profile = {
  ...shared,
  available_equipment: ["bodyweight"],
  circumferences_measured_at: null,
  created_at: "2026-08-01T10:00:00Z",
  experience_level: "beginner",
  home_training_setup: "bodyweight_only",
  hip_circumference_cm: null,
  physical_limitations: null,
  plan_duration_weeks: 4,
  preferred_weekdays: [0, 2, 4],
  priority_muscles: ["glutes"],
  session_duration_minutes: 45,
  shoulder_circumference_cm: null,
  training_age_months: 8,
  training_cautions: [],
  training_days_per_week: 3,
  training_intensity: "moderate",
  training_location: "home",
  updated_at: "2026-09-01T10:00:00Z",
  waist_circumference_cm: null,
} as Profile;

const nutrition = {
  accepts_batch_cooking: true,
  accepts_leftovers: true,
  allergies: [],
  budget_style: "flexible",
  cooking_equipment: [],
  cooking_frequency_per_week: 0,
  cooking_skill: "none",
  currency: "IRR",
  created_at: "2026-08-01T10:00:00Z",
  daily_activity_level: "moderate",
  daily_check_in_enabled: false,
  dietary_pattern: "omnivore",
  disliked_foods: [],
  favourite_foods: [],
  foods_available_at_home: [],
  individual_monthly_food_budget_irr: 0,
  intolerances: [],
  main_meal_count_bucket: "three_main_meals",
  maximum_meal_repetition_per_week: 3,
  maximum_cooking_time_minutes: 0,
  meals_per_day: 3,
  meal_preparation_preference: "no_cooking",
  metabolic_basis: null,
  never_suggest_foods: [],
  onboarding_status: "completed",
  plan_style: "balanced",
  physician_review_required: false,
  preferred_check_in_time: null,
  preferred_plan_start_day: "saturday",
  preferred_variety: "medium",
  refrigerator_access: true,
  religious_cultural_exclusions: [],
  refused_foods: [],
  snacks_per_day: 1,
  supplied_meal_source: null,
  supplied_meals_per_week: 0,
  target_weight_change_kg_per_week: null,
  updated_at: "2026-09-01T10:00:00Z",
  user_id: "user-1",
  weekly_budget_irr: 0,
  weight_rate_mode: "safe",
  work_shift_context: null,
} as NutritionProfile;

const savedSafetyProfile: SafetyProfileResponse = {
  revision: 2,
  updated_at: "2026-09-01T10:00:00Z",
  conditions: [{ code: "lipid_disorder", details: "پایش دوره‌ای" }],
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
    id: "safety-dec-2",
    outcome: "physician_manual_plan_required",
    policy_version: "medical-condition-v1",
    reason_codes: ["dangerous_food_reaction_history"],
    requires_physician_review: true,
    can_continue_onboarding: false,
    message: "برای حفظ ایمنی، برنامه غذایی باید توسط پزشک فیتیشن تنظیم شود.",
    created_at: "2026-09-01T10:00:00Z",
  },
};

function resolved<T>(value: T) {
  return jest.fn<() => Promise<T>>().mockResolvedValue(value);
}

function renderProfile() {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { height: 800, width: 390, x: 0, y: 0 },
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
    }}>
      <ProfileScreen />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
  mockUseMobileAuth.mockReturnValue({
    download: jest.fn(),
    request: jest.fn(),
    status: "signed_in",
    upload: jest.fn(),
    user: { email: "sara@example.com", id: "user-1" },
  } as never);
  mockUseRouter.mockReturnValue({ back: jest.fn(), push: mockPush } as never);
  mockUseRouteSnapshot.mockReturnValue({
    profile: { completionState: "complete", productMode: "both", status: "resolved" },
  } as never);
  mockRefreshProfileStatus.mockReturnValue(jest.fn<() => Promise<void>>().mockResolvedValue(undefined));
  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(nutrition),
    getProfile: resolved(profile),
    getSafetyProfile: resolved(null),
    getSharedProfile: resolved(shared),
    saveNutritionProfile: resolved(nutrition),
    saveSafetyProfile: resolved(savedSafetyProfile.decision),
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(profile),
  } as never);
});

test("renders the Web profile summary before the native section editor", async () => {
  renderProfile();

  expect(await screen.findByRole("header", { name: "پروفایل ورزشی" })).toBeTruthy();
  expect(screen.getByText("سارا احمدی")).toBeTruthy();
  expect(screen.getByText("sara@example.com")).toBeTruthy();
  expect(screen.getByText("قد")).toBeTruthy();
  expect(screen.getByText("۱۶۸ سانتی‌متر")).toBeTruthy();
  expect(screen.getByText("وزن")).toBeTruthy();
  expect(screen.getAllByText("۶۴ کیلوگرم").length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText("سن")).toBeTruthy();
  expect(screen.getByText("۳۴")).toBeTruthy();
  expect(screen.getByText("فعالیت")).toBeTruthy();
  expect(screen.getByText("۳ روز در هفته")).toBeTruthy();
  expect(screen.getByText("هدف")).toBeTruthy();
  expect(screen.getAllByText("ریکامپ").length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByText("بازترکیب بدنی")).toBeNull();
  expect(screen.getByText("زن")).toBeTruthy();
  expect(screen.getByText("مرد")).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "سایر" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "ترجیح می‌دهم نگویم" })).toBeNull();
  expect(screen.getByText("مشخصات فردی")).toBeTruthy();
  expect(screen.getByText("بدن و هدف")).toBeTruthy();
  expect(screen.getByText("مرحله ۱ از ۳")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ویرایش پروفایل" })).toBeTruthy();
  expect(screen.getByRole("header", { name: "آخرین اندازه‌گیری وزن" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "مشاهده روند بدن" })).toBeTruthy();
});

test("Edit waits for an unmeasured personal editor", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  const personalEditor = screen.getByTestId("profile-personal-editor");
  const scrollView = screen.UNSAFE_getByType(ScrollView).instance;
  const scrollTo = jest.spyOn(scrollView, "scrollTo");

  fireEvent.press(screen.getByRole("button", { name: "ویرایش پروفایل" }));
  fireEvent(personalEditor, "layout", { nativeEvent: { layout: { x: 0, y: 920, width: 340, height: 500 } } });

  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 920, animated: true }));
});

test("Edit reveals the measured personal editor when it is already selected", async () => {
  renderProfile();
  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  const scrollTo = jest.spyOn(screen.UNSAFE_getByType(ScrollView).instance, "scrollTo");
  fireEvent(screen.getByTestId("profile-personal-editor"), "layout", {
    nativeEvent: { layout: { x: 0, y: 920, width: 340, height: 500 } },
  });
  fireEvent.press(screen.getByRole("button", { name: "ویرایش پروفایل" }));
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(
    expect.objectContaining({ y: 920, animated: true }),
  ));
});

test("Edit waits for the personal editor to remount from another section", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  const scrollView = screen.UNSAFE_getByType(ScrollView).instance;
  const scrollTo = jest.spyOn(scrollView, "scrollTo");
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));
  fireEvent.press(screen.getByRole("button", { name: "ویرایش پروفایل" }));
  const personalEditor = screen.getByTestId("profile-personal-editor");
  fireEvent(personalEditor, "layout", { nativeEvent: { layout: { x: 0, y: 1240, width: 340, height: 500 } } });

  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 1240, animated: true }));
});

test("Edit uses the updated editor position after clearing a save notice", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  const personalEditor = screen.getByTestId("profile-personal-editor");
  const scrollTo = jest.spyOn(screen.UNSAFE_getByType(ScrollView).instance, "scrollTo");
  fireEvent.press(screen.getByRole("button", { name: "ذخیره تغییرات" }));
  await screen.findByText("تغییرات ذخیره شد.");
  fireEvent(personalEditor, "layout", { nativeEvent: { layout: { x: 0, y: 1100, width: 340, height: 500 } } });
  scrollTo.mockClear();

  fireEvent.press(screen.getByRole("button", { name: "ویرایش پروفایل" }));
  expect(scrollTo).not.toHaveBeenCalled();
  fireEvent(personalEditor, "layout", { nativeEvent: { layout: { x: 0, y: 920, width: 340, height: 500 } } });

  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 920, animated: true }));
});

test("bounds the profile birth-date picker with the Core age policy", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByTestId("profile-birth-date-trigger"));

  const bounds = getProfileBirthDateBounds(new Date());
  const minYear = isoDateToJalaliParts(bounds.min).year;
  const maxYear = isoDateToJalaliParts(bounds.max).year;
  const years = screen.getAllByTestId(/profile-birth-date-option-year-/);

  expect(years).toHaveLength(maxYear - minYear + 1);
  expect(screen.getByTestId(`profile-birth-date-option-year-${minYear}`)).toBeTruthy();
  expect(screen.getByTestId(`profile-birth-date-option-year-${maxYear}`)).toBeTruthy();
  expect(screen.queryByTestId("profile-birth-date-option-year-1300")).toBeNull();
  expect(screen.queryByTestId("profile-birth-date-option-year-1500")).toBeNull();
});

test("keeps profile edits sectioned and routes body progress through the member flow", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));
  expect(screen.getByText("تنظیمات تمرین")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "آخرین اندازه‌گیری وزن" })).toBeNull();

  fireEvent.press(screen.getByRole("radio", { name: "شخصی" }));
  expect(screen.getByText("مشخصات فردی")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "مشاهده روند بدن" }));

  expect(mockPush).toHaveBeenCalledWith("/member/body-analysis-history");
});

test("keeps progress limited to sections available for the loaded mode", async () => {
  mockUseRouteSnapshot.mockReturnValue({
    profile: { completionState: "training_ready", productMode: "training", status: "resolved" },
  } as never);
  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(null),
    getProfile: resolved(profile),
    getSafetyProfile: resolved(null),
    getSharedProfile: resolved(shared),
    saveNutritionProfile: resolved(nutrition),
    saveSafetyProfile: resolved(savedSafetyProfile.decision),
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(profile),
  } as never);

  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  expect(screen.getByRole("radio", { name: "شخصی" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "تمرینی" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "تغذیه‌ای" })).toBeNull();
  expect(screen.getByText("مرحله ۱ از ۲")).toBeTruthy();
});

test("edits home training through four canonical presets", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));

  for (const label of ["۳۰ دقیقه", "۴۵ دقیقه", "۶۰ دقیقه", "۷۵ دقیقه", "۹۰ دقیقه", "بیش از ۹۰ دقیقه"]) {
    expect(screen.getByRole("radio", { name: label })).toBeTruthy();
  }
  for (const label of ["وزن بدن", "دمبل", "کش", "دمبل + کش"]) {
    expect(screen.getByRole("radio", { name: label })).toBeTruthy();
  }
  expect(screen.getByRole("radio", { name: "وزن بدن" }).props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.queryByRole("checkbox", { name: "میله بارفیکس" })).toBeNull();
  expect(screen.queryByText("تجهیزات موجود")).toBeNull();

  fireEvent.press(screen.getByRole("radio", { name: "کش" }));
  fireEvent.press(screen.getByRole("button", { name: "ذخیره تغییرات" }));

  const api = mockCreateProfileApi.mock.results[mockCreateProfileApi.mock.results.length - 1]?.value as {
    readonly updateProfile: jest.Mock;
  };
  await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({
    available_equipment: ["bodyweight", "resistance_band", "pull_up_bar"],
    home_training_setup: "resistance_bands_available",
  }));
});

test("uses the shared weekday presets and saves the selected calendar", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));

  expect(screen.getByRole("radio", { name: "شنبه · دوشنبه · چهارشنبه" }).props.accessibilityState)
    .toMatchObject({ selected: true });
  fireEvent.press(screen.getByRole("radio", { name: "یکشنبه · سه‌شنبه · پنجشنبه" }));
  expect(screen.getByRole("radio", { name: "یکشنبه · سه‌شنبه · پنجشنبه" }).props.accessibilityState)
    .toMatchObject({ selected: true });

  fireEvent.press(screen.getByRole("button", { name: "ذخیره تغییرات" }));
  const api = mockCreateProfileApi.mock.results[mockCreateProfileApi.mock.results.length - 1]?.value as {
    readonly updateProfile: jest.Mock;
  };
  await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith(
    expect.objectContaining({ preferred_weekdays: [1, 3, 5] }),
  ));
});

test("keeps an existing custom Friday calendar unchanged on profile load", async () => {
  const customProfile = {
    ...profile,
    preferred_weekdays: [0, 2, 4, 6],
    training_days_per_week: 4,
  } as Profile;
  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(nutrition),
    getProfile: resolved(customProfile),
    getSharedProfile: resolved(shared),
    saveNutritionProfile: resolved(nutrition),
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(customProfile),
  } as never);

  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));

  expect(screen.getByLabelText("روزهای دلخواه")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "شنبه" }).props.accessibilityState)
    .toMatchObject({ checked: true });
  expect(screen.getByRole("checkbox", { name: "جمعه" }).props.accessibilityState)
    .toMatchObject({ checked: true });
  const api = mockCreateProfileApi.mock.results[mockCreateProfileApi.mock.results.length - 1]?.value as {
    readonly updateProfile: jest.Mock;
  };
  expect(api.updateProfile).not.toHaveBeenCalled();
});

test("shows the exact preferred weekday validation message", async () => {
  const invalidProfile = {
    ...profile,
    preferred_weekdays: [0, 2, 4],
    training_days_per_week: 4,
  } as Profile;
  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(nutrition),
    getProfile: resolved(invalidProfile),
    getSharedProfile: resolved(shared),
    saveNutritionProfile: resolved(nutrition),
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(invalidProfile),
  } as never);

  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تمرینی" }));
  fireEvent.press(screen.getByRole("button", { name: "ذخیره تغییرات" }));

  expect(await screen.findByText("تعداد روزهای انتخابی باید دقیقاً برابر تعداد روزهای تمرین در هفته باشد.")).toBeTruthy();
  expect(screen.queryByText("preferredWeekdaysInvalid")).toBeNull();
});

test("saves personal edits through the existing updateProfile API", async () => {
  renderProfile();

  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.changeText(screen.getByLabelText("نام نمایشی"), "سارا جدید");
  fireEvent.press(screen.getByRole("button", { name: "ذخیره تغییرات" }));

  const api = mockCreateProfileApi.mock.results[mockCreateProfileApi.mock.results.length - 1]?.value as {
    readonly updateProfile: jest.Mock;
  };
  await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ display_name: "سارا جدید" }));
});

test("separates allergies/intolerances from preferences and saves them independently on native", async () => {
  const allergyItem = {
    target_type: "food" as const,
    target_id: "food-peanut",
    name_fa: "بادام زمینی",
    name_en: "Peanut",
    category: "nuts",
    image_url: null,
    details: "شدید",
  };
  const intoleranceOption = {
    target_type: "food" as const,
    target_id: "food-milk",
    name_fa: "شیر",
    name_en: "Milk",
    category: "dairy",
    image_url: null,
  };
  const legacyNutrition = {
    ...nutrition,
    individual_monthly_food_budget_irr: 15_000_000,
    favourite_catalogue_items: [
      { target_type: "food" as const, target_id: "food-rice", name_fa: "برنج", name_en: "Rice", category: "grain", image_url: null },
    ],
    allergy_catalogue_items: [allergyItem],
    intolerance_catalogue_items: [],
  } as NutritionProfile;
  const saveNutritionProfile = jest.fn<() => Promise<NutritionProfile>>().mockResolvedValue({
    ...legacyNutrition,
    intolerance_catalogue_items: [{ ...intoleranceOption, details: null }],
  });
  const saveSafetyProfile = jest.fn<() => Promise<SafetyDecision>>();
  jest.mocked(createNutritionCatalogueApi).mockReturnValue({
    getOptions: jest.fn<() => Promise<{ items: typeof intoleranceOption[] }>>().mockResolvedValue({
      items: [intoleranceOption],
    }),
  } as never);
  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(legacyNutrition),
    getProfile: resolved(profile),
    getSafetyProfile: resolved(savedSafetyProfile),
    getSharedProfile: resolved(shared),
    saveNutritionProfile,
    saveSafetyProfile,
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(profile),
  } as never);

  renderProfile();
  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تغذیه‌ای" }));

  expect(await screen.findByRole("header", { name: "حساسیت و عدم‌تحمل غذایی" })).toBeTruthy();
  expect(screen.getByText("بادام زمینی: شدید")).toBeTruthy();

  fireEvent.press(screen.getByLabelText("عدم‌تحمل غذایی / غذاهایی که با بدنت سازگار نیست افزودن"));
  fireEvent.press(await screen.findByRole("button", { name: /شیر/ }));
  for (const closeBtn of screen.getAllByRole("button", { name: "بستن" })) {
    fireEvent.press(closeBtn);
  }
  fireEvent.press(screen.getByRole("button", { name: "ذخیره حساسیت و عدم‌تحمل" }));

  await waitFor(() => expect(saveNutritionProfile).toHaveBeenCalledTimes(1));
  expect(saveNutritionProfile).toHaveBeenCalledWith(expect.objectContaining({
    individual_monthly_food_budget_irr: 15_000_000,
    favourite_catalogue_items: [{ target_type: "food", target_id: "food-rice" }],
    allergy_catalogue_items: [{ target_type: "food", target_id: "food-peanut", details: "شدید" }],
    intolerance_catalogue_items: [{ target_type: "food", target_id: "food-milk", details: null }],
  }));
  expect(saveSafetyProfile).not.toHaveBeenCalled();
  expect(await screen.findByText("حساسیت‌ها و موارد عدم‌تحمل غذایی ذخیره شد.")).toBeTruthy();
});

test("loads real safety answers on native, requires confirmation, preserves details, and handles 409/errors", async () => {
  const reassessed: SafetyProfileResponse = {
    ...savedSafetyProfile,
    revision: 3,
    dangerous_food_reaction_history: false,
    decision: {
      ...savedSafetyProfile.decision,
      id: "safety-dec-3",
      outcome: "automatic_draft_requires_physician_review",
      can_continue_onboarding: true,
      message: "برنامه اولیه آماده می‌شود اما برای فعال‌شدن به بررسی پزشک فیتیشن نیاز دارد.",
    },
  };
  const getSafetyProfile = jest.fn<() => Promise<SafetyProfileResponse | null>>()
    .mockRejectedValueOnce(new ApiError(500, "Server error"))
    .mockResolvedValueOnce(savedSafetyProfile)
    .mockResolvedValueOnce(reassessed);
  const saveSafetyProfile = jest.fn<() => Promise<SafetyDecision>>()
    .mockRejectedValueOnce(new ApiError(409, "Conflict", null, "NUTRITION_SAFETY_REVISION_CONFLICT"))
    .mockResolvedValueOnce(reassessed.decision);

  mockCreateProfileApi.mockReturnValue({
    getNutritionProfile: resolved(nutrition),
    getProfile: resolved(profile),
    getSafetyProfile,
    getSharedProfile: resolved(shared),
    saveNutritionProfile: resolved(nutrition),
    saveSafetyProfile,
    saveSharedProfile: resolved(shared),
    updateProfile: resolved(profile),
  } as never);

  renderProfile();
  await screen.findByRole("header", { name: "پروفایل ورزشی" });
  fireEvent.press(screen.getByRole("radio", { name: "تغذیه‌ای" }));

  // Failed safety read must NOT show a default saveable form
  expect(await screen.findByRole("button", { name: "بارگذاری مجدد اطلاعات ایمنی" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" })).toBeNull();

  // Reloading loads real saved answers
  fireEvent.press(screen.getByRole("button", { name: "بارگذاری مجدد اطلاعات ایمنی" }));
  expect(await screen.findByText("نیاز به تنظیم دستی پزشک")).toBeTruthy();
  expect(screen.getByDisplayValue("آتورواستاتین")).toBeTruthy();
  expect(screen.getByDisplayValue("کاهش نمک")).toBeTruthy();
  expect(screen.getByText("اختلال چربی خون: پایش دوره‌ای")).toBeTruthy();

  const saveBtn = screen.getByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" });
  expect(saveBtn.props.accessibilityState?.disabled).toBe(true);

  fireEvent(screen.getByLabelText("سابقهٔ واکنش شدید یا خطرناک به غذا"), "valueChange", false);
  fireEvent.press(screen.getByRole("checkbox", { name: /تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است/ }));
  fireEvent.press(saveBtn);

  // First save hits 409 conflict
  expect(await screen.findByRole("button", { name: "بارگذاری مجدد اطلاعات فعلی" })).toBeTruthy();

  // Second save succeeds and updates outcome without equating save with standard_automatic
  fireEvent.press(screen.getByRole("button", { name: "ذخیره و ارزیابی مجدد اطلاعات ایمنی" }));
  await waitFor(() => expect(saveSafetyProfile).toHaveBeenCalledTimes(2));
  expect(saveSafetyProfile).toHaveBeenLastCalledWith(expect.objectContaining({
    expected_revision: 2,
    dangerous_food_reaction_history: false,
    conditions: [{ code: "lipid_disorder", details: "پایش دوره‌ای" }],
    medications: [{ name: "آتورواستاتین", dosage: "۲۰ میلی‌گرم", notes: "شب‌ها" }],
    physician_dietary_restrictions: "کاهش نمک",
    other_relevant_condition: "سابقه قدیمی",
  }));
  expect(await screen.findByText("پاسخ‌های ایمنی و پزشکی ذخیره و دوباره ارزیابی شد.")).toBeTruthy();
  expect(screen.getByText("پیش‌نویس خودکار با بررسی پزشک")).toBeTruthy();
  expect(screen.queryByText("ساخت خودکار برنامه مجاز است")).toBeNull();
});
