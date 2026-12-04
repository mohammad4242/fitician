import { nutritionProgressTone, type NutritionProgressTone } from "@fitician/core";
import type { TimelineNutrition } from "@fitician/core/program-timeline";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AppIcon, Button, MetricRing, MetricStrip, StateSkeleton } from "../ui/components";
import { RTL_ROW, RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";
import type { HomeNutritionSummary } from "./homeModel";

export interface NutritionSummaryCardProps {
  readonly error?: boolean;
  readonly errorMessage?: string;
  readonly loading: boolean;
  readonly summary: HomeNutritionSummary;
  readonly timeline?: TimelineNutrition | null;
}

const nutritionRingColors: Record<NutritionProgressTone, string> = {
  blue: fiticianTokens.colors.blue,
  green: fiticianTokens.colors.success,
  red: fiticianTokens.colors.danger,
};

export function NutritionSummaryCard({ error = false, errorMessage, loading, summary, timeline }: NutritionSummaryCardProps) {
  const router = useRouter();
  const { targetCalories, consumedCalories } = summary;
  const hasMacroTargets = summary.protein !== null || summary.carbohydrate !== null || summary.fat !== null;
  const hasGoals = targetCalories !== null || hasMacroTargets;

  if (loading && !hasGoals) return <StateSkeleton variant="card" />;

  return (
    <Pressable
      accessibilityLabel="نمایش جزئیات تغذیه"
      accessibilityRole="button"
      onPress={() => router.push("/member/nutrition")}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headingCopy}>
            <Text style={styles.eyebrow}>سوخت امروز</Text>
            <Text style={styles.title}>تغذیه روزانه</Text>
            {timeline?.absolute_day_number !== null && timeline?.absolute_day_number !== undefined ? (
              <Text style={styles.timelineDay}>امروز · روز {formatNumber(timeline.absolute_day_number)} برنامه</Text>
            ) : null}
            {timeline?.state === "pending_review" ? (
              <Text style={styles.timelineStatus}>برنامه تغذیه در انتظار بررسی است</Text>
            ) : null}
            {timeline?.state === "ready_to_start" ? (
              <Text style={styles.timelineStatus}>برنامه تغذیه آماده شروع است</Text>
            ) : null}
            {timeline?.state === "scheduled_start" ? (
              <Text style={styles.timelineStatus}>شروع برنامه تغذیه زمان‌بندی شده است</Text>
            ) : null}
          </View>
          <View style={styles.iconBadge}>
            <AppIcon color={fiticianTokens.colors.aqua} name="nutrition" size={fiticianTokens.iconSize.md} />
          </View>
        </View>

        {targetCalories !== null && (
          <>
            <View style={styles.calorieRow}>
              <View style={styles.calorieValues}>
                <CalorieMetric
                  color={fiticianTokens.colors.success}
                  label="کالری هدف"
                  value={targetCalories}
                />
                {summary.estimatedDailyExpenditureCalories !== null ? (
                  <CalorieMetric
                    color={fiticianTokens.colors.danger}
                    label="کالری مورد نیاز فعلی"
                    value={summary.estimatedDailyExpenditureCalories}
                    withDivider
                  />
                ) : null}
              </View>
              <MetricRing
                animateOnFocus
                animationDuration={900}
                color={nutritionRingColors[nutritionProgressTone(summary.progress)]}
                label="پیشرفت کالری امروز"
                progress={summary.progress}
                size={76}
                style={styles.calorieRing}
              />
            </View>
            <Text style={styles.overageText}>{consumedCalories === null ? "هنوز غذایی برای امروز ثبت نکردی." : `ثبت‌شده: ${formatNumber(consumedCalories)} · باقی‌مانده: ${formatNumber(Math.max(0, targetCalories - consumedCalories))} · بالاتر از هدف: ${formatNumber(Math.max(0, consumedCalories - targetCalories))} کالری`}</Text>
          </>
        )}
        {hasGoals ? (
          <>
            <MetricStrip
              items={[
                { label: "پروتئین", value: summary.protein },
                { label: "کربوهیدرات", value: summary.carbohydrate },
                { label: "چربی", value: summary.fat },
              ].map(({ label, value }) => ({
                label,
                value: value === null ? "—" : formatNumber(value),
                unit: value === null ? undefined : "g",
              }))}
            />
            {error ? <Text style={styles.errorText}>{errorMessage ?? "نتونستیم همه اطلاعات تغذیه‌ات رو به‌روز کنیم."}</Text> : null}
          </>
        ) : (
          <View style={styles.emptyBlock}>
            <Text style={styles.emptyTitle}>هنوز هدف تغذیه‌ات آماده نیست</Text>
            <Text style={styles.emptyText}>پروفایل تغذیه‌ات را کامل کن تا هدف روزانه را ببینی.</Text>
            <Button label="رفتن به تغذیه" onPress={() => router.push("/member/nutrition")} variant="secondary" />
          </View>
        )}
      </View>
    </Pressable>
  );
}

