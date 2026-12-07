import { afterEach, expect, it, vi } from "vitest";

const runtimeLogger = vi.hoisted(() => ({
  logDevelopmentDiagnostic: vi.fn(),
}));
const nativeApplication = vi.hoisted(() => ({ applicationId: null as string | null }));

vi.mock("expo-application", () => nativeApplication);
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      extra: {
        apiBaseUrl: "http://10.0.2.2:8001",
        environment: "development",
        frontendOrigin: "http://localhost:5173",
        externalBillingEnabled: true,
        billingDistribution: "direct",
      },
    },
  },
}));
vi.mock("../platform/logging", () => runtimeLogger);

import {
  getMobileRuntimeConfig,
  logMobileRuntimeConfiguration,
} from "./nativeRuntimeConfig";

afterEach(() => {
  nativeApplication.applicationId = null;
  delete process.env.EXPO_PUBLIC_ANDROID_DEV_API_URL;
  runtimeLogger.logDevelopmentDiagnostic.mockClear();
});

it("keeps the DEV APK on local services even with a different Metro manifest", async () => {
  vi.resetModules();
  nativeApplication.applicationId = "com.fitician.app.dev";
  const { getMobileRuntimeConfig: readDevRuntime } = await import("./nativeRuntimeConfig");

  expect(readDevRuntime()).toMatchObject({
    apiBaseUrl: "http://100.97.78.5:8002",
    environment: "development",
    frontendOrigin: "http://100.97.78.5:5174",
    publicMediaBaseUrl: null,
    googleAndroidClientId: null,
    externalBillingEnabled: true,
    billingDistribution: "direct",
  });
});

it("allows Fitician DEV to target USB adb-reverse localhost when explicitly configured", async () => {
  vi.resetModules();
  nativeApplication.applicationId = "com.fitician.app.dev";
  process.env.EXPO_PUBLIC_ANDROID_DEV_API_URL = "http://127.0.0.1:8001";
  const { getMobileRuntimeConfig: readDevRuntime } = await import("./nativeRuntimeConfig");

  expect(readDevRuntime().apiBaseUrl).toBe("http://127.0.0.1:8001");
});

it("logs the resolved development API target once", () => {
  const config = getMobileRuntimeConfig();
  expect(config).toMatchObject({
    apiBaseUrl: "http://10.0.2.2:8001",
    environment: "development",
  });

  logMobileRuntimeConfiguration(config);
  logMobileRuntimeConfiguration(config);
  logMobileRuntimeConfiguration({ ...config, environment: "production" });

  expect(runtimeLogger.logDevelopmentDiagnostic).toHaveBeenCalledTimes(1);
  expect(runtimeLogger.logDevelopmentDiagnostic).toHaveBeenNthCalledWith(
    1,
    "runtime_configuration",
    "info",
    {
      api_base_url: "http://10.0.2.2:8001",
      environment: "development",
    },
  );
});
