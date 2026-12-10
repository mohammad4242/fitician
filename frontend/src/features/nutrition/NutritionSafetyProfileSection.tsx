import { bilingualCopy } from "../../shared/useBilingualCopy";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError } from "@fitician/core";
import {
  NUTRITION_MEDICAL_CONDITION_OPTIONS,
  NUTRITION_SAFETY_FLAG_OPTIONS,
  NUTRITION_SAFETY_OUTCOME_COPY,
  emptySafetyEditorState,
  safetyEditorStateFromProfile,
  safetyInputFromEditorState,
  type SafetyProfileEditorState,
  type SafetyProfileResponse as CoreSafetyProfileResponse,
} from "@fitician/core/nutrition";

import { AppIcon } from "../../shared/AppIcon";
import { AppErrorNotice } from "../../shared/AppErrorNotice";
import * as nutritionApi from "./api";
import type { SafetyDecision, SafetyProfileResponse } from "./types";

export type SafetyProfileLoadState =
  | { readonly status: "loading" }
  | { readonly status: "not_recorded" }
  | { readonly status: "error"; readonly error: unknown }
  | { readonly status: "ready"; readonly profile: SafetyProfileResponse };

type Props = {
  language: "fa" | "en";
  loadState: SafetyProfileLoadState;
  onReload: () => Promise<void>;
  onSaved?: (profile: SafetyProfileResponse) => void;
  focusOnMount?: boolean;
};

function isConflictError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 409 || error.code === "NUTRITION_SAFETY_REVISION_CONFLICT";
  }
  return false;
}

