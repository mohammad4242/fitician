import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { BlockList, createConnection, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import androidDev from "../mobile/config/androidDev.json" with { type: "json" };

const root = fileURLToPath(new URL("../", import.meta.url));
const mobile = join(root, "mobile");
const expo = join(root, "node_modules/expo/bin/cli");
const output = join(mobile, ".local-tools/android-dev");
const stage = join(output, "project");
const tailnetPort = Number(process.env.FITICIAN_ANDROID_DEV_METRO_PORT ?? androidDev.metroPort);
if (!Number.isInteger(tailnetPort) || tailnetPort < 1024 || tailnetPort > 55535) {
  throw new Error("FITICIAN_ANDROID_DEV_METRO_PORT must be between 1024 and 55535");
}
const metroPort = tailnetPort + 10_000;
const metroUrl = `http://${androidDev.host}:${tailnetPort}`;
const env = {
  ...process.env,
  APP_VARIANT: "development",
  FITICIAN_ANDROID_DEV: "1",
  EXPO_NO_DOTENV: "1",
  EXPO_NO_CLIENT_ENV_VARS: "1",
  EXPO_NO_TELEMETRY: "1",
  EXPO_NO_TYPESCRIPT_SETUP: "1",
};

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status ?? result.signal}`);
}

function build() {
  mkdirSync(stage, { recursive: true });
  for (const file of ["app.config.ts", "package.json"]) {
    copyFileSync(join(mobile, file), join(stage, file));
  }
  for (const directory of ["assets", "config", "modules", "plugins"]) {
    const target = join(stage, directory);
    if (!existsSync(target)) symlinkSync(join(mobile, directory), target, "dir");
  }

  run(process.execPath, [expo, "prebuild", "--platform", "android", "--no-install", "--clean"], stage);
  const android = join(stage, "android");
  run("./gradlew", [
    ":app:assembleDebug", "-PreactNativeArchitectures=arm64-v8a,x86_64",
    "-Pkotlin.compiler.execution.strategy=in-process", "--no-daemon", "--max-workers=2", "--console=plain", "--stacktrace",
  ], android);
  const apk = join(output, "fitician-dev.apk");
  copyFileSync(join(android, "app/build/outputs/apk/debug/app-debug.apk"), apk);
  console.log(apk);
}

async function start() {
  const [tailscaleIp] = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8" }).trim().split(/\s+/u);
  if (tailscaleIp !== androidDev.host || !networkInterfaces().tailscale0?.some(({ address }) => address === tailscaleIp)) {
    throw new Error(`Tailscale must be connected as ${androidDev.host} on tailscale0`);
  }

  run("npm", ["run", "build:core"], root);

  // Keep the Expo listener on loopback. TCP forwarding preserves Metro's WebSocket connections.
  const tailnet = new BlockList();
  tailnet.addSubnet("100.64.0.0", 10);
  const proxy = createServer((client) => {
    if (!client.remoteAddress || !tailnet.check(client.remoteAddress)) {
      client.destroy();
      return;
    }
    const metro = createConnection({ host: "127.0.0.1", port: metroPort });
    client.on("error", () => metro.destroy());
    metro.on("error", () => client.destroy());
    client.on("close", () => metro.destroy());
    metro.on("close", () => client.destroy());
    client.pipe(metro).pipe(client);
  });
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(tailnetPort, tailscaleIp, resolve);
  });

  const children = [
    spawn(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "--watch", "--preserveWatchOutput"], {
      cwd: join(root, "packages/fitician-core"), env, stdio: ["ignore", "inherit", "inherit"],
    }),
    spawn(process.execPath, [expo, "start", "--dev-client", "--localhost", "--port", String(metroPort), "--scheme", androidDev.scheme], {
      cwd: mobile,
      env: {
        ...env,
        FITICIAN_EXTERNAL_BILLING_ENABLED: "true",
        FITICIAN_DISTRIBUTION_CHANNEL: "direct",
        EXPO_OFFLINE: "1",
        EXPO_UNSTABLE_HEADLESS: "1",
        EXPO_PACKAGER_PROXY_URL: metroUrl,
      },
      stdio: ["ignore", "inherit", "inherit"],
    }),
  ];

  function stop(code) {
    proxy.close();
    for (const child of children) child.kill();
    process.exitCode = code;
  }

  process.once("SIGINT", () => stop(0));
  process.once("SIGTERM", () => stop(0));
  for (const child of children) {
    child.once("exit", (code, signal) => {
      if (process.exitCode === undefined) stop(code ?? (signal ? 1 : 0));
    });
    child.once("error", (error) => {
      console.error(error.message);
      stop(1);
    });
  }
  proxy.on("error", (error) => {
    console.error(error.message);
    stop(1);
  });
  console.log(`${androidDev.scheme}://expo-development-client/?url=${encodeURIComponent(metroUrl)}`);
}

try {
  switch (process.argv[2] ?? "start") {
    case "start": await start(); break;
    case "build": build(); break;
    default: throw new Error("Usage: node scripts/android-dev.mjs [start|build]");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
