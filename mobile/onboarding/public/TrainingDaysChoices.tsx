import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaFrame } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import {
  trainingDayChoices,
  trainingDaysCalendarDots,
  trainingDaysCalendarPath,
  trainingDaysCheckPath,
} from "../../../onboarding/trainingDaysPresentation";
import { RTL_ROW, RTL_TEXT } from "../../ui/rtl";
import { fiticianTokens } from "../../ui/tokens";

const artwork = require("../../../onboarding/F-days.webp");
const persianNumber = new Intl.NumberFormat("fa-IR");

export function TrainingDaysChoices({ selected, onSelect }: {
  readonly selected: string;
  readonly onSelect: (value: string) => void;
}) {
  const { height, width } = useSafeAreaFrame();
  const heroWidth = Math.min(240, Math.max(104, (height - 525) * 0.8), Math.max(width - 32, 0));

  return (
    <View style={styles.stack}>
      <View style={[styles.hero, { width: heroWidth }]}>
        <Image
          accessible={false}
          resizeMode="contain"
          source={artwork}
          style={styles.artwork}
          testID="training-days-artwork"
        />
        <Svg accessible={false} pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id="training-days-fade-v" x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0%" stopColor="#020607" stopOpacity="0.52" />
              <Stop offset="6%" stopColor="#020607" stopOpacity="0" />
              <Stop offset="91%" stopColor="#020607" stopOpacity="0" />
              <Stop offset="100%" stopColor="#020607" stopOpacity="1" />
            </LinearGradient>
            <LinearGradient id="training-days-fade-h" x1="0%" y1="0%" x2="100%" y2="0%">
              <Stop offset="0%" stopColor="#020607" stopOpacity="1" />
              <Stop offset="6%" stopColor="#020607" stopOpacity="0" />
              <Stop offset="94%" stopColor="#020607" stopOpacity="0" />
              <Stop offset="100%" stopColor="#020607" stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#training-days-fade-v)" />
          <Rect width="100%" height="100%" fill="url(#training-days-fade-h)" />
        </Svg>
      </View>
      <View style={styles.choices}>
        {trainingDayChoices.map(({ value, color }) => {
          const optionValue = String(value);
          const isSelected = selected === optionValue;
          const label = `${persianNumber.format(value)} روز در هفته`;
          return (
            <Pressable
              accessibilityLabel={label}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              key={optionValue}
              onPress={() => onSelect(optionValue)}
              style={[styles.choice, isSelected && styles.choiceSelected]}
            >
              <View style={styles.calendar}>
                <Svg width={22} height={22} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <Path d={trainingDaysCalendarPath} strokeOpacity={0.26} strokeWidth={3.8} />
                  <Path d={trainingDaysCalendarPath} strokeWidth={1.65} />
                  {trainingDaysCalendarDots.map((dot) => (
                    <Circle
                      cx={dot.cx}
                      cy={dot.cy}
                      fill={color}
                      key={`${dot.cx}-${dot.cy}`}
                      r={dot.r}
                      stroke="none"
                    />
                  ))}
                </Svg>
              </View>
              <Text style={styles.label}>{label}</Text>
              <View style={styles.markSlot}>
                {isSelected && (
                  <View style={styles.check} testID="training-days-check">
                    <Svg width={15} height={15} fill="none" stroke="#ffffff" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                      <Path d={trainingDaysCheckPath} strokeWidth={2.75} />
                    </Svg>
                  </View>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 6,
    width: "100%",
  },
  hero: {
    alignSelf: "center",
    aspectRatio: 1122 / 1402,
    backgroundColor: fiticianTokens.colors.canvas,
    overflow: "hidden",
  },
  artwork: {
    height: "100%",
    width: "100%",
  },
  choices: {
    gap: 6,
  },
  choice: {
    ...RTL_ROW,
    alignItems: "center",
    backgroundColor: "rgba(16,22,25,0.88)",
    borderColor: "rgba(56,178,166,0.28)",
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    gap: 12,
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  choiceSelected: {
    backgroundColor: "#12292b",
    borderColor: "#59f0e2",
    borderWidth: 1.5,
    boxShadow: "0 0 18px rgba(80,223,206,0.42)",
  },
  calendar: {
    alignItems: "center",
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  label: {
    ...RTL_TEXT,
    color: "#f7fbfa",
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.body,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
  },
  markSlot: {
    alignItems: "center",
    width: 28,
  },
  check: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.aqua,
    borderRadius: 12,
    boxShadow: "0 0 10px rgba(80,223,206,0.55)",
    height: 24,
    justifyContent: "center",
    width: 24,
  },
});
