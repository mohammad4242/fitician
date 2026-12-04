import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Image, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { useMobileAuth } from "../../auth/MobileAuthProvider";

if (Platform.OS === "android") {
  void SplashScreen.preventAutoHideAsync();
}

// This existing artwork is byte-identical to the root logo.jpg used by native prebuilds.
const startupLogo = require("../../../frontend/src/assets/branding/fitician-logo.jpg");
const minimumDisplayMs = 450;

export function AndroidStartupSplash() {
  return Platform.OS === "android" ? <StartupArtwork /> : null;
}

function StartupArtwork() {
  const { status } = useMobileAuth();
  const { width, height } = useWindowDimensions();
  const [laidOut, setLaidOut] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [minimumElapsed, setMinimumElapsed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const logoSize = Math.min(width * 0.88, height * 0.72, 420);

  useEffect(() => {
    if (!laidOut || !imageReady) return;
    SplashScreen.hide();
    const timer = setTimeout(() => setMinimumElapsed(true), minimumDisplayMs);
    return () => clearTimeout(timer);
  }, [laidOut, imageReady]);

  useEffect(() => {
    if (minimumElapsed && status !== "loading") setDismissed(true);
  }, [minimumElapsed, status]);

  if (dismissed) return null;

  return (
    <View
      onLayout={() => setLaidOut(true)}
      style={styles.overlay}
      testID="android-startup-splash"
    >
      <Image
        accessibilityLabel="Fitician · Fit with Science"
        onLoadEnd={() => setImageReady(true)}
        resizeMode="contain"
        source={startupLogo}
        style={{ width: logoSize, height: logoSize }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    backgroundColor: "#000000",
    justifyContent: "center",
  },
});
