import { bilingualCopy } from "../../shared/useBilingualCopy";
import { type FormEvent, useEffect, useState } from "react";
import {
  buildAllergyIntoleranceUpdateInput,
  type NutritionProfile as CoreNutritionProfile,
} from "@fitician/core/nutrition";

import { AppIcon } from "../../shared/AppIcon";
import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { CatalogueTargetMultiSelect } from "./CatalogueTargetMultiSelect";
import * as nutritionApi from "./api";
import type { NutritionCatalogueConstraint, NutritionProfile } from "./types";

type Props = {
  language: "fa" | "en";
  baselineNutrition: NutritionProfile;
  onSaved: (updated: NutritionProfile) => void;
};

function targetKey(item: Pick<NutritionCatalogueConstraint, "target_type" | "target_id">): string {
  return `${item.target_type}:${item.target_id}`;
}

function legacyOnlyConstraintNames(
  catalogueItems: readonly NutritionCatalogueConstraint[],
  legacyItems: readonly { name: string; details: string | null }[],
): Array<{ name: string; details: string | null }> {
  const knownNames = new Set(
    catalogueItems.flatMap((item) => [
      item.name_fa.trim().toLocaleLowerCase(),
      item.name_en.trim().toLocaleLowerCase(),
    ]),
  );
  return legacyItems.filter((item) => !knownNames.has(item.name.trim().toLocaleLowerCase()));
}

export function NutritionAllergiesSection({
  language,
  baselineNutrition,
  onSaved,
}: Props) {
  const l = bilingualCopy(language === "en");
  const [allergies, setAllergies] = useState<NutritionCatalogueConstraint[]>(
    () => baselineNutrition.allergy_catalogue_items ?? [],
  );
  const [intolerances, setIntolerances] = useState<NutritionCatalogueConstraint[]>(
    () => baselineNutrition.intolerance_catalogue_items ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  useEffect(() => {
    setAllergies(baselineNutrition.allergy_catalogue_items ?? []);
    setIntolerances(baselineNutrition.intolerance_catalogue_items ?? []);
  }, [baselineNutrition]);

  const legacyAllergies = legacyOnlyConstraintNames(allergies, baselineNutrition.allergies);
  const legacyIntolerances = legacyOnlyConstraintNames(intolerances, baselineNutrition.intolerances);

  async function saveSection() {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setSaveError(null);
    try {
      const payload = buildAllergyIntoleranceUpdateInput(
        baselineNutrition as unknown as CoreNutritionProfile,
        allergies,
        intolerances,
      );
      const updated = await nutritionApi.saveNutritionProfile(
        payload as unknown as Parameters<typeof nutritionApi.saveNutritionProfile>[0],
      );
      setAllergies(updated.allergy_catalogue_items ?? []);
      setIntolerances(updated.intolerance_catalogue_items ?? []);
      setSaved(true);
      onSaved(updated);
    } catch (cause) {
      setSaveError(cause);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveSection();
  }

  const allergyDetails = allergies.filter((item) => item.details);
  const intoleranceDetails = intolerances.filter((item) => item.details);

  return (
    <form
      className="profile-form nutrition-allergy-form"
      aria-labelledby="nutrition-allergies-heading"
      onSubmit={handleSubmit}
    >
      <fieldset className="profile-fieldset" disabled={busy}>
        <legend id="nutrition-allergies-heading">
          <span className="profile-field__icon-badge" aria-hidden="true">
            <AppIcon name="nutrition" />
          </span>
          <span>{l("حساسیت و عدم‌تحمل غذایی", "Food allergies and intolerances")}</span>
        </legend>

        <p className="nutrition-section-intro">
          {l(
            "اینجا می‌تونی حساسیت‌هات و غذاهایی که بدنت باهاشون سازگار نیست رو ببینی و اصلاح کنی.",
            "Here you can view and update your food allergies and foods that do not agree with you.",
          )}
        </p>

        <CatalogueTargetMultiSelect
          label={l("حساسیت‌های غذایی (اختیاری)", "Food allergies (optional)")}
          value={allergies}
          onChange={(next) => {
            setAllergies(next);
            setSaved(false);
            setSaveError(null);
          }}
          language={language}
          includeDetails
          disabled={busy}
        />
        {allergyDetails.length > 0 && (
          <ul className="nutrition-safety-meta-list" aria-label={l("جزئیات حساسیت‌ها", "Allergy details")}>
            {allergyDetails.map((item) => (
              <li key={targetKey(item)}>
                <strong>{item.name_fa}</strong>: <span>{item.details}</span>
              </li>
            ))}
          </ul>
        )}
        {legacyAllergies.length > 0 && (
          <p className="nutrition-section-note">
            {l("موارد ثبت‌شدهٔ قبلی:", "Previously recorded items:")}{" "}
            {legacyAllergies.map((item) => item.details ? `${item.name} (${item.details})` : item.name).join("، ")}
          </p>
        )}

        <CatalogueTargetMultiSelect
          label={l("عدم‌تحمل غذایی / غذاهایی که با بدنت سازگار نیست (اختیاری)", "Food intolerances (optional)")}
          value={intolerances}
          onChange={(next) => {
            setIntolerances(next);
            setSaved(false);
            setSaveError(null);
          }}
          language={language}
          includeDetails
          disabled={busy}
        />
        {intoleranceDetails.length > 0 && (
          <ul className="nutrition-safety-meta-list" aria-label={l("جزئیات عدم‌تحمل‌ها", "Intolerance details")}>
            {intoleranceDetails.map((item) => (
              <li key={targetKey(item)}>
                <strong>{item.name_fa}</strong>: <span>{item.details}</span>
              </li>
            ))}
          </ul>
        )}
        {legacyIntolerances.length > 0 && (
          <p className="nutrition-section-note">
            {l("موارد ثبت‌شدهٔ قبلی:", "Previously recorded items:")}{" "}
            {legacyIntolerances.map((item) => item.details ? `${item.name} (${item.details})` : item.name).join("، ")}
          </p>
        )}

        <AppErrorNotice
          audience="member"
          context="nutrition"
          error={saveError}
          locale={language}
          onRetry={() => void saveSection()}
        />
        {saved && (
          <p className="profile-save-message profile-save-message--success" role="status">
            {l("حساسیت‌ها و موارد عدم‌تحمل غذایی ذخیره شد.", "Food allergies and intolerances were saved.")}
          </p>
        )}

        <div className="profile-actions profile-wizard__actions">
          <button className="primary-button" type="submit" disabled={busy}>
            {busy
              ? l("در حال ذخیره حساسیت‌ها…", "Saving allergies…")
              : l("ذخیره حساسیت و عدم‌تحمل", "Save allergies and intolerances")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
