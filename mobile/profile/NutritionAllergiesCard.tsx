import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  buildAllergyIntoleranceUpdateInput,
  type NutritionCatalogueConstraint,
  type NutritionProfile,
  type NutritionProfileInput,
} from "@fitician/core/nutrition";

import { CatalogueTargetPicker, type CatalogueTargetSearchOptions } from "../nutrition/CatalogueTargetPicker";
import { AppIcon, Button, Card, Notice } from "../ui/components";
import { mobileRequestErrorMessage } from "../ui/requestState";
import { RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";

type Props = {
  readonly nutrition: NutritionProfile;
  readonly searchOptions: CatalogueTargetSearchOptions;
  readonly onSaveProfile: (input: NutritionProfileInput) => Promise<NutritionProfile>;
  readonly onSaved: (updated: NutritionProfile) => void;
};

function targetKey(item: Pick<NutritionCatalogueConstraint, "target_type" | "target_id">): string {
  return `${item.target_type}:${item.target_id}`;
}

function legacyOnlyNames(
  catalogueItems: readonly NutritionCatalogueConstraint[],
  legacyItems: readonly { readonly name: string; readonly details: string | null }[],
): Array<{ readonly name: string; readonly details: string | null }> {
  const known = new Set(
    catalogueItems.flatMap((item) => [
      item.name_fa.trim().toLocaleLowerCase(),
      item.name_en.trim().toLocaleLowerCase(),
    ]),
  );
  return legacyItems.filter((item) => !known.has(item.name.trim().toLocaleLowerCase()));
}

export function NutritionAllergiesCard({
  nutrition,
  searchOptions,
  onSaveProfile,
  onSaved,
}: Props) {
  const [allergies, setAllergies] = useState<NutritionCatalogueConstraint[]>(
    () => nutrition.allergy_catalogue_items ?? [],
  );
  const [intolerances, setIntolerances] = useState<NutritionCatalogueConstraint[]>(
    () => nutrition.intolerance_catalogue_items ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAllergies(nutrition.allergy_catalogue_items ?? []);
    setIntolerances(nutrition.intolerance_catalogue_items ?? []);
  }, [nutrition]);

  const allergyDetails = allergies.filter((item) => item.details);
  const intoleranceDetails = intolerances.filter((item) => item.details);
  const legacyAllergies = legacyOnlyNames(allergies, nutrition.allergies);
  const legacyIntolerances = legacyOnlyNames(intolerances, nutrition.intolerances);

  async function save() {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      const payload = buildAllergyIntoleranceUpdateInput(nutrition, allergies, intolerances);
      const updated = await onSaveProfile(payload);
      setAllergies(updated.allergy_catalogue_items ?? []);
      setIntolerances(updated.intolerance_catalogue_items ?? []);
      setSaved(true);
      onSaved(updated);
    } catch (cause) {
      setError(
        mobileRequestErrorMessage(
          cause,
          "ذخیره حساسیت و عدم‌تحمل غذایی انجام نشد. دوباره تلاش کن.",
          { audience: "member", context: "nutrition" },
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card accessibilityLabel="حساسیت و عدم‌تحمل غذایی" style={styles.card} variant="default">
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>حساسیت و عدم‌تحمل غذایی</Text>
        <View style={styles.icon}>
          <AppIcon color={fiticianTokens.colors.aqua} name="nutrition" size={18} />
        </View>
      </View>

      <Text style={styles.intro}>
        اینجا می‌تونی حساسیت‌هات و غذاهایی که بدنت باهاشون سازگار نیست رو ببینی و اصلاح کنی.
      </Text>

      <CatalogueTargetPicker
        disabled={busy}
        includeDetails
        label="حساسیت‌های غذایی"
        onChange={(next) => {
          setAllergies(next);
          setSaved(false);
          setError(null);
        }}
        searchOptions={searchOptions}
        value={allergies}
      />
      {allergyDetails.length > 0 ? (
        <View style={styles.metaBox}>
          {allergyDetails.map((item) => (
            <Text key={targetKey(item)} style={styles.metaText}>
              {item.name_fa}: {item.details}
            </Text>
          ))}
        </View>
      ) : null}
      {legacyAllergies.length > 0 ? (
        <Text style={styles.metaText}>
          موارد ثبت‌شدهٔ قبلی:{" "}
          {legacyAllergies.map((item) => (item.details ? `${item.name} (${item.details})` : item.name)).join("، ")}
        </Text>
      ) : null}

      <CatalogueTargetPicker
        disabled={busy}
        includeDetails
        label="عدم‌تحمل غذایی / غذاهایی که با بدنت سازگار نیست"
        onChange={(next) => {
          setIntolerances(next);
          setSaved(false);
          setError(null);
        }}
        searchOptions={searchOptions}
        value={intolerances}
      />
      {intoleranceDetails.length > 0 ? (
        <View style={styles.metaBox}>
          {intoleranceDetails.map((item) => (
            <Text key={targetKey(item)} style={styles.metaText}>
              {item.name_fa}: {item.details}
            </Text>
          ))}
        </View>
      ) : null}
      {legacyIntolerances.length > 0 ? (
        <Text style={styles.metaText}>
          موارد ثبت‌شدهٔ قبلی:{" "}
          {legacyIntolerances.map((item) => (item.details ? `${item.name} (${item.details})` : item.name)).join("، ")}
        </Text>
      ) : null}

      {error !== null ? <Notice message={error} variant="danger" /> : null}
      {saved ? <Notice message="حساسیت‌ها و موارد عدم‌تحمل غذایی ذخیره شد." variant="success" /> : null}

      <Button
        disabled={busy}
        label="ذخیره حساسیت و عدم‌تحمل"
        loading={busy}
        onPress={() => void save()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: fiticianTokens.spacing[3],
    padding: 14,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
  },
  icon: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  intro: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 22,
  },
  metaBox: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[2],
  },
  metaText: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 19,
  },
  title: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.lg,
    lineHeight: 24,
  },
});
