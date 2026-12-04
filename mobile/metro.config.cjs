const { resolve } = require("node:path");

const config = process.env.FITICIAN_ANDROID_DEV === "1"
  ? require("expo/metro-config").getDefaultConfig(__dirname)
  : require("@sentry/react-native/metro").getSentryExpoConfig(__dirname);

// Shared onboarding modules and artwork live outside the npm workspaces.
config.watchFolders = [...config.watchFolders, resolve(__dirname, "../onboarding")];

// Android archives include the splash artwork from the web workspace without its manifest.
const webWorkspace = resolve(__dirname, "../frontend");
if (!config.watchFolders.includes(webWorkspace)) {
  config.watchFolders.push(resolve(webWorkspace, "src/assets/branding"));
}

module.exports = config;
