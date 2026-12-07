import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, StyleSheet, Switch, Text, View } from "react-native";
import { File } from "expo-file-system";

import {
  ApiError,
  resolveAppError,
  resolvePhotoAnalysisFeedback,
  type PhotoAnalysisFeedback,
  type PhotoAnalysisFeedbackAction,
} from "@fitician/core";
import type {
  BodyAnalysis,
  BodyPhotoPurpose,
  BodyPhotoSession,
  BodyPhotoView,
} from "@fitician/core/body-photos";
import type { Sex } from "@fitician/core/profile";

import { useMobileAuth } from "../auth/MobileAuthProvider";
import { useMobileEntitlements } from "../entitlements/EntitlementProvider";
import { connectivityMonitor, type ConnectivityStatus } from "../platform/connectivity";
import { Button, Card, Notice, PageHeading, Sheet, Skeleton } from "../ui/components";
import { Screen } from "../ui/layout";
import { PhotoAnalysisFeedbackNotice } from "../ui/PhotoAnalysisFeedbackNotice";
import { fiticianTokens } from "../ui/tokens";
import { BodyAnalysisRequirements } from "./BodyAnalysisRequirements";
import { BodyAnalysisAccessNotice } from "./BodyAnalysisAccessNotice";
import {
  BODY_PHOTO_VIEWS,
  createBodyPhotoFlowDraft,
  reconcileBodyPhotoFlowDraft,
  type BodyPhotoFlowDraft,
} from "./bodyPhotoFlow";
import { createBodyPhotoApi } from "./bodyPhotoApi";
import { SecureBodyPhotoDraftStore } from "./bodyPhotoDraftStore";
import { BodyPhotoCapture, PhotoClothingGuide } from "./BodyPhotoCapture";
import { bodyPhotoCopy } from "./bodyAnalysisCopy";
import { resolveBodyAnalysisAccessState } from "./bodyAnalysisAccess";
import type { BodyPhotoCapturedAsset } from "./cameraCapture";
import { createProfileApi } from "../profile/profileApi";
import {
  draftForCapturedBodyPhoto,
  isResumableBodyPhotoSession,
  nextLocalBodyPhotoView,
  pendingLocalBodyPhotoViews,
} from "./bodyPhotoWizardModel";

export interface BodyAnalysisWizardProps {
  readonly onExit: () => void;
  readonly onViewAnalysis?: (sessionId: string) => void;
  readonly purpose?: BodyPhotoPurpose;
  readonly sessionId?: string;
  readonly startFresh?: boolean;
}

type WizardPhase =
  | "capture"
  | "access_blocked"
  | "error"
  | "loading"
  | "requirements"
  | "review"
  | "starting"
  | "submitting"
  | "submitted";

type UploadProgressState = {
  readonly activeView: BodyPhotoView | null;
  readonly completed: number;
  readonly total: number;
};

const activeAnalysisStates = new Set<BodyAnalysis["status"]>([
  "queued",
  "validating",
  "analyzing",
]);

