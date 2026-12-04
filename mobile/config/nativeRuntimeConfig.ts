import { applicationId } from "expo-application";
import Constants from "expo-constants";

import { logDevelopmentDiagnostic } from "../platform/logging";
import androidDev from "./androidDev.json";
import { androidDevApiBaseUrl, androidDevRuntime } from "./androidDev";
import { mobileRuntimeConfigFromExtra, type MobileRuntimeConfig } from "./runtimeConfig";

export const isAndroidDevApp = applicationId === androidDev.packageName;

export function getMobileRuntimeConfig(): MobileRuntimeConfig {
  const extra = Constants.expoConfig?.extra;
  return mobileRuntimeConfigFromExtra(isAndroidDevApp ? {
    ...androidDevRuntime,
    apiBaseUrl: androidDevApiBaseUrl(extra?.androidDevApiPort),
    externalBillingEnabled: extra?.externalBillingEnabled,
    billingDistribution: extra?.billingDistribution,
  } : extra);
}

let runtimeConfigurationLogged = false;

export function logMobileRuntimeConfiguration(
  config: MobileRuntimeConfig = getMobileRuntimeConfig(),
): void {
  if (config.environment !== "development" || runtimeConfigurationLogged) return;
  runtimeConfigurationLogged = true;

  logDevelopmentDiagnostic("runtime_configuration", "info", {
    api_base_url: config.apiBaseUrl,
    environment: config.environment,
    ...(config.publicMediaBaseUrl
      ? { public_media_base_url: config.publicMediaBaseUrl }
      : {}),
  });
}
