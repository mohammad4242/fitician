import { loadModuleSync } from "@expo/require-utils";
import type { ExpoConfig } from "expo/config";
import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import androidDev from "./config/androidDev.json";

const { androidDevApiBaseUrl, androidDevRuntime } = loadModuleSync(
  resolve(__dirname, "config/androidDev.ts"),
) as typeof import("./config/androidDev");

const productionApiConfig = loadModuleSync(
  resolve(__dirname, "config/productionApiConfig.ts"),
) as typeof import("./config/productionApiConfig");
const { diagnosticsRelease } = loadModuleSync(
  resolve(__dirname, "config/diagnosticsRelease.ts"),
) as typeof import("./config/diagnosticsRelease");
const diagnosticBuild = diagnosticsRelease(
  process.env.EAS_BUILD_GIT_COMMIT_HASH || process.env.EXPO_PUBLIC_APP_BUILD_SHA,
);
type MobileRuntimeEnvironment = import("./config/productionApiConfig").MobileRuntimeEnvironment;

const withAndroidHardening = loadModuleSync(
  resolve(__dirname, "plugins/withAndroidHardening.ts"),
).default;
const withAndroidDevCompatibility = loadModuleSync(
  resolve(__dirname, "plugins/withAndroidDevCompatibility.ts"),
).default;
const withAndroidRtl = loadModuleSync(
  resolve(__dirname, "plugins/withAndroidRtl.ts"),
).default;
const withAndroidAnimatedGif = loadModuleSync(
  resolve(__dirname, "plugins/withAndroidAnimatedGif.ts"),
).default;
const withAndroidReleaseSymbols = loadModuleSync(
  resolve(__dirname, "plugins/withAndroidReleaseSymbols.ts"),
).default;
const iosHardening = loadModuleSync(
  resolve(__dirname, "plugins/withIosHardening.ts"),
) as typeof import("./plugins/withIosHardening");
const withIosHardening = iosHardening.default;
const iosSideload = loadModuleSync(
  resolve(__dirname, "plugins/withIosSideload.ts"),
) as typeof import("./plugins/withIosSideload");
const withIosSideloadEntitlements = iosSideload.default;

const PRODUCTION_APP_LINK_HOST = new URL(
  productionApiConfig.PRODUCTION_FRONTEND_ORIGIN,
).hostname;
const supportedAppVariants = new Set(["development", "preview", "production"]);
const appVariant = process.env.APP_VARIANT?.trim() || "development";
const isAndroidDev = process.env.FITICIAN_ANDROID_DEV === "1";
const isIosSideloadBuild = process.env.IOS_SIDELOAD_BUILD?.trim() === "1";
if (!supportedAppVariants.has(appVariant)) {
  throw new Error("APP_VARIANT must be development, preview, or production");
}
if (isAndroidDev && appVariant !== "development") {
  throw new Error("FITICIAN_ANDROID_DEV requires APP_VARIANT=development");
}

const fiticianFontConfig = {
  android: {
    fonts: [
      {
        fontFamily: "Vazirmatn",
        fontDefinitions: [
          { path: "./assets/fonts/Vazirmatn-Regular.ttf", weight: 400 },
          { path: "./assets/fonts/Vazirmatn-Medium.ttf", weight: 500 },
          { path: "./assets/fonts/Vazirmatn-SemiBold.ttf", weight: 600 },
          { path: "./assets/fonts/Vazirmatn-Bold.ttf", weight: 700 },
          { path: "./assets/fonts/Vazirmatn-ExtraBold.ttf", weight: 800 },
        ],
      },
      {
        fontFamily: "Lalezar",
        fontDefinitions: [{ path: "./assets/fonts/Lalezar-Regular.otf", weight: 400 }],
      },
      {
        fontFamily: "Sora",
        fontDefinitions: [
          { path: "./assets/fonts/Sora-Regular.otf", weight: 400 },
          { path: "./assets/fonts/Sora-SemiBold.otf", weight: 600 },
          { path: "./assets/fonts/Sora-Bold.otf", weight: 700 },
          { path: "./assets/fonts/Sora-ExtraBold.otf", weight: 800 },
        ],
      },
    ],
  },
  ios: {
    fonts: [
      "./assets/fonts/Vazirmatn-Regular.ttf",
      "./assets/fonts/Vazirmatn-Medium.ttf",
      "./assets/fonts/Vazirmatn-SemiBold.ttf",
      "./assets/fonts/Vazirmatn-Bold.ttf",
      "./assets/fonts/Vazirmatn-ExtraBold.ttf",
      "./assets/fonts/Lalezar-Regular.otf",
      "./assets/fonts/Sora-Regular.otf",
      "./assets/fonts/Sora-SemiBold.otf",
      "./assets/fonts/Sora-Bold.otf",
      "./assets/fonts/Sora-ExtraBold.otf",
    ],
  },
};