export function BodyAnalysisWizard({
  onExit,
  onViewAnalysis,
  purpose = "initial_plan",
  sessionId,
  startFresh = false,
}: BodyAnalysisWizardProps) {
  const auth = useMobileAuth();
  const entitlements = useMobileEntitlements();
  const connectivityStatus = useConnectivityStatus();
  const userId = auth.user?.id ?? null;
  const api = useMemo(
    () => createBodyPhotoApi(auth.request, auth.upload, auth.download),
    [auth.download, auth.request, auth.upload],
  );
  const profileApi = useMemo(() => createProfileApi(auth.request), [auth.request]);
  const draftStore = useMemo(() => new SecureBodyPhotoDraftStore(), []);
  const [phase, setPhase] = useState<WizardPhase>("loading");
  const [session, setSession] = useState<BodyPhotoSession | null>(null);
  const [draft, setDraft] = useState<BodyPhotoFlowDraft | null>(null);
  const [activeView, setActiveView] = useState<BodyPhotoView | null>(null);
  const [capturedAssets, setCapturedAssets] = useState<Partial<Record<BodyPhotoView, BodyPhotoCapturedAsset>>>({});
  const [analysis, setAnalysis] = useState<BodyAnalysis | null>(null);
  const [sex, setSex] = useState<Sex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<PhotoAnalysisFeedback | null>(null);
  const [operationalConsent, setOperationalConsent] = useState(false);
  const [modelTrainingConsent, setModelTrainingConsent] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [newSessionPending, setNewSessionPending] = useState(false);
  const capturedAssetsRef = useRef(capturedAssets);
  const actionLockRef = useRef(false);
  const complete = session !== null && ["front", "side", "back"].every((view) => (
    capturedAssets[view as BodyPhotoView] !== undefined
    || session.photos.some((photo) => photo.view === view)
  ));
  const bodyAnalysisQuota = entitlements.quotaFor("body_analysis.run");
  const bodyAnalysisAccessState = resolveBodyAnalysisAccessState(
    entitlements.loading && entitlements.snapshot === null,
    entitlements.hasEntitlement("body_analysis.run"),
    bodyAnalysisQuota,
  );

  useEffect(() => {
    capturedAssetsRef.current = capturedAssets;
  }, [capturedAssets]);

  useEffect(() => {
    return () => deleteCapturedAssets(capturedAssetsRef.current);
  }, []);

  useEffect(() => {
    if (userId === null) return undefined;
    let active = true;
    setPhase("loading");
    setError(null);
    void loadWizardState({
      api,
      draftStore,
      purpose,
      requestedSessionId: sessionId,
      startFresh,
      userId,
    }).then((loaded) => {
      if (!active) return;
      if (loaded.session === null) {
        setDraft(loaded.draft);
        setNewSessionPending(true);
        return;
      }
      setNewSessionPending(false);
      setSession(loaded.session);
      setOperationalConsent(loaded.session.operational_processing_consent?.granted ?? false);
      setModelTrainingConsent(loaded.session.model_training_consent?.granted ?? false);
      setDraft(loaded.draft);
      setActiveView(loaded.draft.current_view);
      setPhase(loaded.draft.current_view === null ? "review" : "capture");
    }).catch((cause: unknown) => {
      if (!active) return;
      setError(bodyPhotoWizardErrorMessage(cause));
      setPhase("error");
    });
    return () => {
      active = false;
    };
  }, [api, draftStore, purpose, sessionId, startFresh, userId]);

  useEffect(() => {
    if (!newSessionPending || session !== null) return;
    setPhase(bodyAnalysisAccessState === "allowed" ? "requirements" : "access_blocked");
  }, [bodyAnalysisAccessState, newSessionPending, session]);

  useEffect(() => {
    if (userId === null) return undefined;
    let active = true;
    void profileApi.getProfile()
      .then((profile) => {
        if (active) setSex(profile?.sex ?? null);
      })
      .catch(() => {
        if (active) setSex(null);
      });
    return () => {
      active = false;
    };
  }, [profileApi, userId]);

  useEffect(() => {
    if (phase !== "submitted" || session === null || analysis === null || !activeAnalysisStates.has(analysis.status)) {
      return undefined;
    }
    let active = true;
    const timer = setTimeout(() => {
      void api.getAnalysis(session.id)
        .then((next) => {
          if (active && next !== null) setAnalysis(next);
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [analysis, api, phase, session]);

  const updateDraft = useCallback((changes: Partial<BodyPhotoFlowDraft>) => {
    if (userId === null) return;
    setDraft((current) => {
      if (current === null) return current;
      const next = { ...current, ...changes, updated_at: Date.now() };
      void draftStore.save(userId, next);
      return next;
    });
  }, [draftStore, userId]);

  async function confirmMeasurements() {
    if (userId === null || phase === "starting" || actionLockRef.current) return;
    if (bodyAnalysisAccessState !== "allowed") {
      setPhase("access_blocked");
      return;
    }
    const offlineNow = connectivityStatus === "offline"
      || connectivityMonitor.getSnapshot().status === "offline";
    if (offlineNow) {
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: true,
        hasSentRequest: false,
      }));
      setError("انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.");
      setPhase("error");
      return;
    }
    actionLockRef.current = true;
    setPhase("starting");
    setError(null);
    setFeedback(null);
    try {
      const created = await api.createSession(purpose);
      const nextDraft = createBodyPhotoFlowDraft(purpose, created.id, created);
      await draftStore.save(userId, nextDraft);
      setSession(created);
      setDraft(nextDraft);
      setActiveView(nextDraft.current_view);
      setOperationalConsent(false);
      setModelTrainingConsent(false);
      setAnalysis(null);
      setPhase("capture");
    } catch (cause) {
      setError(bodyPhotoWizardErrorMessage(cause));
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: connectivityMonitor.getSnapshot().status === "offline",
        hasSentRequest: true,
        canPollStatus: false,
        error: cause,
      }));
      setPhase("error");
    } finally {
      actionLockRef.current = false;
    }
  }

  async function captureConfirmed(asset: BodyPhotoCapturedAsset) {
    if (session === null || draft === null || activeView === null || userId === null) return;
    const localViews = Object.keys(capturedAssets).filter(isBodyPhotoView);
    const nextView = nextLocalBodyPhotoView(session, localViews, activeView);
    const nextDraft = draftForCapturedBodyPhoto(
      draft,
      activeView,
      nextView,
    );
    const uploaded = await api.uploadPhoto(session.id, activeView, asset);
    const previous = capturedAssets[activeView];
    if (previous !== undefined && previous.uri !== asset.uri) deleteLocalFile(previous.uri);
    await draftStore.save(userId, nextDraft);
    setCapturedAssets((current) => ({ ...current, [activeView]: asset }));
    setSession(uploaded);
    setDraft(nextDraft);
    setActiveView(nextView);
    setPhase(nextView === null ? "review" : "capture");
  }

  function exitWizard() {
    deleteCapturedAssets(capturedAssetsRef.current);
    onExit();
  }

  async function checkSubmittedAnalysisStatus() {
    if (session === null || actionLockRef.current) return;
    actionLockRef.current = true;
    setFeedback(null);
    setError(null);
    try {
      const next = await api.getAnalysis(session.id);
      if (next !== null) {
        setAnalysis(next);
        setPhase("submitted");
      }
    } catch (cause) {
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        hasSentRequest: true,
        canPollStatus: true,
        error: cause,
      }));
    } finally {
      actionLockRef.current = false;
    }
  }

  async function submitAnalysis() {
    if (session === null || !complete || phase === "submitting" || actionLockRef.current) return;
    if (!operationalConsent) {
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        localCode: "consent_required",
        preservePhotoAvailable: true,
      }));
      return;
    }
    const offlineNow = connectivityStatus === "offline"
      || connectivityMonitor.getSnapshot().status === "offline";
    if (offlineNow) {
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: true,
        hasSentRequest: false,
        preservePhotoAvailable: true,
      }));
      setError("انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.");
      return;
    }
    const pendingViews = pendingLocalBodyPhotoViews(session, Object.keys(capturedAssets).filter(isBodyPhotoView));
    actionLockRef.current = true;
    setPhase("submitting");
    setError(null);
    setFeedback(null);
    setUploadProgress({ activeView: null, completed: 0, total: pendingViews.length });
    let currentSession = session;
    let submittedSession = false;
    try {
      for (const [index, view] of pendingViews.entries()) {
        const asset = capturedAssets[view];
        if (asset === undefined) continue;
        setUploadProgress({ activeView: view, completed: index, total: pendingViews.length });
        currentSession = await api.uploadPhoto(currentSession.id, view, asset);
        setSession(currentSession);
        setUploadProgress({ activeView: null, completed: index + 1, total: pendingViews.length });
      }
      if (!["front", "side", "back"].every((view) => currentSession.photos.some((photo) => photo.view === view))) {
        throw new Error("Three cropped body photos are required");
      }
      const submitted = await api.submitSession(
        currentSession.id,
        operationalConsent,
        modelTrainingConsent,
      );
      submittedSession = true;
      setSession(submitted);
      const started = await api.startAnalysis(submitted.id, true);
      setAnalysis(started);
      setUploadProgress(null);
      setPhase("submitted");
    } catch (cause) {
      setError(bodyPhotoSubmitErrorMessage(cause));
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: connectivityMonitor.getSnapshot().status === "offline",
        hasSentRequest: true,
        canPollStatus: submittedSession,
        allowedFormats: ["JPEG", "PNG", "WebP"],
        maxFileBytes: 8 * 1024 * 1024,
        error: cause,
        preservePhotoAvailable: true,
      }));
      setUploadProgress((current) => current === null ? null : { ...current, activeView: null });
      setPhase("review");
    } finally {
      actionLockRef.current = false;
    }
  }

  async function retryAnalysis() {
    if (session === null || phase !== "submitted" || actionLockRef.current) return;
    const offlineNow = connectivityStatus === "offline"
      || connectivityMonitor.getSnapshot().status === "offline";
    if (offlineNow) {
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: true,
        hasSentRequest: false,
        preservePhotoAvailable: true,
      }));
      setError("انگار اینترنتت قطعه 📶 وصل که شدی، دوباره بزن.");
      return;
    }
    actionLockRef.current = true;
    setPhase("submitting");
    setError(null);
    setFeedback(null);
    try {
      const next = await api.retryAnalysis(session.id, true);
      setAnalysis(next);
      setPhase("submitted");
    } catch (cause) {
      setError(bodyPhotoSubmitErrorMessage(cause));
      setFeedback(resolvePhotoAnalysisFeedback({
        flow: "body_analysis",
        locale: "fa",
        platform: "mobile",
        isOffline: connectivityMonitor.getSnapshot().status === "offline",
        hasSentRequest: true,
        canPollStatus: true,
        error: cause,
        preservePhotoAvailable: true,
      }));
      setPhase("submitted");
    } finally {
      actionLockRef.current = false;
    }
  }

  function handleWizardFeedbackAction(action: PhotoAnalysisFeedbackAction) {
    switch (action.kind) {
      case "retry":
        if (phase === "submitted") {
          void retryAnalysis();
        } else if (phase === "review") {
          void submitAnalysis();
        } else if (phase === "error") {
          void confirmMeasurements();
        }
        break;
      case "check_status":
        void checkSubmittedAnalysisStatus();
        break;
      case "choose_another_photo":
        setError(null);
        setFeedback(null);
        setActiveView(action.view ?? "front");
        setPhase("capture");
        break;
      case "confirm_consent":
        setOperationalConsent(true);
        setFeedback(null);
        break;
      default:
        break;
    }
  }

  if (phase === "loading") {
    return (
      <Screen scroll={false}>
        <View style={styles.loading}>
          <Skeleton accessibilityLabel="در حال آماده‌سازی تحلیل بدن" height={32} width="64%" />
          <Skeleton accessibilityLabel="در حال آماده‌سازی تحلیل بدن" height={180} />
        </View>
      </Screen>
    );
  }

  if (phase === "access_blocked") {
    return (
      <Screen scroll={false}>
        <View style={styles.errorState}>
          <Text style={styles.eyebrow}>تحلیل بدن</Text>
          <BodyAnalysisAccessNotice quota={bodyAnalysisQuota} state={bodyAnalysisAccessState} />
          <Button label="بازگشت" onPress={exitWizard} variant="secondary" />
        </View>
      </Screen>
    );
  }

  if (phase === "error") {
    return (
      <Screen scroll={false}>
        <View style={styles.errorState}>
          <Text style={styles.eyebrow}>تحلیل بدن</Text>
          <Text style={styles.title}>نمی‌تونیم این جلسه رو ادامه بدیم</Text>
          {feedback !== null ? (
            <PhotoAnalysisFeedbackNotice
              feedback={feedback}
              onAction={handleWizardFeedbackAction}
              testID="body-wizard-error-notice"
            />
          ) : (
            <Notice message={error ?? "نتونستیم جلسه تحلیل رو آماده کنیم."} variant="danger" />
          )}
          <View style={styles.actions}>
            <Button label="شروع دوباره" onPress={() => {
              setError(null);
              setFeedback(null);
              setPhase("requirements");
            }} />
            <Button label="بازگشت" onPress={exitWizard} variant="secondary" />
          </View>
        </View>
      </Screen>
    );
  }

  if (phase === "requirements") {
    return (
      <BodyAnalysisRequirements
        onCancel={exitWizard}
        onConfirmed={() => void confirmMeasurements()}
      />
    );
  }

  if (phase === "starting") {
    return (
      <Screen scroll={false}>
        <View style={styles.loading}>
          <Skeleton accessibilityLabel="در حال ساخت نشست تحلیل بدن" height={32} width="70%" />
          <Text style={styles.body}>داریم جلسه امن تحلیل بدنت رو آماده می‌کنیم.</Text>
        </View>
      </Screen>
    );
  }

  if (phase === "submitting") {
    return (
      <SubmissionProgress
        error={error}
        onExit={exitWizard}
        progress={uploadProgress}
      />
    );
  }

  if (phase === "submitted") {
    return (
      <AnalysisSubmitted
        analysis={analysis}
        error={error}
        feedback={feedback}
        onExit={exitWizard}
        onFeedbackAction={handleWizardFeedbackAction}
        onRetry={() => void retryAnalysis()}
        onViewAnalysis={onViewAnalysis}
        sessionId={session?.id ?? null}
      />
    );
  }

  if (phase === "review") {
    return (
      <CaptureReview
        assets={capturedAssets}
        error={error}
        feedback={feedback}
        onEdit={(view) => {
          setError(null);
          setFeedback(null);
          setActiveView(view);
          setPhase("capture");
        }}
        onExit={exitWizard}
        onFeedbackAction={handleWizardFeedbackAction}
        onModelTrainingConsentChange={setModelTrainingConsent}
        onOperationalConsentChange={setOperationalConsent}
        onSubmit={() => void submitAnalysis()}
        operationalConsent={operationalConsent}
        modelTrainingConsent={modelTrainingConsent}
        session={session}
      />
    );
  }

  if (session === null || draft === null || activeView === null) {
    return null;
  }

  return (
    <Screen>
      <BodyPhotoCapture
        key={`${activeView}-${Object.keys(capturedAssets).length}`}
        completedViews={BODY_PHOTO_VIEWS.filter((view) => (
          capturedAssets[view] !== undefined
          || session.photos.some((photo) => photo.view === view)
        ))}
        initialCaptureMode={draft.capture_mode}
        initialGhostScale={draft.ghost_scale}
        initialSideProfile={draft.side_profile}
        onCancel={exitWizard}
        onCaptured={captureConfirmed}
        onGhostScaleChange={(scale) => updateDraft({ ghost_scale: scale })}
        onSideProfileChange={(nextSideProfile) => updateDraft({ side_profile: nextSideProfile })}
        sex={sex}
        view={activeView}
      />
    </Screen>
  );
}

