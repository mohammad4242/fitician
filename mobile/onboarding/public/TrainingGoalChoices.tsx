import { memo, useEffect, useState } from "react";
import { AccessibilityInfo, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import fa from "@fitician/core/i18n/fa";
import type { ProfileFormValues } from "@fitician/core/profile";

import {
  trainingGoalIcons,
  trainingGoalOrder,
  type TrainingGoalOption,
} from "../../../onboarding/trainingGoalPresentation";
import { LTR_LAYOUT, RTL_CENTER_TEXT } from "../../ui/rtl";
import { fiticianTokens } from "../../ui/tokens";

const animation = require("../../../onboarding/F-goal.gif");
const poster = require("../../../onboarding/F-goal-poster.webp");

const labels = fa.translation.onboarding.options.fitnessGoal;

const GoalArtwork = memo(function GoalArtwork() {
  const { height, width } = useWindowDimensions();
  const [heroWidth, setHeroWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [animationFailed, setAnimationFailed] = useState(false);

  useEffect(() => {
    let useInitialSetting = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      useInitialSetting = false;
      setReduceMotion(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (useInitialSetting) setReduceMotion(enabled);
    }, () => {});
    return () => {
      useInitialSetting = false;
      subscription.remove();
    };
  }, []);

  const measuredWidth = heroWidth > 0 ? heroWidth : Math.min(448, Math.max(280, width - fiticianTokens.layout.screenPadding * 2));
  const imageHeight = Math.round(measuredWidth * (697 / 557));
  const heroHeight = Math.min(imageHeight, Math.round(Math.min(365, Math.max(300, height * 0.37))));
  const usePoster = reduceMotion || animationFailed;

  return (
    <View
      onLayout={(event) => {
        const nextWidth = Math.round(event.nativeEvent.layout.width);
        if (nextWidth > 0 && nextWidth !== heroWidth) setHeroWidth(nextWidth);
      }}
      style={[styles.hero, { height: heroHeight }]}
    >
      <Image
        accessible
        accessibilityLabel="فیتیشن کنار هدف و سه سیلوئت بدن"
        accessibilityRole="image"
        fadeDuration={0}
        onError={usePoster ? undefined : () => setAnimationFailed(true)}
        resizeMode="contain"
        source={usePoster ? poster : animation}
        style={[styles.artworkImage, { width: measuredWidth, height: imageHeight }]}
        testID={usePoster ? "onboarding-goal-poster" : "onboarding-goal-animation"}
      />
    </View>
  );
});

function GoalNeonIcon({ goal }: { readonly goal: TrainingGoalOption }) {
  const icon = trainingGoalIcons[goal];
  return (
    <View accessible={false} style={styles.iconSlot}>
      <Svg fill="none" height={22} viewBox="0 0 24 24" width={22}>
        {icon.layers.map((layer, index) => (
          <Path
            d={layer.d}
            fill={layer.fill ?? "none"}
            key={`${goal}-layer-${index}`}
            stroke={layer.stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={layer.strokeWidth ?? 1.75}
          />
        ))}
        {icon.layers.map((layer, index) => (
          layer.glow ? (
            <Path
              d={layer.d}
              fill="none"
              key={`${goal}-glow-${index}`}
              stroke={layer.stroke}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={0.22}
              strokeWidth={(layer.strokeWidth ?? 1.75) + 2.2}
            />
          ) : null
        ))}
      </Svg>
    </View>
  );
}

export function TrainingGoalChoices({ value, onSelect }: {
  readonly value: ProfileFormValues["fitness_goal"];
  readonly onSelect: (goal: TrainingGoalOption) => void;
}) {
  return (
    <View style={styles.container}>
      <GoalArtwork />
      <View style={styles.choices}>
        {trainingGoalOrder.map((goal) => {
          const selected = value === goal;
          return (
            <Pressable
              accessibilityLabel={labels[goal]}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              key={goal}
              onPress={() => onSelect(goal)}
              style={[styles.card, selected && styles.selectedCard]}
            >
              <GoalNeonIcon goal={goal} />
              <Text style={styles.label}>{labels[goal]}</Text>
              <View accessible={false} style={styles.spacer} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
    width: "100%",
  },
  hero: {
    backgroundColor: "#0c1416",
    borderColor: "rgba(72,219,203,0.22)",
    borderRadius: fiticianTokens.radii.large,
    borderWidth: 1,
    boxShadow: "0 0 14px rgba(72,219,203,0.10)",
    overflow: "hidden",
    width: "100%",
  },
  artworkImage: {
    left: 0,
    position: "absolute",
    top: 0,
  },
  choices: {
    gap: 12,
  },
  card: {
    ...LTR_LAYOUT,
    alignItems: "center",
    backgroundColor: "#141719",
    borderColor: "rgba(72,219,203,0.36)",
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    boxShadow: "0 0 8px rgba(72,219,203,0.15)",
    flexDirection: "row",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  selectedCard: {
    backgroundColor: "#162426",
    borderColor: "#62f5e2",
    boxShadow: "0 0 16px rgba(84,244,224,0.42)",
  },
  iconSlot: {
    alignItems: "center",
    height: 28,
    justifyContent: "center",
    width: 32,
  },
  label: {
    ...RTL_CENTER_TEXT,
    color: "#f1f6f5",
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 15.5,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    lineHeight: 22,
  },
  spacer: {
    width: 32,
  },
});
