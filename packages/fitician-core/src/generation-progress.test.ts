import { describe, expect, it } from "vitest";

import {
  GENERATION_FAILURE_STAGE_COPY,
  generationCompletionHoldMs,
  generationFinishStepDelayMs,
  generationStepDelayMs,
  generationStepDelayMsForKind,
} from "./generation-progress.js";

describe("generationStepDelayMsForKind", () => {
  it("runs workout progress steps ~2.5x faster than nutrition while keeping nutrition unchanged", () => {
    for (const percent of [0, 49, 50, 84, 85, 98]) {
      const nutritionDelay = generationStepDelayMsForKind("nutrition", percent);
      const workoutDelay = generationStepDelayMsForKind("workout", percent);

      expect(nutritionDelay).toBe(generationStepDelayMs(percent));
      expect(workoutDelay).toBe(Math.round(nutritionDelay / 2.5));
    }
  });

  it("exposes fast finish and completion hold timings", () => {
    expect(generationFinishStepDelayMs()).toBe(18);
    expect(generationCompletionHoldMs("success")).toBeGreaterThan(generationCompletionHoldMs("error"));
    expect(GENERATION_FAILURE_STAGE_COPY.fa.length).toBeGreaterThan(0);
  });
});
