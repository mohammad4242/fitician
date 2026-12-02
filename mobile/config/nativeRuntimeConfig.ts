import { applicationId } from "expo-application";
import Constants from "expo-constants";

import { logDevelopmentDiagnostic } from "../platform/logging";
import androidDev from "./androidDev.json";
import { androidDevRuntime } from "./androidDev";
import { mobileRuntimeConfigFromExtra, type MobileRuntimeConfig } from "./runtimeConfig";

export const isAndroidDevApp = applicationId === androidDev.packageName;

export function getMobileRuntimeConfig(): MobileRuntimeConfig {
  return mobileRuntimeConfigFromExtra(isAndroidDevApp ? androidDevRuntime : Constants.expoConfig?.extra);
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
