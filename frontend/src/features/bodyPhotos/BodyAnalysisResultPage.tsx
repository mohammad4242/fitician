import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";

import {
  ApiError,
  formatTehranDateTimeForLocale,
  resolvePhotoAnalysisFeedback,
  type PhotoAnalysisFeedback,
  type PhotoAnalysisFeedbackAction,
} from "@fitician/core";
import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { PhotoAnalysisFeedbackNotice } from "../../shared/PhotoAnalysisFeedbackNotice";
import {
  getBodyPhotoComparison,
  getBodyPhotoAnalysis,
  getBodyPhotoSession,
  retryBodyPhotoAnalysis,
  startBodyPhotoAnalysis,
} from "./api";
import { BodyAnalysisResult } from "./BodyAnalysisResult";
import { ProgressComparison } from "./ProgressComparison";
import type { BodyAnalysis, BodyPhotoSession } from "./types";
import "./bodyPhotos.css";

const activeAnalysisStates = new Set(["queued", "validating", "analyzing"]);

export function BodyAnalysisResultPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { sessionId } = useParams();
  const [session, setSession] = useState<BodyPhotoSession | null>(null);
  const [analysis, setAnalysis] = useState<BodyAnalysis | null>(null);
  const [comparison, setComparison] = useState<Awaited<ReturnType<typeof getBodyPhotoComparison>>>(null);
  const [comparisonError, setComparisonError] = useState<unknown | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [analysisActionError, setAnalysisActionError] = useState<unknown | null>(null);
  const [pollError, setPollError] = useState<unknown | null>(null);
  const [isOffline, setIsOffline] = useState(() => (
    typeof navigator !== "undefined" && navigator.onLine === false
  ));
  const actionLockRef = useRef(false);
  const feedbackLocale = i18n.resolvedLanguage === "en" ? "en" : "fa";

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

  const load = useCallback(async () => {
    if (sessionId === undefined) {
      setLoadError(new Error("Body analysis session id is missing"));
      setLoading(false);
      return;
    }
    setLoadError(null);
    setComparisonError(null);
    setAnalysisActionError(null);
    setPollError(null);
    try {
      const [loadedSession, loadedAnalysis, loadedComparisonResult] = await Promise.all([
        getBodyPhotoSession(sessionId),
        getBodyPhotoAnalysis(sessionId),
        getBodyPhotoComparison(sessionId)
          .then((value) => ({ value, error: null as unknown | null }))
          .catch((error: unknown) => ({
            value: null,
            error: isMissingComparison(error) ? null : error,
          })),
      ]);
      setSession(loadedSession);
      let effectiveAnalysis = loadedAnalysis;
      if (effectiveAnalysis === null && loadedSession.state === "queued") {
        try {
          effectiveAnalysis = await startBodyPhotoAnalysis(sessionId);
          setAnalysisActionError(null);
        } catch (cause: unknown) {
          setAnalysisActionError(cause);
        }
      }
      setAnalysis(effectiveAnalysis);
      setComparison(loadedComparisonResult.value);
      setComparisonError(loadedComparisonResult.error);
    } catch (cause: unknown) {
      setLoadError(cause);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (sessionId === undefined || analysis === null || !activeAnalysisStates.has(analysis.status)) {
      return;
    }
    const timer = window.setTimeout(() => {
      void getBodyPhotoAnalysis(sessionId)
        .then((next) => {
          setPollError(null);
          if (next !== null) {
            setAnalysis(next);
            if (next.normalized_result !== null) {
              void getBodyPhotoComparison(sessionId)
                .then(setComparison)
                .catch((cause: unknown) => {
                  if (!isMissingComparison(cause)) setComparisonError(cause);
                });
            }
          }
        })
        .catch((cause: unknown) => setPollError(cause));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [analysis, sessionId]);

  const checkStatusOnly = useCallback(async () => {
    if (sessionId === undefined || actionLockRef.current) return;
    actionLockRef.current = true;
    setActionBusy(true);
    try {
      const next = await getBodyPhotoAnalysis(sessionId);
      setPollError(null);
      setAnalysisActionError(null);
      if (next !== null) {
        setAnalysis(next);
        if (next.normalized_result !== null) {
          void getBodyPhotoComparison(sessionId)
            .then(setComparison)
            .catch((cause: unknown) => {
              if (!isMissingComparison(cause)) setComparisonError(cause);
            });
        }
      }
    } catch (cause: unknown) {
      setPollError(cause);
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }, [sessionId]);

  async function retry() {
    if (sessionId === undefined || actionBusy || actionLockRef.current) return;
    const offlineNow = isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offlineNow) {
      setAnalysisActionError({ name: "OfflineError", code: "OFFLINE", message: "offline" });
      return;
    }
    actionLockRef.current = true;
    setActionBusy(true);
    setPollError(null);
    try {
      const next = analysis?.status === "failed"
        ? await retryBodyPhotoAnalysis(sessionId)
        : await startBodyPhotoAnalysis(sessionId);
      setAnalysis(next);
      setAnalysisActionError(null);
      if (next.normalized_result !== null) {
        void getBodyPhotoComparison(sessionId)
          .then((value) => {
            setComparison(value);
            setComparisonError(null);
          })
          .catch((cause: unknown) => {
            if (!isMissingComparison(cause)) setComparisonError(cause);
          });
      }
    } catch (cause: unknown) {
      setAnalysisActionError(cause);
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  }

  function handleFeedbackAction(action: PhotoAnalysisFeedbackAction) {
    switch (action.kind) {
      case "retry":
        void retry();
        break;
      case "check_status":
        void checkStatusOnly();
        break;
      case "choose_another_photo":
        if (session) {
          navigate(
            action.view
              ? `/body-progress/new?sessionId=${encodeURIComponent(session.id)}&view=${action.view}`
              : "/body-progress/new",
          );
        }
        break;
      case "update_profile":
        navigate("/profile");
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

  if (loading) {
    return <main className="body-analysis-page fitician-page"><p role="status">{t("bodyPhotos.results.loading")}</p></main>;
  }
  if (loadError !== null || session === null) {
    return (
      <main className="body-analysis-page fitician-page">
        <AppErrorNotice
          audience="member"
          context="body_analysis"
          error={loadError ?? new Error("Body analysis session is unavailable")}
          locale={i18n.resolvedLanguage === "en" ? "en" : "fa"}
        />
        <button className="secondary-button" type="button" onClick={() => {
          setLoading(true);
          void load();
        }}>{t("common.retry")}</button>
      </main>
    );
  }

  const locale = i18n.resolvedLanguage === "en" ? "en" : "fa-IR";
  const sessionDate = formatTehranDateTimeForLocale(session.created_at, locale);
  const pollFeedback: PhotoAnalysisFeedback | null = pollError !== null
    ? resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      locale: feedbackLocale,
      platform: "web",
      hasSentRequest: true,
      canPollStatus: true,
      error: pollError,
      preservePhotoAvailable: true,
    })
    : null;
  const actionFeedback: PhotoAnalysisFeedback | null = analysisActionError !== null
    ? resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      locale: feedbackLocale,
      platform: "web",
      isOffline: isOffline || (typeof navigator !== "undefined" && navigator.onLine === false),
      hasSentRequest: !isOffline,
      canPollStatus: sessionId !== undefined,
      error: analysisActionError,
      preservePhotoAvailable: true,
    })
    : null;
  const failedAnalysisFeedback: PhotoAnalysisFeedback | null = analysis?.status === "failed"
    ? resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      locale: feedbackLocale,
      platform: "web",
      serverStatus: analysis.status,
      serverErrorCode: analysis.error_code,
      serverProvider: analysis.provider,
      photoValidation: analysis.photo_validation,
      preservePhotoAvailable: true,
    })
    : null;
  const queuedFeedback: PhotoAnalysisFeedback | null = analysis !== null && activeAnalysisStates.has(analysis.status)
    ? resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      locale: feedbackLocale,
      platform: "web",
      serverStatus: analysis.status,
      serverErrorCode: analysis.error_code,
      serverProvider: analysis.provider,
    })
    : null;

  return (
    <main className="body-analysis-page fitician-page">
      <header className="body-analysis-page__header">
        <p className="eyebrow eyebrow--accent">{t("bodyPhotos.eyebrow")}</p>
        <h1 className="fitician-display">{t("bodyPhotos.results.title")}</h1>
        <p>{t("bodyPhotos.results.sessionDate", { date: sessionDate })}</p>
      </header>

      {pollFeedback !== null && (
        <PhotoAnalysisFeedbackNotice
          actionDisabled={actionBusy}
          feedback={pollFeedback}
          locale={feedbackLocale}
          onAction={handleFeedbackAction}
        />
      )}
      {comparisonError !== null && (
        <AppErrorNotice
          audience="member"
          context="body_analysis"
          error={comparisonError}
          locale={feedbackLocale}
        />
      )}

      {analysis === null && analysisActionError === null && (
        <p role="status">{t("bodyPhotos.results.notStarted")}</p>
      )}
      {actionFeedback !== null && analysis?.status !== "failed" && (
        <section className="body-analysis-status body-analysis-status--failed">
          <div>
            <strong>{t("bodyPhotos.results.analysisStatus.failed")}</strong>
            <p>{t("bodyPhotos.results.failedSafe")}</p>
            <PhotoAnalysisFeedbackNotice
              actionDisabled={actionBusy}
              feedback={actionFeedback}
              locale={feedbackLocale}
              onAction={handleFeedbackAction}
              role={null}
            />
          </div>
          <button className="secondary-button" type="button" disabled={actionBusy} onClick={() => void retry()}>
            {t("bodyPhotos.results.retry")}
          </button>
        </section>
      )}
      {analysis !== null && activeAnalysisStates.has(analysis.status) && (
        <section className="body-analysis-status" role="status">
          <span className="body-analysis-spinner" aria-hidden="true" />
          <div>
            <strong>{t(`bodyPhotos.results.analysisStatus.${analysis.status}`)}</strong>
            <p>{analysis.status === "queued" && analysis.error_code === "agent_network_unavailable"
              ? queuedFeedback?.message
              : t("bodyPhotos.results.processingHelp")}</p>
          </div>
        </section>
      )}
      {analysis?.status === "failed" && failedAnalysisFeedback !== null && (
        <section className="body-analysis-status body-analysis-status--failed" role="alert">
          <div>
            <strong>{t("bodyPhotos.results.analysisStatus.failed")}</strong>
            <PhotoAnalysisFeedbackNotice
              actionDisabled={actionBusy}
              feedback={failedAnalysisFeedback}
              locale={feedbackLocale}
              onAction={handleFeedbackAction}
              role={null}
            />
            {analysis.photo_validation?.issues.map((issue) => (
              <div className="body-analysis-status__issue" key={issue.view}>
                <p>
                  <strong>{t(`bodyPhotos.views.${issue.view}`)}: </strong>
                  {issue.reasons.map((reason) => t(`bodyPhotos.results.photoValidation.${reason}`)).join(" · ")}
                </p>
                <Link
                  className="body-photo-link-button"
                  to={`/body-progress/new?sessionId=${session.id}&view=${issue.view}`}
                >
                  {t("bodyPhotos.results.editPhoto", {
                    view: t(`bodyPhotos.views.${issue.view}`),
                  })}
                </Link>
              </div>
            ))}
          </div>
          <button className="secondary-button" type="button" disabled={actionBusy} onClick={() => void retry()}>
            {t("bodyPhotos.results.retry")}
          </button>
        </section>
      )}

      {analysis !== null && <BodyAnalysisResult analysis={analysis} />}
      {comparison !== null && <ProgressComparison comparison={comparison} />}
      <details className="body-analysis-photo-details">
        <summary>{t("bodyPhotos.results.photosLabel")}</summary>
        <section className="body-analysis-photos" aria-label={t("bodyPhotos.results.photosLabel")}>
          {session.photos.map((photo) => <figure key={photo.id}><img src={photo.content_url} alt={t("bodyPhotos.results.photoAlt", { view: t(`bodyPhotos.views.${photo.view}`) })} /><figcaption>{t(`bodyPhotos.views.${photo.view}`)}</figcaption></figure>)}
        </section>
      </details>
      {analysis?.normalized_result !== null && analysis?.normalized_result !== undefined && (
        <Link className="primary-button body-analysis-plan-link" to="/workout-plan">
          {t("bodyPhotos.results.viewWorkoutPlan")}
        </Link>
      )}
    </main>
  );
}

function isMissingComparison(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