type LoadedWizardState = {
  readonly draft: BodyPhotoFlowDraft;
  readonly session: BodyPhotoSession | null;
};

async function loadWizardState(options: {
  readonly api: ReturnType<typeof createBodyPhotoApi>;
  readonly draftStore: SecureBodyPhotoDraftStore;
  readonly purpose: BodyPhotoPurpose;
  readonly requestedSessionId?: string;
  readonly startFresh: boolean;
  readonly userId: string;
}): Promise<LoadedWizardState> {
  const storedDraft = options.startFresh
    ? null
    : await options.draftStore.load(options.userId);
  const requestedId = options.requestedSessionId?.trim() || storedDraft?.session_id || null;
  if (requestedId !== null) {
    try {
      const session = await options.api.getSession(requestedId);
      if (!isResumableBodyPhotoSession(session)) {
        await options.draftStore.clear(options.userId);
        return {
          draft: createBodyPhotoFlowDraft(options.purpose),
          session: null,
        };
      }
      const draft = reconcileBodyPhotoFlowDraft(
        storedDraft?.session_id === session.id ? storedDraft : createBodyPhotoFlowDraft(session.purpose, session.id, session),
        session,
      );
      await options.draftStore.save(options.userId, draft);
      return { draft, session };
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.status === 404) || options.requestedSessionId !== undefined) {
        throw cause;
      }
      await options.draftStore.clear(options.userId);
    }
  }

  const draft = storedDraft?.session_id === null || storedDraft === null
    ? storedDraft ?? createBodyPhotoFlowDraft(options.purpose)
    : createBodyPhotoFlowDraft(options.purpose);
  await options.draftStore.save(options.userId, draft);
  return { draft, session: null };
}

