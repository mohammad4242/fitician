import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = new URL("../../", import.meta.url);

async function readJson(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, projectRoot), "utf8"));
}

test("declares the Fitician workspace and native foundation", async () => {
  const rootPackage = await readJson("package.json");
  const mobilePackage = await readJson("mobile/package.json");
  const corePackage = await readJson("packages/fitician-core/package.json");
  const appConfig = await readFile(new URL("mobile/app.config.ts", projectRoot), "utf8");
  const releaseSymbolsPlugin = await readFile(
    new URL("mobile/plugins/withAndroidReleaseSymbols.ts", projectRoot),
    "utf8",
  );
  const iosHardeningPlugin = await readFile(
    new URL("mobile/plugins/withIosHardening.ts", projectRoot),
    "utf8",
  );
  const bodyVisionPodspec = await readFile(
    new URL("mobile/modules/fitician-body-vision/FiticianBodyVision.podspec", projectRoot),
    "utf8",
  );
  const bodyVisionNitroSpec = await readFile(
    new URL("mobile/modules/fitician-body-vision/nitro.json", projectRoot),
    "utf8",
  );
  const bodyVisionReactNativeConfig = await readFile(
    new URL("mobile/modules/fitician-body-vision/react-native.config.js", projectRoot),
    "utf8",
  );
  const bodyVisionIosSource = await readFile(
    new URL("mobile/modules/fitician-body-vision/ios/FiticianBodyVision.swift", projectRoot),
    "utf8",
  );
  const mobileTsconfig = await readJson("mobile/tsconfig.json");
  const jestConfig = await readFile(new URL("../jest.config.cjs", import.meta.url), "utf8");

  assert.deepEqual(rootPackage.workspaces, ["frontend", "mobile", "packages/fitician-core"]);
  assert.equal(mobilePackage.name, "@fitician/mobile");
  assert.equal(corePackage.name, "@fitician/core");
  assert.match(mobilePackage.dependencies.expo, /^~?57\./);
  assert.match(mobilePackage.dependencies["expo-router"], /^~?57\./);
  assert.match(appConfig, /name:\s*["']Fitician["']/);
  assert.match(appConfig, /scheme:\s*["']fitician["']/);
  assert.match(appConfig, /package:\s*["']com\.fitician\.app["']/);
  assert.match(appConfig, /minSdkVersion:\s*24/);
  assert.match(appConfig, /compileSdkVersion:\s*36/);
  assert.match(appConfig, /targetSdkVersion:\s*36/);
  assert.match(appConfig, /autoVerify:\s*true/);
  assert.match(appConfig, /pathPrefix:\s*["']\/link["']/);
  assert.match(appConfig, /scheme:\s*["']https["']/);
  assert.match(appConfig, /associatedDomains/);
  assert.match(appConfig, /EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID/);
  assert.match(appConfig, /eas:\s*\{\s*projectId:\s*easProjectId\s*\}/u);
  assert.match(appConfig, /cameraPermission:\s*iosHardening\.IOS_CAMERA_USAGE_DESCRIPTION/u);
  assert.match(
    appConfig,
    /mode:\s*appVariant\s*===\s*"development"\s*\?\s*"development"\s*:\s*"production"/u,
  );
  assert.match(appConfig, /withAndroidReleaseSymbols/);
  assert.match(appConfig, /withIosHardening/);
  assert.match(appConfig, /bundleIdentifier:\s*["']com\.fitician\.app["']/);
  assert.match(appConfig, /ITSAppUsesNonExemptEncryption:\s*false/u);
  assert.match(appConfig, /usesAppleSignIn:\s*true/);
  assert.match(iosHardeningPlugin, /NSCameraUsageDescription/u);
  assert.match(iosHardeningPlugin, /NSExceptionDomains/u);
  assert.match(iosHardeningPlugin, /NSAllowsArbitraryLoads/u);
  assert.match(iosHardeningPlugin, /NSExceptionAllowsInsecureHTTPLoads/u);
  assert.match(bodyVisionPodspec, /add_nitrogen_files\(s\)/u);
  assert.match(bodyVisionPodspec, /MediaPipeTasksVision/u);
  assert.match(bodyVisionPodspec, /pose_landmarker_lite\.task/u);
  assert.match(bodyVisionPodspec, /selfie_segmenter\.tflite/u);
  assert.match(bodyVisionNitroSpec, /"iosModuleName":\s*"FiticianBodyVision"/u);
  assert.match(bodyVisionNitroSpec, /"language":\s*"swift"/u);
  assert.match(bodyVisionNitroSpec, /"implementationClassName":\s*"FiticianBodyVision"/u);
  assert.match(bodyVisionReactNativeConfig, /ios:\s*\{\s*\}/u);
  assert.match(bodyVisionIosSource, /PoseLandmarker/u);
  assert.match(bodyVisionIosSource, /ImageSegmenter/u);
  assert.match(bodyVisionIosSource, /import UIKit/u);
  assert.match(bodyVisionIosSource, /applying: cgImageOrientation\(from: frame\.orientation, mirrored: true\)/u);
  assert.match(bodyVisionIosSource, /MPImage\(pixelBuffer: normalizedPixelBuffer, orientation: \.up\)/u);
  assert.doesNotMatch(bodyVisionIosSource, /uiImageOrientation\(from: frame\.orientation, mirrored: frame\.isMirrored\)/u);
  assert.match(bodyVisionIosSource, /modelStatus/u);
  assert.match(bodyVisionIosSource, /(?<!public )final class FiticianBodyVision: HybridFiticianBodyVisionSpec/u);
  assert.doesNotMatch(bodyVisionIosSource, /public final class FiticianBodyVision/u);
  assert.match(releaseSymbolsPlugin, /android\.enableMinifyInReleaseBuilds/);
  assert.equal(mobilePackage.scripts["export:android:source-maps"], "node scripts/releaseArtifacts.mjs");
  assert.equal(mobileTsconfig.compilerOptions.strict, true);
  assert.match(jestConfig, /testPathIgnorePatterns/u);
  assert.match(jestConfig, /\\.expo/u);
  assert.doesNotMatch(appConfig, /Fitsho|Fitition/);
});

test("keeps bundled image basenames unique for Android resources", async () => {
  const imageDirectory = new URL("mobile/assets/body-analysis/web/", projectRoot);
  const imageFiles = (await readdir(imageDirectory)).filter((file) => /\.(?:jpg|png|webp)$/u.test(file));
  const basenames = imageFiles.map((file) => basename(file).replace(/\.[^.]+$/u, ""));

  assert.equal(new Set(basenames).size, basenames.length);
});

async function collectFiles(directoryPath, prefix = "") {
  const entries = await readdir(directoryPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(join(directoryPath, entry.name), relative)));
    } else {
      files.push(relative);
    }
  }
  return files.sort();
}

test("excludes test artifacts from @fitician/core dist while preserving package exports", async () => {
  const coreRoot = fileURLToPath(new URL("packages/fitician-core", projectRoot));
  const corePackage = await readJson("packages/fitician-core/package.json");
  const distFiles = await collectFiles(join(coreRoot, "dist"));
  assert.ok(distFiles.length > 0, "expected built artifacts in packages/fitician-core/dist");

  const leakedTestArtifacts = distFiles.filter((file) =>
    /\.(?:test|spec)\.(?:js|d\.ts|js\.map|d\.ts\.map)$/u.test(file),
  );
  assert.deepEqual(leakedTestArtifacts, []);

  for (const [subpath, target] of Object.entries(corePackage.exports)) {
    await access(join(coreRoot, target.import));
    await access(join(coreRoot, target.types));
    assert.ok(subpath.length > 0);
  }
});
