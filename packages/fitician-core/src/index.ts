export const FITICIAN_CORE_VERSION = "0.1.0";

export {
  createClientDiagnosticEvent,
  createClientRequestTraceContext,
  ClientDiagnosticsQueue,
  createDiagnosticUuid,
  isClientDiagnosticEvent,
} from "./diagnostics";
export type {
  ClientDiagnosticBatch,
  ClientDiagnosticsQueueOptions,
  ClientDiagnosticErrorCode,
  ClientDiagnosticEvent,
  ClientDiagnosticPlatform,
  ClientRequestTraceContext,
} from "./diagnostics";

export {
  accessPackageCodes,
  accessPackageKinds,
  entitlementCodes,
  grantSources,
  hasEligibleNutritionPhysicianPackage,
} from "./entitlements";
export type {
  AccessGrantSummary,
  AccessPackageCode,
  AccessPackageKind,
  EntitlementCode,
  EntitlementSnapshot,
  EntitlementState,
  GrantSource,
  ProductCatalogItem,
  ProductQuotaPolicy,
  QuotaStatus,
} from "./entitlements";

export { accessCampaignKinds, campaignSurfaces } from "./campaigns";
export type {
  AccessCampaignKind,
  CampaignSurface,
  PublicSignupCampaign,
} from "./campaigns";

export {
  billingOfferCodes,
  billingOrderStatuses,
  billingTransactionStatuses,
  paymentProviderCodes,
} from "./billing";
export type {
  BillingCheckout,
  BillingOffer,
  BillingOfferCode,
  BillingOrder,
  BillingOrderStatus,
  BillingPaymentResult,
  BillingTransactionStatus,
  PaymentProviderCode,
} from "./billing";

export {
  billingCategories,
  billingPackageOrder,
  categoryForPackage,
  defaultBillingCategory,
  featuredBillingPackages,
  getBodyAnalysisQuotaEstimate,
  groupBillingOffers,
  isBillingPackageCode,
  packagesForBillingCategory,
  premiumBillingPackage,
  planProductForEntitlement,
  planUpgradeMessages,
  planUpgradeParams,
  planUpgradeReason,
} from "./billingPresentation";
export type {
  BillingCategory,
  BillingPackageCode,
  BodyAnalysisQuotaEstimate,
  PlanProduct,
  PlanUpgradeReason,
  PlanUpgradeIntent,
} from "./billingPresentation";

