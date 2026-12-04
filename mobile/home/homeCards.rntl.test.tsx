import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { expect, jest, test } from "@jest/globals";
import React from "react";
import { Circle } from "react-native-svg";
import { StyleSheet } from "react-native";
import type { ReactTestInstance } from "react-test-renderer";

import { NutritionSummaryCard } from "./NutritionSummaryCard";
import { QuickActionCard } from "./QuickActionCard";
import { WorkoutTodayCard } from "./WorkoutTodayCard";
import { AppIcon, CinematicSurface } from "../ui/components";
import { fiticianTokens } from "../ui/tokens";

const mockPush = jest.fn();

function findAncestorWithStyle(node: ReactTestInstance, key: string): ReactTestInstance {
  let current = node.parent;
  while (current !== null) {
    const style = StyleSheet.flatten(current.props.style) as Record<string, unknown> | undefined;
    if (style?.[key] !== undefined) return current;
    current = current.parent;
  }
  throw new Error(`Ancestor style ${key} not found`);
}

function findAncestorStyle(node: ReactTestInstance, key: string): Record<string, unknown> {
  return StyleSheet.flatten(findAncestorWithStyle(node, key).props.style) as Record<string, unknown>;
}

function findAncestorStyleWithFlexDirection(node: ReactTestInstance): Record<string, unknown> {
  let current = node.parent;
  while (current !== null) {
    const style = StyleSheet.flatten(current.props.style) as Record<string, unknown> | undefined;
    if (style?.flexDirection !== undefined) return style;
    current = current.parent;
  }
  throw new Error("Ancestor flex layout not found");
}

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: () => undefined,
}));
jest.mock("expo-video", () => ({
  VideoView: () => null,
  useVideoPlayer: () => ({}),
}));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../exercises/ExerciseMedia", () => ({
  ExerciseMedia: (props: Record<string, unknown>) => {
    const ReactRuntime = require("react") as typeof React;
    const ReactNative = require("react-native") as typeof import("react-native");
    return ReactRuntime.createElement(ReactNative.View, props);
  },
}));

test("renders calorie progress as a real accessible metric ring", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 750,
        estimatedDailyExpenditureCalories: 2557,
        fat: 62,
        progress: 2000 / 2557,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" }).props.accessibilityValue)
    .toEqual({ max: 100, min: 0, now: 78 });
  expect(screen.UNSAFE_getAllByType(Circle)).toHaveLength(2);
  fireEvent.press(screen.getByRole("button", { name: "نمایش جزئیات تغذیه" }));
  expect(mockPush).toHaveBeenCalledWith("/member/nutrition");
});

test("keeps the nutrition summary on the quiet web card surface", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 750,
        estimatedDailyExpenditureCalories: 2557,
        fat: 62,
        progress: 0.375,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.UNSAFE_queryAllByType(CinematicSurface)).toHaveLength(0);
});

test("shows target calories and estimated expenditure without tracked calories", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 750,
        estimatedDailyExpenditureCalories: 2557,
        fat: 62,
        progress: 0.375,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.queryByText("۷۵۰")).toBeNull();
  expect(screen.queryByText("مصرف امروز")).toBeNull();
  for (const text of ["۲٬۰۰۰", "کالری هدف"]) {
    expect(screen.getByText(text)).toHaveStyle({ color: fiticianTokens.colors.success });
  }
  for (const text of ["۲٬۵۵۷", "کالری مورد نیاز فعلی"]) {
    expect(screen.getByText(text)).toHaveStyle({ color: fiticianTokens.colors.danger });
  }
  for (const [label, value] of [["پروتئین", "۱۳۰ g"], ["کربوهیدرات", "۱۸۰ g"], ["چربی", "۶۲ g"]]) {
    const heading = screen.getByText(label);
    const column = findAncestorWithStyle(heading, "flex");
    const firstItem = column.children[0];
    expect(typeof firstItem !== "string" && within(firstItem).queryByText(label) !== null).toBe(true);
    expect(within(column).getByText(value)).toBeTruthy();
    expect(findAncestorStyle(heading, "flexDirection")).toMatchObject({ direction: "rtl", flexDirection: "row" });
  }
  expect(findAncestorStyle(screen.getByText("تغذیه روزانه"), "flexDirection")).toMatchObject({ flexDirection: "row" });
});

