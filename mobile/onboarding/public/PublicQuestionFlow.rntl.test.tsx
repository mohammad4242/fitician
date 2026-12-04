import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));

import { emptyProfileFormValues, profileInputForOnboarding } from "../onboardingForms";
import { isoDateToJalaliParts, isoTimestampToTehranJalaliParts } from "@fitician/core/iran-calendar";
import type { ProfileFormValues } from "@fitician/core/profile";
import { getProfileBirthDateBounds } from "@fitician/core/profile-validation";
import { GuidedSharedProfileQuestions } from "./GuidedSharedProfileQuestions";
import { GuidedTrainingQuestions } from "./GuidedTrainingQuestions";

function renderWithSafeArea(element: React.ReactElement) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { height: 800, width: 390, x: 0, y: 0 },
        insets: { bottom: 0, left: 0, right: 0, top: 0 },
      }}
    >
      {element}
    </SafeAreaProvider>,
  );
}

function SharedHarness({
  initialValues,
  onComplete,
  onBack,
}: {
  initialValues?: ProfileFormValues;
  onComplete?: (values: ProfileFormValues) => void;
  onBack?: () => void;
}) {
  const [values, setValues] = useState(initialValues ?? emptyProfileFormValues());
  return (
    <GuidedSharedProfileQuestions
      onBack={onBack ?? jest.fn()}
      onChange={(field, value) => setValues((current) => ({ ...current, [field]: value }))}
      onComplete={onComplete ?? jest.fn()}
      values={values}
    />
  );
}

function advance() {
  act(() => {
    jest.advanceTimersByTime(140);
  });
}

function shiftIsoDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("shows exactly one shared question at a time and keeps the Web five-step order", () => {
  const onComplete = jest.fn();
  renderWithSafeArea(<SharedHarness onComplete={onComplete} />);

  expect(StyleSheet.flatten(screen.getByTestId("public-shared-questions").props.style)).toMatchObject({
    minHeight: 640,
  });
  expect(screen.getByRole("header", { name: "چی صدات کنم؟" })).toBeTruthy();
  expect(screen.getByText("مرحله ۱ از ۵")).toBeTruthy();
  expect(screen.getByRole("button", { name: "ادامه" })).toBeTruthy();
  expect(screen.queryByRole("header", { name: "کی به دنیا اومدی؟" })).toBeNull();

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("header", { name: "کی به دنیا اومدی؟" })).toBeTruthy();
  expect(screen.queryByRole("header", { name: "چی صدات کنم؟" })).toBeNull();

  chooseBirthDate();
  expect(screen.getByText("۲۲ اردیبهشت ۱۳۷۱")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("header", { name: "جنسیتت چیه؟" })).toBeTruthy();
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(screen.getByRole("radio", { name: "زن" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "مرد" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "سایر" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "ترجیح می‌دهم نگویم" })).toBeNull();

  fireEvent.press(screen.getByRole("radio", { name: "زن" }));
  advance();
  expect(screen.getByRole("header", { name: "قد و وزنت چقدره؟" })).toBeTruthy();
  expect(screen.getByText("مرحله ۴ از ۵")).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText("قد"), "168");
  fireEvent.changeText(screen.getByLabelText("وزن"), "64");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("header", { name: "هدفت از تمرین چیه؟" })).toBeTruthy();

  const illustration = screen.getByTestId("onboarding-goal-poster");
  expect(screen.getAllByRole("radio")).toHaveLength(5);
  fireEvent.press(screen.getByRole("radio", { name: "عضله‌سازی" }));
  expect(screen.getByRole("radio", { name: "عضله‌سازی", selected: true })).toBeTruthy();
  expect(screen.getByTestId("onboarding-goal-poster")).toBe(illustration);
  advance();
  expect(onComplete).toHaveBeenCalledTimes(1);
  expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ fitness_goal: "build_muscle" }));

  fireEvent.press(screen.getByRole("button", { name: "برگشت" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("radio", { name: "عضله‌سازی", selected: true })).toBeTruthy();
});

