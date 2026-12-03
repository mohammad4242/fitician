import {
  resolveApiBaseUrl,
  resolveFrontendOrigin,
  type MobileRuntimeEnvironment,
} from "./productionApiConfig";

export const DEFAULT_APP_LINK_HOST = "fitician.fit";
export type { MobileRuntimeEnvironment } from "./productionApiConfig";

export interface MobileRuntimeConfig {
  readonly externalBillingEnabled?: boolean;
  readonly billingDistribution?: "direct" | "store";
  readonly appLinkHost: string;
  readonly apiBaseUrl: string;
  readonly environment: MobileRuntimeEnvironment;
  readonly frontendOrigin: string;
  readonly publicMediaBaseUrl: string | null;
  readonly googleAndroidClientId: string | null;
  readonly googleIosClientId: string | null;
  readonly googleWebClientId: string | null;
}

export interface MobileRuntimeExtra {
  readonly externalBillingEnabled?: unknown;
  readonly billingDistribution?: unknown;
  readonly appLinkHost?: unknown;
  readonly apiBaseUrl?: unknown;
  readonly environment?: unknown;
  readonly frontendOrigin?: unknown;
  readonly publicMediaBaseUrl?: unknown;
  readonly googleAndroidClientId?: unknown;
  readonly googleIosClientId?: unknown;
  readonly googleWebClientId?: unknown;
}

function trimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const result = value.trim();
  return result === "" ? null : result;
}

function runtimeEnvironment(value: unknown): MobileRuntimeEnvironment {
  if (value === undefined || value === null || value === "") return "development";
  return value === "development" || value === "preview" || value === "production"
    ? value
    : "production";
}

export function googleClientIdForPlatform(
  platform: string,
  config: Pick<MobileRuntimeConfig, "googleAndroidClientId" | "googleIosClientId">,
): string | null {
  if (platform === "android") return config.googleAndroidClientId;
  if (platform === "ios") return config.googleIosClientId;
  return null;
}

export function mobileRuntimeConfigFromExtra(
  extra: MobileRuntimeExtra | null | undefined,
): MobileRuntimeConfig {
  const appLinkHost = trimmedString(extra?.appLinkHost);
  const apiBaseUrl = trimmedString(extra?.apiBaseUrl);
  const environment = runtimeEnvironment(extra?.environment);
  const frontendOrigin = trimmedString(extra?.frontendOrigin);
  const publicMediaBaseUrl = trimmedString(extra?.publicMediaBaseUrl)?.replace(/\/+$/u, "") || null;
  const googleAndroidClientId = trimmedString(extra?.googleAndroidClientId);
  const googleIosClientId = trimmedString(extra?.googleIosClientId);
  const googleWebClientId = trimmedString(extra?.googleWebClientId);
  return {
    externalBillingEnabled: extra?.externalBillingEnabled === true && extra.billingDistribution === "direct",
    billingDistribution: extra?.billingDistribution === "direct" ? "direct" : "store",
    appLinkHost: appLinkHost ?? DEFAULT_APP_LINK_HOST,
    apiBaseUrl: resolveApiBaseUrl(apiBaseUrl ?? undefined, environment),
    environment,
    frontendOrigin: resolveFrontendOrigin(frontendOrigin ?? undefined, environment),
    publicMediaBaseUrl,
    googleAndroidClientId,
    googleIosClientId,
    googleWebClientId,
  };
}
