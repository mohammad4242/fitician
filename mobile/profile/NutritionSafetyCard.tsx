import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { ApiError } from "@fitician/core";
import {
  NUTRITION_MEDICAL_CONDITION_OPTIONS,
  NUTRITION_SAFETY_FLAG_OPTIONS,
  NUTRITION_SAFETY_OUTCOME_COPY,
  emptySafetyEditorState,
  safetyEditorStateFromProfile,
  safetyInputFromEditorState,
  type SafetyProfileEditorState,
  type SafetyDecision,
  type SafetyProfileInput,
  type SafetyProfileResponse,
} from "@fitician/core/nutrition";

import { AppIcon, Button, Card, FormField, Notice, TextField } from "../ui/components";
import { mobileRequestErrorMessage } from "../ui/requestState";
import { RTL_TEXT } from "../ui/rtl";
import { fiticianTokens } from "../ui/tokens";

export type MobileSafetyLoadState =
  | { readonly status: "loading" }
  | { readonly status: "not_recorded" }
  | { readonly status: "error"; readonly error: unknown }
  | { readonly status: "ready"; readonly profile: SafetyProfileResponse };

type Props = {
  readonly loadState: MobileSafetyLoadState;
  readonly onReload: () => Promise<void>;
  readonly onGetSafetyProfile: () => Promise<SafetyProfileResponse | null>;
  readonly onSaveSafety: (input: SafetyProfileInput) => Promise<SafetyDecision>;
  readonly onSaved: (profile: SafetyProfileResponse) => void;
};

function isConflictError(error: unknown): boolean {
  return error instanceof ApiError
    && (error.status === 409 || error.code === "NUTRITION_SAFETY_REVISION_CONFLICT");
}