function resolveAppLinkHost(rawHost: string | undefined, isProduction: boolean): string {
  const host = rawHost?.trim() || PRODUCTION_APP_LINK_HOST;
  if (isProduction && host !== PRODUCTION_APP_LINK_HOST) {
    throw new Error(
      `FITICIAN_APP_LINK_HOST must be ${PRODUCTION_APP_LINK_HOST} for production builds`,
    );
  }

  if (host.includes("://") || host.includes("/") || host.includes("@")) {
    throw new Error("FITICIAN_APP_LINK_HOST must contain only a hostname");
  }

  const parsed = new URL(`https://${host}`);
  if (parsed.protocol !== "https:" || parsed.hostname !== host || parsed.port) {
    throw new Error("FITICIAN_APP_LINK_HOST must be a valid HTTPS hostname without a port");
  }
  return parsed.hostname;
}

const isProduction = appVariant === "production";
const runtimeEnvironment = appVariant as MobileRuntimeEnvironment;
const buildProfile = process.env.EAS_BUILD_PROFILE;
const isArm64DirectBuild = buildProfile === "production-direct-arm64";
const isDirectBillingBuild = buildProfile === "production-direct"
  || isArm64DirectBuild
  || (isAndroidDev && buildProfile !== "production");
const billingDistribution = isDirectBillingBuild
  && process.env.FITICIAN_DISTRIBUTION_CHANNEL === "direct" ? "direct" : "store";
const updatesUrl = process.env.EXPO_UPDATES_URL?.trim();
const easProjectId =
  process.env.EAS_PROJECT_ID?.trim() ||
  "55951ae7-6c79-4a3a-9b89-69d4585b4667";
const googleServicesFile = isAndroidDev ? undefined : process.env.GOOGLE_SERVICES_JSON?.trim();
const appLinkHost = isAndroidDev ? androidDev.host : resolveAppLinkHost(process.env.FITICIAN_APP_LINK_HOST, isProduction);
const googleAndroidClientId = isAndroidDev ? "" : process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() || "";
const googleIosClientId = isAndroidDev ? "" : process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || "";
const googleWebClientId = isAndroidDev ? "" : process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || "";
const rawPublicMediaBaseUrl = isAndroidDev ? "" : process.env.VITE_MEDIA_PUBLIC_BASE_URL?.trim() || "";
const publicMediaBaseUrl = rawPublicMediaBaseUrl.replace(/\/+$/u, "") || null;
if (rawPublicMediaBaseUrl && publicMediaBaseUrl === null) {
  throw new Error("VITE_MEDIA_PUBLIC_BASE_URL must be a valid URL");
}
if (isProduction && publicMediaBaseUrl === null) {
  throw new Error("VITE_MEDIA_PUBLIC_BASE_URL is required for production builds");
}
if (publicMediaBaseUrl !== null) {
  let parsedPublicMediaBaseUrl: URL;
  try {
    parsedPublicMediaBaseUrl = new URL(publicMediaBaseUrl);
  } catch {
    throw new Error("VITE_MEDIA_PUBLIC_BASE_URL must be a valid URL");
  }
  if (
    !parsedPublicMediaBaseUrl.hostname
    || (parsedPublicMediaBaseUrl.protocol !== "http:" && parsedPublicMediaBaseUrl.protocol !== "https:")
    || parsedPublicMediaBaseUrl.username
    || parsedPublicMediaBaseUrl.password
    || parsedPublicMediaBaseUrl.search
    || parsedPublicMediaBaseUrl.hash
    || (appVariant !== "development" && parsedPublicMediaBaseUrl.protocol !== "https:")
  ) {
    throw new Error("VITE_MEDIA_PUBLIC_BASE_URL must be a valid HTTPS URL for release builds");
  }
}
const nitroGoogleSignInPlugin: [string, { iosUrlScheme: string }] | null = googleIosClientId
  ? ["react-native-nitro-google-signin", {
      iosUrlScheme: `com.googleusercontent.apps.${googleIosClientId.split(".")[0]}`,
    }]
  : null;
for (const clientId of [googleAndroidClientId, googleIosClientId, googleWebClientId]) {
  if (clientId && !clientId.endsWith(".apps.googleusercontent.com")) {
    throw new Error("Google client IDs must use the Google OAuth client ID format");
  }
}
if (process.env.EAS_BUILD_PLATFORM === "ios" && appVariant !== "development" && !googleIosClientId) {
  throw new Error("EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is required for iOS release builds");
}
if (
  process.env.EAS_BUILD_PLATFORM === "android"
  && appVariant !== "development"
  && !googleAndroidClientId
) {
  throw new Error("EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID is required for Android release builds");
}
if (
  process.env.EAS_BUILD_PLATFORM === "android"
  && appVariant !== "development"
  && !googleWebClientId
) {
  throw new Error("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is required for Android Google Sign-In");
}

