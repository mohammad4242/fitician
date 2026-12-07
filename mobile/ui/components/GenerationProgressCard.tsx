import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  useColorScheme,
  View,
  type ColorSchemeName,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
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
import { RTL_CENTER_TEXT, RTL_LAYOUT } from "../rtl";
import { fiticianTokens } from "../tokens";

export type GenerationProgressCardStatus = "generating" | "success" | "error";

export interface GenerationProgressCardProps {
  readonly kind?: GenerationProductKind;
  readonly language?: "fa" | "en";
  readonly onReachedComplete?: () => void;
  readonly status: GenerationProgressCardStatus;
  readonly stepDelayScale?: number;
  readonly testIdPrefix?: string;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING_SIZE = 96;
const STROKE_WIDTH = 9;
const RADIUS = (RING_SIZE - STROKE_WIDTH * 2) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const CENTER = RING_SIZE / 2;
const MAX_WAITING_PERCENT = 99;

const SAFE_RTL_LAYOUT = RTL_LAYOUT ?? ({ direction: "rtl" } as const);
const SAFE_RTL_CENTER_TEXT = RTL_CENTER_TEXT ?? ({
  direction: "rtl",
  textAlign: "center",
  writingDirection: "rtl",
} as const);

export function getGenerationProgressPalette(scheme: ColorSchemeName) {
  const isLight = scheme === "light";
  return {
    border: isLight ? "rgba(9,24,23,0.14)" : fiticianTokens.colors.lineStrong,
    error: isLight ? "#dc2626" : fiticianTokens.colors.danger,
    errorSurface: isLight ? "rgba(220,38,38,0.10)" : fiticianTokens.colors.dangerSurface,
    ink: isLight ? fiticianTokens.colors.petrol : fiticianTokens.colors.ink,
    muted: isLight ? "#46605b" : fiticianTokens.colors.muted,
    scheme: (isLight ? "light" : "dark") as "light" | "dark",
    success: isLight ? "#15803d" : fiticianTokens.colors.success,
    successSurface: isLight ? "rgba(21,128,61,0.10)" : fiticianTokens.colors.successSurface,
    surface: isLight ? "#f4faf8" : fiticianTokens.colors.surfaceRaised,
    track: isLight ? "rgba(9,24,23,0.10)" : fiticianTokens.colors.progressTrack,
  } as const;
}

function useReduceMotionEnabled(): boolean | null {
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(() => (
    typeof AccessibilityInfo?.isReduceMotionEnabled === "function" ? null : false
  ));

  useEffect(() => {
    let active = true;
    if (typeof AccessibilityInfo?.isReduceMotionEnabled === "function") {
      void AccessibilityInfo.isReduceMotionEnabled()
        .then((enabled) => {
          if (active) setReduceMotion(Boolean(enabled));
        })
        .catch(() => {
          if (active) setReduceMotion(false);
        });
    }
    const subscription = typeof AccessibilityInfo?.addEventListener === "function"
      ? AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
          setReduceMotion(Boolean(enabled));
        })
      : null;

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reduceMotion;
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
  const colorScheme = useColorScheme();
  const palette = getGenerationProgressPalette(colorScheme);
  const reduceMotionState = useReduceMotionEnabled();
  const reduceMotion = reduceMotionState !== false;
  const [waitingPercent, setWaitingPercent] = useState(0);
  const animatedPercent = useRef(new Animated.Value(0)).current;
  const textOpacity = useRef(new Animated.Value(1)).current;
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
  const copyConfig = generationStageConfig(kind);
  const stageMessage = isError
    ? GENERATION_FAILURE_STAGE_COPY[language]
    : generationStageMessageForKind(kind, displayedPercent, language);
  const previousMessageRef = useRef(stageMessage);

  useEffect(() => {
    if (status !== "generating") return;
    completedFiredRef.current = false;
    setWaitingPercent(0);
    animatedPercent.stopAnimation();
    animatedPercent.setValue(0);
  }, [animatedPercent, status]);

  useEffect(() => {
    if (status === "generating") {
      if (waitingPercent >= MAX_WAITING_PERCENT || stepDelayScale <= 0) return;
      const delay = Math.max(10, Math.round(generationStepDelayMsForKind(kind, waitingPercent) * stepDelayScale));
      const timer = setTimeout(() => {
        setWaitingPercent((previous) => Math.min(MAX_WAITING_PERCENT, previous + 1));
      }, delay);
      return () => clearTimeout(timer);
    }

    if (!isDeferredComplete) return;

    if (waitingPercent < 100) {
      const finishDelay = stepDelayScale <= 0
        ? 0
        : Math.max(10, Math.round(generationFinishStepDelayMs() * stepDelayScale));
      const timer = setTimeout(() => {
        setWaitingPercent((previous) => (stepDelayScale <= 0 ? 100 : Math.min(100, previous + 1)));
      }, finishDelay);
      return () => clearTimeout(timer);
    }

    if (completedFiredRef.current) return;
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

  useEffect(() => {
    if (reduceMotion) {
      animatedPercent.stopAnimation();
      animatedPercent.setValue(displayedPercent);
      return;
    }
    const animation = Animated.timing(animatedPercent, {
      duration: isSuccess || isError
        ? fiticianTokens.motion.mediumMs
        : isFinishing
          ? 40
          : fiticianTokens.motion.fastMs,
      easing: Easing.out(Easing.cubic),
      toValue: displayedPercent,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [animatedPercent, displayedPercent, isError, isFinishing, isSuccess, reduceMotion]);

  useEffect(() => {
    if (previousMessageRef.current === stageMessage) return;
    previousMessageRef.current = stageMessage;
    if (reduceMotion) {
      textOpacity.stopAnimation();
      textOpacity.setValue(1);
      return;
    }
    textOpacity.stopAnimation();
    textOpacity.setValue(0.35);
    const fade = Animated.timing(textOpacity, {
      duration: fiticianTokens.motion.mediumMs,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [reduceMotion, stageMessage, textOpacity]);

  const ringColor = isError
    ? palette.error
    : isSuccess
      ? palette.success
      : workoutGenerationRingColor(displayedPercent, palette.scheme);
  const animatedDashOffset = reduceMotion
    ? CIRCUMFERENCE * (1 - displayedPercent / 100)
    : animatedPercent.interpolate({
        inputRange: [0, 100],
        outputRange: [CIRCUMFERENCE, 0],
      });
  const percentLabel = formatWorkoutGenerationPercent(displayedPercent, language);
  const progressLabel = isSuccess
    ? copyConfig.complete[language]
    : isError
      ? GENERATION_FAILURE_STAGE_COPY[language]
      : (language === "en" ? "Building plan" : "در حال ساخت برنامه");

  return (
    <View style={[styles.wrapper, SAFE_RTL_LAYOUT]}>
      <View
        accessibilityLiveRegion="polite"
        style={[
          styles.card,
          SAFE_RTL_LAYOUT,
          {
            backgroundColor: isError
              ? palette.errorSurface
              : isSuccess
                ? palette.successSurface
                : palette.surface,
            borderColor: isError ? palette.error : isSuccess ? palette.success : palette.border,
          },
        ]}
        testID={`${prefix}-card`}
      >
        <View
          accessible
          accessibilityLabel={progressLabel}
          accessibilityRole="progressbar"
          accessibilityState={{ busy: !isSuccess && !isError }}
          accessibilityValue={{ max: 100, min: 0, now: displayedPercent }}
          style={styles.ringFrame}
        >
          <Svg height={RING_SIZE} width={RING_SIZE}>
            <Circle
              cx={CENTER}
              cy={CENTER}
              fill="transparent"
              r={RADIUS}
              stroke={palette.track}
              strokeWidth={STROKE_WIDTH}
            />
            <AnimatedCircle
              cx={CENTER}
              cy={CENTER}
              fill="transparent"
              origin={`${CENTER}, ${CENTER}`}
              r={RADIUS}
              rotation="-90"
              stroke={ringColor}
              strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              strokeDashoffset={animatedDashOffset}
              strokeLinecap="round"
              strokeWidth={STROKE_WIDTH}
            />
          </Svg>
          <View pointerEvents="none" style={styles.ringCenter}>
            {isSuccess ? (
              <View style={styles.successCenter}>
                <AppIcon
                  accessibilityLabel={language === "en" ? "Plan generation confirmed" : "تأیید ساخت برنامه"}
                  color={palette.success}
                  name="check"
                  size={22}
                />
                <Text style={[styles.percentText, styles.successPercentText, { color: palette.success }]} testID={`${prefix}-percent`}>
                  {percentLabel}
                </Text>
              </View>
            ) : (
              <Text style={[styles.percentText, { color: ringColor }]} testID={`${prefix}-percent`}>
                {percentLabel}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.messageSlot}>
          <Animated.View style={!reduceMotion ? { opacity: textOpacity } : undefined}>
            <Text
              style={[
                styles.stageText,
                { color: isError ? palette.error : isSuccess ? palette.success : palette.ink },
              ]}
              testID={`${prefix}-stage`}
            >
              {stageMessage}
            </Text>
          </Animated.View>
        </View>
      </View>

      {!isSuccess && !isError ? (
        <Text style={[styles.footnote, { color: palette.muted }]}>
          {copyConfig.footnote[language]}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.card,
    borderWidth: 1,
    gap: fiticianTokens.spacing[3],
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingVertical: fiticianTokens.spacing[4],
  },
  footnote: {
    ...SAFE_RTL_CENTER_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    lineHeight: 20,
  },
  messageSlot: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    width: "100%",
  },
  percentText: {
    ...SAFE_RTL_CENTER_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.lg,
    fontVariant: ["tabular-nums"],
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    lineHeight: 24,
  },
  ringCenter: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  ringFrame: {
    alignItems: "center",
    height: RING_SIZE,
    justifyContent: "center",
    position: "relative",
    width: RING_SIZE,
  },
  stageText: {
    ...SAFE_RTL_CENTER_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 22,
  },
  successCenter: {
    alignItems: "center",
    gap: 1,
    justifyContent: "center",
  },
  successPercentText: {
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 18,
  },
  wrapper: {
    gap: fiticianTokens.spacing[2],
  },
});
