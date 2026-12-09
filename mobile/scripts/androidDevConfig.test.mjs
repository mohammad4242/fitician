import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const mobileRoot = fileURLToPath(new URL("../", import.meta.url));

test("the direct production APK enables external billing without enabling it for the store", () => {
  const { build } = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
  const direct = build["production-direct"];
  assert.equal(direct.android.buildType, "apk");
  assert.equal(direct.autoIncrement, true);
  const readConfig = (profile) => JSON.parse(execFileSync(process.execPath, [
    "../node_modules/expo/bin/cli", "config", "--json",
  ], {
    cwd: mobileRoot,
    env: {
      ...process.env,
      ...direct.env,
      EAS_BUILD_PROFILE: profile,
      FITICIAN_ANDROID_DEV: "",
      EXPO_NO_DOTENV: "1",
      EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
      EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
      VITE_MEDIA_PUBLIC_BASE_URL: "https://media.example.test",
      EAS_BUILD_PLATFORM: "",
    },
    encoding: "utf8",
  }));
  const directConfig = readConfig("production-direct");
  assert.equal(directConfig.android.package, "com.fitician.app");
  assert.equal(directConfig.extra.environment, "production");
  assert.equal(directConfig.extra.apiBaseUrl, "https://fitician.fit");
  assert.equal(directConfig.extra.externalBillingEnabled, true);
  assert.equal(directConfig.extra.billingDistribution, "direct");
  const storeConfig = readConfig("production");
  assert.equal(storeConfig.extra.externalBillingEnabled, false);
  assert.equal(storeConfig.extra.billingDistribution, "store");
  assert.equal(readConfig("production-device").extra.externalBillingEnabled, false);
  assert.equal(build["production-direct-arm64"]?.extends, "production-direct");
  const arm64Config = readConfig("production-direct-arm64");
  assert.equal(arm64Config.android.package, directConfig.android.package);
  assert.equal(arm64Config.extra.externalBillingEnabled, true);
  assert.equal(arm64Config.extra.billingDistribution, "direct");
  const buildProperties = ({ plugins }) =>
    plugins.find((plugin) => plugin[0] === "expo-build-properties")[1].android;
  assert.deepEqual(buildProperties(arm64Config).buildArchs, ["arm64-v8a"]);
  assert.equal(buildProperties(arm64Config).useLegacyPackaging, true);
  assert.equal(buildProperties(directConfig).buildArchs, undefined);
  assert.equal(buildProperties(directConfig).useLegacyPackaging, undefined);
});

test("the Android DEV build uses its own identity and local services", () => {
  const config = JSON.parse(execFileSync(process.execPath, [
    "../node_modules/expo/bin/cli", "config", "--json",
  ], {
    cwd: mobileRoot,
    env: {
      ...process.env,
      APP_VARIANT: "development",
      FITICIAN_ANDROID_DEV: "1",
      EXPO_NO_DOTENV: "1",
      EXPO_PUBLIC_API_BASE_URL: "https://fitician.fit",
      EXPO_PUBLIC_FRONTEND_ORIGIN: "https://fitician.fit",
      EXPO_UPDATES_URL: "https://updates.example.test",
      GOOGLE_SERVICES_JSON: "production-google-services.json",
      VITE_MEDIA_PUBLIC_BASE_URL: "https://media.example.test",
    },
    encoding: "utf8",
  }));

  assert.equal(config.name, "Fitician DEV");
  assert.equal(config.android.package, "com.fitician.app.dev");
  assert.equal(config.scheme, "fitician-dev");
  assert.deepEqual(config.android.intentFilters, []);
  assert.equal(config.android.googleServicesFile, undefined);
  assert.deepEqual(config.updates, { enabled: false });
  assert.deepEqual(config.plugins.find((plugin) => plugin[0] === "expo-dev-client"), [
    "expo-dev-client", { addGeneratedScheme: false, android: { defaultLaunchURL: "http://100.97.78.5:8081" } },
  ]);
  assert.equal(config.extra.apiBaseUrl, "http://100.97.78.5:8002");
  assert.equal(config.extra.frontendOrigin, "http://100.97.78.5:5174");
  assert.notEqual(typeof config.extra.publicMediaBaseUrl, "string");
  assert.equal(config.extra.eas, undefined);
});

test("Metro watches the shared onboarding modules used by Android DEV", () => {
  const watchFolders = JSON.parse(execFileSync(process.execPath, [
    "-p", "JSON.stringify(require('./metro.config.cjs').watchFolders)",
  ], {
    cwd: mobileRoot,
    env: { ...process.env, FITICIAN_ANDROID_DEV: "1" },
    encoding: "utf8",
  }));

  assert.ok(watchFolders.includes(fileURLToPath(new URL("../../onboarding", import.meta.url))));
});

test("the Android DEV client can target a separate backend on the same Tailnet host", () => {
  const config = JSON.parse(execFileSync(process.execPath, [
    "../node_modules/expo/bin/cli", "config", "--json",
  ], {
    cwd: mobileRoot,
    env: {
      ...process.env,
      APP_VARIANT: "development",
      FITICIAN_ANDROID_DEV: "1",
      FITICIAN_ANDROID_DEV_API_PORT: "8003",
      EXPO_NO_DOTENV: "1",
    },
    encoding: "utf8",
  }));

  assert.equal(config.extra.apiBaseUrl, "http://100.97.78.5:8003");
  assert.equal(config.extra.frontendOrigin, "http://100.97.78.5:5174");
});
