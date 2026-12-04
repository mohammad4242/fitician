import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { fiticianTokens } from "../tokens";
import { LTR_CENTER_TEXT, RTL_CENTER_TEXT, RTL_ROW } from "../rtl";

export interface MetricStripItem {
  readonly accent?: string;
  readonly label: string;
  readonly unit?: string;
  readonly value: string;
}

export interface MetricStripProps {
  readonly items: readonly MetricStripItem[];
  readonly style?: StyleProp<ViewStyle>;
}

export function MetricStrip({ items, style }: MetricStripProps) {
  return (
    <View style={[styles.strip, RTL_ROW, style]}>
      {items.map((item, index) => (
        <View key={item.label} style={[styles.item, index > 0 && styles.divided]}>
          <Text style={styles.label}>{item.label}</Text>
          {item.accent ? <View style={[styles.dot, { backgroundColor: item.accent }]} /> : null}
          <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={styles.value}>
            {item.value}
            {item.unit ? <Text style={styles.unit}>{`\u00a0${item.unit}`}</Text> : null}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  divided: {
    borderStartColor: fiticianTokens.colors.line,
    borderStartWidth: 1,
  },
  dot: {
    borderRadius: fiticianTokens.radii.pill,
    height: 6,
    width: 6,
  },
  item: {
    alignItems: "center",
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
    paddingHorizontal: 6,
    paddingVertical: fiticianTokens.spacing[3],
  },
  label: {
    ...RTL_CENTER_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 17,
  },
  strip: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    overflow: "hidden",
  },
  value: {
    ...LTR_CENTER_TEXT,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.lg,
    fontVariant: ["tabular-nums"],
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
  },
  unit: {
    color: fiticianTokens.colors.muted,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.medium,
  },
});
