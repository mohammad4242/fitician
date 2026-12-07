import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  GENERATION_FAILURE_STAGE_COPY,
  formatWorkoutGenerationPercent,
  generationCompletionHoldMs,
  generationFinishStepDelayMs,
  generationStageConfig,
  generationStageMessageForKind,
  generationStepDelayMsForKind,
  workoutGenerationRingColor,
  type GenerationProductKind,
} from "@fitician/core/workouts";

import { AppIcon } from "./AppIcon";

export type GenerationProgressCardStatus = "generating" | "success" | "error";

export interface GenerationProgressCardProps {
  readonly kind?: GenerationProductKind;
  readonly language?: "fa" | "en";
  readonly onReachedComplete?: () => void;
  readonly status: GenerationProgressCardStatus;
  readonly stepDelayScale?: number;
  readonly testIdPrefix?: string;
}

const RING_SIZE = 96;
const STROKE_WIDTH = 9;
const RADIUS = (RING_SIZE - STROKE_WIDTH * 2) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const CENTER = RING_SIZE / 2;
const MAX_WAITING_PERCENT = 99;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!media) return undefined;
    setReduced(Boolean(media.matches));
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
    if (typeof media.addListener === "function") {
      media.addListener(onChange);
      return () => media.removeListener?.(onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

export function GenerationProgressCard({
  kind = "nutrition",
  language = "fa",
  onReachedComplete,
  status,
  stepDelayScale = 1,
  testIdPrefix,
}: GenerationProgressCardProps) {
  const prefix = testIdPrefix ?? `${kind}-generation`;
  const reducedMotion = usePrefersReducedMotion();
  const [waitingPercent, setWaitingPercent] = useState(0);
  const completedFiredRef = useRef(false);
  const onReachedCompleteRef = useRef(onReachedComplete);
  onReachedCompleteRef.current = onReachedComplete;

  const isDeferredComplete = onReachedComplete !== undefined;
  const isSettled = status === "success" || status === "error";
  const completedReached = !isDeferredComplete || waitingPercent >= 100;
  const isSuccess = status === "success" && completedReached;
  const isError = status === "error" && completedReached;
  const isFinishing = isDeferredComplete && isSettled && !completedReached;
  const displayedPercent = !isDeferredComplete && isSettled ? 100 : waitingPercent;

  useEffect(() => {
    if (status !== "generating") return;
    completedFiredRef.current = false;
    setWaitingPercent(0);
  }, [status]);

  useEffect(() => {
    if (status === "generating") {
      if (waitingPercent >= MAX_WAITING_PERCENT || stepDelayScale <= 0) return undefined;
      const delay = Math.max(10, Math.round(generationStepDelayMsForKind(kind, waitingPercent) * stepDelayScale));
      const timer = setTimeout(() => {
        setWaitingPercent((previous) => Math.min(MAX_WAITING_PERCENT, previous + 1));
      }, delay);
      return () => clearTimeout(timer);
    }

    if (!isDeferredComplete) return undefined;

    if (waitingPercent < 100) {
      const finishDelay = stepDelayScale <= 0
        ? 0
        : Math.max(10, Math.round(generationFinishStepDelayMs() * stepDelayScale));
      const timer = setTimeout(() => {
        setWaitingPercent((previous) => (stepDelayScale <= 0 ? 100 : Math.min(100, previous + 1)));
      }, finishDelay);
      return () => clearTimeout(timer);
    }

    if (completedFiredRef.current) return undefined;
    const holdDelay = stepDelayScale <= 0
      ? 0
      : Math.max(10, Math.round(generationCompletionHoldMs(status) * stepDelayScale));
    const timer = setTimeout(() => {
      if (completedFiredRef.current) return;
      completedFiredRef.current = true;
      onReachedCompleteRef.current?.();
    }, holdDelay);
    return () => clearTimeout(timer);
  }, [isDeferredComplete, kind, status, stepDelayScale, waitingPercent]);

  const copyConfig = generationStageConfig(kind);
  const stageMessage = isError
    ? GENERATION_FAILURE_STAGE_COPY[language]
    : generationStageMessageForKind(kind, displayedPercent, language);
  const percentLabel = formatWorkoutGenerationPercent(displayedPercent, language);
  const darkColor = isError
    ? "var(--fitician-danger)"
    : isSuccess
      ? "var(--fitician-success)"
      : workoutGenerationRingColor(displayedPercent, "dark");
  const lightColor = isError
    ? "var(--fitician-danger)"
    : isSuccess
      ? "var(--fitician-success)"
      : workoutGenerationRingColor(displayedPercent, "light");
  const dashOffset = CIRCUMFERENCE * (1 - displayedPercent / 100);
  const cardStateClass = isError ? "is-error" : isSuccess ? "is-success" : "is-generating";
  const progressLabel = isSuccess
    ? copyConfig.complete[language]
    : isError
      ? GENERATION_FAILURE_STAGE_COPY[language]
      : (language === "en" ? "Building plan" : "در حال ساخت برنامه");

  return (
    <div
      className="nutrition-generation-wrap"
      dir={language === "fa" ? "rtl" : "ltr"}
    >
      <div
        aria-live="polite"
        className={`nutrition-generation-card ${cardStateClass} ${reducedMotion ? "is-reduced-motion" : ""}`}
        data-testid={`${prefix}-card`}
        style={{
          "--generation-ring-dark": darkColor,
          "--generation-ring-light": lightColor,
        } as CSSProperties}
      >
        <div
          aria-busy={!isSuccess && !isError}
          aria-label={progressLabel}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={displayedPercent}
          className="nutrition-generation-card__ring-frame"
          role="progressbar"
        >
          <svg
            aria-hidden="true"
            className="nutrition-generation-card__svg"
            height={RING_SIZE}
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            width={RING_SIZE}
          >
            <circle
              className="nutrition-generation-card__track"
              cx={CENTER}
              cy={CENTER}
              fill="transparent"
              r={RADIUS}
              strokeWidth={STROKE_WIDTH}
            />
            <circle
              className={`nutrition-generation-card__arc ${isError ? "is-error" : isSuccess ? "is-success" : ""} ${isFinishing ? "is-finishing" : ""}`}
              cx={CENTER}
              cy={CENTER}
              fill="transparent"
              r={RADIUS}
              strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              strokeWidth={STROKE_WIDTH}
              transform={`rotate(-90 ${CENTER} ${CENTER})`}
            />
          </svg>
          <span className="nutrition-generation-card__center">
            {isSuccess ? (
              <span
                aria-label={language === "en" ? "Plan generation confirmed" : "تأیید ساخت برنامه"}
                className="nutrition-generation-card__success-center"
                role="img"
              >
                <AppIcon className="nutrition-generation-card__check" name="check" />
                <strong className="nutrition-generation-card__percent is-success" data-testid={`${prefix}-percent`}>
                  {percentLabel}
                </strong>
              </span>
            ) : (
              <strong
                className={`nutrition-generation-card__percent ${isError ? "is-error" : ""}`}
                data-testid={`${prefix}-percent`}
              >
                {percentLabel}
              </strong>
            )}
          </span>
        </div>

        <div className="nutrition-generation-card__item-slot">
          <span
            className={`nutrition-generation-card__stage ${isError ? "is-error" : isSuccess ? "is-success" : ""}`}
            data-testid={`${prefix}-stage`}
            key={stageMessage}
          >
            {stageMessage}
          </span>
        </div>
      </div>

      {!isSuccess && !isError && (
        <p className="nutrition-generation-card__footnote">
          {copyConfig.footnote[language]}
        </p>
      )}
    </div>
  );
}