function bodyPhotoWizardErrorMessage(error: unknown): string {
  return resolveAppError(error, {
    audience: "member",
    context: "body_analysis",
    locale: "fa",
  }).message;
}

function bodyPhotoSubmitErrorMessage(error: unknown): string {
  return resolveAppError(error, {
    audience: "member",
    context: "body_photo",
    locale: "fa",
  }).message;
}

function isBodyPhotoView(value: string): value is BodyPhotoView {
  return value === "front" || value === "side" || value === "back";
}

function CaptureReview({
  assets,
  error,
  feedback,
  onEdit,
  onExit,
  onFeedbackAction,
  onModelTrainingConsentChange,
  onOperationalConsentChange,
  onSubmit,
  operationalConsent,
  modelTrainingConsent,
  session,
}: {
  readonly assets: Partial<Record<BodyPhotoView, BodyPhotoCapturedAsset>>;
  readonly error: string | null;
  readonly feedback: PhotoAnalysisFeedback | null;
  readonly onEdit: (view: BodyPhotoView) => void;
  readonly onExit: () => void;
  readonly onFeedbackAction: (action: PhotoAnalysisFeedbackAction) => void;
  readonly onModelTrainingConsentChange: (value: boolean) => void;
  readonly onOperationalConsentChange: (value: boolean) => void;
  readonly onSubmit: () => void;
  readonly operationalConsent: boolean;
  readonly modelTrainingConsent: boolean;
  readonly session: BodyPhotoSession | null;
}) {
  const [termsVisible, setTermsVisible] = useState(false);

  return (
    <Screen>
      <View style={styles.review}>
        <View style={styles.reviewBeacon}>
          <View style={styles.reviewBeaconDot} />
          <Text style={styles.reviewBeaconText}>BIOMETRIC SCAN REVIEW</Text>
        </View>
        <PageHeading
          compact
          eyebrow={bodyPhotoCopy.eyebrow}
          title={bodyPhotoCopy.reviewTitle}
        />
        <PhotoClothingGuide />
        <View
          accessibilityLabel={bodyPhotoCopy.summaryLabel}
          accessible
          style={styles.reviewGrid}
        >
          {(["front", "side", "back"] as const).map((view) => {
            const asset = assets[view];
            const uploaded = session?.photos.some((photo) => photo.view === view) === true;
            return (
              <Card key={view} style={styles.reviewCard}>
                <View style={styles.reviewMedia}>
                  {asset === undefined ? (
                    <Text style={styles.body}>{uploaded
                      ? `${viewLabel(view)} قبلاً در نشست امن ثبت شده است.`
                      : `${viewLabel(view)} در این دستگاه ثبت نشد.`}</Text>
                  ) : (
                    <Image
                      accessibilityLabel={replaceView(bodyPhotoCopy.previewAlt, viewLabel(view))}
                      resizeMode="contain"
                      source={{ uri: asset.uri }}
                      style={styles.reviewImage}
                    />
                  )}
                  <View style={styles.reviewBadge}>
                    <Text style={styles.reviewBadgeText}>✓</Text>
                  </View>
                </View>
                <Button
                  label={replaceView(bodyPhotoCopy.retake, viewLabel(view))}
                  onPress={() => onEdit(view)}
                  variant="secondary"
                />
              </Card>
            );
          })}
        </View>
        <ConsentToggle
          label={bodyPhotoCopy.processingConsentBefore}
          linkLabel={bodyPhotoCopy.processingTerms}
          onLinkPress={() => setTermsVisible(true)}
          onValueChange={onOperationalConsentChange}
          value={operationalConsent}
        />
        <ConsentToggle
          label={bodyPhotoCopy.modelTraining}
          onValueChange={onModelTrainingConsentChange}
          value={modelTrainingConsent}
        />
        <Text style={styles.bodyPhotoMuted}>{bodyPhotoCopy.modelTrainingHint}</Text>
        <Button
          disabled={!operationalConsent}
          label={bodyPhotoCopy.submit}
          onPress={onSubmit}
        />
        {feedback !== null ? (
          <PhotoAnalysisFeedbackNotice
            feedback={feedback}
            onAction={onFeedbackAction}
            testID="body-review-feedback-notice"
          />
        ) : error !== null ? <Notice message={error} variant="danger" /> : null}
        <Button label={bodyPhotoCopy.close} onPress={onExit} variant="ghost" />
        {termsVisible ? (
          <Sheet
            closeLabel={bodyPhotoCopy.close}
            onClose={() => setTermsVisible(false)}
            title={bodyPhotoCopy.termsTitle}
            visible
          >
            <Text style={styles.body}>{bodyPhotoCopy.termsOptional}</Text>
            <Text style={styles.body}>{bodyPhotoCopy.termsStorage}</Text>
            <Text style={styles.body}>{bodyPhotoCopy.termsNoDiagnosis}</Text>
            <Text style={styles.body}>{bodyPhotoCopy.termsTraining}</Text>
          </Sheet>
        ) : null}
      </View>
    </Screen>
  );
}

