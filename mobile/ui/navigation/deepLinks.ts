import { isSupportTicketId } from "@fitician/core";
import androidDev from "../../config/androidDev.json";
import { DEFAULT_APP_LINK_HOST } from "../../config/runtimeConfig";

const nativeLinkHosts = new Set(["app", "auth", "link", "member"]);

type MemberDeepLinkResource = "cycles" | "exercises" | "plans";

export function normalizeMemberDeepLinkPath(path: string): string {
  const parsed = parseDeepLink(path);
  if (parsed === null) return path;
  return normalizeMemberSegments(routeSegments(parsed)) ?? path;
}

export interface NativeDeepLinkOptions {
  readonly appLinkHost?: string;
  readonly scheme?: string;
}

export function normalizeNativeDeepLinkPath(
  path: string,
  options: NativeDeepLinkOptions = {},
): string | null {
  const scheme = options.scheme ?? "fitician";
  if (isExpoDevelopmentClientIntent(path, scheme)) return null;

  const parsed = parseDeepLink(path, scheme);
  if (parsed === null) return "/";
  if (isAuthSessionCallback(parsed, scheme)) return null;
  if (!isAllowedNativeLink(parsed, options.appLinkHost ?? DEFAULT_APP_LINK_HOST, scheme)) {
    return "/";
  }

  const segments = routeSegments(parsed);
  if (segments.length === 1 && segments[0] === "support") return "/member/support";
  if (segments.length === 3 && ((segments[0] === "support" && segments[1] === "tickets") || (segments[0] === "member" && segments[1] === "support-ticket")) && isSupportTicketId(segments[2])) return `/member/support-ticket/${segments[2]}`;
  const memberPath = normalizeMemberSegments(segments);
  if (memberPath !== null) return memberPath;

  const authSegments = segments[0] === "auth" ? segments : ["auth", ...segments];
  if (authSegments.length !== 2) return "/";
  const authRoute = authSegments[1];
  if (authRoute !== "reset-password" && authRoute !== "verify-email") return "/";
  const tokens = parsed.searchParams.getAll("token");
  const token = tokens.length === 1 ? tokens[0]?.trim() : undefined;
  if (token === undefined || token.length === 0 || token.length > 512) return "/";
  return `/auth/${authRoute}?token=${encodeURIComponent(token)}`;
}

function isExpoDevelopmentClientIntent(path: string, scheme: string): boolean {
  try {
    const parsed = new URL(path);
    return parsed.protocol === `${scheme}:`
      && parsed.hostname === "expo-development-client"
      && parsed.pathname === "/"
      && parsed.searchParams.has("url");
  } catch {
    return false;
  }
}

function isAuthSessionCallback(parsed: URL, scheme: string): boolean {
  const packageName = scheme === androidDev.scheme ? androidDev.packageName : "com.fitician.app";
  const isBundleCallback = parsed.protocol === `${packageName}:`
    && parsed.pathname === "/oauthredirect";
  const isFiticianCallback = parsed.protocol === `${scheme}:`
    && (parsed.pathname === "/oauthredirect" || parsed.hostname === "oauthredirect");
  if (!isBundleCallback && !isFiticianCallback) return false;
  return ["code", "id_token", "error", "state"].some((key) => parsed.searchParams.has(key));
}

function parseDeepLink(path: string, scheme = "fitician"): URL | null {
  try {
    return new URL(path, `${scheme}://app`);
  } catch {
    return null;
  }
}

function isAllowedNativeLink(parsed: URL, appLinkHost: string, scheme: string): boolean {
  if (parsed.protocol === "https:") {
    const host = appLinkHost.trim().toLowerCase();
    return parsed.hostname === host
      && (parsed.pathname === "/link" || parsed.pathname.startsWith("/link/"));
  }
  return parsed.protocol === `${scheme}:`
    && (nativeLinkHosts.has(parsed.hostname) || (scheme === androidDev.scheme && parsed.hostname === ""));
}

function routeSegments(parsed: URL): string[] {
  const segments = parsed.pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeSegment(segment));
  const routeSegments = parsed.hostname === "member" || parsed.hostname === "auth"
    ? [parsed.hostname, ...segments]
    : segments;
  return routeSegments[0] === "link" ? routeSegments.slice(1) : routeSegments;
}

function normalizeMemberSegments(segments: readonly string[]): string | null {
  if (segments[0] !== "member") return null;
  const resource = segments[1] as MemberDeepLinkResource | undefined;
  const identifier = segments[2];
  if (
    identifier === undefined
    || segments.length !== 3
    || (resource !== "cycles" && resource !== "exercises" && resource !== "plans")
  ) {
    return null;
  }

  const encodedIdentifier = encodeURIComponent(identifier);
  if (resource === "exercises") {
    return `/member/exercises/${encodedIdentifier}`;
  }
  const queryName = resource === "plans" ? "planId" : "cycleId";
  return `/member/workouts?${queryName}=${encodedIdentifier}`;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
