import { act, cleanup, render, screen } from "@testing-library/react-native";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import {
  NUTRITION_GENERATION_COMPLETE_COPY,
  NUTRITION_GENERATION_FOOTNOTE_COPY,
  NUTRITION_GENERATION_STAGE_COPY,
  nutritionGenerationRingColor,
} from "@fitician/core/nutrition";
import {
  WORKOUT_GENERATION_COMPLETE_COPY,
  WORKOUT_GENERATION_STAGE_COPY,
} from "@fitician/core/workouts";
import { AccessibilityInfo, Animated, StyleSheet } from "react-native";
import { Circle } from "react-native-svg";

jest.mock("@expo/vector-icons", () => {
  const { Text } = require("react-native") as typeof import("react-native");
  return {
    MaterialCommunityIcons: ({ accessibilityLabel, name }: { accessibilityLabel?: string; name: string }) => (
      <Text accessibilityLabel={accessibilityLabel}>{name}</Text>
    ),
  };
});

import { fiticianTokens } from "../ui/tokens";
import {
  NutritionGenerationCard,
  getNutritionGenerationPalette,
} from "./NutritionGenerationCard";
import { GenerationProgressCard } from "../ui/components/GenerationProgressCard";

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(require("react-native"), "useColorScheme").mockReturnValue("dark");
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove: jest.fn() } as never);
});

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("fills smoothly from 0% to 99% shifting red to green with real-stage copy and never hits 100% early", async () => {
  render(<NutritionGenerationCard status="generating" stepDelayScale={0.1} />);
  await act(async () => {
    await Promise.resolve();
  });

  const card = screen.getByTestId("nutrition-generation-card");
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({
    backgroundColor: fiticianTokens.colors.surfaceRaised,
    direction: "rtl",
  });
  expect(screen.getByText(NUTRITION_GENERATION_FOOTNOTE_COPY.fa)).toBeTruthy();
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۰٪");
  expect(screen.getByTestId("nutrition-generation-stage").props.children).toBe(
    NUTRITION_GENERATION_STAGE_COPY[0]!.fa,
  );
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(
    nutritionGenerationRingColor(0, "dark"),
  );
  expect(screen.queryByLabelText("تأیید ساخت برنامه")).toBeNull();

  // Advance smoothly through each 10% bucket (e.g. 15% and 55%).
  for (let step = 0; step < 15; step += 1) {
    act(() => {
      jest.advanceTimersByTime(50);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۱۵٪");
  expect(screen.getByTestId("nutrition-generation-stage").props.children).toBe(
    NUTRITION_GENERATION_STAGE_COPY[1]!.fa,
  );
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(
    nutritionGenerationRingColor(15, "dark"),
  );

  // Advance well past 99 ticks and confirm progress caps at 99% while waiting.
  for (let step = 0; step < 120; step += 1) {
    act(() => {
      jest.advanceTimersByTime(100);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۹۹٪");
  expect(screen.getByTestId("nutrition-generation-stage").props.children).toBe(
    NUTRITION_GENERATION_STAGE_COPY[9]!.fa,
  );
  expect(screen.queryByLabelText("تأیید ساخت برنامه")).toBeNull();
});

test("reaches 100% green with checkmark only on success and cleans up timers", async () => {
  const clearTimeoutSpy = jest.spyOn(globalThis, "clearTimeout");
  const view = render(<NutritionGenerationCard status="generating" stepDelayScale={0.1} />);
  await act(async () => {
    await Promise.resolve();
  });

  view.rerender(<NutritionGenerationCard status="success" stepDelayScale={0.1} />);

  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۱۰۰٪");
  expect(screen.getByTestId("nutrition-generation-stage").props.children).toBe(
    NUTRITION_GENERATION_COMPLETE_COPY.fa,
  );
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(fiticianTokens.colors.success);
  expect(screen.getByLabelText("تأیید ساخت برنامه")).toBeTruthy();
  expect(screen.queryByText(NUTRITION_GENERATION_FOOTNOTE_COPY.fa)).toBeNull();
  expect(clearTimeoutSpy).toHaveBeenCalled();

  view.unmount();
});

test("supports both light and dark color schemes", () => {
  const darkPalette = getNutritionGenerationPalette("dark");
  const lightPalette = getNutritionGenerationPalette("light");

  expect(darkPalette.surface).toBe(fiticianTokens.colors.surfaceRaised);
  expect(lightPalette.surface).not.toBe(darkPalette.surface);
  expect(lightPalette.ink).toBe(fiticianTokens.colors.petrol);

  const schemeSpy = jest.spyOn(require("react-native"), "useColorScheme").mockReturnValue("light");
  const view = render(<NutritionGenerationCard status="generating" />);
  expect(StyleSheet.flatten(screen.getByTestId("nutrition-generation-card").props.style)).toMatchObject({
    backgroundColor: lightPalette.surface,
  });
  expect(screen.UNSAFE_getAllByType(Circle)[1]?.props.stroke).toBe(
    nutritionGenerationRingColor(0, "light"),
  );
  view.unmount();
  schemeSpy.mockRestore();
});

test("respects reduce motion by skipping Animated.timing transitions", async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  const timingSpy = jest.spyOn(Animated, "timing");

  render(<NutritionGenerationCard status="generating" stepDelayScale={0.1} />);
  await act(async () => {
    await Promise.resolve();
  });

  expect(timingSpy).not.toHaveBeenCalled();
  for (let step = 0; step < 12; step += 1) {
    act(() => {
      jest.advanceTimersByTime(50);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent").props.children).toBe("۱۲٪");
  expect(timingSpy).not.toHaveBeenCalled();
});

test("steps through all 20% workout stages and finishes with the workout completion copy", async () => {
  const view = render(<GenerationProgressCard kind="workout" status="generating" stepDelayScale={0.1} />);
  await act(async () => {
    await Promise.resolve();
  });

  expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
    WORKOUT_GENERATION_STAGE_COPY[0]!.fa,
  );

  for (const expectedStage of WORKOUT_GENERATION_STAGE_COPY.slice(1)) {
    for (let step = 0; step < 20; step += 1) {
      act(() => {
        jest.advanceTimersByTime(100);
      });
    }
    expect(screen.getByTestId("workout-generation-stage").props.children).toBe(expectedStage.fa);
  }

  view.rerender(<GenerationProgressCard kind="workout" status="success" stepDelayScale={0.1} />);
  expect(screen.getByTestId("workout-generation-percent").props.children).toBe("۱۰۰٪");
  expect(screen.getByTestId("workout-generation-stage").props.children).toBe(
    WORKOUT_GENERATION_COMPLETE_COPY.fa,
  );
});
