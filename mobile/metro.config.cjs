module.exports = process.env.FITICIAN_ANDROID_DEV === "1"
  ? require("expo/metro-config").getDefaultConfig(__dirname)
  : require("@sentry/react-native/metro").getSentryExpoConfig(__dirname);