export function NutritionSafetyProfileSection({
  language,
  loadState,
  onReload,
  onSaved,
  focusOnMount = false,
}: Props) {
  const l = bilingualCopy(language === "en");
  const sectionRef = useRef<HTMLFieldSetElement>(null);
  const [creatingFromEmpty, setCreatingFromEmpty] = useState(false);
  const [editor, setEditor] = useState<SafetyProfileEditorState>(() =>
    loadState.status === "ready"
      ? safetyEditorStateFromProfile(loadState.profile as unknown as CoreSafetyProfileResponse)
      : emptySafetyEditorState(),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  useEffect(() => {
    if (focusOnMount && typeof sectionRef.current?.scrollIntoView === "function") {
      sectionRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [focusOnMount]);

  useEffect(() => {
    if (loadState.status === "ready") {
      setEditor(safetyEditorStateFromProfile(loadState.profile as unknown as CoreSafetyProfileResponse));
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
      const decision = await nutritionApi.saveSafetyProfile(
        payload as unknown as Parameters<typeof nutritionApi.saveSafetyProfile>[0],
      );
      let refreshed: SafetyProfileResponse | null = null;
      try {
        refreshed = await nutritionApi.getSafetyProfile();
      } catch {
        refreshed = null;
      }
      if (refreshed !== null) {
        onSaved?.(refreshed);
        setEditor(safetyEditorStateFromProfile(refreshed as unknown as CoreSafetyProfileResponse));
      } else {
        await onReload();
        // Keep current decision visible if refresh fails silently.
        void decision;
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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitSafety();
  }

  const currentDecision: SafetyDecision | null = loadState.status === "ready"
    ? loadState.profile.decision
    : null;
  const outcomeCopy = currentDecision ? NUTRITION_SAFETY_OUTCOME_COPY[currentDecision.outcome] : null;
  const showForm = loadState.status === "ready" || (loadState.status === "not_recorded" && creatingFromEmpty);

  const savedConditionDetails = editor.conditions
    .map((code) => ({
      code,
      label: NUTRITION_MEDICAL_CONDITION_OPTIONS.find(([item]) => item === code)?.[language === "en" ? 2 : 1] ?? code,
      details: editor.conditionDetails[code] ?? null,
    }))
    .filter((item) => item.details);

  const savedMedicationsMeta = loadState.status === "ready"
    ? loadState.profile.medications.filter((item) => item.dosage || item.notes)
    : [];

  return (
    <form
      className="profile-form nutrition-safety-form"
      aria-labelledby="nutrition-safety-heading"
      onSubmit={handleSubmit}
    >
      <fieldset ref={sectionRef} className="profile-fieldset" disabled={busy}>
        <legend id="nutrition-safety-heading">
          <span className="profile-field__icon-badge" aria-hidden="true">
            <AppIcon name="shield" />
          </span>
          <span>{l("اطلاعات ایمنی و پزشکی", "Safety and medical information")}</span>
        </legend>

        <p className="nutrition-section-intro">
          {l(
            "اینجا می‌تونی پاسخ‌های ایمنی و پزشکی ثبت‌شده‌ات رو ببینی و اصلاح کنی. بعد از ذخیره، وضعیت ایمنی دوباره ارزیابی می‌شه.",
            "View and update your recorded safety and medical answers. Saving triggers a fresh safety evaluation.",
          )}
        </p>

        {loadState.status === "loading" && (
          <p className="nutrition-section-state" role="status">
            {l("در حال بارگذاری اطلاعات ایمنی و پزشکی…", "Loading safety and medical information…")}
          </p>
        )}

        {loadState.status === "error" && (
          <div className="nutrition-safety-error-state">
            <AppErrorNotice
              audience="member"
              context="nutrition"
              error={loadState.error}
              locale={language}
              onRetry={() => void onReload()}
            />
            <button
              className="secondary-button"
              type="button"
              onClick={() => void onReload()}
            >
              {l("بارگذاری مجدد اطلاعات ایمنی", "Reload safety information")}
            </button>
          </div>
        )}

        {loadState.status === "not_recorded" && !creatingFromEmpty && (
          <div className="nutrition-safety-empty-state">
            <p className="nutrition-section-state" role="status">
              {l("هنوز ارزیابی ایمنی و پزشکی ثبت نشده است.", "No safety and medical assessment has been recorded yet.")}
            </p>
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setEditor(emptySafetyEditorState());
                setConfirmed(false);
                setSavedNotice(false);
                setSaveError(null);
                setCreatingFromEmpty(true);
              }}
            >
              {l("ثبت اطلاعات ایمنی و پزشکی", "Record safety and medical information")}
            </button>
          </div>
        )}

        {currentDecision !== null && outcomeCopy !== null && (
          <div
            className={`nutrition-safety-status-card nutrition-safety-status-card--${outcomeCopy.tone}`}
            role="status"
            aria-label={l("نتیجه ارزیابی ایمنی فعلی", "Current safety evaluation result")}
          >
            <div className="nutrition-safety-status-card__head">
              <strong>{l(outcomeCopy.badgeFa, outcomeCopy.badgeEn)}</strong>
              <span className="nutrition-safety-status-card__meta">
                {l("نسخه ارزیابی", "Assessment revision")}: {loadState.status === "ready" ? loadState.profile.revision : 1}
              </span>
            </div>
            <p>{currentDecision.message}</p>
            <p className="nutrition-safety-status-card__plan-note">
              {l(outcomeCopy.planStatusFa, outcomeCopy.planStatusEn)}
            </p>
          </div>
        )}

        {showForm && (
          <>
            <div className="profile-checkboxes nutrition-option-grid" role="group" aria-label={l("موارد ایمنی", "Safety considerations")}>
              {NUTRITION_SAFETY_FLAG_OPTIONS.map(([field, fa, en]) => (
                <label className="nutrition-check nutrition-option" key={field}>
                  <input
                    type="checkbox"
                    checked={editor.flags[field]}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setEditor((current) => ({
                        ...current,
                        flags: { ...current.flags, [field]: checked },
                      }));
                      setSavedNotice(false);
                      setSaveError(null);
                    }}
                  />
                  <span>{l(fa, en)}</span>
                </label>
              ))}
            </div>

            <div className="nutrition-safety-subsection">
              <strong className="nutrition-safety-subsection__title">
                {l("بیماری‌ها یا شرایط اعلام‌شده", "Declared medical conditions")}
              </strong>
              <div className="profile-checkboxes nutrition-option-grid">
                {NUTRITION_MEDICAL_CONDITION_OPTIONS.map(([code, fa, en]) => {
                  const checked = editor.conditions.includes(code);
                  return (
                    <label className="nutrition-option" key={code}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setEditor((current) => ({
                            ...current,
                            conditions: current.conditions.includes(code)
                              ? current.conditions.filter((item) => item !== code)
                              : [...current.conditions, code],
                          }));
                          setSavedNotice(false);
                          setSaveError(null);
                        }}
                      />
                      <span>{l(fa, en)}</span>
                    </label>
                  );
                })}
              </div>
              {savedConditionDetails.length > 0 && (
                <ul className="nutrition-safety-meta-list" aria-label={l("جزئیات بیماری‌های ثبت‌شده", "Saved condition details")}>
                  {savedConditionDetails.map((item) => (
                    <li key={item.code}>
                      <strong>{item.label}</strong>: <span>{item.details}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="profile-field nutrition-question__field">
              <label className="profile-field-wrapped-label">
                <span className="profile-field__title">
                  <span>{l("داروهای مصرفی (هر دارو در یک خط یا با ویرگول)", "Current medications (comma or line separated)")}</span>
                </span>
                <textarea
                  className="nutrition-question__textarea"
                  dir="auto"
                  value={editor.medicationsText}
                  onChange={(event) => {
                    setEditor((current) => ({ ...current, medicationsText: event.target.value }));
                    setSavedNotice(false);
                    setSaveError(null);
                  }}
                />
              </label>
              {savedMedicationsMeta.length > 0 && (
                <ul className="nutrition-safety-meta-list" aria-label={l("جزئیات داروهای ثبت‌شده", "Saved medication details")}>
                  {savedMedicationsMeta.map((item) => (
                    <li key={item.name}>
                      <strong>{item.name}</strong>
                      {item.dosage ? ` — ${item.dosage}` : ""}
                      {item.notes ? ` (${item.notes})` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="profile-field nutrition-question__field">
              <label className="profile-field-wrapped-label">
                <span className="profile-field__title">
                  <span>{l("محدودیت غذایی تجویزشده توسط پزشک (اختیاری)", "Physician-prescribed dietary restrictions (optional)")}</span>
                </span>
                <textarea
                  className="nutrition-question__textarea"
                  dir="auto"
                  value={editor.physician_dietary_restrictions}
                  onChange={(event) => {
                    setEditor((current) => ({
                      ...current,
                      physician_dietary_restrictions: event.target.value,
                    }));
                    setSavedNotice(false);
                    setSaveError(null);
                  }}
                />
              </label>
            </div>

            <div className="profile-field nutrition-question__field">
              <label className="profile-field-wrapped-label">
                <span className="profile-field__title">
                  <span>{l("سایر شرایط یا نکات مرتبط (اختیاری)", "Other relevant condition or notes (optional)")}</span>
                </span>
                <textarea
                  className="nutrition-question__textarea"
                  dir="auto"
                  value={editor.other_relevant_condition}
                  onChange={(event) => {
                    setEditor((current) => ({
                      ...current,
                      other_relevant_condition: event.target.value,
                    }));
                    setSavedNotice(false);
                    setSaveError(null);
                  }}
                />
              </label>
            </div>

            <label className="nutrition-check nutrition-safety-confirmation">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>
                {l(
                  "تأیید می‌کنم اطلاعات ایمنی و پزشکی بالا دقیق است و می‌خواهم ذخیره و دوباره ارزیابی شود.",
                  "I confirm the safety and medical information above is accurate and want to save and re-evaluate it.",
                )}
              </span>
            </label>

            <AppErrorNotice
              audience="member"
              context="nutrition"
              error={saveError}
              locale={language}
              onRetry={isConflictError(saveError) ? () => void onReload() : () => void submitSafety()}
            />

            {isConflictError(saveError) && (
              <button
                className="secondary-button"
                type="button"
                onClick={() => void onReload()}
              >
                {l("بارگذاری مجدد اطلاعات فعلی", "Reload latest saved answers")}
              </button>
            )}

            {savedNotice && (
              <p className="profile-save-message profile-save-message--success" role="status">
                {l(
                  "پاسخ‌های ایمنی و پزشکی ذخیره و دوباره ارزیابی شد.",
                  "Safety and medical answers were saved and re-evaluated.",
                )}
              </p>
            )}

            <div className="profile-actions profile-wizard__actions">
              <button
                className="primary-button"
                type="submit"
                disabled={busy || !confirmed}
              >
                {busy
                  ? l("در حال ذخیره و ارزیابی…", "Saving and evaluating…")
                  : l("ذخیره و ارزیابی مجدد اطلاعات ایمنی", "Save and re-evaluate safety")}
              </button>
            </div>
          </>
        )}
      </fieldset>
    </form>
  );
}
