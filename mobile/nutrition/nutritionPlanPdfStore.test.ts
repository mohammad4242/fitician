import { afterEach, expect, it, vi } from "vitest";

import type { BinaryDownload } from "@fitician/core";

const fileSystem = vi.hoisted(() => {
  const directories: FakeDirectory[] = [];
  const files: FakeFile[] = [];
  const persistedFiles = new Set<string>();

  class FakeDirectory {
    readonly uri: string;
    exists = true;
    readonly create = vi.fn();
    readonly delete = vi.fn(() => {
      this.exists = false;
    });

    constructor(...parts: unknown[]) {
      this.uri = parts
        .map((part) => (typeof part === "string" ? part : (part as { uri: string }).uri))
        .join("/");
      directories.push(this);
    }
  }

  class FakeFile {
    readonly uri: string;
    readonly name: string;
    exists = false;
    readonly create = vi.fn(() => {
      this.exists = true;
      persistedFiles.add(this.uri);
    });
    readonly write = vi.fn();
    readonly move = vi.fn(async (destination: FakeFile) => {
      destination.exists = true;
      persistedFiles.add(destination.uri);
      persistedFiles.delete(this.uri);
    });
    readonly delete = vi.fn(() => {
      this.exists = false;
      persistedFiles.delete(this.uri);
    });
    readonly info = vi.fn(() => ({ exists: this.exists, size: this.exists ? 4 : 0 }));

    constructor(directory: FakeDirectory, name: string) {
      this.name = name;
      this.uri = `${directory.uri}/${name}`;
      this.exists = persistedFiles.has(this.uri);
      files.push(this);
    }
  }

  return {
    directories,
    files,
    persistedFiles,
    Directory: FakeDirectory,
    File: FakeFile,
    Paths: { document: { uri: "file:///document" } },
  };
});
const android = vi.hoisted(() => ({
  getContentUriAsync: vi.fn(async () => "content://fitician/authorized-plan"),
  startActivityAsync: vi.fn(async () => ({ resultCode: 0 })),
}));

vi.mock("react-native", () => ({ Linking: { openURL: vi.fn() }, Platform: { OS: "android" } }));
vi.mock("expo-file-system/legacy", () => ({ getContentUriAsync: android.getContentUriAsync }));
vi.mock("expo-intent-launcher", () => ({ startActivityAsync: android.startActivityAsync }));

vi.mock("expo-crypto", () => ({
  randomUUID: vi.fn(() => "temporary-nutrition-pdf-id"),
}));

vi.mock("expo-file-system", () => ({
  Directory: fileSystem.Directory,
  File: fileSystem.File,
  Paths: fileSystem.Paths,
}));

import { ExpoNutritionPlanPdfStore } from "./nutritionPlanPdfStore";

afterEach(() => {
  fileSystem.directories.length = 0;
  fileSystem.files.length = 0;
  fileSystem.persistedFiles.clear();
  vi.clearAllMocks();
});

const pdf: BinaryDownload = {
  bytes: Uint8Array.from([37, 80, 68, 70]),
  contentType: "application/pdf",
  filename: "server-name.pdf",
};

it("stores nutrition PDFs atomically and restores them after a new store instance", async () => {
  const first = new ExpoNutritionPlanPdfStore("member-1");

  await expect(first.save("plan-1", pdf)).resolves.toMatchObject({
    byteSize: 4,
    fileName: "fitician-nutrition-plan-plan-1.pdf",
    planId: "plan-1",
  });

  const directory = fileSystem.directories[0];
  const temporary = fileSystem.files.find((file) => file.name.includes("temporary-nutrition-pdf-id"));
  const destination = fileSystem.files.find((file) => file.name === "fitician-nutrition-plan-plan-1.pdf");
  expect(directory.create).toHaveBeenCalledWith({ idempotent: true, intermediates: true });
  expect(temporary?.write).toHaveBeenCalledWith(pdf.bytes);
  expect(temporary?.move).toHaveBeenCalledWith(destination, { overwrite: true });

  const second = new ExpoNutritionPlanPdfStore("member-1");
  await expect(second.get("plan-1")).resolves.toMatchObject({
    fileName: "fitician-nutrition-plan-plan-1.pdf",
    planId: "plan-1",
  });
  await expect(new ExpoNutritionPlanPdfStore("member-2").get("plan-1")).resolves.toBeNull();
});

it("rejects invalid nutrition PDF downloads and clears persistent files", async () => {
  const store = new ExpoNutritionPlanPdfStore("member-1");

  await expect(store.save("plan-1", { ...pdf, bytes: new Uint8Array() })).rejects.toThrow("empty");
  await expect(store.save("plan-1", { ...pdf, contentType: "image/jpeg" })).rejects.toThrow("PDF");
  await store.clear();
  expect(fileSystem.directories.at(-1)?.delete).toHaveBeenCalledOnce();
});

it("opens an authorized file using a read-only Android content URI", async () => {
  const store = new ExpoNutritionPlanPdfStore("member-1");
  const file = await store.save("plan-1", pdf);

  await store.open(file, () => true);

  expect(android.getContentUriAsync).toHaveBeenCalledWith(file.uri);
  expect(android.startActivityAsync).toHaveBeenCalledWith("android.intent.action.VIEW", {
    data: "content://fitician/authorized-plan", flags: 1, type: "application/pdf",
  });
});

it("does not give a PDF reader the file if the member session changes during URI conversion", async () => {
  const store = new ExpoNutritionPlanPdfStore("member-1");
  const file = await store.save("plan-1", pdf);

  await store.open(file, () => false);

  expect(android.startActivityAsync).not.toHaveBeenCalled();
});