test("requires Web unusual-value confirmation before leaving the body question", () => {
  renderWithSafeArea(<SharedHarness />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  chooseBirthDate();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "زن" }));
  advance();

  fireEvent.changeText(screen.getByLabelText("قد"), "135");
  fireEvent.changeText(screen.getByLabelText("وزن"), "64");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByText("قد و وزنم درسته.")).toBeTruthy();
  expect(screen.getByRole("header", { name: "قد و وزنت چقدره؟" })).toBeTruthy();
  fireEvent.press(screen.getByRole("checkbox", { name: "قد و وزنم درسته." }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(screen.getByRole("header", { name: "هدفت از تمرین چیه؟" })).toBeTruthy();
});

test("keeps an under-18 user on the birth-date question with a clear error", () => {
  const initialValues = emptyProfileFormValues();
  initialValues.birth_date = shiftIsoDate(getProfileBirthDateBounds(new Date()).max, 1);
  renderWithSafeArea(<SharedHarness initialValues={initialValues} />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("header", { name: "کی به دنیا اومدی؟" })).toBeTruthy();
  expect(screen.getByText("برای استفاده از فیتیشن باید حداقل ۱۸ سال داشته باشی.")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "جنسیتت چیه؟" })).toBeNull();
});

test("shows the invalid birth-date error before leaving the birth-date question", () => {
  renderWithSafeArea(<SharedHarness />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("header", { name: "کی به دنیا اومدی؟" })).toBeTruthy();
  expect(screen.getByText("تاریخ تولدت درست نیست.")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "جنسیتت چیه؟" })).toBeNull();
});

test("accepts exact 18 and 100 year birth-date boundaries", () => {
  const bounds = getProfileBirthDateBounds(new Date());
  for (const birthDate of [bounds.max, bounds.min]) {
    const initialValues = emptyProfileFormValues();
    initialValues.birth_date = birthDate;
    const rendered = renderWithSafeArea(<SharedHarness initialValues={initialValues} />);

    fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
    fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
    fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

    expect(screen.getByRole("header", { name: "جنسیتت چیه؟" })).toBeTruthy();
    rendered.unmount();
  }
});

test("keeps an over-100 user on the birth-date question with a range error", () => {
  const initialValues = emptyProfileFormValues();
  initialValues.birth_date = shiftIsoDate(getProfileBirthDateBounds(new Date()).min, -1);
  renderWithSafeArea(<SharedHarness initialValues={initialValues} />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("header", { name: "کی به دنیا اومدی؟" })).toBeTruthy();
  expect(screen.getByText("تاریخ تولدت باید با سن ۱۸ تا ۱۰۰ سال جور دربیاد.")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "جنسیتت چیه؟" })).toBeNull();
});

test("shows age-bounded years and today's year on the public birth-date wheel", () => {
  renderWithSafeArea(<SharedHarness />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByTestId("public-birth-date-trigger"));

  const now = new Date();
  const bounds = getProfileBirthDateBounds(now);
  const currentYear = isoTimestampToTehranJalaliParts(now.toISOString()).year;
  const minYear = isoDateToJalaliParts(bounds.min).year;
  const maxYear = isoDateToJalaliParts(bounds.max).year;
  const years = screen.getAllByTestId(/public-birth-date-option-year-/);
  expect(years).toHaveLength(maxYear - minYear + 2);
  expect(screen.getByTestId(`public-birth-date-option-year-${currentYear}`).props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId(`public-birth-date-option-year-${minYear}`)).toBeTruthy();
  expect(screen.getByTestId(`public-birth-date-option-year-${maxYear}`)).toBeTruthy();
  expect(screen.queryByTestId("public-birth-date-option-year-1300")).toBeNull();
  expect(screen.queryByTestId("public-birth-date-option-year-1500")).toBeNull();
});

