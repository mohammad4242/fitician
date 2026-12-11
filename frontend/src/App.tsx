import "./i18n";
import { SeoHead } from "./seo/SeoHead";
import { resolveAppSeo } from "./seo/appSeo";
import { lazy, Suspense, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";

import { AdminRoute } from "./features/admin/AdminRoute";
import { AuthProvider, useAuth } from "./features/auth/AuthContext";
import { ProtectedRoute } from "./features/auth/ProtectedRoute";
import { EntitlementProvider } from "./features/entitlements/EntitlementContext";
import { ProfileProvider } from "./features/profile/ProfileContext";
import { useProfile } from "./features/profile/ProfileContext";
import {
  CompletedProfileRoute,
  CoachRoute,
  GuestRoute,
  NutritionCapabilityRoute,
  OnboardingRoute,
  PhysicianRoute,
} from "./features/profile/ProfileRouteGuards";
import { AppShell } from "./shared/AppShell";
import { ThemeProvider } from "./theme/ThemeProvider";
import { PwaUpdatePrompt } from "./pwa/PwaUpdatePrompt";

const NotFound = lazy(() => import("./seo/NotFound").then(({ NotFound }) => ({ default: NotFound })));
const NotificationsPage = lazy(() => import("./features/communication/NotificationsPage").then(({ NotificationsPage }) => ({ default: NotificationsPage })));
const ConversationPage = lazy(() => import("./features/communication/ConversationPage").then(({ ConversationPage }) => ({ default: ConversationPage })));
const AdminAiSettingsPage = lazy(() => import("./features/admin/AdminAiSettingsPage").then(({ AdminAiSettingsPage }) => ({ default: AdminAiSettingsPage })));
const AdminDiagnosticsPage = lazy(() => import("./features/diagnostics/DiagnosticsPage").then(({ DiagnosticsPage }) => ({ default: DiagnosticsPage })));
const AdminAccessAuditPage = lazy(() => import("./features/accessManagement/AdminAccessAuditPage").then(({ AdminAccessAuditPage }) => ({ default: AdminAccessAuditPage })));
const AdminAccessCampaignsPage = lazy(() => import("./features/accessManagement/AdminAccessCampaignsPage").then(({ AdminAccessCampaignsPage }) => ({ default: AdminAccessCampaignsPage })));
const AdminSubscriptionCenterPage = lazy(() => import("./features/accessManagement/AdminSubscriptionCenterPage").then(({ AdminSubscriptionCenterPage }) => ({ default: AdminSubscriptionCenterPage })));
const AdminUserAccessDetailPage = lazy(() => import("./features/accessManagement/AdminUserAccessDetailPage").then(({ AdminUserAccessDetailPage }) => ({ default: AdminUserAccessDetailPage })));
const AdminUserAccessPage = lazy(() => import("./features/accessManagement/AdminUserAccessPage").then(({ AdminUserAccessPage }) => ({ default: AdminUserAccessPage })));
const AdminAccessOverviewPage = lazy(() => import("./features/accessManagement/AdminAccessOverviewPage").then(({ AdminAccessOverviewPage }) => ({ default: AdminAccessOverviewPage })));
const AdminBillingOrderDetailPage = lazy(() => import("./features/billing/AdminBillingOrderDetailPage").then(({ AdminBillingOrderDetailPage }) => ({ default: AdminBillingOrderDetailPage })));
const AdminBillingOffersPage = lazy(() => import("./features/billing/AdminBillingOffersPage").then(({ AdminBillingOffersPage }) => ({ default: AdminBillingOffersPage })));
const AdminBillingOrdersPage = lazy(() => import("./features/billing/AdminBillingOrdersPage").then(({ AdminBillingOrdersPage }) => ({ default: AdminBillingOrdersPage })));
const AdminExerciseEditPage = lazy(() => import("./features/admin/AdminExerciseEditPage").then(({ AdminExerciseEditPage }) => ({ default: AdminExerciseEditPage })));
const AdminExerciseNewPage = lazy(() => import("./features/admin/AdminExerciseNewPage").then(({ AdminExerciseNewPage }) => ({ default: AdminExerciseNewPage })));
const AdminNutritionMonitoringPage = lazy(() => import("./features/admin/AdminNutritionMonitoringPage").then(({ AdminNutritionMonitoringPage }) => ({ default: AdminNutritionMonitoringPage })));
const AdminMealCatalogueEditorPage = lazy(() => import("./features/admin/AdminMealCatalogueEditorPage").then(({ AdminMealCatalogueEditorPage }) => ({ default: AdminMealCatalogueEditorPage })));
const AdminNutritionProgramEditorPage = lazy(() => import("./features/admin/AdminNutritionProgramEditorPage").then(({ AdminNutritionProgramEditorPage }) => ({ default: AdminNutritionProgramEditorPage })));
const AdminNutritionProgramsPage = lazy(() => import("./features/admin/AdminNutritionProgramsPage").then(({ AdminNutritionProgramsPage }) => ({ default: AdminNutritionProgramsPage })));
const AdminSupplementsPage = lazy(() => import("./features/admin/AdminSupplementsPage").then(({ AdminSupplementsPage }) => ({ default: AdminSupplementsPage })));
const AdminTrainingTemplateEditorPage = lazy(() => import("./features/admin/AdminTrainingTemplateEditorPage").then(({ AdminTrainingTemplateEditorPage }) => ({ default: AdminTrainingTemplateEditorPage })));
const AdminTrainingTemplatesPage = lazy(() => import("./features/admin/AdminTrainingTemplatesPage").then(({ AdminTrainingTemplatesPage }) => ({ default: AdminTrainingTemplatesPage })));
const AdminTrainingProgramStructuresPage = lazy(() => import("./features/admin/AdminTrainingProgramStructuresPage").then(({ AdminTrainingProgramStructuresPage }) => ({ default: AdminTrainingProgramStructuresPage })));
const AdminTrainingProgramStructureEditorPage = lazy(() => import("./features/admin/AdminTrainingProgramStructureEditorPage").then(({ AdminTrainingProgramStructureEditorPage }) => ({ default: AdminTrainingProgramStructureEditorPage })));
const BillingHistoryPage = lazy(() => import("./features/billing/BillingHistoryPage").then(({ BillingHistoryPage }) => ({ default: BillingHistoryPage })));
const CheckoutPage = lazy(() => import("./features/billing/CheckoutPage").then(({ CheckoutPage }) => ({ default: CheckoutPage })));
const CheckoutResultPage = lazy(() => import("./features/billing/CheckoutResultPage").then(({ CheckoutResultPage }) => ({ default: CheckoutResultPage })));
const PlansPage = lazy(() => import("./features/billing/PlansPage").then(({ PlansPage }) => ({ default: PlansPage })));
const BodyAnalysisResultPage = lazy(() => import("./features/bodyPhotos/BodyAnalysisResultPage").then(({ BodyAnalysisResultPage }) => ({ default: BodyAnalysisResultPage })));
const BodyPhotoWizard = lazy(() => import("./features/bodyPhotos/BodyPhotoWizard").then(({ BodyPhotoWizard }) => ({ default: BodyPhotoWizard })));
const BodyProgressPage = lazy(() => import("./features/bodyPhotos/BodyProgressPage").then(({ BodyProgressPage }) => ({ default: BodyProgressPage })));
const AccountDeletionPage = lazy(() => import("./features/accountDeletion/AccountDeletionPage").then(({ AccountDeletionPage }) => ({ default: AccountDeletionPage })));
const CoachWorkoutReviewPage = lazy(() => import("./features/workoutReviews/CoachWorkoutReviewPage").then(({ CoachWorkoutReviewPage }) => ({ default: CoachWorkoutReviewPage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage").then(({ DashboardPage }) => ({ default: DashboardPage })));
const ExerciseCatalogPage = lazy(() => import("./features/exercises/ExerciseCatalogPage").then(({ ExerciseCatalogPage }) => ({ default: ExerciseCatalogPage })));
const ExerciseDetailPage = lazy(() => import("./features/exercises/ExerciseDetailPage").then(({ ExerciseDetailPage }) => ({ default: ExerciseDetailPage })));
const FoodCataloguePage = lazy(() => import("./features/nutrition/FoodCataloguePage").then(({ FoodCataloguePage }) => ({ default: FoodCataloguePage })));
const ForgotPasswordPage = lazy(() => import("./features/auth/ForgotPasswordPage").then(({ ForgotPasswordPage }) => ({ default: ForgotPasswordPage })));
const LoginPage = lazy(() => import("./features/auth/LoginPage").then(({ LoginPage }) => ({ default: LoginPage })));
const MealCataloguePage = lazy(() => import("./features/nutrition/MealCataloguePage").then(({ MealCataloguePage }) => ({ default: MealCataloguePage })));
const MorePage = lazy(() => import("./pages/MorePage").then(({ MorePage }) => ({ default: MorePage })));
const NutritionEstimatePage = lazy(() => import("./features/nutrition/NutritionEstimatePage").then(({ NutritionEstimatePage }) => ({ default: NutritionEstimatePage })));
const NutritionLabsPage = lazy(() => import("./features/nutrition/NutritionLabsPage").then(({ NutritionLabsPage }) => ({ default: NutritionLabsPage })));
const NutritionSupplementsPage = lazy(() => import("./features/nutrition/NutritionSupplementsPage").then(({ NutritionSupplementsPage }) => ({ default: NutritionSupplementsPage })));
const NutritionTrackingPage = lazy(() => import("./features/nutrition/NutritionTrackingPage").then(({ NutritionTrackingPage }) => ({ default: NutritionTrackingPage })));
const OnboardingPage = lazy(() => import("./features/profile/OnboardingPage").then(({ OnboardingPage }) => ({ default: OnboardingPage })));
const PhysicianNutritionReviewPage = lazy(() => import("./features/nutrition/PhysicianNutritionReviewPage").then(({ PhysicianNutritionReviewPage }) => ({ default: PhysicianNutritionReviewPage })));
const ProfilePage = lazy(() => import("./features/profile/ProfilePage").then(({ ProfilePage }) => ({ default: ProfilePage })));
const PublicLandingRoute = lazy(() => import("./features/landing/PublicLandingRoute").then(({ PublicLandingRoute }) => ({ default: PublicLandingRoute })));
const PublicInstallPage = lazy(() => import("./features/install/PublicInstallPage").then(({ PublicInstallPage }) => ({ default: PublicInstallPage })));
const PublicOnboardingPage = lazy(() => import("./features/publicOnboarding/PublicOnboardingPage").then(({ PublicOnboardingPage }) => ({ default: PublicOnboardingPage })));
const PrivacyPolicyPage = lazy(() => import("./features/accountDeletion/PrivacyPolicyPage").then(({ PrivacyPolicyPage }) => ({ default: PrivacyPolicyPage })));
const RegisterPage = lazy(() => import("./features/auth/RegisterPage").then(({ RegisterPage }) => ({ default: RegisterPage })));
const ResetPasswordPage = lazy(() => import("./features/auth/ResetPasswordPage").then(({ ResetPasswordPage }) => ({ default: ResetPasswordPage })));
const VerifyEmailPage = lazy(() => import("./features/auth/VerifyEmailPage").then(({ VerifyEmailPage }) => ({ default: VerifyEmailPage })));
const WorkoutPlanPage = lazy(() => import("./features/workouts/WorkoutPlanPage").then(({ WorkoutPlanPage }) => ({ default: WorkoutPlanPage })));

const AdminSupportPage = lazy(() => import("./features/support/AdminSupportPage").then(m => ({ default: m.AdminSupportPage })));
const ProgressPage = lazy(() => import("./features/progress/ProgressPage").then(m => ({default:m.ProgressPage})));
const HelpCenterPage = lazy(() => import("./features/support/SupportPages").then(m => ({ default: m.HelpCenterPage })));
const MyTicketsPage = lazy(() => import("./features/support/SupportPages").then(m => ({ default: m.MyTicketsPage })));
const NewTicketPage = lazy(() => import("./features/support/SupportPages").then(m => ({ default: m.NewTicketPage })));
const SupportTicketPage = lazy(() => import("./features/support/SupportPages").then(m => ({ default: m.SupportTicketPage })));

export function AppRoutes() {
  return <ThemeProvider><ThemedAppRoutes /></ThemeProvider>;
}
function ThemedAppRoutes() {
  const location = useLocation();
  return (
    <>
    <SeoHead seo={resolveAppSeo(location.pathname)} />
    <Routes>
      <Route path="/delete-account" element={deferred(<AccountDeletionPage />)} />
      <Route path="/support" element={deferred(<HelpCenterPage />)} />
      <Route path="/privacy" element={deferred(<PrivacyPolicyPage />)} />
      <Route path="/install" element={deferred(<PublicInstallPage />)} />
      <Route path="/verify-email" element={deferred(<VerifyEmailPage />)} />
      <Route element={<GuestRoute />}>
        <Route path="/login" element={deferred(<LoginPage />)} />
        <Route path="/register" element={deferred(<RegisterPage />)} />
        <Route path="/forgot-password" element={deferred(<ForgotPasswordPage />)} />
        <Route path="/reset-password" element={deferred(<ResetPasswordPage />)} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route path="/support/tickets" element={deferred(<MyTicketsPage />)} />
        <Route path="/support/new" element={deferred(<NewTicketPage />)} />
        <Route path="/support/tickets/:ticketId" element={deferred(<SupportTicketPage />)} />
        <Route element={<CompletedAppShellRoute />}>
        <Route path="/notifications" element={deferred(<NotificationsPage />)} />
        <Route path="/conversation/:kind/:reviewId" element={deferred(<ConversationPage />)} />
          <Route path="/plans" element={deferred(<PlansPage />)} />
          <Route path="/billing/checkout/:offerCode" element={deferred(<CheckoutPage />)} />
          <Route path="/billing/checkout-result" element={deferred(<CheckoutResultPage />)} />
          <Route path="/billing/result" element={deferred(<CheckoutResultPage />)} />
          <Route path="/billing/history" element={deferred(<BillingHistoryPage />)} />
        </Route>
        <Route element={<CoachRoute />}>
          <Route path="/coach/workouts" element={deferred(<CoachWorkoutReviewPage />)} />
        </Route>
        <Route element={<PhysicianRoute />}>
          <Route path="/physician/nutrition" element={deferred(<PhysicianNutritionReviewPage />)} />
        </Route>
        <Route element={<AdminRoute />}>
          <Route path="/admin/diagnostics" element={deferred(<AdminDiagnosticsPage />)} />
          <Route path="/admin/support" element={deferred(<AdminSupportPage />)} />
          <Route path="/admin/support/:ticketId" element={deferred(<SupportTicketPage admin />)} />
          <Route path="/admin/ai-settings" element={deferred(<AdminAiSettingsPage />)} />
          <Route path="/admin/billing" element={deferred(<AdminSubscriptionCenterPage />)}>
            <Route index element={<Navigate to="offers" replace />} />
            <Route path="overview" element={deferred(<AdminAccessOverviewPage />)} />
            <Route path="offers" element={deferred(<AdminBillingOffersPage />)} />
            <Route path="campaigns" element={deferred(<AdminAccessCampaignsPage />)} />
            <Route path="users" element={deferred(<AdminUserAccessPage />)} />
            <Route path="users/:userId" element={deferred(<AdminUserAccessDetailPage />)} />
            <Route path="orders" element={deferred(<AdminBillingOrdersPage />)} />
            <Route path="orders/:orderId" element={deferred(<AdminBillingOrderDetailPage />)} />
            <Route path="audit" element={deferred(<AdminAccessAuditPage />)} />
          </Route>
          <Route path="/admin/training-program-templates" element={deferred(<AdminTrainingTemplatesPage />)} />
          <Route path="/admin/training-program-templates/new" element={deferred(<AdminTrainingTemplateEditorPage />)} />
          <Route path="/admin/training-program-templates/:templateId/edit" element={deferred(<AdminTrainingTemplateEditorPage />)} />
          <Route path="/admin/training-program-structures" element={deferred(<AdminTrainingProgramStructuresPage />)} />
          <Route path="/admin/training-program-structures/new" element={deferred(<AdminTrainingProgramStructureEditorPage />)} />
          <Route path="/admin/training-program-structures/:structureId/edit" element={deferred(<AdminTrainingProgramStructureEditorPage />)} />
          <Route path="/admin/exercises" element={<Navigate to="/exercises" replace />} />
          <Route path="/admin/exercises/new" element={deferred(<AdminExerciseNewPage />)} />
          <Route path="/admin/exercises/:exerciseId/edit" element={deferred(<AdminExerciseEditPage />)} />
          <Route path="/admin/nutrition-supplements" element={deferred(<AdminSupplementsPage />)} />
          <Route path="/admin/nutrition-monitoring" element={deferred(<AdminNutritionMonitoringPage />)} />
          <Route path="/admin/nutrition-meals" element={<Navigate to="/meal-catalogue" replace />} />
          <Route path="/admin/nutrition-meals/new" element={deferred(<AdminMealCatalogueEditorPage />)} />
          <Route path="/admin/nutrition-meals/:mealId/edit" element={deferred(<AdminMealCatalogueEditorPage />)} />
          <Route path="/admin/nutrition-programs" element={deferred(<AdminNutritionProgramsPage />)} />
          <Route path="/admin/nutrition-programs/new" element={deferred(<AdminNutritionProgramEditorPage />)} />
          <Route path="/admin/nutrition-programs/:programId/edit" element={deferred(<AdminNutritionProgramEditorPage />)} />
        </Route>
        <Route element={<OnboardingRoute />}>
          <Route path="/onboarding" element={deferred(<OnboardingPage />)} />
        </Route>
        <Route element={<ExerciseLibraryRoute />}>
          <Route element={<CompletedAppShellRoute />}>
            <Route path="/exercises" element={deferred(<ExerciseCatalogPage />)} />
            <Route path="/exercises/:slug" element={deferred(<ExerciseDetailPage />)} />
          </Route>
        </Route>
        <Route element={<MealCatalogueRoute />}>
          <Route element={<CompletedAppShellRoute />}>
            <Route path="/meal-catalogue" element={deferred(<MealCataloguePage />)} />
          </Route>
        </Route>
        <Route element={<CompletedProfileRoute />}>
          <Route element={<CompletedAppShellRoute />}>
            <Route path="/progress" element={deferred(<ProgressPage />)} />
          <Route path="/dashboard" element={deferred(<DashboardPage />)} />
            <Route path="/more" element={deferred(<MorePage />)} />
            <Route path="/profile" element={deferred(<ProfilePage />)} />
            <Route path="/nutrition-profile" element={<NutritionProfileRoute />} />
            <Route element={<NutritionCapabilityRoute />}>
              <Route path="/nutrition-estimate" element={deferred(<NutritionEstimatePage />)} />
              <Route path="/nutrition-tracking" element={deferred(<NutritionTrackingPage />)} />
              <Route path="/nutrition-labs" element={deferred(<NutritionLabsPage />)} />
              <Route path="/nutrition-supplements" element={deferred(<NutritionSupplementsPage />)} />
              <Route path="/food-catalogue" element={deferred(<FoodCataloguePage />)} />
            </Route>
            <Route path="/body-progress" element={deferred(<BodyProgressPage />)} />
            <Route path="/body-progress/new" element={deferred(<BodyPhotoWizard />)} />
            <Route path="/body-progress/:sessionId" element={deferred(<BodyAnalysisResultPage />)} />
            <Route path="/workout-plan" element={deferred(<WorkoutPlanRoute />)} />
          </Route>
        </Route>
      </Route>
      <Route path="/" element={deferred(<PublicLandingRoute />)} />
      <Route path="/get-started" element={deferred(<PublicOnboardingPage />)} />
      <Route path="*" element={deferred(<NotFound />)} />
    </Routes>
    </>
  );
}

function CompletedAppShellRoute() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

function ExerciseLibraryRoute() {
  const { user } = useAuth();
  return user?.is_admin === true ? <Outlet /> : <CompletedProfileRoute />;
}

function MealCatalogueRoute() {
  const { user } = useAuth();
  return user?.is_admin === true ? <Outlet /> : <CompletedProfileRoute />;
}

function WorkoutPlanRoute() {
  const { profile } = useProfile();
  return <WorkoutPlanPage planDurationWeeks={profile?.plan_duration_weeks ?? 4} />;
}

function NutritionProfileRoute() {
  return <Navigate to="/profile" replace />;
}

function deferred(element: ReactNode) {
  return <Suspense fallback={<RouteLoadingFallback />}>{element}</Suspense>;
}

function RouteLoadingFallback() {
  const { t } = useTranslation();

  return (
    <main className="route-loading" role="status" aria-live="polite" aria-busy="true">
      <span className="route-loading__indicator" aria-hidden="true" />
      <span>{t("common.loading")}</span>
    </main>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <EntitlementProvider>
          <ProfileProvider>
            <AppRoutes />
            <PwaUpdatePrompt />
          </ProfileProvider>
        </EntitlementProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
