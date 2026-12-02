import androidDev from "./androidDev.json";

export const androidDevRuntime = {
  appLinkHost: androidDev.host,
  apiBaseUrl: `http://${androidDev.host}:8002`,
  frontendOrigin: `http://${androidDev.host}:5174`,
  environment: "development",
} as const;