test("shared back returns to the previous question and exits from question one", () => {
  const onBack = jest.fn();
  renderWithSafeArea(<SharedHarness onBack={onBack} />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("button", { name: "برگشت" }));
  expect(screen.getByRole("header", { name: "چی صدات کنم؟" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "برگشت" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("uses the Web gender card scale, body range hints, and goal labels", () => {
  renderWithSafeArea(<SharedHarness />);

  fireEvent.changeText(screen.getByLabelText("چی صدات کنم؟"), "سارا");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  chooseBirthDate();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  const female = screen.getByRole("radio", { name: "زن" });
  expect(StyleSheet.flatten(female.props.style)).toMatchObject({
    flexDirection: "column",
    minHeight: 116,
  });

  fireEvent.press(female);
  advance();
  expect(screen.getByText("۱۲۰ تا ۲۳۰ سانتی‌متر")).toBeTruthy();
  expect(screen.getByText("۳۵ تا ۳۰۰ کیلوگرم")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("قد"), "168");
  fireEvent.changeText(screen.getByLabelText("وزن"), "64");
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(screen.getByRole("radio", { name: "کاهش وزن" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "افزایش وزن" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "چربی‌سوزی" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "عضله‌سازی" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "چربی‌سوزی + عضله‌سازی" })).toBeTruthy();
});

function chooseBirthDate() {
  fireEvent.press(screen.getByTestId("public-birth-date-trigger"));
  fireEvent.press(screen.getByTestId("public-birth-date-option-year-1371"));
  fireEvent.press(screen.getByTestId("public-birth-date-option-month-2"));
  fireEvent.press(screen.getByTestId("public-birth-date-option-day-22"));
  fireEvent.press(screen.getByRole("button", { name: "انتخاب" }));
}

function TrainingHarness({
  initialValues,
  onComplete,
  onBack,
  onChange,
}: {
  initialValues?: ProfileFormValues;
  onComplete?: (values: ProfileFormValues) => void;
  onBack?: () => void;
  onChange?: (field: string, value: unknown) => void;
}) {
  const [values, setValues] = useState(initialValues ?? emptyProfileFormValues());
  return (
    <GuidedTrainingQuestions
      onBack={onBack ?? jest.fn()}
      onChange={(field, value) => {
        onChange?.(field, value);
        setValues((current) => ({ ...current, [field]: value }));
      }}
      onComplete={onComplete ?? jest.fn()}
      values={values}
    />
  );
}

test.each([2, 3, 4, 5, 6])("shows the days artwork and saves and restores %i training days", (day) => {
  const onChange = jest.fn();
  renderWithSafeArea(<TrainingHarness onChange={onChange} />);
  fireEvent.press(screen.getByRole("radio", { name: "ماه اولمه" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  const label = `${day.toLocaleString("fa-IR")} روز در هفته`;
  expect(screen.getByText("تمرین ۳ از ۹")).toBeTruthy();
  expect(screen.getByTestId("training-days-artwork").props.resizeMode).toBe("contain");
  const options = screen.getAllByRole("radio", { name: /روز در هفته$/u });
  expect(options).toHaveLength(5);
  expect(options.every((option) => option.props.accessibilityState.selected === false)).toBe(true);

  fireEvent.press(screen.getByRole("radio", { name: label }));
  expect(onChange).toHaveBeenLastCalledWith("training_days_per_week", String(day));
  advance();
  expect(screen.getByRole("header", { name: /کجا تمرین می‌کنی؟/u })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^(?:برگشت|بازگشت)$/u }));
  expect(screen.getByRole("radio", { name: label }).props.accessibilityState.selected).toBe(true);
});

test.each([
  { label: "خانه", value: "home", nextTitle: "چه وسایلی برای تمرین در اختیار داری؟" },
  { label: "باشگاه", value: "gym", nextTitle: "برای هر جلسه چقدر زمان داری؟" },
])("shows the training location artwork and saves $label", ({ label, value, nextTitle }) => {
  const onChange = jest.fn();
  renderWithSafeArea(<TrainingHarness onChange={onChange} />);
  fireEvent.press(screen.getByRole("radio", { name: "ماه اولمه" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "۳ روز در هفته" }));
  advance();

  expect(screen.getByRole("header", { name: /کجا تمرین می‌کنی؟/u })).toBeTruthy();
  expect(screen.getByRole("image", { name: "فیتیشن در کنار تصویر باشگاه و خانه" }).props.resizeMode).toBe("contain");
  expect(screen.getByText("تمرین ۴ از ۹")).toBeTruthy();
  expect(screen.getByText("برنامه")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "ادامه" })).toBeNull();

  fireEvent.press(screen.getByRole("radio", { name: label, selected: false }));
  expect(onChange).toHaveBeenLastCalledWith("training_location", value);
  expect(screen.getByRole("radio", { name: label, selected: true })).toBeTruthy();
  advance();
  expect(screen.getByRole("header", { name: nextTitle })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^(?:برگشت|بازگشت)$/u }));
  expect(screen.getByRole("radio", { name: label, selected: true })).toBeTruthy();
});

test("training follows the exact conditional Web order and progress count", () => {
  renderWithSafeArea(<TrainingHarness />);

  expect(screen.getByRole("header", { name: "چقدر تجربه تمرین داری؟" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "ماه اولمه" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "مبتدی (زیر ۶ ماه)" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "متوسط (۶ ماه تا ۲ سال)" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "پیشرفته (بیش از ۲ سال)" })).toBeTruthy();

  fireEvent.press(screen.getByRole("radio", { name: "مبتدی (زیر ۶ ماه)" }));
  advance();
  expect(screen.getByText("تمرین ۲ از ۹")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "۳ روز در هفته" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "باشگاه" }));
  advance();
  expect(screen.getByRole("header", { name: "برای هر جلسه چقدر زمان داری؟" })).toBeTruthy();
  expect(screen.queryByRole("header", { name: "چه وسایلی برای تمرین در اختیار داری؟" })).toBeNull();
  expect(screen.getByText("تمرین ۵ از ۹")).toBeTruthy();
});