function CalorieMetric({
  color,
  label,
  value,
  withDivider = false,
}: {
  readonly color: string;
  readonly label: string;
  readonly value: number;
  readonly withDivider?: boolean;
}) {
  return (
    <View style={[styles.calorieMetric, withDivider && styles.calorieMetricDivider]}>
      <Text adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1} style={[styles.calorieValue, { color }]}>{formatNumber(value)}</Text>
      <Text style={[styles.calorieLabel, { color }]}>{label}</Text>
    </View>
  );
}

function formatNumber(value: number): string {
  return Math.round(value).toLocaleString("fa-IR");
}

const styles = StyleSheet.create({
  calorieMetric: { flex: 1, gap: fiticianTokens.spacing[1], minWidth: 0 },
  calorieMetricDivider: {
    borderStartColor: fiticianTokens.colors.line,
    borderStartWidth: 1,
    paddingStart: fiticianTokens.spacing[2],
  },
  calorieLabel: {
    ...RTL_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 18,
  },
  calorieRing: { marginStart: "auto" },
  calorieValues: {
    ...RTL_ROW,
    flexBasis: 160,
    flexGrow: 1,
    flexShrink: 1,
    gap: fiticianTokens.spacing[2],
    minWidth: 0,
  },
  calorieRow: { ...RTL_ROW, alignItems: "center", flexWrap: "wrap", gap: fiticianTokens.spacing[2] },
  calorieValue: {
    ...RTL_TEXT,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.metric,
    fontVariant: ["tabular-nums"],
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    writingDirection: "ltr",
  },
  card: {
    backgroundColor: fiticianTokens.colors.surface,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.extraLarge,
    borderWidth: 1,
    elevation: fiticianTokens.shadows.card.elevation,
    minHeight: 220,
    shadowColor: fiticianTokens.shadows.card.color,
    shadowOffset: fiticianTokens.shadows.card.offset,
    shadowOpacity: fiticianTokens.shadows.card.opacity,
    shadowRadius: fiticianTokens.shadows.card.radius,
  },
  content: { gap: fiticianTokens.spacing[3], padding: fiticianTokens.spacing[4] },
  emptyBlock: { gap: fiticianTokens.spacing[2] },
  emptyText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    lineHeight: 22,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  emptyTitle: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  errorText: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  overageText: {
    color: fiticianTokens.colors.danger,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  eyebrow: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.compact,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  header: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  headingCopy: { flex: 1, gap: 2 },
  iconBadge: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    height: 46,
    justifyContent: "center",
    width: 46,
  },
  pressed: { opacity: 0.88, transform: [{ scale: fiticianTokens.motion.pressedScale }] },
  title: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h2,
    lineHeight: 32,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  timelineDay: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  timelineStatus: {
    color: fiticianTokens.colors.amber,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    textAlign: "auto",
    writingDirection: "rtl",
  },
});
