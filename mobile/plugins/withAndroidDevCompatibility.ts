import type { ConfigPlugin } from "expo/config-plugins.js";
import { withAppBuildGradle, withMainActivity } from "expo/config-plugins.js";
import androidDev from "../config/androidDev.json";

const javaTimeSupport = `
// Expo Dev Launcher uses java.time on Android 7.
android {
    compileOptions {
        coreLibraryDesugaringEnabled true
    }
}
dependencies {
    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.5'
}
`;

const onCreate = "override fun onCreate(savedInstanceState: Bundle?) {";
const normalizeDevIntent = `
  // Expo Dev Launcher can receive a launch intent with no category set to copy into.
  private fun normalizeDevIntent(intent: android.content.Intent?) {
    if (intent?.data?.scheme != "${androidDev.scheme}") return
    intent.categories?.toList()?.forEach { intent.removeCategory(it) }
  }

  override fun onNewIntent(intent: android.content.Intent) {
    normalizeDevIntent(intent)
    super.onNewIntent(intent)
  }

  ${onCreate}
    normalizeDevIntent(intent)`;

const withAndroidDevCompatibility: ConfigPlugin = (config) => {
  config = withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes(javaTimeSupport)) {
      mod.modResults.contents += javaTimeSupport;
    }
    return mod;
  });
  return withMainActivity(config, (mod) => {
    if (!mod.modResults.contents.includes("private fun normalizeDevIntent")) {
      if (!mod.modResults.contents.includes(onCreate)) throw new Error("Missing Android MainActivity.onCreate");
      mod.modResults.contents = mod.modResults.contents.replace(`  ${onCreate}`, normalizeDevIntent);
    }
    return mod;
  });
};

export default withAndroidDevCompatibility;
