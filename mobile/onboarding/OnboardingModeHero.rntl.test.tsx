import { afterEach, expect, jest, test } from "@jest/globals";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { OnboardingModeHero } from "./OnboardingModeHero";

afterEach(() => {
  jest.restoreAllMocks();
});

test("keeps the first frame when reduced motion is enabled", async () => {
  const preference = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  render(<OnboardingModeHero busy={false} onSelect={jest.fn()} />);
  await preference.mock.results[0].value;

  expect(screen.getByTestId("onboarding-mode-poster")).toBeTruthy();
  expect(screen.queryByTestId("onboarding-mode-animation")).toBeNull();
});

test("falls back to the poster and keeps program choices usable if both assets fail", async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  const onSelect = jest.fn();
  render(<OnboardingModeHero busy={false} onSelect={onSelect} />);

  fireEvent(await screen.findByTestId("onboarding-mode-animation"), "error");
  fireEvent(screen.getByTestId("onboarding-mode-poster"), "error");
  expect(screen.queryByTestId("onboarding-mode-poster")).toBeNull();

  const hero = within(screen.getByTestId("onboarding-mode-hero"));
  fireEvent.press(hero.getByRole("button", { name: "تمرین و تغذیه" }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));
  expect(onSelect).toHaveBeenCalledWith("both");
});
