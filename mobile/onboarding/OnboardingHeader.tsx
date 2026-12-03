import { type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppIcon } from "../ui/components/AppIcon";
import { BrandMark } from "../ui/components/BrandMark";
import { fiticianDirectionalIconName } from "../ui/icons";
import { RTL_ROW } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";

export function OnboardingHeader({
  brandLabel,
  brandTestID,
  onBrandPress,
  onBack,
  backDisabled,
  actions,
}: {
  readonly brandLabel: string;
  readonly brandTestID: string;
  readonly onBrandPress?: () => void;
  readonly onBack?: () => void;
  readonly backDisabled?: boolean;
  readonly actions?: ReactNode;
}) {
  const { left, right } = useSafeAreaInsets();

  return (
    <View style={[styles.row, { paddingHorizontal: Math.max(left, right) }]} testID="onboarding-header">
      <View style={[styles.side, styles.start]}>
        {onBack && (
          <Pressable
            accessibilityLabel="برگشت"
            accessibilityRole="button"
            accessibilityState={{ disabled: backDisabled }}
            disabled={backDisabled}
            onPress={onBack}
            style={styles.back}
          >
            <AppIcon color={fiticianTokens.colors.mist} name={fiticianDirectionalIconName("back")} size={20} />
          </Pressable>
        )}
      </View>
      <View style={styles.brand}>
        <BrandMark compact label={brandLabel} onPress={onBrandPress} testID={brandTestID} />
      </View>
      <View style={[styles.side, styles.end]}>{actions}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    ...RTL_ROW,
    alignItems: "center",
    minHeight: 52,
    width: "100%",
  },
  side: {
    flex: 1,
    minWidth: 0,
  },
  start: {
    alignItems: "flex-start",
  },
  end: {
    alignItems: "flex-end",
  },
  brand: {
    alignItems: "center",
    justifyContent: "center",
    width: 128,
  },
  back: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
});