export type { components, paths, webhooks } from "./generated/api";
export { localIsoDate, resolvedIanaTimeZone } from "./local-date";
export {
  FITICIAN_WEEKDAY_LABELS_FA,
  IRAN_TIME_ZONE,
  PERSIAN_MONTH_NAMES_FA,
  PERSIAN_CALENDAR_LOCALE,
  daysInJalaliMonth,
  fiticianWeekdayFromIsoDate,
  formatIsoDate,
  formatPersianDate,
  formatPersianDateWithWeekday,
  formatPersianWeekday,
  formatTehranDate,
  formatTehranDateForLocale,
  formatTehranDateTime,
  formatTehranDateTimeForLocale,
  formatTehranTime,
  formatTehranTimeForLocale,
  isValidJalaliDate,
  isoDateToJalaliParts,
  isoTimestampToTehranJalaliParts,
  jalaliPartsToIsoDate,
  tehranJalaliDateTimeToIso,
} from "./iran-calendar";
export type { JalaliDateParts, JalaliDateTimeParts } from "./iran-calendar";
export type {
  NutritionPlanStartRequest,
  NutritionTimelineState,
  ProgramTimelineToday,
  TimezoneResponse,
  TimezoneUpdateRequest,
  TimelineNutrition,
  TimelineWorkout,
  TimelineWorkoutSession,
  WorkoutCycleSessionRescheduleRequest,
  WorkoutCycleSessionStatus,
  WorkoutCycleStartRequest,
  WorkoutTimelineState,
} from "./program-timeline";
export {
  formatPrescriptionTarget,
  formatTomanInput,
  irrToRoundedToman,
  irrToToman,
  roundToTenThousandToman,
  tomanToIrr,
} from "./formatters";
export {
  GHOST_BACK_PRIVACY_CUT_RATIO,
  GHOST_PRIVACY_CUT_RATIO,
  GHOST_SIDE_PRIVACY_CUT_RATIO,
  clampGhostScale,
  getGhostGeometry,
  ghostAssetCalibrationForView,
  ghostAssetVisibleTopRatioForView,
  ghostPrivacyCutRatioForView,
  ghostPrivacyLineGeometry,
  isPointInZone,
  pointZoneDistance,
  transformGhostPoint,
  transformGhostZone,
} from "./body-ghost";
export type {
  GhostAssetCalibration,
  GhostPoint,
  GhostPrivacyLine,
  GhostOverlayVariant,
  GhostViewGeometry,
  GhostZone,
} from "./body-ghost";
export { normalizeBodySegmentationMask } from "./body-photos";
export type { BodySegmentationMask } from "./body-photos";
export {
  GHOST_SCALE_MAX,
  GHOST_SCALE_MIN,
  GHOST_SCALE_STEP,
  PHOTO_SCALE_MAX,
  PHOTO_SCALE_MIN,
  PHOTO_SCALE_STEP,
  stepGhostScale,
} from "./body-ghost-scale";
export {
  GHOST_EDITOR_DEFAULT_TRANSFORM,
  GHOST_EDITOR_OUTPUT,
  GHOST_EDITOR_TOLERANCE,
  clampGhostPhotoTransform,
  containImageRect,
  createGhostPhotoRenderPlan,
  isGhostFramingWithinTolerance,
  privacyCropSourceYForView,
} from "./body-ghost-editor";
export type {
  GhostContainedImageRect,
  GhostDisplaySize,
  GhostPhotoRenderPlan,
  GhostPhotoTransform,
} from "./body-ghost-editor";
export { validatePoseWithGhost } from "./body-ghost-pose";
export type {
  GhostPoseValidationResult,
  GhostPoseValidatorOptions,
  GhostValidationComponentScores,
  GhostValidationHardRejectCode,
  GhostValidationWarning,
  NormalizedBodyLandmark,
} from "./body-ghost-pose";
export type * from "./profile-validation";
export {
  canTransitionOnboardingState,
  createInitialOnboardingState,
  deserializeOnboardingState,
  getOnboardingSteps,
  isOnboardingState,
  serializeOnboardingState,
  transitionOnboardingState,
  OnboardingTransitionError,
} from "./onboarding";
export type {
  NutritionBasicsDraft,
  OnboardingDraftLoadResult,
  OnboardingEvent,
  OnboardingState,
  OnboardingStateStore,
  OnboardingStep,
  OnboardingTransitionErrorCode,
} from "./onboarding";
export { groupReviewQueueByRecency, groupWorkoutReviewQueue, reviewQueueWeekLabel } from "./workout-reviews";
export type {
  CoachTemplateSelection,
  ReviewProfileSummary,
  RecencyQueueGroup,
  WorkoutReviewDayDraft,
  WorkoutReviewDetail,
  WorkoutReviewDifferenceEntry,
  WorkoutReviewDraftUpdate,
  WorkoutReviewExerciseDraft,
  WorkoutReviewMemberDetail,
  WorkoutReviewQueueGroup,
  WorkoutReviewQueueItem,
  WorkoutReviewQueueTimestamp,
  WorkoutReviewQueueView,
  WorkoutReviewStatus,
} from "./workout-reviews";
export {
  reviewDisclosureDefaultExpanded,
  reviewDisclosureDefaults,
  reviewDisclosureKeys,
} from "./review-disclosures";
export type { ReviewDisclosureKey } from "./review-disclosures";
export type {
  MobileAuthTokens,
  RefreshTokenStorage,
} from "./auth";
export {
  clampNutritionProgress,
  nutritionTargetToExpenditureRatio,
  nutritionIntakeToTargetRatio,
  nutritionProgressTone,
} from "./nutrition-progress";
export type { NutritionProgressTone } from "./nutrition-progress";
export {
  ApiError,
  CORRELATION_ID_HEADER,
  TransportError,
  createCorrelationId,
  parseApiErrorPayload,
} from "./transport";
export type {
  ApiErrorObject,
  ApiErrorOptions,
  ApiErrorPayload,
  ApiValidationDetail,
  BinaryDownload,
  BinaryDownloadRequest,
  CancellationSignal,
  CursorPage,
  FiticianTransport,
  HttpMethod,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  MultipartPart,
  MultipartUploadRequest,
  Page,
  ParseApiErrorOptions,
  RequestHeaders,
  TransportErrorKind,
  TransportRequest,
} from "./transport";
export { ERROR_CATALOG, ERROR_FIELD_LABELS, resolveAppError } from "./errors";
export type {
  ErrorAudience,
  ErrorAudienceInput,
  ErrorCatalogEntry,
  ErrorContext,
  ErrorLocale,
  ErrorNetworkState,
  ErrorSeverity,
  LocalizedErrorCopy,
  ResolveAppErrorOptions,
  ResolvedAppError,
  ResolvedFieldError,
} from "./errors";

export { workoutExecutionGuidance, cardioGuidance, weightTrendPoints } from "./product-guidance";
export { createCommunicationApi, createMessageRequestId, mergeConversationLatest } from "./communication";
export type { Conversation, ProgramMessage, NotificationInbox, PersonalNotificationSettings, PersonalNotificationInput, ConversationKind, CommunicationRequest } from "./communication";

export * from "./nutrition-progress-review.js";

export { foodMeasurementBasisLabel } from "./nutrition";

export * from "./support.js";
export * from './progress.js';

export * from "./progress-presentation.js";

export { diagnosticWorkflow } from "./diagnostics";

export { createGenerationRequestKeys } from "./generationRequests";

export { safeClientException } from "./clientException";

export {
  isPhotoPickerCanceledError,
  resolvePhotoAnalysisFeedback,
} from "./photo-analysis-feedback.js";
export type {
  PhotoAnalysisFeedback,
  PhotoAnalysisFeedbackAction,
  PhotoAnalysisFeedbackActionKind,
  PhotoAnalysisFeedbackCategory,
  PhotoAnalysisFeedbackInput,
  PhotoAnalysisFlowKind,
  PhotoAnalysisPlatform,
  PhotoAnalysisValidationIssue,
  PhotoAnalysisValidationSummary,
} from "./photo-analysis-feedback.js";
