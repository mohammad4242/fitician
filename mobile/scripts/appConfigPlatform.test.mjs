import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

function loadConfig(platform, variant, googleIosClientId = "", overrides = {}) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadModuleSync } from '@expo/require-utils';
    import { resolve } from 'node:path';
    const { default: config } = loadModuleSync(resolve('app.config.ts'));
    console.log(JSON.stringify({
      name: config.name,
      version: config.version,
      package: config.android.package,
      plugins: config.plugins.map((plugin) =>
        Array.isArray(plugin) ? plugin[0] : typeof plugin === "string" ? plugin : plugin.name,
      ),
      environment: config.extra.environment,
      icon: config.icon,
      adaptiveIcon: config.android.adaptiveIcon,
      apiBaseUrl: config.extra.apiBaseUrl,
      frontendOrigin: config.extra.frontendOrigin,
      appLinkHost: config.extra.appLinkHost,
      googleAndroidClientId: config.extra.googleAndroidClientId,
      googleWebClientId: config.extra.googleWebClientId,
      ...(process.env.FITICIAN_TEST_EXPORT_SPLASH_OPTIONS === "1" ? {
        splash: config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === "expo-splash-screen")?.[1],
      } : {}),
      ...(process.env.FITICIAN_TEST_EXPORT_SENTRY_OPTIONS === "1" ? {
        sentry: config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === "@sentry/react-native/expo")?.[1],
      } : {}),
    }));
  `], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    env: {
      ...process.env,
      EAS_BUILD_PLATFORM: platform,
      APP_VARIANT: variant,
      EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: googleIosClientId,
      EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: "android.apps.googleusercontent.com",
      EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "web.apps.googleusercontent.com",
      EXPO_PUBLIC_API_BASE_URL: "https://api.example.com",
      EXPO_PUBLIC_FRONTEND_ORIGIN: "https://app.example.com",
      VITE_MEDIA_PUBLIC_BASE_URL: "https://media.example.test",
      FITICIAN_APP_LINK_HOST: "app.example.com",
      ...overrides,
    },
  });
}

test("configured Android diagnostics upload mapping and native symbols without source collection", () => {
  const result = loadConfig("android", "development", "", {
    EXPO_PUBLIC_SENTRY_DSN: "https://public@example.invalid/1",
    SENTRY_AUTH_TOKEN: "private-build-only-fixture",
    FITICIAN_TEST_EXPORT_SENTRY_OPTIONS: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  const options = JSON.parse(result.stdout).sentry;
  assert.deepEqual(options.experimental_android, {
    enableAndroidGradlePlugin: true,
    includeProguardMapping: true,
    autoUploadProguardMapping: true,
    uploadNativeSymbols: true,
    autoUploadNativeSymbols: true,
    includeNativeSources: false,
    includeSourceContext: false,
  });
  assert.equal(options.authToken, undefined);
  assert.ok(!result.stdout.includes("private-build-only-fixture"));
});

test("unconfigured diagnostics do not add the native artifact upload plugin", () => {
  const result = loadConfig("android", "development", "", {
    EXPO_PUBLIC_SENTRY_DSN: "", FITICIAN_TEST_EXPORT_SENTRY_OPTIONS: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).sentry.experimental_android?.enableAndroidGradlePlugin, false);
});

function loadNativeConfig(variant) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", `
    const { default: config } = await import('./react-native.config.js');
    console.log(JSON.stringify(config));
  `], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    env: { ...process.env, APP_VARIANT: variant },
  });
}

test("Android preview config accepts its own Google client ID", () => {
  const result = loadConfig("android", "preview");
  assert.equal(result.status, 0, result.stderr);
});

test("Android splash uses the full official artwork without changing iOS or the launcher", () => {
  const result = loadConfig("android", "preview", "", { FITICIAN_TEST_EXPORT_SPLASH_OPTIONS: "1" });
  assert.equal(result.status, 0, result.stderr);
  const { splash, icon } = JSON.parse(result.stdout);
  assert.deepEqual(splash.android, {
    backgroundColor: "#000000",
    image: "../logo.jpg",
    imageWidth: 132,
  });
  assert.equal(splash.image, "./assets/branding/fitician-splash.png");
  assert.equal(icon, "./assets/branding/fitician-icon.png");
});

test("Android release config fails clearly when its Google client ID is missing", () => {
  const result = loadConfig("android", "production", "", {
    EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
    EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
    FITICIAN_APP_LINK_HOST: "fitician.fit",
    EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID is required/u);
});

test("Android production config fails clearly when the public media base is missing", () => {
  const result = loadConfig("android", "production", "", {
    EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
    EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
    FITICIAN_APP_LINK_HOST: "fitician.fit",
    VITE_MEDIA_PUBLIC_BASE_URL: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /VITE_MEDIA_PUBLIC_BASE_URL is required for production builds/u);
});

test("Android preview also requires the ID while development remains buildable without it", () => {
  const preview = loadConfig("android", "preview", "", {
    EXPO_PUBLIC_API_BASE_URL: "https://api-preview.fitician.example",
    EXPO_PUBLIC_FRONTEND_ORIGIN: "https://preview.fitician.example",
    FITICIAN_APP_LINK_HOST: "preview.fitician.example",
    EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: "",
  });
  assert.notEqual(preview.status, 0);
  assert.match(preview.stderr, /EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID is required/u);

  const development = loadConfig("android", "development", "", {
    EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: "",
  });
  assert.equal(development.status, 0, development.stderr);
});

test("Android release config requires the Web audience ID for Credential Manager", () => {
  const result = loadConfig("android", "production", "", {
    EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
    EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
    FITICIAN_APP_LINK_HOST: "fitician.fit",
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is required/u);
});

test("iOS preview still requires Google client configuration", () => {
  const result = loadConfig("ios", "preview");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is required/u);
  const configured = loadConfig("ios", "preview", "ios.apps.googleusercontent.com");
  assert.equal(configured.status, 0, configured.stderr);
});

test("development config can build before Google credentials are provisioned", () => {
  const result = loadConfig("ios", "development");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /com\.fitician\.app/u);
  assert.match(result.stdout, /expo-dev-client/u);
});

test("release configs do not include the Expo development client", () => {
  for (const variant of ["preview", "production"]) {
    const result = loadConfig("android", variant, "", variant === "production"
      ? {
          EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
          EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
          FITICIAN_APP_LINK_HOST: "fitician.fit",
        }
      : undefined);
    assert.equal(result.status, 0, result.stderr);
    const resolved = JSON.parse(result.stdout);
    assert.equal(resolved.plugins.includes("expo-dev-client"), false);
  }
});

test("release native autolinking excludes the Expo development client", () => {
  const production = loadNativeConfig("production");
  assert.equal(production.status, 0, production.stderr);
  assert.deepEqual(JSON.parse(production.stdout), {
    dependencies: {
      "expo-dev-client": { platforms: { android: null, ios: null } },
    },
  });

  const development = loadNativeConfig("development");
  assert.equal(development.status, 0, development.stderr);
  assert.deepEqual(JSON.parse(development.stdout), { dependencies: { "expo-dev-client": {} } });
});

test("Android production resolves only the approved public runtime", () => {
  const production = {
    EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
    EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
    FITICIAN_APP_LINK_HOST: "fitician.fit",
  };
  const result = loadConfig("android", "production", "", production);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    name: "Fitician",
    version: "0.1.3",
    package: "com.fitician.app",
    plugins: [
      "@sentry/react-native/expo",
      "expo-router",
      "expo-web-browser",
      "expo-apple-authentication",
      "expo-splash-screen",
      "expo-font",
      "expo-secure-store",
      "expo-sqlite",
      "expo-image-picker",
      "expo-background-task",
      "expo-notifications",
      "expo-updates",
      "expo-video",
      "expo-build-properties",
      "withAndroidHardening",
      "withAndroidRtl",
      "withAndroidAnimatedGif",
      "withAndroidReleaseSymbols",
      "withIosHardening",
    ],
    environment: "production",
    icon: "./assets/branding/fitician-icon.png",
    adaptiveIcon: {
      foregroundImage: "./assets/branding/fitician-adaptive-foreground.png",
      backgroundColor: "#010101",
    },
    apiBaseUrl: "https://fitician.fit",
    frontendOrigin: "https://fitician.fit",
    appLinkHost: "fitician.fit",
    googleAndroidClientId: "android.apps.googleusercontent.com",
    googleWebClientId: "web.apps.googleusercontent.com",
  });

  for (const appLinkHost of ["app.fitician.example", "localhost", "100.97.78.5"]) {
    const rejected = loadConfig("android", "production", "", {
      ...production,
      FITICIAN_APP_LINK_HOST: appLinkHost,
    });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /FITICIAN_APP_LINK_HOST/u);
  }
});
