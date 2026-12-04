import androidDev from "./androidDev.json";

export function androidDevApiBaseUrl(port: unknown = "8002"): string {
  const value = typeof port === "string" && /^\d+$/.test(port) ? Number(port) : 8002;
  const localPort = value >= 1024 && value <= 65535 ? value : 8002;
  return `http://${androidDev.host}:${localPort}`;
}

export const androidDevRuntime = {
  appLinkHost: androidDev.host,
  apiBaseUrl: `http://${androidDev.host}:8002`,
  frontendOrigin: `http://${androidDev.host}:5174`,
  environment: "development",
} as const;
