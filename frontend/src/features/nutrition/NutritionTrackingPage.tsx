import { NutritionProgressReview } from "./NutritionProgressReview";
import { WeightTrend } from "./WeightTrend";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

import {
  ApiError,
  resolvedIanaTimeZone,
  formatTehranDateForLocale,
  resolveAppError,
  resolvePhotoAnalysisFeedback,
  type PhotoAnalysisFeedback,
  type PhotoAnalysisFeedbackAction,
} from "@fitician/core";
import { localIsoDate } from "@fitician/core/local-date";

import { useLocalDate } from "../../shared/useLocalDate";

import { AppIcon } from "../../shared/AppIcon";
import { webErrorMessage } from "../../shared/appError";
import { PersianDatePicker } from "../../shared/PersianDatePicker";
import { PhotoAnalysisFeedbackNotice } from "../../shared/PhotoAnalysisFeedbackNotice";
import {
  normalizeImageForUpload,
} from "../../shared/imageNormalization";
import { useEntitlements } from "../entitlements/EntitlementContext";
import * as api from "./api";
import type { FoodPhotoEstimate, FoodPhotoEstimateItem, FoodPhotoEstimateStatus } from "./api";
import type { DailyTrackingSummary } from "./types";
import type { NutritionAdherence } from "./types";
import "./nutritionEstimate.css";

type EntryMode = "manual" | "photo" | null;

const foodPhotoPollIntervalMs = 2_500;

function shiftLocalDate(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return localIsoDate(date);
}

function isFoodPhotoProcessing(estimate: FoodPhotoEstimate): boolean {
  return estimate.status === "queued" || estimate.status === "analyzing";
}

function isFoodPhotoResult(estimate: FoodPhotoEstimate): boolean {
  return estimate.status === undefined || estimate.status === "estimated" || estimate.status === "confirmed";
}

function upsertFoodPhotoHistory(
  history: FoodPhotoEstimate[],
  estimate: FoodPhotoEstimate,
): FoodPhotoEstimate[] {
  const existingIndex = history.findIndex((item) => item.id === estimate.id);
  if (existingIndex === -1) return [estimate, ...history];
  return history.map((item) => (item.id === estimate.id ? estimate : item));
}

function foodPhotoStatusLabel(
  status: FoodPhotoEstimateStatus | undefined,
  l: (persian: string, english: string) => string,
): string {
  switch (status) {
    case "queued": return l("تحلیل عکس در صف قرار گرفت", "Photo analysis is queued");
    case "analyzing": return l("عکس در حال تحلیل است", "Photo is being analyzed");
    case "failed": return l("تحلیل عکس ناموفق بود", "Photo analysis failed");
    case "expired": return l("مهلت تحلیل عکس تمام شده است", "Photo analysis expired");
    case "confirmed": return l("عکس ثبت شده است", "Photo was confirmed");
    case "deleted": return l("عکس حذف شده است", "Photo was deleted");
    default: return l("نتیجه آماده بررسی است", "Result is ready for review");
  }
}

function formatFoodPhotoDate(value: string | undefined, locale: string): string {
  if (!value) return "";
  try {
    return formatTehranDateForLocale(value, locale);
  } catch {
    return "";
  }
}

