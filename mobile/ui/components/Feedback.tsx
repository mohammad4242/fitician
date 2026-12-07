import { type ReactNode } from "react";
import {
  StyleSheet,
  Text,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ResolvedAppError } from "@fitician/core";

import { fiticianTokens } from "../tokens";
import { RTL_LAYOUT, RTL_TEXT } from "../rtl";
import { Button } from "./Button";

export interface SkeletonProps {
  readonly accessibilityLabel?: string;
  readonly height?: DimensionValue;
  readonly radius?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly width?: DimensionValue;
}

export function Skeleton({
  accessibilityLabel = "در حال بارگذاری",
  height = fiticianTokens.spacing[4],
  radius = fiticianTokens.radii.small,
  style,
  width = "100%",
}: SkeletonProps) {
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="progressbar"
      style={[styles.skeleton, { borderRadius: radius, height, width }, style]}
    />
  );
}

export type NoticeVariant = "info" | "success" | "warning" | "danger" | "offline";

export interface NoticeProps {
  readonly actionLabel?: string;
  readonly compact?: boolean;
  readonly message: string;
  readonly onAction?: () => void;
  readonly title?: string;
  readonly technicalDetails?: ResolvedAppError | null;
  readonly variant?: NoticeVariant;
}

const noticeStyles: Record<NoticeVariant, ViewStyle> = {
  danger: {
    backgroundColor: fiticianTokens.colors.dangerSurface,
    borderColor: fiticianTokens.colors.danger,
  },
  info: {
    backgroundColor: fiticianTokens.colors.infoSurface,
    borderColor: fiticianTokens.colors.aqua,
  },
  offline: {
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
  },
  success: {
    backgroundColor: fiticianTokens.colors.successSurface,
    borderColor: fiticianTokens.colors.success,
  },
  warning: {
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
  },
};

export function Notice({
  actionLabel,
  compact = false,
  message,
  onAction,
  title,
  technicalDetails,
  variant = "info",
}: NoticeProps) {
  return (
    <View
      accessibilityLiveRegion={variant === "danger" ? "assertive" : "polite"}
      accessibilityRole="alert"
      style={[styles.notice, RTL_LAYOUT, noticeStyles[variant], compact && styles.compactNotice]}
    >
      {title ? <Text style={[styles.noticeTitle, compact && styles.compactTitle]}>{title}</Text> : null}
      <Text style={[styles.noticeMessage, compact && styles.compactMessage]}>{message}</Text>
      {technicalDetails?.showTechnicalDetails ? (
        <View style={styles.technicalDetails} testID="mobile-error-technical-details">
          <Text style={styles.technicalText}>کد خطا: {technicalValue(technicalDetails.code)}</Text>
          <Text style={styles.technicalText}>HTTP: {technicalValue(technicalDetails.status)}</Text>
          <Text style={styles.technicalText}>شناسه پیگیری: {technicalValue(technicalDetails.requestId)}</Text>
          <Text style={styles.technicalText}>قابل تلاش مجدد: {technicalDetails.retryable ? "بله" : "خیر"}</Text>
          {Object.entries(technicalDetails.meta).map(([key, value]) => (
            <Text key={key} style={styles.technicalText}>{key}: {JSON.stringify(value)}</Text>
          ))}
        </View>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} variant="secondary" />
      ) : null}
    </View>
  );
}

function technicalValue(value: string | number | null): string {
  return value === null ? "—" : String(value);
}

export interface EmptyStateProps {
  readonly actionDisabled?: boolean;
  readonly actionLabel?: string;
  readonly actionLoading?: boolean;
  readonly children?: ReactNode;
  readonly onAction?: () => void;
  readonly title: string;
}

export function EmptyState({
  actionDisabled = false,
  actionLabel,
  actionLoading = false,
  children,
  onAction,
  title,
}: EmptyStateProps) {
  return (
    <View style={[styles.emptyState, RTL_LAYOUT]}>
      <Text style={styles.noticeTitle}>{title}</Text>
      {typeof children === "string" ? <Text style={styles.emptyMessage}>{children}</Text> : children}
      {actionLabel && onAction ? (
        <Button
          disabled={actionDisabled}
          label={actionLabel}
          loading={actionLoading}
          onPress={onAction}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  emptyState: {
    alignItems: "center",
    gap: fiticianTokens.spacing[3],
    justifyContent: "center",
    padding: fiticianTokens.spacing[6],
  },
  compactMessage: {
    fontSize: fiticianTokens.typography.fontSize.compact,
    lineHeight: 20,
  },
  compactNotice: {
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[3],
  },
  compactTitle: {
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 21,
  },
  emptyMessage: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
  },
  notice: {
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[2],
    padding: fiticianTokens.spacing[4],
  },
  noticeMessage: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.medium,
    lineHeight: 22,
  },
  noticeTitle: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 24,
  },
  technicalDetails: {
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[2],
  },
  technicalText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    writingDirection: "ltr",
  },
  skeleton: {
    backgroundColor: fiticianTokens.colors.surfaceRaised,
    opacity: 0.78,
  },
});