function ConsentToggle({
  label,
  linkLabel,
  onLinkPress,
  onValueChange,
  value,
}: {
  readonly label: string;
  readonly linkLabel?: string;
  readonly onLinkPress?: () => void;
  readonly onValueChange: (value: boolean) => void;
  readonly value: boolean;
}) {
  return (
    <View style={styles.consentRow}>
      <View style={styles.consentCopy}>
        <Text style={styles.body}>
          {label}{linkLabel !== undefined && onLinkPress !== undefined ? " " : ""}
          {linkLabel !== undefined && onLinkPress !== undefined ? (
            <Text accessibilityRole="link" onPress={onLinkPress} style={styles.termsLink}>
              {linkLabel}
            </Text>
          ) : null}
        </Text>
      </View>
      <Switch
        accessibilityLabel={linkLabel === undefined ? label : `${label} ${linkLabel}`}
        onValueChange={onValueChange}
        thumbColor={value ? fiticianTokens.colors.aqua : fiticianTokens.colors.muted}
        trackColor={{ false: fiticianTokens.colors.lineStrong, true: fiticianTokens.colors.surfaceInteractive }}
        value={value}
      />
    </View>
  );
}

function SubmissionProgress({
  error,
  onExit,
  progress,
}: {
  readonly error: string | null;
  readonly onExit: () => void;
  readonly progress: UploadProgressState | null;
}) {
  const completed = progress?.completed ?? 0;
  const total = progress?.total ?? 0;
  const retrying = progress === null;
  return (
    <Screen scroll={false}>
      <View style={styles.statusState}>
        <Text style={styles.eyebrow}>ارسال امن تحلیل بدن</Text>
        <Text style={styles.title}>{retrying ? "درخواست تحلیل دوباره در حال ارسال است" : "تصاویرت در حال ارسال است"}</Text>
        <Text style={styles.body}>
          {retrying
            ? "وضعیت آخرین نشست دوباره بررسی می‌شود."
            : "فقط نسخه‌های برش‌خورده و رمزگذاری‌شده برای نشست تحلیل ارسال می‌شوند."}
        </Text>
        <Skeleton accessibilityLabel="در حال ارسال تصاویر تحلیل بدن" height={12} />
        {total > 0 ? <Text style={styles.body}>نمایش {completed} از {total} آماده شد.</Text> : null}
        {progress?.activeView !== null && progress?.activeView !== undefined ? (
          <Text style={styles.body}>در حال ارسال نمای {viewLabel(progress.activeView)}…</Text>
        ) : null}
        {error !== null ? <Notice message={error} variant="danger" /> : null}
        <Button label="بازگشت" onPress={onExit} variant="ghost" />
      </View>
    </Screen>
  );
}