const config: ExpoConfig = {
  name: "Fitician",
  slug: "fitician",
  version: "0.1.3",
  orientation: "portrait",
  scheme: "fitician",
  ...(isAndroidDev ? { name: "Fitician DEV", scheme: androidDev.scheme } : {}),
  icon: "./assets/branding/fitician-icon.png",
  userInterfaceStyle: "dark",
  plugins: [
    ...(isAndroidDev ? [] : [["@sentry/react-native/expo", {
      organization: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      url: process.env.SENTRY_URL || "https://sentry.io/",
      experimental_android: {
        enableAndroidGradlePlugin: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
        includeProguardMapping: true,
        autoUploadProguardMapping: true,
        uploadNativeSymbols: true,
        autoUploadNativeSymbols: true,
        includeNativeSources: false,
        includeSourceContext: false,
      },
    }] satisfies NonNullable<ExpoConfig["plugins"]>[number]]),
    "expo-router",
    ...(isAndroidDev
      ? [["expo-dev-client", {
          addGeneratedScheme: false,
          android: { defaultLaunchURL: `http://${androidDev.host}:${androidDev.metroPort}` },
        }] satisfies NonNullable<ExpoConfig["plugins"]>[number]]
      : appVariant === "development" ? ["expo-dev-client"] : []),
    "expo-web-browser",
    ...(isIosSideloadBuild ? [withIosSideloadEntitlements as never] : []),
    ...(isIosSideloadBuild ? [] : ["expo-apple-authentication"]),
    [
      "expo-splash-screen",
      {
        backgroundColor: "#020607",
        image: "./assets/branding/fitician-splash.png",
        resizeMode: "contain",
        android: {
          backgroundColor: "#000000",
          // Local Android prebuilds can stage app.config.ts with assets symlinked to mobile.
          image: relative(__dirname, resolve(realpathSync(resolve(__dirname, "assets")), "../../logo.jpg")),
          // Fit the complete square artwork inside Android 12's circular safe area.
          imageWidth: 132,
        },
      },
    ],
    ["expo-font", fiticianFontConfig],
    "expo-secure-store",
    ...(nitroGoogleSignInPlugin ? [nitroGoogleSignInPlugin] : []),
    ["expo-sqlite", { useSQLCipher: true }],
    [
      "expo-image-picker",
      {
        cameraPermission: iosHardening.IOS_CAMERA_USAGE_DESCRIPTION,
        microphonePermission: false,
        photosPermission: false,
      },
    ],
    "expo-background-task",
    [
      "expo-notifications",
      { mode: appVariant === "development" ? "development" : "production" },
    ],
    "expo-updates",
    "expo-video",
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          compileSdkVersion: 36,
          targetSdkVersion: 36,
          ...(isArm64DirectBuild ? {
            buildArchs: ["arm64-v8a"],
            useLegacyPackaging: true,
          } : {}),
        },
      },
    ],
    withAndroidHardening as never,
    ...(isAndroidDev ? [withAndroidDevCompatibility as never] : []),
    withAndroidRtl as never,
    withAndroidAnimatedGif as never,
    withAndroidReleaseSymbols as never,
    withIosHardening as never,
  ],
  runtimeVersion: { policy: "appVersion" },
  updates: isAndroidDev ? { enabled: false } : updatesUrl
    ? {
        checkAutomatically: "ON_ERROR_RECOVERY",
        fallbackToCacheTimeout: 0,
        url: updatesUrl,
      }
    : undefined,
  android: {
    package: "com.fitician.app",
    ...(isAndroidDev ? { package: androidDev.packageName } : {}),
    permissions: ["android.permission.CAMERA"],
    adaptiveIcon: {
      foregroundImage: "./assets/branding/fitician-adaptive-foreground.png",
      backgroundColor: "#010101",
    },
    ...(googleServicesFile ? { googleServicesFile } : {}),
    intentFilters: isAndroidDev ? [] : [
      {
        action: "VIEW",
        autoVerify: true,
        category: ["BROWSABLE", "DEFAULT"],
        data: [{ scheme: "https", host: appLinkHost, pathPrefix: "/link" }],
      },
    ],
  },
  ios: {
    bundleIdentifier: "com.fitician.app",
    associatedDomains: isIosSideloadBuild ? undefined : [`applinks:${appLinkHost}`],
    ...(isIosSideloadBuild ? {} : { usesAppleSignIn: true }),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  extra: {
    externalBillingEnabled: billingDistribution === "direct"
      && process.env.FITICIAN_EXTERNAL_BILLING_ENABLED === "true",
    billingDistribution,
    diagnosticBuildCommit: diagnosticBuild.commit ?? null,
    environment: appVariant,
    androidDevApiPort: isAndroidDev ? process.env.FITICIAN_ANDROID_DEV_API_PORT : undefined,
    apiBaseUrl: isAndroidDev ? androidDevApiBaseUrl(process.env.FITICIAN_ANDROID_DEV_API_PORT) : productionApiConfig.resolveApiBaseUrl(
      process.env.EXPO_PUBLIC_API_BASE_URL,
      runtimeEnvironment,
    ),
    appLinkHost,
    frontendOrigin: isAndroidDev ? androidDevRuntime.frontendOrigin : productionApiConfig.resolveFrontendOrigin(
      process.env.EXPO_PUBLIC_FRONTEND_ORIGIN,
      runtimeEnvironment,
    ),
    publicMediaBaseUrl,
    googleAndroidClientId: googleAndroidClientId || null,
    googleIosClientId: googleIosClientId || null,
    googleWebClientId: googleWebClientId || null,
    ...(isAndroidDev ? {} : { eas: { projectId: easProjectId } }),
  },
};

export default config;
