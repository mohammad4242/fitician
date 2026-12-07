import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

import { GenerationProgressCard } from "../../shared/GenerationProgressCard";
import { NutritionGenerationCard } from "./NutritionGenerationCard";

function mockMatchMedia(reduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockMatchMedia(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("fills from 0% to 99% shifting red to green with real-stage copy and caps at 99% while waiting", () => {
  render(<NutritionGenerationCard language="fa" status="generating" stepDelayScale={0.1} />);

  const card = screen.getByTestId("nutrition-generation-card");
  expect(card).toHaveClass("is-generating");
  expect(card.parentElement).toHaveAttribute("dir", "rtl");
  expect(card.style.getPropertyValue("--generation-ring-dark")).toBe(
    nutritionGenerationRingColor(0, "dark"),
  );
  expect(card.style.getPropertyValue("--generation-ring-light")).toBe(
    nutritionGenerationRingColor(0, "light"),
  );
  expect(screen.getByTestId("nutrition-generation-percent")).toHaveTextContent("۰٪");
  expect(screen.getByTestId("nutrition-generation-stage")).toHaveTextContent(
    NUTRITION_GENERATION_STAGE_COPY[0]!.fa,
  );
  expect(screen.getByText(NUTRITION_GENERATION_FOOTNOTE_COPY.fa)).toBeInTheDocument();
  expect(screen.queryByLabelText("تأیید ساخت برنامه")).not.toBeInTheDocument();

  for (let step = 0; step < 35; step += 1) {
    act(() => {
      vi.advanceTimersByTime(50);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent")).toHaveTextContent("۳۵٪");
  expect(screen.getByTestId("nutrition-generation-stage")).toHaveTextContent(
    NUTRITION_GENERATION_STAGE_COPY[3]!.fa,
  );
  expect(card.style.getPropertyValue("--generation-ring-dark")).toBe(
    nutritionGenerationRingColor(35, "dark"),
  );

  for (let step = 0; step < 120; step += 1) {
    act(() => {
      vi.advanceTimersByTime(100);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent")).toHaveTextContent("۹۹٪");
  expect(screen.getByTestId("nutrition-generation-stage")).toHaveTextContent(
    NUTRITION_GENERATION_STAGE_COPY[9]!.fa,
  );
  expect(screen.queryByLabelText("تأیید ساخت برنامه")).not.toBeInTheDocument();
});

it("shows 100% green with checkmark only on success and cleans up timers", () => {
  const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
  const view = render(<NutritionGenerationCard language="fa" status="generating" stepDelayScale={0.1} />);

  view.rerender(<NutritionGenerationCard language="fa" status="success" stepDelayScale={0.1} />);

  const card = screen.getByTestId("nutrition-generation-card");
  expect(card).toHaveClass("is-success");
  expect(screen.getByTestId("nutrition-generation-percent")).toHaveTextContent("۱۰۰٪");
  expect(screen.getByTestId("nutrition-generation-stage")).toHaveTextContent(
    NUTRITION_GENERATION_COMPLETE_COPY.fa,
  );
  expect(screen.getByLabelText("تأیید ساخت برنامه")).toBeInTheDocument();
  expect(screen.queryByText(NUTRITION_GENERATION_FOOTNOTE_COPY.fa)).not.toBeInTheDocument();
  expect(clearTimeoutSpy).toHaveBeenCalled();

  view.unmount();
});

it("respects prefers-reduced-motion while still updating progress and stage copy", () => {
  mockMatchMedia(true);
  render(<NutritionGenerationCard language="fa" status="generating" stepDelayScale={0.1} />);

  const card = screen.getByTestId("nutrition-generation-card");
  expect(card).toHaveClass("is-reduced-motion");

  for (let step = 0; step < 12; step += 1) {
    act(() => {
      vi.advanceTimersByTime(50);
    });
  }
  expect(screen.getByTestId("nutrition-generation-percent")).toHaveTextContent("۱۲٪");
  expect(screen.getByTestId("nutrition-generation-stage")).toHaveTextContent(
    NUTRITION_GENERATION_STAGE_COPY[1]!.fa,
  );
});

it("steps through all 20% workout stages and completes with the workout celebration message", () => {
  const view = render(<GenerationProgressCard kind="workout" language="fa" status="generating" stepDelayScale={0.1} />);

  expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(
    WORKOUT_GENERATION_STAGE_COPY[0]!.fa,
  );

  for (const expectedStage of WORKOUT_GENERATION_STAGE_COPY.slice(1)) {
    for (let step = 0; step < 20; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(expectedStage.fa);
  }

  view.rerender(<GenerationProgressCard kind="workout" language="fa" status="success" stepDelayScale={0.1} />);
  expect(screen.getByTestId("workout-generation-percent")).toHaveTextContent("۱۰۰٪");
  expect(screen.getByTestId("workout-generation-stage")).toHaveTextContent(
    WORKOUT_GENERATION_COMPLETE_COPY.fa,
  );
});