function AnalysisSubmitted({
  analysis,
  error,
  feedback,
  onExit,
  onFeedbackAction,
  onRetry,
  onViewAnalysis,
  sessionId,
}: {
  readonly analysis: BodyAnalysis | null;
  readonly error: string | null;
  readonly feedback: PhotoAnalysisFeedback | null;
  readonly onExit: () => void;
  readonly onFeedbackAction: (action: PhotoAnalysisFeedbackAction) => void;
  readonly onRetry: () => void;
  readonly onViewAnalysis?: (sessionId: string) => void;
  readonly sessionId: string | null;
}) {
  const status = analysis?.status ?? "queued";
  const failed = analysis?.status === "failed";
  const failedFeedback = failed
    ? resolvePhotoAnalysisFeedback({
      flow: "body_analysis",
      locale: "fa",
      platform: "mobile",
      serverStatus: analysis.status,
      serverErrorCode: analysis.error_code,
      serverProvider: analysis.provider,
      photoValidation: analysis.photo_validation,
    })
    : null;
  return (
    <Screen scroll={false}>
      <View style={styles.statusState}>
        <Text style={styles.eyebrow}>{bodyPhotoCopy.eyebrow}</Text>
        <Text style={styles.title}>{failed ? bodyPhotoCopy.results.analysisStatus.failed : bodyPhotoCopy.queuedTitle}</Text>
        <Text style={styles.body}>{failed ? bodyPhotoCopy.results.failedSafe : bodyPhotoCopy.queuedBody}</Text>
        {failedFeedback !== null ? (
          <PhotoAnalysisFeedbackNotice
            feedback={failedFeedback}
            onAction={onFeedbackAction}
            testID="body-submitted-failed-notice"
          />
        ) : null}
        {feedback !== null ? (
          <PhotoAnalysisFeedbackNotice
            feedback={feedback}
            onAction={onFeedbackAction}
            testID="body-submitted-action-feedback-notice"
          />
        ) : error !== null ? <Notice message={error} variant="danger" /> : null}
        {activeAnalysisStates.has(status) ? (
          <Skeleton accessibilityLabel="تحلیل بدن در حال انجام است" height={12} />
        ) : null}
        {failed ? <Button label={bodyPhotoCopy.results.retry} onPress={onRetry} /> : null}
        {!failed && sessionId !== null && onViewAnalysis !== undefined ? (
          <Button
            label={bodyPhotoCopy.results.viewAnalysis}
            onPress={() => onViewAnalysis(sessionId)}
            variant="secondary"
          />
        ) : null}
        <Button label="بازگشت به خانه" onPress={onExit} variant="secondary" />
      </View>
    </Screen>
  );
}

