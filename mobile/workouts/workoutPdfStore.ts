import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";

import type { BinaryDownload } from "@fitician/core";

import { workoutPlanPdfFilename } from "./workoutModel";

export const WORKOUT_PLAN_PDF_DIRECTORY = "fitician-workout-plans";

export type StoredWorkoutPlanPdf = {
  readonly byteSize: number;
  readonly fileName: string;
  readonly planId: string;
  readonly uri: string;
};

function planDirectory(userId: string): Directory {
  return new Directory(Paths.document, WORKOUT_PLAN_PDF_DIRECTORY, encodeURIComponent(userId));
}

export function clearLegacyWorkoutPlanPdfs(): void {
  const directory = new Directory(Paths.document, WORKOUT_PLAN_PDF_DIRECTORY);
  if (!directory.exists) return;
  for (const entry of directory.list()) {
    if (entry instanceof File) entry.delete();
  }
}

function planFile(userId: string, planId: string): { directory: Directory; file: File; fileName: string } {
  const directory = planDirectory(userId);
  const fileName = workoutPlanPdfFilename(planId);
  return { directory, file: new File(directory, fileName), fileName };
}

function validatePdf(planId: string, download: BinaryDownload): void {
  if (planId.trim().length === 0) {
    throw new TypeError("A workout plan id is required");
  }
  if (download.bytes.byteLength === 0) {
    throw new TypeError("Workout plan PDF cannot be empty");
  }
  const contentType = download.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== undefined && contentType !== null && contentType !== "application/pdf") {
    throw new TypeError("Workout plan download is not a PDF");
  }
  if (
    download.bytes[0] !== 37
    || download.bytes[1] !== 80
    || download.bytes[2] !== 68
    || download.bytes[3] !== 70
  ) {
    throw new TypeError("Workout plan download is not a PDF");
  }
}

export class ExpoWorkoutPlanPdfStore {
  constructor(private readonly userId = "anonymous") {}

  async get(planId: string): Promise<StoredWorkoutPlanPdf | null> {
    const { file, fileName } = planFile(this.userId, planId);
    if (!file.exists) return null;
    const info = file.info();
    if (!info.exists || info.size === undefined || info.size <= 0) return null;
    return { byteSize: info.size, fileName, planId, uri: file.uri };
  }

  async save(planId: string, download: BinaryDownload): Promise<StoredWorkoutPlanPdf> {
    validatePdf(planId, download);
    const { directory, file, fileName } = planFile(this.userId, planId);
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

  async remove(planId: string): Promise<void> {
    const { file } = planFile(this.userId, planId);
    if (file.exists) file.delete();
  }

  async clear(): Promise<void> {
    const directory = planDirectory(this.userId);
    if (directory.exists) directory.delete();
  }
}
