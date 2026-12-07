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

import type {
  PhotoAnalysisFeedback,
  PhotoAnalysisFeedbackAction,
} from "@fitician/core";

import { RTL_LAYOUT, RTL_ROW, RTL_TEXT } from "./rtl";
import { fiticianTokens } from "./tokens";

function getPhotoNoticePalette(
  scheme: ColorSchemeName,
  variant: PhotoAnalysisFeedback["variant"],
) {
  const isLight = scheme === "light";
  if (isLight) {
    const surfaceByVariant = {
      danger: "rgba(220,38,38,0.09)",
      info: "rgba(15,118,110,0.08)",
      offline: "rgba(217,119,6,0.10)",
      warning: "rgba(217,119,6,0.10)",
    } as const;
    const borderByVariant = {
      danger: "#dc2626",
      info: "#0f766e",
      offline: "#b45309",
      warning: "#b45309",
    } as const;
    return {
      actionBg: "#e6f5f2",
      actionBorder: "#0f766e",
      actionSecondaryBg: "#ffffff",
      actionSecondaryBorder: "#cbd5e1",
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
    info: fiticianTokens.colors.surface,
    offline: fiticianTokens.colors.warningSurface,
    warning: fiticianTokens.colors.warningSurface,
  } as const;
  const borderByVariant = {
    danger: fiticianTokens.colors.danger,
    info: fiticianTokens.colors.lineStrong,
    offline: fiticianTokens.colors.amber,
    warning: fiticianTokens.colors.amber,
  } as const;

  return {
    actionBg: fiticianTokens.colors.surfaceHighlight,
    actionBorder: fiticianTokens.colors.lineStrong,
    actionSecondaryBg: fiticianTokens.colors.surface,
    actionSecondaryBorder: fiticianTokens.colors.line,
    actionText: fiticianTokens.colors.ink,
    border: borderByVariant[variant],
    ink: fiticianTokens.colors.ink,
    muted: fiticianTokens.colors.muted,
    surface: surfaceByVariant[variant],
    trackingBg: "rgba(255,255,255,0.04)",
  } as const;
}

export interface PhotoAnalysisFeedbackNoticeProps {
  readonly actionDisabled?: boolean;
  readonly feedback: PhotoAnalysisFeedback;
  readonly onAction?: (action: PhotoAnalysisFeedbackAction) => void;
  readonly testID?: string;
}

export function PhotoAnalysisFeedbackNotice({
  actionDisabled = false,
  feedback,
  onAction,
  testID = "photo-analysis-feedback-notice",
}: PhotoAnalysisFeedbackNoticeProps) {
  const colorScheme = useColorScheme();
  const palette = getPhotoNoticePalette(colorScheme, feedback.variant);
  const [sharedId, setSharedId] = useState(false);

  async function handleCopyTrackingId(trackingId: string) {
    setSharedId(true);
    try {
      await Share.share({ message: trackingId });
    } catch {
      // Text remains selectable for long-press copy if system share is unavailable.
    }
  }

  return (
    <View
      accessibilityLiveRegion={feedback.variant === "danger" ? "assertive" : "polite"}
      accessibilityRole={feedback.variant === "info" ? "summary" : "alert"}
      style={[
        styles.container,
        RTL_LAYOUT,
        { backgroundColor: palette.surface, borderColor: palette.border },
      ]}
      testID={testID}
    >
      <Text style={[styles.message, RTL_TEXT, { color: palette.ink }]}>{feedback.message}</Text>
      {feedback.detail ? (
        <Text style={[styles.detail, RTL_TEXT, { color: palette.muted }]}>{feedback.detail}</Text>
      ) : null}

      {feedback.trackingId ? (
        <View
          style={[
            styles.trackingRow,
            RTL_ROW,
            { backgroundColor: palette.trackingBg, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.trackingLabel, { color: palette.muted }]}>شناسهٔ پیگیری:</Text>
          <Text
            selectable
            style={[styles.trackingCode, { color: palette.ink }]}
            testID="photo-analysis-tracking-id"
          >
            {feedback.trackingId}
          </Text>
          <Pressable
            accessibilityLabel="اشتراک یا کپی شناسه پیگیری"
            accessibilityRole="button"
            onPress={() => void handleCopyTrackingId(feedback.trackingId!)}
            style={[
              styles.copyButton,
              { backgroundColor: palette.actionBg, borderColor: palette.actionBorder },
            ]}
          >
            <Text style={[styles.copyButtonText, { color: palette.actionText }]}>
              {sharedId ? "کپی/ارسال شد" : "کپی"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {feedback.actions.length > 0 && onAction ? (
        <View style={[styles.actionsRow, RTL_ROW]}>
          {feedback.actions.map((action, index) => (
            <Pressable
              key={`${action.kind}-${index}`}
              accessibilityLabel={action.label}
              accessibilityRole="button"
              accessibilityState={{ disabled: actionDisabled }}
              disabled={actionDisabled}
              onPress={() => onAction(action)}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: action.secondary ? palette.actionSecondaryBg : palette.actionBg,
                  borderColor: action.secondary ? palette.actionSecondaryBorder : palette.actionBorder,
                },
                pressed && styles.pressed,
                actionDisabled && styles.disabled,
              ]}
            >
              <Text style={[styles.actionButtonText, { color: palette.actionText }]}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>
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
  actionButtonText: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 20,
    textAlign: "center",
  },
  actionsRow: {
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    marginTop: fiticianTokens.spacing[1],
  },
  container: {
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[4],
    width: "100%",
  },
  copyButton: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 40,
    paddingHorizontal: fiticianTokens.spacing[3],
    paddingVertical: fiticianTokens.spacing[1],
  },
  copyButtonText: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
  detail: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
  },
  disabled: {
    opacity: 0.55,
  },
  message: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 24,
  },
  pressed: {
    opacity: 0.84,
  },
  trackingCode: {
    flexShrink: 1,
    fontSize: fiticianTokens.typography.fontSize.xs,
    writingDirection: "ltr",
  },
  trackingLabel: {
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
  },
  trackingRow: {
    alignItems: "center",
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[2],
  },
});