function viewLabel(view: BodyPhotoView): string {
  if (view === "front") return "روبه‌رو";
  if (view === "side") return "نیمرخ";
  return "پشت";
}

function replaceView(template: string, view: string): string {
  return template.replace("{{view}}", view);
}

function useConnectivityStatus(): ConnectivityStatus {
  const [status, setStatus] = useState<ConnectivityStatus>(connectivityMonitor.getSnapshot().status);
  useEffect(() => connectivityMonitor.subscribe((snapshot) => setStatus(snapshot.status)), []);
  return status;
}

function deleteCapturedAssets(
  assets: Partial<Record<BodyPhotoView, BodyPhotoCapturedAsset>>,
): void {
  const uris = new Set(
    Object.values(assets)
      .filter((asset): asset is BodyPhotoCapturedAsset => asset !== undefined)
      .map((asset) => asset.uri),
  );
  uris.forEach(deleteLocalFile);
}

function deleteLocalFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Temporary crop cleanup is best effort only.
  }
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "space-between",
  },
  body: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    lineHeight: 23,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  consentRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[3],
    justifyContent: "space-between",
  },
  consentCopy: {
    flex: 1,
  },
  errorState: {
    gap: fiticianTokens.spacing[4],
    justifyContent: "center",
    minHeight: 420,
  },
  eyebrow: {
    color: fiticianTokens.colors.aqua,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  loading: {
    gap: fiticianTokens.spacing[4],
    justifyContent: "center",
    minHeight: 420,
  },
  review: {
    gap: fiticianTokens.spacing[3],
    paddingBottom: fiticianTokens.spacing[6],
  },
  reviewBadge: {
    alignItems: "center",
    backgroundColor: fiticianTokens.colors.successSurface,
    borderColor: fiticianTokens.colors.success,
    borderRadius: fiticianTokens.radii.pill,
    borderWidth: 1,
    height: 28,
    justifyContent: "center",
    position: "absolute",
    right: fiticianTokens.spacing[2],
    top: fiticianTokens.spacing[2],
    width: 28,
  },
  reviewBadgeText: {
    color: fiticianTokens.colors.success,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.sm,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
  },
  reviewCard: {
    gap: fiticianTokens.spacing[3],
  },
  reviewBeacon: {
    alignItems: "center",
    flexDirection: "row",
    gap: fiticianTokens.spacing[2],
  },
  reviewBeaconDot: {
    backgroundColor: fiticianTokens.colors.aqua,
    borderRadius: fiticianTokens.radii.pill,
    height: 7,
    width: 7,
  },
  reviewBeaconText: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.displayEnglish,
    fontSize: fiticianTokens.typography.fontSize.xs,
    fontWeight: fiticianTokens.typography.fontWeight.extraBold,
    letterSpacing: 0.8,
  },
  reviewGrid: {
    gap: fiticianTokens.spacing[3],
  },
  reviewImage: {
    backgroundColor: fiticianTokens.colors.surfaceSubtle,
    borderRadius: fiticianTokens.radii.medium,
    height: 260,
    width: "100%",
  },
  reviewMedia: {
    backgroundColor: fiticianTokens.colors.canvas,
    borderRadius: fiticianTokens.radii.medium,
    minHeight: 260,
    overflow: "hidden",
    position: "relative",
  },
  bodyPhotoMuted: {
    color: fiticianTokens.colors.muted,
    fontFamily: fiticianTokens.typography.fontFamily.bodyPersian,
    fontSize: fiticianTokens.typography.fontSize.xs,
    lineHeight: 20,
    textAlign: "auto",
    writingDirection: "rtl",
  },
  termsLink: {
    color: fiticianTokens.colors.aqua,
    fontWeight: fiticianTokens.typography.fontWeight.bold,
    textDecorationLine: "underline",
  },
  statusState: {
    gap: fiticianTokens.spacing[4],
    justifyContent: "center",
    minHeight: 420,
  },
  title: {
    color: fiticianTokens.colors.ink,
    fontFamily: fiticianTokens.typography.fontFamily.displayPersian,
    fontSize: fiticianTokens.typography.fontSize.h1,
    lineHeight: 42,
    textAlign: "auto",
    writingDirection: "rtl",
  },
});
