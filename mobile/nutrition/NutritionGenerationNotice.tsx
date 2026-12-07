import { useState } from "react";
import {
  Pressable,
  Share,
  StyleSheet,
  Text,
  useColorScheme,
  View,
  type ColorSchemeName,
} from "react-native";

import { RTL_LAYOUT, RTL_ROW, RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";
import type {
  NutritionGenerationAction,
  NutritionGenerationFeedback,
} from "./nutritionGenerationFeedback";

export function getGenerationNoticePalette(
  scheme: ColorSchemeName,
  variant: NutritionGenerationFeedback["variant"],
) {
  const isLight = scheme === "light";
  if (isLight) {
    const surfaceByVariant = {
      danger: "rgba(220,38,38,0.09)",
      offline: "rgba(217,119,6,0.10)",
      success: "rgba(21,128,61,0.10)",
      warning: "rgba(217,119,6,0.10)",
    } as const;
    const borderByVariant = {
      danger: "#dc2626",
      offline: "#b45309",
      success: "#15803d",
      warning: "#b45309",
    } as const;
    return {
      actionBg: "#e6f5f2",
      actionBorder: "#0f766e",
      actionText: fiticianTokens.colors.petrol,
      border: borderByVariant[variant],
      ink: fiticianTokens.colors.petrol,
      muted: "#46605b",
      surface: surfaceByVariant[variant],
      trackingBg: "rgba(9,24,23,0.05)",
    } as const;
  }

  const surfaceByVariant = {
    danger: fiticianTokens.colors.dangerSurface,
    offline: fiticianTokens.colors.warningSurface,
    success: fiticianTokens.colors.successSurface,
    warning: fiticianTokens.colors.warningSurface,
  } as const;
  const borderByVariant = {
    danger: fiticianTokens.colors.danger,
    offline: fiticianTokens.colors.amber,
    success: fiticianTokens.colors.success,
    warning: fiticianTokens.colors.amber,
  } as const;

  return {
    actionBg: fiticianTokens.colors.surfaceHighlight,
    actionBorder: fiticianTokens.colors.lineStrong,
    actionText: fiticianTokens.colors.ink,
    border: borderByVariant[variant],
    ink: fiticianTokens.colors.ink,
    muted: fiticianTokens.colors.muted,
    surface: surfaceByVariant[variant],
    trackingBg: "rgba(255,255,255,0.04)",
  } as const;
}

export interface NutritionGenerationNoticeProps {
  readonly actionDisabled?: boolean;
  readonly feedback: NutritionGenerationFeedback;
  readonly onAction?: (action: NutritionGenerationAction) => void;
}

export function NutritionGenerationNotice({
  actionDisabled = false,
  feedback,
  onAction,
}: NutritionGenerationNoticeProps) {
  const colorScheme = useColorScheme();
  const palette = getGenerationNoticePalette(colorScheme, feedback.variant);
  const [sharedId, setSharedId] = useState(false);

  async function handleCopyTrackingId(trackingId: string) {
    setSharedId(true);
    try {
      await Share.share({ message: trackingId });
    } catch {
      // Text remains selectable for long-press copy if system share is dismissed or unavailable.
    }
  }

  return (
    <View
      accessibilityLiveRegion={feedback.variant === "danger" ? "assertive" : "polite"}
      accessibilityRole="alert"
      style={[
        styles.container,
        RTL_LAYOUT,
        { backgroundColor: palette.surface, borderColor: palette.border },
      ]}
      testID="nutrition-generation-notice"
    >
      <Text style={[styles.message, { color: palette.ink }]}>{feedback.message}</Text>
      {feedback.detail ? (
        <Text style={[styles.detail, { color: palette.muted }]}>{feedback.detail}</Text>
      ) : null}
      {feedback.trackingId ? (
        <View
          style={[
            styles.trackingRow,
            RTL_ROW,
            { backgroundColor: palette.trackingBg, borderColor: palette.border },
          ]}
        >
          <Text
            selectable
            style={[styles.trackingText, { color: palette.muted }]}
            testID="nutrition-generation-tracking-id"
          >
            شناسه پیگیری: {feedback.trackingId}
          </Text>
          <Pressable
            accessibilityLabel="کپی شناسه پیگیری"
            accessibilityRole="button"
            onPress={() => void handleCopyTrackingId(feedback.trackingId as string)}
            style={({ pressed }) => [
              styles.copyButton,
              { borderColor: palette.actionBorder },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.copyLabel, { color: palette.actionText }]}>
              {sharedId ? "کپی/ارسال شد" : "کپی"}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {feedback.action && onAction ? (
        <Pressable
          accessibilityLabel={feedback.action.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: actionDisabled }}
          disabled={actionDisabled}
          onPress={() => onAction(feedback.action as NutritionGenerationAction)}
          style={({ pressed }) => [
            styles.actionButton,
            {
              backgroundColor: palette.actionBg,
              borderColor: palette.actionBorder,
            },
            pressed && !actionDisabled && styles.pressed,
            actionDisabled && styles.disabled,
          ]}
        >
          <Text style={[styles.actionLabel, { color: palette.actionText }]}>
            {feedback.action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actionButton: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: fiticianTokens.spacing[4],
    paddingVertical: fiticianTokens.spacing[2],
  },
  actionLabel: {
    ...RTL_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "center",
  },
  container: {
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[4],
  },
  copyButton: {
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    paddingHorizontal: fiticianTokens.spacing[2],
    paddingVertical: fiticianTokens.spacing[1],
  },
  copyLabel: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.medium,
  },
  detail: {
    ...RTL_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
  },
  disabled: {
    opacity: 0.48,
  },
  message: {
    ...RTL_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 22,
  },
  pressed: {
    opacity: 0.85,
  },
  trackingRow: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 0.5,
    justifyContent: "space-between",
    gap: fiticianTokens.spacing[2],
    paddingHorizontal: fiticianTokens.spacing[2],
    paddingVertical: fiticianTokens.spacing[1],
  },
  trackingText: {
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    writingDirection: "ltr",
  },
});
