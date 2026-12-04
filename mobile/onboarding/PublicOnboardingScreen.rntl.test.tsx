import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { createInitialOnboardingState, transitionOnboardingState } from "@fitician/core/onboarding";

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock("expo-secure-store", () => ({
  deleteItemAsync: jest.fn(() => Promise.resolve()),
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-video", () => ({ VideoView: () => null, useVideoPlayer: () => ({}) }));
jest.mock("../ui/navigation/BackBehaviorProvider", () => ({ useAndroidBackHandler: jest.fn() }));
jest.mock("./public/PublicAccountStep", () => ({
  PublicAccountStep: () => null,
}));
jest.mock("./public/PublicNutritionOnboardingFlow", () => ({
  PublicNutritionOnboardingFlow: () => null,
}));

import { PublicOnboardingScreen } from "./PublicOnboardingScreen";
import { PUBLIC_ONBOARDING_DRAFT_KEY } from "./publicOnboardingDraftStore";

function renderScreen() {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { height: 800, width: 390, x: 0, y: 0 },
        insets: { bottom: 0, left: 0, right: 0, top: 0 },
      }}
    >
      <PublicOnboardingScreen />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("starts at program selection for a new visitor", async () => {
  renderScreen();

  expect(await screen.findByRole("header", { name: "سلام، خوش اومدی!" })).toBeTruthy();
  expect(screen.getByTestId("onboarding-mode-hero")).toBeTruthy();
  expect(screen.queryByRole("header", { name: "چی صدات کنم؟" })).toBeNull();
});

test("starts at program selection on re-entry when no profile answers were saved", async () => {
  const modeOnlyState = transitionOnboardingState(createInitialOnboardingState(), {
    mode: "training",
    type: "select_product_mode",
  });
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(
    JSON.stringify({
      saved_at: Date.now(),
      schema_version: 1,
      state: modeOnlyState,
    }),
  );

  renderScreen();

  expect(await screen.findByRole("header", { name: "سلام، خوش اومدی!" })).toBeTruthy();
  expect(screen.queryByRole("header", { name: "چی صدات کنم؟" })).toBeNull();
  await waitFor(() => {
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(PUBLIC_ONBOARDING_DRAFT_KEY);
  });
});

test("resumes saved profile answers and lets the user navigate back to program selection", async () => {
  const afterMode = transitionOnboardingState(createInitialOnboardingState(), {
    mode: "training",
    type: "select_product_mode",
  });
  const withShared = transitionOnboardingState(afterMode, {
    profile: {
      birth_date: "1995-05-10",
      current_weight_kg: 72,
      display_name: "سارا",
      fitness_goal: "build_muscle",
      height_cm: 168,
      sex: "female",
    },
    type: "save_shared_profile",
  });
  const backToShared = transitionOnboardingState(withShared, { type: "back" });
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(
    JSON.stringify({
      saved_at: Date.now(),
      schema_version: 1,
      state: backToShared,
    }),
  );

  renderScreen();

  expect(await screen.findByRole("header", { name: "چی صدات کنم؟" })).toBeTruthy();
  expect(screen.getByDisplayValue("سارا")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "برگشت" }));
  expect(await screen.findByRole("header", { name: "سلام، خوش اومدی!" })).toBeTruthy();
});

test.each([
  "برنامه تمرینی",
  "برنامه تغذیه",
  "تمرین و تغذیه",
] as const)("advances from %s to the name question on continue", async (modeLabel) => {
  renderScreen();

  const hero = within(await screen.findByTestId("onboarding-mode-hero"));
  fireEvent.press(hero.getByRole("button", { name: modeLabel }));
  fireEvent.press(screen.getByRole("button", { name: "ادامه" }));

  expect(await screen.findByRole("header", { name: "چی صدات کنم؟" })).toBeTruthy();
});
