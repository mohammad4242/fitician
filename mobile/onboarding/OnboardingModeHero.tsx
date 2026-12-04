import { useEffect, useState } from "react";
import { AccessibilityInfo, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { ProductMode } from "@fitician/core/profile";

import { AppIcon } from "../ui/components/AppIcon";
import { Button } from "../ui/components/Button";
import { LTR_LAYOUT, RTL_CENTER_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";

const animation = require("../../onboarding/F-first.gif");
const poster = require("../../onboarding/F-first-poster.webp");

// Keep the targets aligned with the three illustrated panels throughout the animation.
const choices = [
  { mode: "training", label: "برنامه تمرینی", icon: "training", top: "14.15%", accent: "#65dcff" },
  { mode: "nutrition", label: "برنامه تغذیه", icon: "nutrition", top: "31.7%", accent: "#90f696" },
  { mode: "both", label: "تمرین و تغذیه", icon: "target", top: "49.2%", accent: "#ffb774" },
] as const;

const recommended = "پیشنهاد فیتیشن برای تو";

export function OnboardingModeHero({ busy, onSelect }: {
  readonly busy: boolean;
  readonly onSelect: (mode: ProductMode) => void;
}) {
  const [selected, setSelected] = useState<ProductMode | null>(null);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [animationFailed, setAnimationFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const usePoster = reduceMotion || animationFailed;
  const noArtwork = usePoster && posterFailed;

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

  return (
    <View style={styles.container}>
      <View style={styles.hero} testID="onboarding-mode-hero">
        {!noArtwork && (
          <Image
            accessible={false}
            fadeDuration={0}
            key={usePoster ? "poster" : "animation"}
            onError={() => { if (usePoster) setPosterFailed(true); else setAnimationFailed(true); }}
            resizeMode="contain"
            source={usePoster ? poster : animation}
            style={styles.art}
            testID={usePoster ? "onboarding-mode-poster" : "onboarding-mode-animation"}
          />
        )}
        {choices.map(({ mode, label, icon, top, accent }) => {
          const isSelected = selected === mode;
          return (
            <Pressable
              accessibilityHint={mode === "both" ? recommended : undefined}
              accessibilityLabel={label}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, selected: isSelected }}
              disabled={busy}
              hitSlop={{ bottom: 6 }}
              key={mode}
              onPress={() => setSelected(mode)}
              style={({ pressed }) => [
                styles.choice,
                { top },
                noArtwork && [styles.choiceFallback, { borderColor: accent }],
                (pressed || isSelected) && {
                  borderColor: accent,
                  boxShadow: `0 0 11px ${accent}`,
                },
              ]}
            >
              {noArtwork && <AppIcon color={accent} name={icon} size={22} />}
              {isSelected && <Text accessible={false} style={[styles.check, { backgroundColor: accent }]}>✓</Text>}
              <Text style={styles.label}>{label}</Text>
              {mode === "both" && <Text style={styles.badge}>{recommended}</Text>}
            </Pressable>
          );
        })}
      </View>
      <Button
        disabled={selected === null || busy}
        label="ادامه"
        loading={busy}
        onPress={() => { if (selected !== null) onSelect(selected); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: "center",
    gap: fiticianTokens.spacing[4],
    maxWidth: 432,
    width: "100%",
  },
  hero: {
    ...LTR_LAYOUT,
    aspectRatio: 557 / 697,
    backgroundColor: "#111e20",
    borderRadius: fiticianTokens.radii.large,
    overflow: "hidden",
    width: "100%",
  },
  art: {
    ...StyleSheet.absoluteFill,
    height: "100%",
    width: "100%",
  },
  choice: {
    alignItems: "center",
    borderColor: "transparent",
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 2,
    end: "5.8%",
    height: "15%",
    justifyContent: "center",
    minHeight: 44,
    position: "absolute",
    start: "59.6%",
  },
  choiceFallback: {
    backgroundColor: "#101c20",
  },
  label: {
    ...RTL_CENTER_TEXT,
    backgroundColor: "#0a1619",
    borderRadius: fiticianTokens.radii.pill,
    bottom: -7,
    color: "#f0fbf8",
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 13,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    maxWidth: "100%",
    overflow: "hidden",
    paddingHorizontal: 5,
    position: "absolute",
  },
  badge: {
    ...RTL_CENTER_TEXT,
    backgroundColor: "#342516",
    borderRadius: fiticianTokens.radii.pill,
    color: "#ffe1b9",
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: 10,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    maxWidth: "100%",
    overflow: "hidden",
    paddingHorizontal: 4,
    position: "absolute",
    top: "100%",
    marginTop: 13,
  },
  check: {
    borderColor: "#101818",
    borderRadius: 10,
    borderWidth: 1,
    color: "#081211",
    end: -5,
    fontSize: 12,
    fontWeight: "900",
    height: 20,
    includeFontPadding: false,
    overflow: "hidden",
    position: "absolute",
    textAlign: "center",
    textAlignVertical: "center",
    top: -6,
    width: 20,
  },
});