export function NutritionSafetyCard({
  loadState,
  onReload,
  onGetSafetyProfile,
  onSaveSafety,
  onSaved,
}: Props) {
  const [creatingFromEmpty, setCreatingFromEmpty] = useState(false);
  const [editor, setEditor] = useState<SafetyProfileEditorState>(() =>
    loadState.status === "ready"
      ? safetyEditorStateFromProfile(loadState.profile)
      : emptySafetyEditorState(),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  useEffect(() => {
    if (loadState.status === "ready") {
      setEditor(safetyEditorStateFromProfile(loadState.profile));
      setCreatingFromEmpty(false);
      setConfirmed(false);
      setSaveError(null);
    } else if (loadState.status === "not_recorded") {
      setEditor(emptySafetyEditorState());
      setConfirmed(false);
      setSaveError(null);
    }
  }, [loadState]);

  const expectedRevision = loadState.status === "ready"
    ? loadState.profile.revision
    : loadState.status === "not_recorded" && creatingFromEmpty
      ? 0
      : null;

  async function submitSafety() {
    if (busy || expectedRevision === null || !confirmed) return;
    setBusy(true);
    setSavedNotice(false);
    setSaveError(null);
    try {
      const payload = safetyInputFromEditorState(editor, expectedRevision);
      await onSaveSafety(payload);
      let refreshed: SafetyProfileResponse | null = null;
      try {
        refreshed = await onGetSafetyProfile();
      } catch {
        refreshed = null;
      }
      if (refreshed !== null) {
        onSaved(refreshed);
        setEditor(safetyEditorStateFromProfile(refreshed));
      } else {
        await onReload();
      }
      setConfirmed(false);
      setCreatingFromEmpty(false);
      setSavedNotice(true);
    } catch (cause) {
      setSaveError(cause);
    } finally {
      setBusy(false);
    }
  }

  const currentDecision = loadState.status === "ready" ? loadState.profile.decision : null;
  const outcomeCopy = currentDecision ? NUTRITION_SAFETY_OUTCOME_COPY[currentDecision.outcome] : null;
  const showForm = loadState.status === "ready" || (loadState.status === "not_recorded" && creatingFromEmpty);

  const savedConditionDetails = editor.conditions
    .map((code) => ({
      code,
      details: editor.conditionDetails[code] ?? null,
      label: NUTRITION_MEDICAL_CONDITION_OPTIONS.find(([item]) => item === code)?.[1] ?? code,
    }))
    .filter((item) => item.details);

  const savedMedicationsMeta = loadState.status === "ready"
    ? loadState.profile.medications.filter((item) => item.dosage || item.notes)
    : [];

  const saveErrorMessage = saveError === null
    ? null
    : mobileRequestErrorMessage(
        saveError,
        "ذخیره اطلاعات ایمنی و پزشکی انجام نشد. دوباره تلاش کن.",
        { audience: "member", context: "nutrition" },
      );

  const loadErrorMessage = loadState.status === "error"
    ? mobileRequestErrorMessage(
        loadState.error,
        "دریافت اطلاعات ایمنی و پزشکی انجام نشد. دوباره تلاش کن.",
        { audience: "member", context: "nutrition" },
      )
    : null;

  return (
    <Card accessibilityLabel="اطلاعات ایمنی و پزشکی" style={styles.card} variant="default">
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>اطلاعات ایمنی و پزشکی</Text>
        <View style={styles.icon}>
          <AppIcon color={fiticianTokens.colors.aqua} name="shield" size={18} />
        </View>
      </View>

      <Text style={styles.intro}>
        اینجا می‌تونی پاسخ‌های ایمنی و پزشکی ثبت‌شده‌ات رو ببینی و اصلاح کنی. بعد از ذخیره، وضعیت ایمنی دوباره ارزیابی می‌شه.
      </Text>

      {loadState.status === "loading" ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator accessibilityLabel="در حال بارگذاری اطلاعات ایمنی" color={fiticianTokens.colors.aqua} />
          <Text style={styles.intro}>در حال بارگذاری اطلاعات ایمنی و پزشکی…</Text>
        </View>
      ) : null}

      {loadState.status === "error" && loadErrorMessage !== null ? (
        <View style={styles.stateBlock}>
          <Notice message={loadErrorMessage} variant="danger" />
          <Button
            label="بارگذاری مجدد اطلاعات ایمنی"
            onPress={() => void onReload()}
            variant="secondary"
          />
        </View>
      ) : null}

      {loadState.status === "not_recorded" && !creatingFromEmpty ? (
        <View style={styles.stateBlock}>
          <Notice message="هنوز ارزیابی ایمنی و پزشکی ثبت نشده است." variant="warning" />
          <Button
            label="ثبت اطلاعات ایمنی و پزشکی"
            onPress={() => {
              setEditor(emptySafetyEditorState());
              setConfirmed(false);
              setSavedNotice(false);
              setSaveError(null);
              setCreatingFromEmpty(true);
            }}
            variant="secondary"
          />
        </View>
      ) : null}

      {currentDecision !== null && outcomeCopy !== null ? (
        <View
          accessibilityLabel="نتیجه ارزیابی ایمنی فعلی"
          style={[
            styles.statusCard,
            outcomeCopy.tone === "success"
              ? styles.statusSuccess
              : outcomeCopy.tone === "danger"
                ? styles.statusDanger
                : styles.statusWarning,
          ]}
        >
          <View style={styles.statusHead}>
            <Text style={styles.statusBadge}>{outcomeCopy.badgeFa}</Text>
            <Text style={styles.statusMeta}>
              نسخه ارزیابی: {loadState.status === "ready" ? loadState.profile.revision : 1}
            </Text>
          </View>
          <Text style={styles.statusMessage}>{currentDecision.message}</Text>
          <Text style={styles.statusPlanNote}>{outcomeCopy.planStatusFa}</Text>
        </View>
      ) : null}

      {showForm ? (
        <View style={styles.formBody}>
          {NUTRITION_SAFETY_FLAG_OPTIONS.map(([field, label]) => (
            <FormField key={field} label={label}>
              <View style={styles.switchRow}>
                <Text style={styles.switchValue}>
                  {editor.flags[field] ? "بله" : "خیر"}
                </Text>
                <Switch
                  accessibilityLabel={label}
                  disabled={busy}
                  onValueChange={(value) => {
                    setEditor((current) => ({
                      ...current,
                      flags: { ...current.flags, [field]: value },
                    }));
                    setSavedNotice(false);
                    setSaveError(null);
                  }}
                  thumbColor={fiticianTokens.colors.ink}
                  trackColor={{ false: fiticianTokens.colors.lineStrong, true: fiticianTokens.colors.aqua }}
                  value={editor.flags[field]}
                />
              </View>
            </FormField>
          ))}

          <FormField label="بیماری‌ها یا شرایط اعلام‌شده">
            <View style={styles.choiceGrid}>
              {NUTRITION_MEDICAL_CONDITION_OPTIONS.map(([code, label]) => {
                const selected = editor.conditions.includes(code);
                return (
                  <Pressable
                    accessible
                    accessibilityLabel={label}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected, disabled: busy }}
                    disabled={busy}
                    key={code}
                    onPress={() => {
                      setEditor((current) => ({
                        ...current,
                        conditions: current.conditions.includes(code)
                          ? current.conditions.filter((item) => item !== code)
                          : [...current.conditions, code],
                      }));
                      setSavedNotice(false);
                      setSaveError(null);
                    }}
                    style={[styles.choice, selected && styles.choiceSelected]}
                  >
                    <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </FormField>

          {savedConditionDetails.length > 0 ? (
            <View style={styles.metaBox}>
              {savedConditionDetails.map((item) => (
                <Text key={item.code} style={styles.metaText}>
                  {item.label}: {item.details}
                </Text>
              ))}
            </View>
          ) : null}

          <TextField
            editable={!busy}
            hint="اسم داروها را با ویرگول یا خط جدید جدا کن."
            label="داروهای مصرفی"
            multiline
            onChangeText={(value) => {
              setEditor((current) => ({ ...current, medicationsText: value }));
              setSavedNotice(false);
              setSaveError(null);
            }}
            value={editor.medicationsText}
          />
          {savedMedicationsMeta.length > 0 ? (
            <View style={styles.metaBox}>
              {savedMedicationsMeta.map((item) => (
                <Text key={item.name} style={styles.metaText}>
                  {item.name}
                  {item.dosage ? ` — ${item.dosage}` : ""}
                  {item.notes ? ` (${item.notes})` : ""}
                </Text>
              ))}
            </View>
          ) : null}

          <TextField
            editable={!busy}
            label="محدودیت غذایی تجویزشده توسط پزشک (اختیاری)"
            multiline
            onChangeText={(value) => {
              setEditor((current) => ({ ...current, physician_dietary_restrictions: value }));
              setSavedNotice(false);
              setSaveError(null);
            }}
            value={editor.physician_dietary_restrictions}
          />

          <TextField
            editable={!busy}
            label="سایر شرایط یا نکات مرتبط (اختیاری)"
            multiline
            onChangeText={(value) => {
              setEditor((current) => ({ ...current, other_relevant_condition: value }));
              setSavedNotice(false);
              setSaveError(null);
            }}
            value={editor.other_relevant_condition}
          />

          <Pressable
            accessible
            accessibilityLabel="تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است و می‌خواهم ذخیره و دوباره ارزیابی شود."
            accessibilityRole="checkbox"
            accessibilityState={{ checked: confirmed, disabled: busy }}
            disabled={busy}
            onPress={() => setConfirmed((current) => !current)}
            style={[styles.confirmRow, confirmed && styles.confirmRowChecked]}
          >
            <View style={[styles.confirmBox, confirmed && styles.confirmBoxChecked]}>
              {confirmed ? <Text style={styles.confirmCheck}>✓</Text> : null}
            </View>
            <Text style={styles.confirmText}>
              تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است و می‌خواهم ذخیره و دوباره ارزیابی شود.
            </Text>
          </Pressable>

          {saveErrorMessage !== null ? <Notice message={saveErrorMessage} variant="danger" /> : null}
          {isConflictError(saveError) ? (
            <Button
              label="بارگذاری مجدد اطلاعات فعلی"
              onPress={() => void onReload()}
              variant="secondary"
            />
          ) : null}
          {savedNotice ? (
            <Notice message="پاسخ‌های ایمنی و پزشکی ذخیره و دوباره ارزیابی شد." variant="success" />
          ) : null}

          <Button
            disabled={busy || !confirmed}
            label="ذخیره و ارزیابی مجدد اطلاعات ایمنی"
            loading={busy}
            onPress={() => void submitSafety()}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: fiticianTokens.spacing[3],
    padding: 14,
  },
  choice: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    flexBasis: "48%",
    flexGrow: 1,
    flexShrink: 1,
    justifyContent: "center",
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    minWidth: 0,
    paddingHorizontal: fiticianTokens.spacing[2],
    paddingVertical: 10,
  },
  choiceGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: fiticianTokens.spacing[2],
    justifyContent: "flex-start",
  },
  choiceSelected: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.aqua,
  },
  choiceText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 21,
    textAlign: "center",
    writingDirection: "rtl",
  },
  choiceTextSelected: {
    color: fiticianTokens.colors.aqua,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
  confirmBox: {
    alignItems: "center",
    borderColor: fiticianTokens.colors.lineStrong,
    borderRadius: fiticianTokens.radii.small,
    borderWidth: 1.5,
    height: 22,
    justifyContent: "center",
    width: 22,
  },
  confirmBoxChecked: {
    backgroundColor: fiticianTokens.colors.aqua,
    borderColor: fiticianTokens.colors.aqua,
  },
  confirmCheck: {
    color: fiticianTokens.colors.canvas,
    fontSize: 14,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
  },
  confirmRow: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderColor: fiticianTokens.colors.line,
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
    minHeight: fiticianTokens.layout.minimumTouchTarget,
    padding: fiticianTokens.spacing[2],
  },
  confirmRowChecked: {
    backgroundColor: fiticianTokens.colors.surfaceInteractive,
    borderColor: fiticianTokens.colors.aqua,
  },
  confirmText: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.ink,
    flex: 1,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 20,
  },
  formBody: {
    gap: fiticianTokens.spacing[3],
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
  loadingRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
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
  stateBlock: {
    gap: fiticianTokens.spacing[2],
  },
  statusBadge: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
  },
  statusCard: {
    borderRadius: fiticianTokens.radii.medium,
    borderWidth: 1,
    gap: fiticianTokens.spacing[1],
    padding: fiticianTokens.spacing[3],
  },
  statusDanger: {
    backgroundColor: fiticianTokens.colors.dangerSurface,
    borderColor: fiticianTokens.colors.danger,
  },
  statusHead: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  statusMessage: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 21,
  },
  statusMeta: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
  },
  statusPlanNote: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 19,
  },
  statusSuccess: {
    backgroundColor: fiticianTokens.colors.successSurface,
    borderColor: fiticianTokens.colors.success,
  },
  statusWarning: {
    backgroundColor: fiticianTokens.colors.warningSurface,
    borderColor: fiticianTokens.colors.amber,
  },
  switchRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "flex-end",
  },
  switchValue: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
  },
  title: {
    ...RTL_TEXT,
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.lg,
    lineHeight: 24,
  },
});
