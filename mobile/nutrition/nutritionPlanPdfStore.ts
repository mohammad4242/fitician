import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { getContentUriAsync } from "expo-file-system/legacy";
import { Linking, Platform } from "react-native";

import type { BinaryDownload } from "@fitician/core";

import { nutritionPlanPdfFilename } from "./nutritionPlanModel";

export const NUTRITION_PLAN_PDF_DIRECTORY = "fitician-nutrition-plans";
const MEMBER_PDF_DIRECTORY = "fitician-member-nutrition-plans";
const ANDROID_GRANT_READ_URI_PERMISSION = 1;

export type StoredNutritionPlanPdf = {
  readonly byteSize: number;
  readonly fileName: string;
  readonly planId: string;
  readonly uri: string;
};

export function clearLegacyNutritionPlanPdfs(): void {
  const directory = new Directory(Paths.document, NUTRITION_PLAN_PDF_DIRECTORY);
  if (directory.exists) directory.delete();
}

function validatePdf(planId: string, download: BinaryDownload): void {
  if (planId.trim().length === 0) {
    throw new TypeError("A nutrition plan id is required");
  }
  if (download.bytes.byteLength === 0) {
    throw new TypeError("Nutrition plan PDF cannot be empty");
  }
  const contentType = download.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== undefined && contentType !== null && contentType !== "application/pdf") {
    throw new TypeError("Nutrition plan download is not a PDF");
  }
  if (
    download.bytes[0] !== 37
    || download.bytes[1] !== 80
    || download.bytes[2] !== 68
    || download.bytes[3] !== 70
  ) {
    throw new TypeError("Nutrition plan download is not a PDF");
  }
}

export class ExpoNutritionPlanPdfStore {
  constructor(private readonly userId: string) {}

  private directory(): Directory {
    return new Directory(Paths.document, MEMBER_PDF_DIRECTORY, encodeURIComponent(this.userId));
  }

  async get(planId: string): Promise<StoredNutritionPlanPdf | null> {
    const fileName = nutritionPlanPdfFilename(planId);
    const file = new File(this.directory(), fileName);
    if (!file.exists) return null;
    const info = file.info();
    if (!info.exists || info.size === undefined || info.size <= 0) return null;
    return { byteSize: info.size, fileName, planId, uri: file.uri };
  }

  async save(planId: string, download: BinaryDownload): Promise<StoredNutritionPlanPdf> {
    validatePdf(planId, download);
    const directory = this.directory();
    const fileName = nutritionPlanPdfFilename(planId);
    const file = new File(directory, fileName);
    directory.create({ idempotent: true, intermediates: true });
    const temporary = new File(directory, `.${fileName}.${randomUUID()}.partial`);
    try {
      temporary.create({ overwrite: true });
      temporary.write(download.bytes);
      await temporary.move(file, { overwrite: true });
    } catch (error) {
      try {
        if (temporary.exists) temporary.delete();
      } catch {
        // Keep the original storage error.
      }
      throw error;
    }
    return { byteSize: download.bytes.byteLength, fileName, planId, uri: file.uri };
  }

  async open(file: StoredNutritionPlanPdf, isCurrentSession: () => boolean): Promise<void> {
    if (Platform.OS === "android") {
      const { startActivityAsync } = await import("expo-intent-launcher");
      const uri = await getContentUriAsync(file.uri);
      if (!isCurrentSession()) return;
      await startActivityAsync("android.intent.action.VIEW", {
        data: uri,
        type: "application/pdf",
        flags: ANDROID_GRANT_READ_URI_PERMISSION,
      });
    } else if (isCurrentSession()) {
      await Linking.openURL(file.uri);
    }
  }

  async remove(planId: string): Promise<void> {
    const file = new File(this.directory(), nutritionPlanPdfFilename(planId));
    if (file.exists) file.delete();
  }

  async clear(): Promise<void> {
    const directory = this.directory();
    if (directory.exists) directory.delete();
  }
}
