import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const mobileRoot = fileURLToPath(new URL("../", import.meta.url));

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
