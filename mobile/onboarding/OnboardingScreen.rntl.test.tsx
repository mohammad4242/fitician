import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { jest, test, expect } from "@jest/globals";

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("../auth/MobileAuthProvider", () => ({ useMobileAuth: jest.fn() }));
jest.mock("../ui/navigation/BackBehaviorProvider", () => ({ useAndroidBackHandler: jest.fn() }));
jest.mock("../ui/navigation/RouteGuards", () => ({
  useMobileRouteSnapshot: jest.fn(),
  useRefreshMobileProfileStatus: jest.fn(),
}));

import { ModeStage, TrainingProfileStage } from "./OnboardingScreen";
import { SharedProfileStage } from "./OnboardingScreen";
import { emptyProfileFormValues } from "./onboardingForms";
import { isoDateToJalaliParts } from "@fitician/core/iran-calendar";
import { getProfileBirthDateBounds } from "@fitician/core/profile-validation";

test("selects a program inside the hero and commits it with Continue", () => {
  const onSelect = jest.fn();
  render(<ModeStage busy={false} onSelect={onSelect} />);

  const hero = within(screen.getByTestId("onboarding-mode-hero"));
  const training = hero.getByRole("button", { name: "برنامه تمرینی" });
  const nutrition = hero.getByRole("button", { name: "برنامه تغذیه" });
  const next = screen.getByRole("button", { name: "ادامه" });
  expect(next.props.accessibilityState.disabled).toBe(true);

  fireEvent.press(training);
  expect(training.props.accessibilityState.selected).toBe(true);
  fireEvent.press(nutrition);
  expect(training.props.accessibilityState.selected).toBe(false);
  expect(nutrition.props.accessibilityState.selected).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();

  fireEvent.press(next);
  expect(onSelect).toHaveBeenCalledWith("nutrition");
});

test("sets the primary preset after training-day selection and supports custom Friday", () => {
  const values = emptyProfileFormValues();
  values.experience_level = "beginner";
  values.training_location = "gym";
  values.session_duration_minutes = "45";
  values.training_intensity = "moderate";

  render(
    <TrainingProfileStage
      busy={false}
      initialValues={values}
      onBack={jest.fn(() => true)}
      onSubmit={jest.fn()}
    />,
  );

  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  const trainingDays = screen.getByLabelText("روزهای تمرین در هفته");
  fireEvent.changeText(trainingDays, "4");

  expect(screen.getByRole("radio", { name: "شنبه · یکشنبه · سه‌شنبه · چهارشنبه" }).props.accessibilityState)
    .toMatchObject({ selected: true });
  fireEvent.press(screen.getByRole("radio", { name: "یکشنبه · دوشنبه · چهارشنبه · پنجشنبه" }));
  expect(screen.getByRole("radio", { name: "یکشنبه · دوشنبه · چهارشنبه · پنجشنبه" }).props.accessibilityState)
    .toMatchObject({ selected: true });

  fireEvent.press(screen.getByRole("radio", { name: "روزهای تمرین را خودم انتخاب می‌کنم" }));
  const custom = screen.getByLabelText("روزهای دلخواه");
  expect(within(custom).getAllByRole("checkbox")).toHaveLength(7);
  fireEvent.press(within(custom).getByRole("checkbox", { name: "یکشنبه" }));
  expect(within(custom).getByRole("checkbox", { name: "جمعه" }).props.accessibilityState)
    .toMatchObject({ disabled: false });
});

test("resets the weekday selection to the primary preset when the count changes", () => {
  const values = emptyProfileFormValues();
  values.experience_level = "beginner";

  render(
    <TrainingProfileStage
      busy={false}
      initialValues={values}
      onBack={jest.fn(() => true)}
      onSubmit={jest.fn()}
    />,
  );

  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  const trainingDays = screen.getByLabelText("روزهای تمرین در هفته");
  fireEvent.changeText(trainingDays, "4");
  fireEvent.changeText(trainingDays, "3");

  expect(screen.getByRole("radio", { name: "شنبه · دوشنبه · چهارشنبه" }).props.accessibilityState)
    .toMatchObject({ selected: true });
});

test("uses all canonical session-duration choices in authenticated onboarding", () => {
  const values = emptyProfileFormValues();
  values.experience_level = "beginner";
  values.training_days_per_week = "3";
  values.training_location = "gym";
  values.session_duration_minutes = "45";
  values.training_intensity = "moderate";
  values.training_cautions = [];
  values.plan_duration_weeks = "4";

  render(
    <TrainingProfileStage
      busy={false}
      initialValues={values}
      onBack={jest.fn(() => true)}
      onSubmit={jest.fn()}
    />,
  );

  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  for (const label of ["۳۰ دقیقه", "۴۵ دقیقه", "۶۰ دقیقه", "۷۵ دقیقه", "۹۰ دقیقه", "بیش از ۹۰ دقیقه"]) {
    expect(screen.getByRole("radio", { name: label })).toBeTruthy();
  }
  fireEvent.press(screen.getByRole("radio", { name: "بیش از ۹۰ دقیقه" }));
  expect(screen.getByRole("radio", { name: "بیش از ۹۰ دقیقه" }).props.accessibilityState)
    .toMatchObject({ selected: true });
});

test("centers the saved year within the age-bounded onboarding wheel", () => {
  const values = emptyProfileFormValues();
  values.birth_date = "1992-05-12";
  values.display_name = "سارا";
  values.sex = "female";

  render(
    <SharedProfileStage
      busy={false}
      initialValues={values}
      onBack={jest.fn(() => true)}
      onSubmit={jest.fn()}
    />,
  );

  fireEvent.press(screen.getByTestId("onboarding-birth_date-trigger"));
  const bounds = getProfileBirthDateBounds(new Date());
  const minYear = isoDateToJalaliParts(bounds.min).year;
  const maxYear = isoDateToJalaliParts(bounds.max).year;
  const years = screen.getAllByTestId(/onboarding-birth_date-option-year-/);

  expect(years).toHaveLength(maxYear - minYear + 1);
  expect(screen.getByTestId("onboarding-birth_date-option-year-1371").props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId(`onboarding-birth_date-option-year-${minYear}`)).toBeTruthy();
  expect(screen.getByTestId(`onboarding-birth_date-option-year-${maxYear}`)).toBeTruthy();
  expect(screen.queryByTestId("onboarding-birth_date-option-year-1300")).toBeNull();
  expect(screen.queryByTestId("onboarding-birth_date-option-year-1500")).toBeNull();
});