test("shows the nutrition program start state from the timeline", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: null,
        consumedCalories: null,
        estimatedDailyExpenditureCalories: null,
        fat: null,
        progress: 0,
        protein: null,
        status: "ready",
        targetCalories: null,
      }}
      timeline={{ state: "ready_to_start" } as never}
    />,
  );

  expect(screen.getByText("برنامه تغذیه آماده شروع است")).toBeTruthy();
});

test("omits estimated daily expenditure when the estimate has no TDEE", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 750,
        estimatedDailyExpenditureCalories: null,
        fat: 62,
        progress: 2000 / 2557,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.queryByText("کالری مورد نیاز فعلی")).toBeNull();
});

test("does not render a decorative empty day number or stale snapshot sentence", () => {
  render(<WorkoutTodayCard day={null} state="stale" />);

  expect(screen.queryByText("01")).toBeNull();
  expect(screen.queryByText("آخرین نسخه ذخیره‌شده نمایش داده می‌شود.")).toBeNull();
});

test("shows the real Persian title for today's workout", () => {
  render(
    <WorkoutTodayCard
      day={{
        day_number: 2,
        estimated_duration_minutes: 48,
        exercises: [{
          exercise: {
            media_path: "/media/exercises/curl.mp4",
            media_type: "video",
            name_en: "Dumbbell curl",
            name_fa: "جلو بازو دمبل",
          },
        }],
        title_en: "Chest and biceps",
        title_fa: "سینه + جلو بازو",
      } as never}
      state="ready"
    />,
  );

  expect(screen.getByText("سینه + جلو بازو")).toBeTruthy();
  expect(findAncestorStyleWithFlexDirection(screen.getByLabelText("رسانه تمرین جلو بازو دمبل")))
    .toMatchObject({ direction: "rtl", flexDirection: "row" });
});

test("uses a native nutrition icon backdrop when the food photo is omitted", () => {
  render(
    <>
      <QuickActionCard
        icon="bodyAnalysis"
        image={1}
        onPress={jest.fn()}
        subtitle="پیشرفت بدنت را بهتر بشناس"
        title="تحلیل بدن"
      />
      <QuickActionCard
        icon="foodLog"
        onPress={jest.fn()}
        subtitle="وعده امروزت را ثبت کن"
        title="ثبت غذا"
      />
    </>,
  );

  expect(screen.UNSAFE_getAllByType(AppIcon).map((icon) => icon.props.size)).toEqual([26, 104, 26]);
  expect(screen.getByTestId("quick-action-icon-background-foodLog")).toBeTruthy();
  expect(findAncestorStyle(screen.getByText("تحلیل بدن"), "flexDirection")).toMatchObject({ flexDirection: "row" });
});

test("uses green below 60 percent for nutrition progress", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 1_198,
        estimatedDailyExpenditureCalories: 2557,
        fat: 62,
        progress: 0.599,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.UNSAFE_getAllByType(Circle)[1].props.stroke).toBe(fiticianTokens.colors.success);
});

test("uses blue at the exact 60 percent nutrition progress boundary", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 1200,
        estimatedDailyExpenditureCalories: 2557,
        fat: 62,
        progress: 0.6,
        protein: 130,
        status: "on_plan",
        targetCalories: 2000,
      }}
    />,
  );

  expect(screen.UNSAFE_getAllByType(Circle)[1].props.stroke).toBe(fiticianTokens.colors.blue);
});

test("uses danger when actual intake exceeds the daily target", () => {
  render(
    <NutritionSummaryCard
      loading={false}
      summary={{
        carbohydrate: 180,
        consumedCalories: 3750,
        estimatedDailyExpenditureCalories: 2400,
        fat: 62,
        progress: 1.25,
        protein: 130,
        status: "off_plan",
        targetCalories: 3000,
      }}
    />,
  );

  expect(screen.UNSAFE_getAllByType(Circle)[1].props.stroke).toBe(fiticianTokens.colors.danger);
  expect(screen.getByText(/بالاتر از هدف: ۷۵۰/)).toBeTruthy();
  expect(screen.getByRole("progressbar", { name: "پیشرفت کالری امروز" }).props.accessibilityValue)
    .toEqual({ max: 100, min: 0, now: 100 });
});