test("home inserts the home-equipment question and cautions keep skip behavior", () => {
  renderWithSafeArea(<TrainingHarness />);

  fireEvent.press(screen.getByRole("radio", { name: "ماه اولمه" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "۳ روز در هفته" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "خانه" }));
  advance();
  expect(screen.getByRole("header", { name: "چه وسایلی برای تمرین در اختیار داری؟" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "وزن بدن" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "دمبل" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "کش" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "دمبل + کش" })).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: "وزن بدن" }));
  advance();
  expect(screen.getByText("۳۰ دقیقه")).toBeTruthy();
});

test("each home preset synchronizes its setup and canonical equipment", () => {
  const cases = [
    ["وزن بدن", "bodyweight_only", ["bodyweight", "pull_up_bar"]],
    ["دمبل", "dumbbells_available", ["bodyweight", "dumbbell", "pull_up_bar"]],
    ["کش", "resistance_bands_available", ["bodyweight", "resistance_band", "pull_up_bar"]],
    ["دمبل + کش", "dumbbells_and_resistance_bands_available", ["bodyweight", "dumbbell", "resistance_band", "pull_up_bar"]],
  ] as const;

  for (const [label, setup, equipment] of cases) {
    const changes: Array<[string, unknown]> = [];
    const rendered = renderWithSafeArea(
      <TrainingHarness onChange={(field, value) => changes.push([field, value])} />,
    );

    fireEvent.press(screen.getByRole("radio", { name: "ماه اولمه" }));
    advance();
    fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
    fireEvent.press(screen.getByRole("radio", { name: "۳ روز در هفته" }));
    advance();
    fireEvent.press(screen.getByRole("radio", { name: "خانه" }));
    advance();

    expect(screen.getAllByRole("radio")).toHaveLength(4);
    fireEvent.press(screen.getByRole("radio", { name: label }));
    expect(changes.slice(-2)).toEqual([
      ["home_training_setup", setup],
      ["available_equipment", equipment],
    ]);

    rendered.unmount();
    jest.clearAllTimers();
  }
});

