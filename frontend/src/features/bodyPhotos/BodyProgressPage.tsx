import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { formatTehranDateForLocale, formatTehranDateTimeForLocale } from "@fitician/core";
import { AppIcon } from "../../shared/AppIcon";
import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { useEntitlements } from "../entitlements/EntitlementContext";
import bodyAnalysisHeroImg from "../../assets/bodyPhotos/bodyanalysis.jpg";
import { deleteBodyPhotoSession, getBodyProgressTimeline } from "./api";
import { BodyTimeline } from "./BodyTimeline";
import type { BodyProgressTimelineItem, BodyProgressTimelineResponse } from "./types";
import "./bodyPhotos.css";

export function BodyProgressPage({ embedded = false }: { embedded?: boolean } = {}) {
  const Container = embedded ? "section" : "main";
  const { t, i18n } = useTranslation();
  const { loading: entitlementsLoading, hasEntitlement, quotaFor } = useEntitlements();
  const [timeline, setTimeline] = useState<BodyProgressTimelineResponse | null>(null);
  const [failed, setFailed] = useState<unknown | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BodyProgressTimelineItem["session"] | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = useState<unknown | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    void getBodyProgressTimeline()
      .then((response) => setTimeline(response))
      .catch((cause: unknown) => setFailed(cause));
  }, []);

  useEffect(() => {
    if (deleteTarget === null) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || deletingSessionId !== null) return;
      event.preventDefault();
      setDeleteTarget(null);
      setDeleteFailed(null);
      deleteTriggerRef.current?.focus();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [deleteTarget, deletingSessionId]);

  const locale = i18n.resolvedLanguage === "en" ? "en" : "fa-IR";
  const canRunBodyAnalysis = hasEntitlement("body_analysis.run");
  const bodyAnalysisQuota = quotaFor("body_analysis.run");
  const startBlocked = !entitlementsLoading && (!canRunBodyAnalysis || bodyAnalysisQuota?.remaining === 0);

  function startAnalysisAction(className: string, labelKey = "bodyPhotos.start") {
    const label = t(labelKey);
    if (entitlementsLoading) {
      return <button className={className} disabled type="button">{label}</button>;
    }
    if (startBlocked) {
      const resetAt = bodyAnalysisQuota?.reset_at
        ? formatTehranDateTimeForLocale(bodyAnalysisQuota.reset_at, locale)
        : null;
      return <div className="body-analysis-home__start-locked" role="status">
        <button className={className} disabled type="button">{label}</button>
        <span>{bodyAnalysisQuota?.remaining === 0
          ? t("entitlements.quotaReset", { date: resetAt ?? "—" })
          : t("entitlements.lockedAction")}</span>
      </div>;
    }
    return <Link className={className} to="/body-progress/new">
      <span className="body-analysis-home__start-icon" aria-hidden="true"><AppIcon name="camera" /></span>
      <span>{label}</span>
    </Link>;
  }

  function openDeleteDialog(session: BodyProgressTimelineItem["session"], trigger: HTMLButtonElement) {
    deleteTriggerRef.current = trigger;
    setDeleteFailed(null);
    setDeleteTarget(session);
  }

  function closeDeleteDialog() {
    if (deletingSessionId !== null) return;
    setDeleteTarget(null);
    setDeleteFailed(null);
    deleteTriggerRef.current?.focus();
  }

  async function removeSession() {
    if (deleteTarget === null) return;
    const sessionId = deleteTarget.id;
    setDeletingSessionId(sessionId);
    setDeleteFailed(null);
    try {
      await deleteBodyPhotoSession(sessionId);
      setTimeline((current) => current === null
        ? current
        : { ...current, items: current.items.filter((item) => item.session.id !== sessionId) });
      setDeleteTarget(null);
    } catch (cause: unknown) {
      setDeleteFailed(cause);
    } finally {
      setDeletingSessionId(null);
    }
  }

  const isFa = !i18n.resolvedLanguage?.startsWith("en");

  return (
    <Container className="body-analysis-home fitician-page">
      {!embedded && <header className="body-analysis-home__header">
        <div className="body-analysis-home__badge">
          <span className="body-analysis-home__badge-dot" aria-hidden="true" />
          <span>{isFa ? "آنالیز هوشمند ترکیب و فرم بدن" : "AI Body Biometrics & Composition"}</span>
        </div>
        <h1 dir="ltr">Body Analysis</h1>
        <p className="body-analysis-home__subtitle">
          {isFa
            ? "عکس‌ها و اندازه‌های بدنت رو کنار هم ببین و روند تغییراتت رو دنبال کن."
            : "Track visual progress, body circumferences, and physical transformation over time"}
        </p>
        <p className="body-analysis-home__intro">{t("bodyPhotos.optionalIntro")}</p>

        <div className="body-analysis-home__features" aria-label={isFa ? "امکانات آنالیز بدن" : "Features"}>
          <div className="body-analysis-feature-chip">
            <span className="body-analysis-feature-chip__icon" aria-hidden="true">🔒</span>
            <div className="body-analysis-feature-chip__text">
              <strong>{isFa ? "حریم خصوصی عکس‌ها" : "Photo privacy"}</strong>
              <small>{isFa ? "برش خودکار چهره روی گوشی پیش از بارگذاری" : "On-device automatic face crop"}</small>
            </div>
          </div>
          <div className="body-analysis-feature-chip">
            <span className="body-analysis-feature-chip__icon" aria-hidden="true">📐</span>
            <div className="body-analysis-feature-chip__text">
              <strong>{isFa ? "راهنمای استاندارد Ghost" : "Ghost Alignment"}</strong>
              <small>{isFa ? "عکاسی دقیق در ۳ زاویه روبه‌رو، نیمرخ و پشت" : "Standardized 3-view body angles"}</small>
            </div>
          </div>
          <div className="body-analysis-feature-chip">
            <span className="body-analysis-feature-chip__icon" aria-hidden="true">📊</span>
            <div className="body-analysis-feature-chip__text">
              <strong>{isFa ? "دورسنجی و تحلیل روند" : "Biometric Tracking"}</strong>
              <small>{isFa ? "پایش دور کمر، باسن، شانه و اسلایدر قبل/بعد" : "Waist, hips, shoulders & before/after slider"}</small>
            </div>
          </div>
        </div>
      </header>}

      {timeline === null && !failed && (
        <div className="body-analysis-home__status-box">
          <span className="body-analysis-home__status-spinner" aria-hidden="true" />
          <p className="body-analysis-home__status" role="status">{t("bodyPhotos.loading")}</p>
        </div>
      )}
      {failed !== null && (
        <AppErrorNotice
          audience="member"
          context="body_analysis"
          error={failed}
          locale={i18n.resolvedLanguage === "en" ? "en" : "fa"}
          onRetry={() => {
            setFailed(null);
            void getBodyProgressTimeline()
              .then((response) => setTimeline(response))
              .catch((cause: unknown) => setFailed(cause));
          }}
        />
      )}

      {timeline?.items.length === 0 && (
        <section className="body-analysis-empty" aria-labelledby="body-analysis-empty-title">
          <div className="body-analysis-empty__visual">
            <div className="body-analysis-empty__media-frame">
              <img
                src={bodyAnalysisHeroImg}
                alt=""
                aria-hidden="true"
                className="body-analysis-empty__image"
              />
              <div className="body-analysis-empty__overlay">
                <span className="body-analysis-empty__corner body-analysis-empty__corner--tl" aria-hidden="true" />
                <span className="body-analysis-empty__corner body-analysis-empty__corner--tr" aria-hidden="true" />
                <span className="body-analysis-empty__corner body-analysis-empty__corner--bl" aria-hidden="true" />
                <span className="body-analysis-empty__corner body-analysis-empty__corner--br" aria-hidden="true" />
                <div className="body-analysis-empty__scan-line" aria-hidden="true" />
                <div className="body-analysis-empty__hud-badge">
                  <span className="body-analysis-empty__hud-dot" aria-hidden="true" />
                  <span>{isFa ? "اسکن هوشمند دوربین و بیومتریک بدن" : "Smart Camera & Body Biometric Scan"}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="body-analysis-empty__content">
            <h2 id="body-analysis-empty-title">{t("bodyPhotos.emptyTitle")}</h2>
            <p>{t("bodyPhotos.emptyBody")}</p>

            <div className="body-analysis-empty__steps" aria-label={isFa ? "مراحل ثبت" : "Steps"}>
              <div className="body-analysis-empty__step">
                <span className="body-analysis-empty__step-badge">۱</span>
                <div className="body-analysis-empty__step-info">
                  <strong>{isFa ? "عکاسی ۳ زاویه" : "3 Standard Angles"}</strong>
                  <small>{isFa ? "روبه‌رو، نیمرخ، پشت" : "Front, Side, Back"}</small>
                </div>
              </div>
              <div className="body-analysis-empty__step">
                <span className="body-analysis-empty__step-badge">۲</span>
                <div className="body-analysis-empty__step-info">
                  <strong>{isFa ? "برش امن چهره" : "Face-Safe Crop"}</strong>
                  <small>{isFa ? "کاملاً محرمانه در گوشی" : "100% On-device privacy"}</small>
                </div>
              </div>
              <div className="body-analysis-empty__step">
                <span className="body-analysis-empty__step-badge">۳</span>
                <div className="body-analysis-empty__step-info">
                  <strong>{isFa ? "تحلیل و دورسنجی" : "Biometric Report"}</strong>
                  <small>{isFa ? "نمودار و روند پیشرفت" : "Progress comparison"}</small>
                </div>
              </div>
            </div>

            {startAnalysisAction("primary-button body-analysis-empty__action", "bodyPhotos.emptyAction")}
          </div>
        </section>
      )}

      {timeline !== null && timeline.items.length > 0 && (
        <div className="body-analysis-home__timeline-container">
          <div className="body-analysis-home__toolbar">
            <div className="body-analysis-home__toolbar-left">
              <div className="body-analysis-home__toolbar-media" aria-hidden="true">
                <img src={bodyAnalysisHeroImg} alt="" className="body-analysis-home__toolbar-thumb" />
                <span className="body-analysis-home__toolbar-scan-indicator" />
              </div>
              <div className="body-analysis-home__toolbar-info">
                <strong>{isFa ? "جلسه جدید آنالیز بدن" : "New Body Analysis Session"}</strong>
                <span className="body-analysis-stat-pill">
                  <span className="body-analysis-stat-pill__dot" aria-hidden="true" />
                  <span>
                    {isFa
                      ? `${timeline.items.length} جلسه تحلیل ثبت‌شده`
                      : `${timeline.items.length} total sessions`}
                  </span>
                </span>
              </div>
            </div>
            {startAnalysisAction("primary-button body-analysis-home__start")}
          </div>
          <BodyTimeline items={timeline.items} onDelete={openDeleteDialog} />
        </div>
      )}

      {deleteTarget !== null && (
        <div
          className="body-analysis-delete-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDeleteDialog();
          }}
        >
          <section
            aria-describedby="body-analysis-delete-description"
            aria-labelledby="body-analysis-delete-title"
            aria-modal="true"
            className="body-analysis-delete-dialog"
            role="dialog"
          >
            <span className="body-analysis-delete-dialog__rail" aria-hidden="true" />
            <header>
              <span className="body-analysis-delete-dialog__icon" aria-hidden="true"><TrashIcon /></span>
              <div>
                <p>{t("bodyPhotos.deleteDialog.eyebrow")}</p>
                <h2 id="body-analysis-delete-title">
                  {t(deleteTarget.submitted_at === null
                    ? "bodyPhotos.deleteDialog.uploadTitle"
                    : "bodyPhotos.deleteDialog.analysisTitle")}
                </h2>
              </div>
            </header>
            <p id="body-analysis-delete-description" className="body-analysis-delete-dialog__description">
              {t(deleteTarget.submitted_at === null
                ? "bodyPhotos.deleteDialog.uploadBody"
                : "bodyPhotos.deleteDialog.analysisBody")}
            </p>
            <dl>
              <div>
                <dt>{t("bodyPhotos.deleteDialog.dateLabel")}</dt>
                <dd>{formatTehranDateForLocale(deleteTarget.created_at, locale)}</dd>
              </div>
              <div>
                <dt>{t("bodyPhotos.deleteDialog.statusLabel")}</dt>
                <dd>{t(`bodyPhotos.status.${deleteTarget.state}`)}</dd>
              </div>
            </dl>
            {deleteFailed !== null && (
              <AppErrorNotice
                audience="member"
                context="body_photo"
                error={deleteFailed}
                locale={i18n.resolvedLanguage === "en" ? "en" : "fa"}
                onRetry={() => void removeSession()}
              />
            )}
            <footer>
              <button
                autoFocus
                className="body-analysis-delete-dialog__cancel"
                type="button"
                disabled={deletingSessionId !== null}
                onClick={closeDeleteDialog}
              >
                {t("bodyPhotos.deleteDialog.cancel")}
              </button>
              <button
                className="body-analysis-delete-dialog__confirm"
                type="button"
                disabled={deletingSessionId !== null}
                onClick={() => void removeSession()}
              >
                {deletingSessionId !== null
                  ? t("bodyPhotos.deleteDialog.deleting")
                  : t("bodyPhotos.deleteDialog.confirm")}
              </button>
            </footer>
          </section>
        </div>
      )}
    </Container>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" />
    </svg>
  );
}
