import {
  BIRTH_DATE_WHEEL_COLUMNS,
  getBirthDateWheelRows,
  getBirthDateWheelValues,
  PERSIAN_MONTH_NAMES_FA,
  type BirthDateWheelPart,
  type JalaliDateParts,
} from "@fitician/core/iran-calendar";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { formatPersianNumber } from "../locale";
import { LTR_LAYOUT, RTL_CENTER_TEXT } from "../rtl";
import { fiticianTokens } from "../tokens";

const SCROLL_SETTLE_MS = 140;

export function BirthDateWheel({ onPreview, onSelect, parts, rowHeight, testID, years }: {
  readonly onPreview: (part: BirthDateWheelPart, value: number) => void;
  readonly onSelect: (part: BirthDateWheelPart, value: number) => void;
  readonly parts: JalaliDateParts;
  readonly rowHeight: number;
  readonly testID: string;
  readonly years: readonly number[];
}) {
  return (
    <View style={styles.columns}>
      {BIRTH_DATE_WHEEL_COLUMNS.map(({ part, label }) => (
        <WheelColumn
          key={part}
          label={label}
          onPreview={(value) => onPreview(part, value)}
          onSelect={(value) => onSelect(part, value)}
          part={part}
          rowHeight={rowHeight}
          testID={testID}
          value={parts[part]}
          values={getBirthDateWheelValues(part, parts, years)}
        />
      ))}
    </View>
  );
}

function WheelColumn({ label, onPreview, onSelect, part, rowHeight, testID, value, values }: {
  readonly label: string;
  readonly onPreview: (value: number) => void;
  readonly onSelect: (value: number) => void;
  readonly part: BirthDateWheelPart;
  readonly rowHeight: number;
  readonly testID: string;
  readonly value: number;
  readonly values: readonly number[];
}) {
  const { rows, edgeCount, labels } = useMemo(() => {
    const { rows, edgeCount } = getBirthDateWheelRows(values);
    const labels = rows.map((option) => part === "month"
      ? PERSIAN_MONTH_NAMES_FA[option - 1]
      : formatPersianNumber(option, { useGrouping: false }));
    return { rows, edgeCount, labels };
  }, [part, values]);
  const selectedIndex = values.indexOf(value) + edgeCount;
  const scroll = useRef<ScrollView>(null);
  const initialOffset = useRef({ x: 0, y: selectedIndex * rowHeight });
  const offset = useRef(initialOffset.current.y);
  const gesture = useRef<"dragging" | "settling" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [center, setCenter] = useState(selectedIndex);

  useLayoutEffect(() => {
    clearTimeout(timer.current);
    gesture.current = null;
    setCenter(selectedIndex);
    const target = selectedIndex * rowHeight;
    if (offset.current !== target) {
      offset.current = target;
      scroll.current?.scrollTo({ y: target, animated: false });
    }
  }, [selectedIndex, rowHeight, rows.length]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function indexAt(top: number) {
    return Math.max(0, Math.min(rows.length - 1, Math.round(top / rowHeight)));
  }

  function select(index: number) {
    const next = rows[index];
    if (next === undefined) return;
    clearTimeout(timer.current);
    gesture.current = null;
    const canonical = values.indexOf(next) + edgeCount;
    const target = canonical * rowHeight;
    setCenter(canonical);
    if (Math.abs(offset.current - target) > 0.5) {
      offset.current = target;
      scroll.current?.scrollTo({ y: target, animated: false });
    }
    onSelect(next);
  }

  function trackScroll(top: number) {
    offset.current = top;
    const index = indexAt(top);
    const next = rows[index];
    if (next === undefined) return;
    setCenter(index);
    onPreview(next);
    clearTimeout(timer.current);
    if (gesture.current === "settling") {
      timer.current = setTimeout(() => select(indexAt(offset.current)), SCROLL_SETTLE_MS);
    }
  }

  function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (gesture.current !== null) trackScroll(event.nativeEvent.contentOffset.y);
  }

  return (
    <View style={[styles.column, part === "month" && styles.month]}>
      <Text style={styles.label}>{label}</Text>
      <View style={{ height: rowHeight * 5 }}>
        <View pointerEvents="none" style={[styles.selection, { top: rowHeight * 2 + 2, height: rowHeight - 4 }]} />
        <ScrollView
          accessibilityLabel={label}
          bounces={false}
          contentContainerStyle={{ paddingVertical: rowHeight * 2 }}
          contentOffset={initialOffset.current}
          decelerationRate="fast"
          nestedScrollEnabled
          onContentSizeChange={() => {
            if (gesture.current === null) scroll.current?.scrollTo({ y: selectedIndex * rowHeight, animated: false });
          }}
          onMomentumScrollEnd={(event) => {
            if (gesture.current === "settling") {
              offset.current = event.nativeEvent.contentOffset.y;
              select(indexAt(offset.current));
            }
          }}
          onScroll={handleScroll}
          onScrollBeginDrag={() => {
            clearTimeout(timer.current);
            gesture.current = "dragging";
          }}
          onScrollEndDrag={(event) => {
            gesture.current = "settling";
            trackScroll(event.nativeEvent.contentOffset.y);
          }}
          overScrollMode="never"
          ref={scroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          snapToInterval={rowHeight}
          testID={`${testID}-wheel-${part}`}
        >
          {rows.map((option, index) => {
            const duplicate = index < edgeCount || index >= edgeCount + values.length;
            const text = labels[index];
            return (
              <Pressable
                accessibilityLabel={text}
                accessibilityRole={duplicate ? undefined : "radio"}
                accessibilityState={duplicate ? undefined : { selected: option === value }}
                accessible={!duplicate}
                importantForAccessibility={duplicate ? "no-hide-descendants" : "auto"}
                key={`${index}-${option}`}
                onPress={() => select(index)}
                style={[styles.option, { height: rowHeight }]}
                testID={duplicate ? undefined : `${testID}-option-${part}-${option}`}
              >
                <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={[styles.optionText, center === index && styles.optionSelected]}>
                  {text}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="wheel-fade" x1="0" x2="0" y1="0" y2="1">
                <Stop offset="0" stopColor={fiticianTokens.colors.surface} stopOpacity={1} />
                <Stop offset="0.4" stopColor={fiticianTokens.colors.surface} stopOpacity={0} />
                <Stop offset="0.6" stopColor={fiticianTokens.colors.surface} stopOpacity={0} />
                <Stop offset="1" stopColor={fiticianTokens.colors.surface} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect fill="url(#wheel-fade)" height="100%" width="100%" />
          </Svg>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  columns: {
    ...LTR_LAYOUT,
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
  },
  column: {
    flex: 1,
    gap: fiticianTokens.spacing[1],
    minWidth: 0,
  },
  month: {
    flex: 1.2,
  },
  label: {
    ...RTL_CENTER_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
  option: {
    alignItems: "center",
    justifyContent: "center",
  },
  optionText: {
    ...RTL_CENTER_TEXT,
    color: fiticianTokens.colors.mist,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.medium,
  },
  optionSelected: {
    color: fiticianTokens.colors.aqua,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
  selection: {
    backgroundColor: fiticianTokens.colors.aquaAtmosphere,
    borderColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    boxShadow: `0 0 12px ${fiticianTokens.colors.aquaAtmosphere}`,
    left: 2,
    position: "absolute",
    right: 2,
  },
});