export function NutritionTrackingPage() {
  const today = useLocalDate();
  const { i18n } = useTranslation();
  const { loading: entitlementsLoading, hasEntitlement } = useEntitlements();
  const fa = i18n.language === "fa";
  const canAnalyzeFoodPhoto = hasEntitlement("nutrition.food_photo.analyze");
  const l = useCallback((persian: string, english: string) => (fa ? persian : english), [fa]);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const freeMealId = searchParams.get("freeMealId");
  const entryDate = searchParams.get("entryDate") ?? today;
  const returnPath = searchParams.get("return") ?? "/nutrition-estimate";
  const [summary, setSummary] = useState<DailyTrackingSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calories, setCalories] = useState("");
  const [photoConsent, setPhotoConsent] = useState(false);
  const [photoEstimate, setPhotoEstimate] = useState<FoodPhotoEstimate | null>(null);
  const [photoHistory, setPhotoHistory] = useState<FoodPhotoEstimate[]>([]);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [adherence, setAdherence] = useState<NutritionAdherence | null>(null);
  const [rangeStart, setRangeStart] = useState(() => shiftLocalDate(today, -6));
  const [foods, setFoods] = useState<api.CatalogueFood[]>([]);
  const [foodId, setFoodId] = useState("");
  const [grams, setGrams] = useState("100");
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [recentFoods, setRecentFoods] = useState<Awaited<ReturnType<typeof api.listRecentFoods>>>([]);
  const [history, setHistory] = useState<DailyTrackingSummary[]>([]);
  const [entryMode, setEntryMode] = useState<EntryMode>(freeMealId ? "photo" : null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoFeedback, setPhotoFeedback] = useState<PhotoAnalysisFeedback | null>(null);
  const [isOffline, setIsOffline] = useState(() => (
    typeof navigator !== "undefined" && navigator.onLine === false
  ));
  const photoSubmitLockRef = useRef(false);
  const lastFoodPhotoFileRef = useRef<File | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [adherenceOpen, setAdherenceOpen] = useState(false);
  const [itemFoodSelections, setItemFoodSelections] = useState<Record<string, string>>({});
  const [itemGramInputs, setItemGramInputs] = useState<Record<string, string>>({});
  const locale = fa ? "fa" : "en";
  const resolveError = useCallback((cause: unknown, fallback: string) => webErrorMessage(cause, fallback, {
    audience: "member",
    context: "nutrition",
    locale: fa ? "fa" : "en",
  }), [fa]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const load = useCallback(() => api.getDailyTracking(entryDate)
    .then((nextSummary) => { setSummary(nextSummary); setError(null); })
    .catch((cause) => setError(resolveError(cause, l("نتونستیم ثبت‌های امروزت رو بگیریم. دوباره امتحان کن.", "We couldn’t load your food log. Try again."))))
    .finally(() => setLoading(false)), [entryDate, l, resolveError]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void api.getNutritionAdherence(rangeStart, today).then(setAdherence).catch((cause) => setError(resolveError(cause, l("نتونستیم روند تغذیه‌ات رو بگیریم. دوباره امتحان کن.", "We couldn’t load your nutrition trend. Try again.")))); }, [l, rangeStart, resolveError, today]);
  useEffect(() => { void api.listCatalogueFoods().then((items) => { setFoods(items); setFoodId(items[0]?.id ?? ""); }).catch((cause) => setError(resolveError(cause, l("نتونستیم فهرست غذاها رو باز کنیم. دوباره امتحان کن.", "We couldn’t open the food catalogue. Try again.")))); }, [l, resolveError]);
  useEffect(() => { void api.listRecentFoods().then(setRecentFoods).catch((cause) => setError(resolveError(cause, l("نتونستیم غذاهای اخیرت رو بگیریم. دوباره امتحان کن.", "We couldn’t load your recent foods. Try again.")))); }, [l, resolveError]);
  useEffect(() => { void api.getTrackingHistory(rangeStart, today).then(setHistory).catch((cause) => setError(resolveError(cause, l("نتونستیم ثبت‌های قبلی‌ات رو بگیریم. دوباره امتحان کن.", "We couldn’t load your earlier food logs. Try again.")))); }, [l, rangeStart, resolveError, today]);
  useEffect(() => {
    let active = true;
    void api.listFoodPhotoEstimates().then((items) => {
      if (!active) return;
      setPhotoHistory(items);
      setPhotoEstimate((current) => current ?? items[0] ?? null);
    }).catch((cause) => setError(resolveError(cause, l("نتونستیم تحلیل‌های قبلی عکس رو بگیریم. دوباره امتحان کن.", "We couldn’t load your past photo analyses. Try again."))));
    return () => { active = false; };
  }, [l, resolveError]);
  const pendingPhotoEstimateId = photoEstimate?.id;
  const pendingPhotoEstimateStatus = photoEstimate?.status;
  useEffect(() => {
    if (!pendingPhotoEstimateId || (pendingPhotoEstimateStatus !== "queued" && pendingPhotoEstimateStatus !== "analyzing")) return;
    let active = true;
    const poll = async () => {
      try {
        const updated = await api.getFoodPhotoEstimate(pendingPhotoEstimateId);
        if (!active) return;
        setPhotoFeedback(null);
        setPhotoEstimate(updated);
        setPhotoHistory((current) => upsertFoodPhotoHistory(current, updated));
      } catch (pollCause) {
        if (!active) return;
        setPhotoFeedback(resolvePhotoAnalysisFeedback({
          flow: "food_photo",
          locale,
          platform: "web",
          hasSentRequest: true,
          canPollStatus: true,
          error: pollCause,
          preservePhotoAvailable: lastFoodPhotoFileRef.current !== null,
        }));
      }
    };
    const interval = window.setInterval(() => void poll(), foodPhotoPollIntervalMs);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [locale, pendingPhotoEstimateId, pendingPhotoEstimateStatus]);

  async function checkIn(status: DailyTrackingSummary["check_in_status"]) {
    setBusy(true); setError(null);
    try { setSummary(await api.saveDailyCheckIn(entryDate, status)); }
    catch (cause) { setError(resolveError(cause, l("برای استفاده از این گزینه، به یه برنامه فعال و تأییدشده نیاز داری.", "This option requires an approved active plan."))); }
    finally { setBusy(false); }
  }

  async function addApproximation() {
    const value = Number(calories);
    if (!value) return;
    setBusy(true);
    try {
      await api.addQuickApproximation({ entry_date: entryDate, display_name: l("وعده تقریبی", "Approximate meal"), calories: value, protein_g: null });
      setCalories(""); await load();
    } catch (cause) {
      setError(resolveError(cause, l("برآورد وعده‌ات ذخیره نشد. دوباره امتحان کن.", "Your quick estimate didn’t save. Try again.")));
    } finally { setBusy(false); }
  }

  function updatePhotoPreviewFromFile(file: File) {
    if (typeof FileReader === "undefined") return;
    const reader = new FileReader();
    reader.addEventListener(
      "load",
      () => setPhotoPreview(typeof reader.result === "string" ? reader.result : null),
      { once: true },
    );
    reader.readAsDataURL(file);
  }

  async function checkPendingPhotoStatus() {
    if (!photoEstimate?.id || photoSubmitLockRef.current) return;
    photoSubmitLockRef.current = true;
    setPhotoUploading(true);
    setPhotoFeedback(null);
    try {
      const updated = await api.getFoodPhotoEstimate(photoEstimate.id);
      setPhotoEstimate(updated);
      setPhotoHistory((current) => upsertFoodPhotoHistory(current, updated));
    } catch (pollCause) {
      setPhotoFeedback(resolvePhotoAnalysisFeedback({
        flow: "food_photo",
        locale,
        platform: "web",
        hasSentRequest: true,
        canPollStatus: true,
        error: pollCause,
        preservePhotoAvailable: lastFoodPhotoFileRef.current !== null,
      }));
    } finally {
      photoSubmitLockRef.current = false;
      setPhotoUploading(false);
    }
  }

  async function analyzePhoto(file: File | undefined) {
    if (!file || entitlementsLoading || !canAnalyzeFoodPhoto) return;
    if (photoSubmitLockRef.current || photoUploading) return;
    lastFoodPhotoFileRef.current = file;
    setPhotoFeedback(null);
    setError(null);
    if (!photoConsent) {
      setPhotoFeedback(resolvePhotoAnalysisFeedback({
        flow: "food_photo",
        locale,
        platform: "web",
        localCode: "consent_required",
        preservePhotoAvailable: true,
      }));
      return;
    }
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      updatePhotoPreviewFromFile(file);
      setPhotoFeedback(resolvePhotoAnalysisFeedback({
        flow: "food_photo",
        locale,
        platform: "web",
        isOffline: true,
        hasSentRequest: false,
        preservePhotoAvailable: true,
      }));
      return;
    }

    photoSubmitLockRef.current = true;
    setPhotoEstimate(null);
    setItemFoodSelections({});
    setItemGramInputs({});
    setPhotoUploading(true);
    let sent = false;
    try {
      const normalized = await normalizeImageForUpload(file, {
        maximumInputBytes: 8 * 1024 * 1024,
        maximumOutputBytes: 8 * 1024 * 1024,
        maximumPixelCount: 20_000_000,
      });
      updatePhotoPreviewFromFile(normalized);
      sent = true;
      const queued = await api.estimateFoodPhoto(normalized, fa ? "fa" : "en");
      lastFoodPhotoFileRef.current = null;
      setPhotoEstimate(queued);
      setPhotoHistory((current) => upsertFoodPhotoHistory(current, queued));
    } catch (photoError) {
      const feedback = resolvePhotoAnalysisFeedback({
        flow: "food_photo",
        locale,
        platform: "web",
        isOffline: isOffline || (typeof navigator !== "undefined" && navigator.onLine === false),
        hasSentRequest: sent,
        canPollStatus: false,
        allowedFormats: ["JPEG", "PNG", "WebP", "HEIC", "HEIF"],
        maxFileBytes: 8 * 1024 * 1024,
        error: photoError,
        preservePhotoAvailable: true,
      });
      if (feedback.shouldReplacePhoto) {
        lastFoodPhotoFileRef.current = null;
      }
      setPhotoFeedback(feedback);
    } finally {
      photoSubmitLockRef.current = false;
      setPhotoUploading(false);
    }
  }

  function handlePhotoFeedbackAction(action: PhotoAnalysisFeedbackAction) {
    switch (action.kind) {
      case "retry":
        if (lastFoodPhotoFileRef.current !== null) {
          void analyzePhoto(lastFoodPhotoFileRef.current);
        } else {
          photoInputRef.current?.click();
        }
        break;
      case "check_status":
        void checkPendingPhotoStatus();
        break;
      case "choose_another_photo":
        photoInputRef.current?.click();
        break;
      case "confirm_consent":
        setPhotoConsent(true);
        setPhotoFeedback(null);
        break;
      case "manual_entry":
        setEntryMode("manual");
        break;
      case "view_packages":
        navigate("/plans");
        break;
      case "login":
        navigate("/login");
        break;
      default:
        break;
    }
  }

  async function addCatalogueFood() {
    if (!foodId || Number(grams) <= 0) return;
    setBusy(true);
    try { await api.addCatalogueFoodEntry({ entry_date: entryDate, food_id: foodId, grams: Number(grams), note: null }); await load(); }
    catch (cause) { setError(resolveError(cause, l("غذا ثبت نشد. دوباره امتحان کن.", "The food could not be added."))); }
    finally { setBusy(false); }
  }

  async function addRecentFood(item: Awaited<ReturnType<typeof api.listRecentFoods>>[number]) {
    setBusy(true);
    try {
      await api.addCatalogueFoodEntry({ entry_date: entryDate, food_id: item.food_id, grams: item.last_quantity_grams ?? 100, note: null });
      await load();
    } catch (cause) {
      setError(resolveError(cause, l("غذای انتخابی ثبت نشد. دوباره امتحان کن.", "The recent food could not be added.")));
    } finally { setBusy(false); }
  }

  async function confirmPhoto() {
    if (!photoEstimate || !isFoodPhotoResult(photoEstimate) || photoEstimate.status === "confirmed") return;
    setBusy(true);
    try {
      if (freeMealId) {
        const macros = await api.confirmFreeMealPhotoPreview(photoEstimate.id);
        sessionStorage.setItem(`fitician-free-meal:${freeMealId}`, JSON.stringify(macros));
        navigate(`${returnPath}?freeMealId=${freeMealId}`);
      } else {
        await api.confirmFoodPhoto(photoEstimate.id, entryDate);
        setPhotoHistory((current) => upsertFoodPhotoHistory(current, { ...photoEstimate, status: "confirmed", needs_user_confirmation: false }));
        setPhotoEstimate(null);
        await load();
      }
    }
    catch (cause) { setError(resolveError(cause, l("قبل از تأیید، موارد نامشخص رو ویرایش یا حذف کن.", "Review or remove the unresolved items before confirming."))); }
    finally { setBusy(false); }
  }

  async function correctPhotoAmount(itemId: string, amount: number) {
    if (!photoEstimate || !isFoodPhotoResult(photoEstimate) || amount <= 0) return;
    setBusy(true);
    try {
      const updated = await api.correctFoodPhotoItem(photoEstimate.id, itemId, { estimated_amount: amount });
      setPhotoEstimate(updated);
      setPhotoHistory((current) => upsertFoodPhotoHistory(current, updated));
    }
    catch (cause) { setError(resolveError(cause, l("تغییر عکس ذخیره نشد. دوباره امتحان کن.", "Photo correction was not saved."))); }
    finally { setBusy(false); }
  }

  async function removePhotoItem(itemId: string) {
    if (!photoEstimate || !isFoodPhotoResult(photoEstimate)) return;
    setBusy(true);
    try {
      const updated = await api.correctFoodPhotoItem(photoEstimate.id, itemId, { remove: true });
      setPhotoEstimate(updated);
      setPhotoHistory((current) => upsertFoodPhotoHistory(current, updated));
      setItemFoodSelections((prev) => { const n = { ...prev }; delete n[itemId]; return n; });
      setItemGramInputs((prev) => { const n = { ...prev }; delete n[itemId]; return n; });
    }
    catch (cause) { setError(resolveError(cause, l("حذف مورد انجام نشد.", "The item could not be removed."))); }
    finally { setBusy(false); }
  }

  async function resolvePhotoItem(itemId: string) {
    if (!photoEstimate || !isFoodPhotoResult(photoEstimate)) return;
    const selectedFoodId = itemFoodSelections[itemId];
    const gramStr = itemGramInputs[itemId];
    if (!selectedFoodId || !gramStr || Number(gramStr) <= 0) return;
    setBusy(true);
    try {
      const updated = await api.correctFoodPhotoItem(photoEstimate.id, itemId, {
        food_id: selectedFoodId,
        estimated_amount: Number(gramStr),
      });
      setPhotoEstimate(updated);
      setPhotoHistory((current) => upsertFoodPhotoHistory(current, updated));
      setItemFoodSelections((prev) => { const n = { ...prev }; delete n[itemId]; return n; });
      setItemGramInputs((prev) => { const n = { ...prev }; delete n[itemId]; return n; });
    }
    catch (cause) { setError(resolveError(cause, l("اصلاح مورد ذخیره نشد.", "Item correction was not saved."))); }
    finally { setBusy(false); }
  }

  async function editEntry(entry: DailyTrackingSummary["entries"][number], nextGrams: number) {
    if (nextGrams <= 0) return;
    setBusy(true);
    try { await api.editTrackingEntry(entry.id, { grams: nextGrams }); await load(); }
    catch (cause) { setError(resolveError(cause, l("تغییرات وعده‌ات ذخیره نشد. دوباره امتحان کن.", "The edit was not saved."))); }
    finally { setBusy(false); }
  }

  async function adjustPlanned(entry: DailyTrackingSummary["entries"][number], status: "adjusted" | "skipped") {
    if (!entry.planned_meal_id) return;
    setBusy(true);
    try { setSummary(await api.adjustPlannedMeal(entry.planned_meal_id, { entry_date: entryDate, status, portion_ratio: status === "adjusted" ? 0.5 : null })); }
    catch (cause) { setError(resolveError(cause, l("وضعیت وعده تغییر نکرد.", "The planned meal was not changed."))); }
    finally { setBusy(false); }
  }

  async function deleteEntry(entryId: string) {
    setBusy(true);
    try {
      await api.deleteTrackingEntry(entryId);
      await load();
    } catch (cause) {
      setError(resolveError(cause, l("وعده حذف نشد. دوباره امتحان کن.", "The entry could not be deleted.")));
    } finally {
      setBusy(false);
    }
  }

  const todayAdherence = adherence?.days.find((day) => day.date === entryDate);
  const visibleEntries = summary?.entries.filter((entry) => {
    if (sourceFilter === "all") return true;
    if (sourceFilter === "photo_estimated_confirmed") {
      return entry.source === "photo_estimated_confirmed" || entry.source === "photo_estimated_edited";
    }
    return entry.source === sourceFilter;
  }) ?? [];

  const isItemReady = (item: FoodPhotoEstimateItem) =>
    (Boolean(item.food_id) && item.unit === "g") ||
    ((item.calories ?? 0) > 0 ||
      (item.protein_g ?? 0) > 0 ||
      (item.carbohydrate_g ?? 0) > 0 ||
      (item.fat_g ?? 0) > 0);
  const fmt = (n: number) => Math.round(n).toLocaleString(fa ? "fa-IR" : "en-US");
  const photoIsProcessing = photoEstimate !== null && isFoodPhotoProcessing(photoEstimate);
  const photoIsResult = photoEstimate !== null && isFoodPhotoResult(photoEstimate);

  function toggleEntryMode(mode: Exclude<EntryMode, null>) {
    setEntryMode((current) => current === mode ? null : mode);
  }

  return <main className="nutrition-estimate-page nutrition-tracking-page" dir={fa ? "rtl" : "ltr"}>
    <section className="nutrition-estimate-hero nutrition-tracking-header">
      <div><p className="nutrition-eyebrow">{l("امروز", "Today")}</p><h1 className="fitician-display">{l("ثبت تغذیه", "Nutrition tracking")}</h1></div>
    </section>

    <section className="nutrition-entry-hub" aria-labelledby="nutrition-entry-hub-title">
      <div className="nutrition-entry-root">
        <span className="nutrition-entry-root__icon" aria-hidden="true"><AppIcon name="nutrition" /></span>
        <div className="nutrition-entry-root__copy">
          <p className="nutrition-entry-hub__eyebrow">{l("می‌خوای وعده‌ات رو چطور ثبت کنی؟", "Choose how to log")}</p>
          <h2 id="nutrition-entry-hub-title">{l("ثبت تغذیه", "Nutrition tracking")}</h2>
          <p>{l("عکس بگیر یا غذا رو دستی ثبت کن.", "Choose a way to log your meal")}</p>
        </div>
      </div>
      <div className="nutrition-entry-branches">
        <button
          aria-controls="nutrition-manual-entry-panel"
          aria-expanded={entryMode === "manual"}
          className={`nutrition-entry-choice${entryMode === "manual" ? " is-active" : ""}`}
          onClick={() => toggleEntryMode("manual")}
          type="button"
        >
          <span className="nutrition-entry-choice__icon" aria-hidden="true"><AppIcon name="catalogue" /></span>
          <span className="nutrition-entry-choice__copy">
            <strong>{l("ثبت دستی", "Log manually")}</strong>
            <small>{l("غذا رو از فهرست پیدا کن و مقدارش رو وارد کن.", "Choose a food and set its amount")}</small>
          </span>
          <span className="nutrition-entry-choice__indicator" aria-hidden="true" />
        </button>
        <button
          aria-controls="nutrition-photo-entry-panel"
          aria-expanded={entryMode === "photo"}
          className={`nutrition-entry-choice${entryMode === "photo" ? " is-active" : ""}`}
          onClick={() => toggleEntryMode("photo")}
          type="button"
        >
          <span className="nutrition-entry-choice__icon" aria-hidden="true"><AppIcon name="camera" /></span>
          <span className="nutrition-entry-choice__copy">
            <strong>{l("عکس وعده", "Food photo")}</strong>
            <small>{l("تخمین غذا از روی عکس", "Estimate nutrition from a meal photo")}</small>
          </span>
          <span className="nutrition-entry-choice__indicator" aria-hidden="true" />
        </button>
      </div>
    </section>

    {loading && <p role="status" className="nutrition-estimate-state">{l("در حال دریافت ثبت‌های امروز…", "Loading today's entries…")}</p>}
    {entryMode === "photo" && <section aria-labelledby="nutrition-photo-panel-title" className="nutrition-entry-panel nutrition-photo-panel" id="nutrition-photo-entry-panel">
      <header><div><p className="eyebrow eyebrow--accent">{l("تخمین تصویری", "Photo estimate")}</p><h2 id="nutrition-photo-panel-title">{l("عکس وعده", "Meal photo")}</h2></div></header>
      <div className="nutrition-photo-stage">
        {photoPreview ? <img alt={l("پیش‌نمایش عکس وعده", "Meal photo preview")} src={photoPreview} /> : <div><AppIcon name="camera" /><strong>{l("یه عکس از غذات انتخاب کن.", "Choose a meal photo")}</strong></div>}
        {photoUploading && <span className="nutrition-photo-stage__busy" role="status">{l("در حال آپلود…", "Uploading…")}</span>}
      </div>
      {!entitlementsLoading && !canAnalyzeFoodPhoto && <p className="nutrition-photo-status nutrition-photo-status--error" role="status">
        <strong>{l("تحلیل هوشمند عکس در دسترسی فعلی تو نیست.", "AI photo analysis is not included in your current access.")}</strong>
        <span>{l("ثبت دستی و مشاهده سوابق عکس همچنان در دسترس است.", "Manual logging and existing photo history remain available.")}</span>
      </p>}
      <p className="nutrition-photo-disclosure">{l(
        "سرویس هوش مصنوعی عکس رو فقط برای تخمین نوع غذا بررسی می‌کنه. اطلاعات حساب یا پزشکی‌ات همراه عکس فرستاده نمی‌شن.",
        "The image is sent only for approximate food recognition through the configured AI service. Account and medical information are not included."
      )}</p>
      <label className="nutrition-photo-consent"><input type="checkbox" checked={photoConsent} onChange={(event) => setPhotoConsent(event.target.checked)} /> {l("با پردازش عکس توسط سرویس ثالث موافقم", "I consent to third-party image processing")}</label>
      <label className={`nutrition-photo-picker${photoConsent && canAnalyzeFoodPhoto ? " is-enabled" : ""}`}><span>{photoPreview ? l("تغییر عکس", "Change photo") : l("انتخاب عکس", "Choose photo")}</span><input ref={photoInputRef} aria-label={l("انتخاب عکس غذا", "Choose food photo")} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" disabled={!photoConsent || photoUploading || entitlementsLoading || !canAnalyzeFoodPhoto} onChange={(event) => { void analyzePhoto(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>
      {photoFeedback !== null && (
        <PhotoAnalysisFeedbackNotice
          actionDisabled={photoUploading}
          feedback={photoFeedback}
          locale={locale}
          onAction={handlePhotoFeedbackAction}
        />
      )}
      {photoHistory.length > 0 && <section className="nutrition-photo-history" aria-labelledby="nutrition-photo-history-title">
        <div className="nutrition-photo-history__heading">
          <h3 id="nutrition-photo-history-title">{l("سابقه تحلیل عکس", "Photo analysis history")}</h3>
          <span>{photoHistory.length}</span>
        </div>
        <ul>
          {photoHistory.map((item) => <li key={item.id}>
            <button
              aria-current={photoEstimate?.id === item.id ? "true" : undefined}
              onClick={() => { setPhotoEstimate(item); setPhotoPreview(null); setItemFoodSelections({}); setItemGramInputs({}); }}
              type="button"
            >
              <strong>{foodPhotoStatusLabel(item.status, l)}</strong>
              <span>{formatFoodPhotoDate(item.created_at, fa ? "fa-IR" : "en-US") || item.id}</span>
            </button>
          </li>)}
        </ul>
      </section>}
      {photoEstimate && photoIsProcessing && <div className="nutrition-photo-status nutrition-photo-status--pending" role="status">
        <strong>{foodPhotoStatusLabel(photoEstimate.status, l)}</strong>
        <p>{photoEstimate.status === "queued" && photoEstimate.error_code === "agent_network_unavailable"
          ? resolveAppError(
            new ApiError(503, "", null, photoEstimate.error_code, { retryable: true }),
            { audience: "member", context: "nutrition", locale: fa ? "fa" : "en" },
          ).message
          : l("لازم نیست منتظر بمونی. وقتی نتیجه آماده بشه، همین‌جا می‌بینیش.", "You can keep using this page; the result will appear here when it is ready.")}</p>
      </div>}
      {photoEstimate && (photoEstimate.status === "failed" || photoEstimate.status === "expired") && (
        <PhotoAnalysisFeedbackNotice
          actionDisabled={photoUploading}
          feedback={resolvePhotoAnalysisFeedback({
            flow: "food_photo",
            locale,
            platform: "web",
            serverStatus: photoEstimate.status,
            serverErrorCode: photoEstimate.error_code,
            preservePhotoAvailable: lastFoodPhotoFileRef.current !== null,
          })}
          locale={locale}
          onAction={handlePhotoFeedbackAction}
        />
      )}
      {photoEstimate && photoIsResult && (() => {
        const macroTotals = photoEstimate.macro_totals ?? { calories: 0, protein_g: 0, carbohydrate_g: 0, fat_g: 0 };
        return <>
        <div className="nutrition-photo-summary">
          <div className="nutrition-photo-calories">
            <span className="nutrition-photo-calories__label">{l("کالری تخمینی", "Estimated calories")}</span>
            <strong className="nutrition-photo-calories__value">≈ {fmt(macroTotals.calories)} kcal</strong>
            <span className="nutrition-photo-summary-note">
              {l("تخمینی", "Estimated")}
            </span>
          </div>
          <div className="nutrition-photo-macros" role="list" aria-label={l("درشت‌مغذی‌ها", "Macronutrients")}>
            <div className="nutrition-photo-macro" role="listitem">
              <span>{l("پروتئین", "Protein")}</span>
              <strong>≈ {fmt(macroTotals.protein_g)} g</strong>
            </div>
            <div className="nutrition-photo-macro" role="listitem">
              <span>{l("کربوهیدرات", "Carbs")}</span>
              <strong>≈ {fmt(macroTotals.carbohydrate_g)} g</strong>
            </div>
            <div className="nutrition-photo-macro" role="listitem">
              <span>{l("چربی", "Fat")}</span>
              <strong>≈ {fmt(macroTotals.fat_g)} g</strong>
            </div>
          </div>
          {!photoEstimate.macro_totals_complete && (
            <p className="nutrition-photo-partial-note" role="alert">
              {l(
                "برآورد فعلاً ناقص است؛ موارد نیازمند بررسی را در جزئیات اصلاح کن.",
                "Partial estimate — review the items below to complete the result."
              )}
            </p>
          )}
        </div>

        <details className="nutrition-photo-details">
          <summary className="nutrition-photo-details__summary">
            <span>{l("جزئیات تشخیص", "Detection details")} · {photoEstimate.items.length} {l("مورد", "items")}</span>
            <i className="nutrition-photo-details__chevron" aria-hidden="true" />
          </summary>
          <ul className="nutrition-photo-details__list">
            {photoEstimate.items.map((item) => {
              const ready = isItemReady(item);
              const needsReview = !ready;
              const isNonGramUnit = item.unit !== "g";
              return <li key={item.item_id} className={`nutrition-photo-item${needsReview ? " nutrition-photo-item--unresolved" : ""}`}>
                <div className="nutrition-photo-item__identity">
                  <strong>{item.name_guess}</strong>
                  {needsReview
                    ? <span className="nutrition-photo-item__status nutrition-photo-item__status--review">{l("نیاز به بررسی", "Needs review")}</span>
                    : <span className="nutrition-photo-item__status nutrition-photo-item__status--ok">{item.food_id ? l("تطبیق‌یافته", "Matched") : l("تخمین هوش مصنوعی", "AI estimated")}</span>
                  }
                </div>

                {ready && (
                  <div className="nutrition-photo-item__amount">
                    <label>
                      <span className="visually-hidden">{l(`مقدار ${item.name_guess}`, `${item.name_guess} amount`)}</span>
                      <input
                        aria-label={l(`مقدار ${item.name_guess}`, `${item.name_guess} amount`)}
                        type="number"
                        min="1"
                        max="10000"
                        defaultValue={item.estimated_amount}
                        onBlur={(event) => void correctPhotoAmount(item.item_id, Number(event.target.value))}
                      />
                      <span>{l("گرم", "g")}</span>
                    </label>
                  </div>
                )}

                {needsReview && (
                  <div className="nutrition-photo-item__review">
                    {isNonGramUnit && item.unit !== "unknown" && (
                      <p className="nutrition-photo-item__ai-hint">
                        {l(`برآورد هوش مصنوعی: ${item.estimated_amount} ${item.unit}`, `AI estimate: ${item.estimated_amount} ${item.unit}`)}
                      </p>
                    )}
                    <label className="nutrition-photo-item__review-label">
                      {l("غذای فیتیشن", "Fitician food")}
                      <span className="nutrition-off-plan-control nutrition-off-plan-control--select">
                        <select
                          aria-label={l(`انتخاب غذا برای ${item.name_guess}`, `Choose food for ${item.name_guess}`)}
                          value={itemFoodSelections[item.item_id] ?? ""}
                          onChange={(e) => setItemFoodSelections((prev) => ({ ...prev, [item.item_id]: e.target.value }))}
                        >
                          <option value="">{l("انتخاب کن…", "Choose…")}</option>
                          {foods.map((food) => (
                            <option key={food.id} value={food.id}>{fa ? food.name_fa : food.name_en}</option>
                          ))}
                        </select>
                        <i aria-hidden="true" />
                      </span>
                    </label>
                    <label className="nutrition-photo-item__review-label">
                      {l("مقدار به گرم", "Amount in grams")}
                      <input
                        aria-label={l(`مقدار ${item.name_guess} به گرم`, `${item.name_guess} amount in grams`)}
                        type="number"
                        min="1"
                        max="10000"
                        value={itemGramInputs[item.item_id] ?? ""}
                        onChange={(e) => setItemGramInputs((prev) => ({ ...prev, [item.item_id]: e.target.value }))}
                        placeholder={l("گرم", "grams")}
                      />
                    </label>
                    <div className="nutrition-photo-item__actions">
                      <button
                        type="button"
                        disabled={busy || !itemFoodSelections[item.item_id] || !itemGramInputs[item.item_id] || Number(itemGramInputs[item.item_id]) <= 0}
                        onClick={() => void resolvePhotoItem(item.item_id)}
                        className="nutrition-photo-item__apply"
                      >
                        {l("اعمال", "Apply")}
                      </button>
                      <button type="button" className="nutrition-photo-item__remove" onClick={() => void removePhotoItem(item.item_id)}>
                        {l("حذف", "Remove")}
                      </button>
                    </div>
                  </div>
                )}

                {ready && (
                  <div className="nutrition-photo-item__actions">
                    <button type="button" className="nutrition-photo-item__remove" onClick={() => void removePhotoItem(item.item_id)}>
                      {l("حذف", "Remove")}
                    </button>
                  </div>
                )}
              </li>;
            })}
          </ul>
        </details>

        <div className="nutrition-photo-confirm">
          <button
            className="primary-button"
            disabled={busy || !photoEstimate.macro_totals_complete}
            onClick={() => void confirmPhoto()}
          >
            {freeMealId ? l("تأیید و بازگشت به وعده آزاد", "Confirm and return to Free Meal") : l("تأیید و ثبت", "Confirm and log")}
          </button>
          {!photoEstimate.macro_totals_complete && (
            <p className="nutrition-photo-confirm__hint">
              {l("قبل از تأیید، موارد نیازمند بررسی را اصلاح یا حذف کن.", "Review or remove the unresolved items before confirming.")}
            </p>
          )}
        </div>
      </>;
      })()}
    </section>}

    {entryMode === "manual" && <section aria-labelledby="nutrition-manual-panel-title" className="nutrition-entry-panel nutrition-manual-panel" id="nutrition-manual-entry-panel">
      <section className="nutrition-off-plan-card">
        <header>
          <p className="eyebrow eyebrow--accent">{l("ثبت دقیق یا سریع", "Exact or quick entry")}</p>
          <h2 id="nutrition-manual-panel-title">{l("ثبت دستی غذا", "Manual food entry")}</h2>
          <p>{l("برای ثبت دقیق از فهرست غذا انتخاب کن. اگه عجله داری، یه برآورد سریع وارد کن.", "Log an exact catalogue food or enter a quick estimate.")}</p>
        </header>
        {recentFoods.length > 0 && <div className="nutrition-recent-foods" aria-label={l("غذاهای اخیر", "Recent foods")}>
          <div className="nutrition-recent-foods__heading">
            <span className="nutrition-recent-foods__icon" aria-hidden="true"><AppIcon name="utensils" /></span>
            <span><strong>{l("غذاهای اخیر", "Recent foods")}</strong><small>{l("برای ثبت سریع، یکی را انتخاب کن", "Choose one for a quick entry")}</small></span>
          </div>
          <div className="nutrition-recent-foods__list">
            {recentFoods.map((item) => <button disabled={busy} key={item.food_id} onClick={() => void addRecentFood(item)} type="button">{item.display_name} · {item.last_quantity_grams ?? 100} g</button>)}
          </div>
        </div>}
        <fieldset className="nutrition-off-plan-group" aria-label={l("ثبت دقیق از کاتالوگ", "Exact catalogue entry")}>
          <legend>{l("ثبت دقیق از کاتالوگ", "Exact catalogue entry")}</legend>
          <div className="nutrition-off-plan-fields nutrition-off-plan-fields--catalogue">
            <label className="nutrition-off-plan-field nutrition-off-plan-field--food">
              <span>{l("انتخاب ماده غذایی", "Choose food")}</span>
              <span className="nutrition-off-plan-control nutrition-off-plan-control--select">
                <select aria-label={l("ماده غذایی", "Food")} value={foodId} onChange={(event) => setFoodId(event.target.value)}>{foods.map((food) => <option key={food.id} value={food.id}>{fa ? food.name_fa : food.name_en}</option>)}</select>
                <i aria-hidden="true" />
              </span>
            </label>
            <label className="nutrition-off-plan-field">
              <span>{l("مقدار", "Amount")}</span>
              <span className="nutrition-off-plan-control">
                <input aria-label={l("مقدار به گرم", "Amount in grams")} min="1" max="5000" type="number" value={grams} onChange={(event) => setGrams(event.target.value)} />
                <b>{l("گرم", "g")}</b>
              </span>
            </label>
            <button className="nutrition-catalogue-submit" disabled={busy || !foodId} onClick={() => void addCatalogueFood()} type="button">{l("ثبت از کاتالوگ", "Add catalogue food")}</button>
          </div>
        </fieldset>
        <fieldset className="nutrition-off-plan-group nutrition-off-plan-group--estimate" aria-label={l("ثبت تقریبی سریع", "Quick estimate")}>
          <legend>{l("ثبت تقریبی سریع", "Quick estimate")}</legend>
          <div className="nutrition-off-plan-fields nutrition-off-plan-fields--estimate">
            <label className="nutrition-off-plan-field">
              <span>{l("کالری تقریبی", "Approximate calories")}</span>
              <span className="nutrition-off-plan-control">
                <input aria-label={l("کالری تقریبی", "Approximate calories")} inputMode="numeric" value={calories} onChange={(event) => setCalories(event.target.value)} />
                <b>{l("کیلوکالری", "kcal")}</b>
              </span>
            </label>
            <button className="primary-button nutrition-off-plan-primary" disabled={busy} onClick={() => void addApproximation()} type="button">{l("ثبت تقریبی", "Add estimate")}</button>
          </div>
        </fieldset>
      </section>
    </section>}

    {error && <p role="alert" className="nutrition-estimate-state nutrition-tracking-error">{error}</p>}

    <section className="nutrition-daily-panel" aria-label={l("برنامه در برابر مصرف واقعی", "Planned versus actual")}>
      <div className="nutrition-daily-panel__calories"><span>{l("کالری ثبت‌شده", "Logged calories")}</span><strong>{Math.round(summary?.actual_totals.energy_kcal ?? 0).toLocaleString(fa ? "fa-IR" : "en-US")}</strong><small><b>{l("کالری برنامه", "Planned calories")}</b> · {Math.round(todayAdherence?.planned.energy_kcal ?? 0).toLocaleString(fa ? "fa-IR" : "en-US")} kcal</small></div>
      <div className="fitician-metric-strip">
        <span><strong>{Math.round(summary?.actual_totals.protein_g ?? 0)}g</strong><small>{l("پروتئین", "Protein")}</small></span>
        <span><strong>{summary?.entries.length ?? 0}</strong><small>{l("ثبت امروز", "Entries")}</small></span>
        <span><strong>{summary?.data_status === "sufficient" ? l("کافی", "Good") : "—"}</strong><small>{l("کیفیت داده", "Data")}</small></span>
      </div>
    </section>

    {summary && summary.entries.length > 0 && <section className="nutrition-estimate-notes nutrition-tracking-entries"><h2>{l("ثبت‌های امروز", "Today's entries")}</h2><label>{l("نوع ثبت", "Entry source")} <select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}><option value="all">{l("همه", "All")}</option><option value="catalogue_manual">{l("دقیق از کاتالوگ", "Exact catalogue")}</option><option value="quick_approximation">{l("تقریبی", "Approximate")}</option><option value="photo_estimated_confirmed">{l("عکس تأییدشده", "Confirmed photo")}</option><option value="planned_confirmed">{l("طبق برنامه", "Planned")}</option><option value="planned_adjusted">{l("برنامه اصلاح‌شده", "Adjusted plan")}</option></select></label><ul>{visibleEntries.map((entry) => <li key={entry.id}><span>{entry.display_name} · {entry.confidence} · {entry.source}</span>{entry.quantity_grams && !entry.planned_meal_id ? <input aria-label={l(`ویرایش مقدار ${entry.display_name}`, `Edit ${entry.display_name} amount`)} type="number" min="1" defaultValue={entry.quantity_grams} onBlur={(event) => void editEntry(entry, Number(event.target.value))} /> : null}{entry.planned_meal_id && <><button disabled={busy} onClick={() => void adjustPlanned(entry, "adjusted")} type="button">{l("نصف مقدار", "Half portion")}</button><button disabled={busy} onClick={() => void adjustPlanned(entry, "skipped")} type="button">{l("نخوردم", "Skipped")}</button></>}<button disabled={busy} onClick={() => void deleteEntry(entry.id)} type="button">{l("حذف", "Delete")}</button></li>)}</ul></section>}
    <section className={`nutrition-adherence-card${adherenceOpen ? " is-open" : ""}`}>
      <header className="nutrition-adherence-header">
        <h2><button aria-controls="nutrition-adherence-content" aria-expanded={adherenceOpen} onClick={() => setAdherenceOpen((open) => !open)} type="button"><span>{l("روند پایبندی", "Adherence trend")}</span><i aria-hidden="true" /></button></h2>
        <div className="nutrition-adherence-date">
          <PersianDatePicker
            ariaLabel={l("از تاریخ", "From")}
            label={l("از تاریخ", "From")}
            max={today}
            onChange={setRangeStart}
            value={rangeStart}
          />
        </div>
      </header>
      <div aria-hidden={!adherenceOpen} className="nutrition-adherence-content" id="nutrition-adherence-content" inert={!adherenceOpen}>
        <div className="nutrition-adherence-content__inner">
          <div className="nutrition-adherence-chart" aria-label={l("نمودار کالری و پروتئین", "Calories and protein chart")}>
            {adherence?.days.map((day) => <article key={day.date}>
              <small>{day.date.slice(5)}</small>
              {day.status === "insufficient_data" ? <span>{l("داده ناکافی", "No data")}</span> : <>
                <label>{l("کالری", "Calories")} <progress max="100" value={day.calorie_adherence ?? 0} /></label>
                <label>{l("پروتئین", "Protein")} <progress max="100" value={day.protein_adherence ?? 0} /></label>
                <small>{l("کامل بودن ثبت", "Completeness")}: {Math.round(day.tracking_completeness)}٪</small>
              </>}
            </article>)}
          </div>
          <NutritionProgressReview />
          <WeightTrend measurements={adherence?.weight_trend ?? []} english={!fa} timezone={resolvedIanaTimeZone()} />
          <details className="nutrition-adherence-history"><summary>{l("تاریخچه ثبت‌ها", "Entry history")}</summary>{history.length === 0 ? <p>{l("هنوز برای این بازه غذایی ثبت نکردی.", "There are no entries in this range.")}</p> : history.map((day) => <article key={day.entry_date}><strong>{day.entry_date}</strong><span>{day.entries.length} {l("مورد", "entries")}</span></article>)}</details>
        </div>
      </div>
    </section>

    <section className="nutrition-checkin" aria-label={l("ثبت وضعیت امروز", "Today's check-in")}>
      <div className="nutrition-checkin__heading">
        <div><p className="nutrition-checkin__eyebrow">{l("آخرین مرحله امروز", "Final step today")}</p><h2>{l("امروز تغذیه‌ات چطور گذشت؟", "Record today's status")}</h2></div>
        <span className="nutrition-checkin__hint">{l("اختیاری", "Optional")}</span>
      </div>
      <div className="nutrition-checkin__options">
        {([ ["on_plan", "طبق برنامه", "On plan"], ["mostly_on_plan", "تقریباً طبق برنامه", "Mostly on plan"], ["off_plan", "خارج از برنامه", "Off plan"], ["not_recorded", "ثبت نمی‌کنم", "Skip"] ] as const).map(([value, persian, english]) => <button className={summary?.check_in_status === value ? "is-active" : undefined} disabled={busy} key={value} onClick={() => void checkIn(value)} type="button">{l(persian, english)}</button>)}
      </div>
    </section>
  </main>;
}
