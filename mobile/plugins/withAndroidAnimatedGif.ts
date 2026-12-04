import type { ConfigPlugin } from "expo/config-plugins.js";
import { AndroidConfig, withGradleProperties } from "expo/config-plugins.js";

const withAndroidAnimatedGif: ConfigPlugin = (config) => withGradleProperties(config, (mod) => {
  AndroidConfig.BuildProperties.updateAndroidBuildProperty(mod.modResults, "expo.gif.enabled", "true");
  return mod;
});

export default withAndroidAnimatedGif;