test("keeps Web duration, intensity, priority, caution, and week choices", () => {
  const onComplete = jest.fn();
  const changes: Array<[string, unknown]> = [];
  renderWithSafeArea(<TrainingHarness onChange={(field, value) => changes.push([field, value])} onComplete={onComplete} />);

  fireEvent.press(screen.getByRole("radio", { name: "مبتدی (زیر ۶ ماه)" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "۲ روز در هفته" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "باشگاه" }));
  advance();

  for (const label of ["۳۰ دقیقه", "۴۵ دقیقه", "۶۰ دقیقه", "۷۵ دقیقه", "۹۰ دقیقه", "بیش از ۹۰ دقیقه"]) {
    expect(screen.getByRole("radio", { name: label })).toBeTruthy();
  }
  fireEvent.press(screen.getByRole("radio", { name: "۴۵ دقیقه" }));
  expect(changes.at(-1)).toEqual(["session_duration_minutes", "45"]);
  advance();
  fireEvent.press(screen.getByRole("button", { name: "برگشت" }));
  expect(screen.getByRole("header", { name: "برای هر جلسه چقدر زمان داری؟" })).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: "بیش از ۹۰ دقیقه" }));
  expect(changes.at(-1)).toEqual(["session_duration_minutes", "120"]);
  advance();
  for (const label of ["سبک", "متوسط", "شدید"]) {
    expect(screen.getByRole("radio", { name: label })).toBeTruthy();
  }
  fireEvent.press(screen.getByRole("radio", { name: "متوسط" }));
  advance();
  expect(screen.getByRole("radio", { name: "عضله خاصی مدنظرم نیست" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "سینه" })).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: "عضله خاصی مدنظرم نیست" }));
  advance();

  fireEvent.press(screen.getByRole("checkbox", { name: "احتیاط برای کمر" }));
  fireEvent.press(screen.getByRole("checkbox", { name: "احتیاط برای زانو" }));
  expect(screen.getByRole("checkbox", { name: "احتیاط برای کمر" }).props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.getByRole("checkbox", { name: "احتیاط برای زانو" }).props.accessibilityState).toMatchObject({ checked: true });
  fireEvent.press(screen.getByRole("button", { name: "فعلاً ردش کن" }));

  expect(screen.getByRole("radio", { name: "۴ هفته" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "۶ هفته" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "۸ هفته" })).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: "۶ هفته" }));
  advance();
  expect(onComplete).toHaveBeenCalledTimes(1);
});

test("maps home equipment before the final public training submission", () => {
  const initialValues = emptyProfileFormValues();
  Object.assign(initialValues, {
    birth_date: "1992-05-12",
    current_weight_kg: "64",
    display_name: "Sara",
    fitness_goal: "build_muscle",
    height_cm: "168",
    sex: "female",
  });
  const onComplete = jest.fn<(values: ProfileFormValues) => void>();
  renderWithSafeArea(<TrainingHarness initialValues={initialValues} onComplete={onComplete} />);

  fireEvent.press(screen.getByRole("radio", { name: "مبتدی (زیر ۶ ماه)" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("radio", { name: "۳ روز در هفته" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "خانه" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "وزن بدن" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "۴۵ دقیقه" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "متوسط" }));
  advance();
  fireEvent.press(screen.getByRole("radio", { name: "عضله خاصی مدنظرم نیست" }));
  advance();
  fireEvent.press(screen.getByRole("button", { name: "فعلاً ردش کن" }));
  fireEvent.press(screen.getByRole("radio", { name: "۶ هفته" }));
  advance();

  expect(onComplete).toHaveBeenCalledTimes(1);
  const completedValues = onComplete.mock.calls[0]?.[0];
  expect(completedValues).toBeDefined();
  expect(profileInputForOnboarding(completedValues!, new Date("2026-09-11T00:00:00Z")).training_days_per_week).toBe(3);
});
