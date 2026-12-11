import { bilingualCopy } from "../shared/useBilingualCopy";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { formatTehranDateForLocale } from "@fitician/core";
import { useAuth } from "../features/auth/AuthContext";
import { useEntitlements } from "../features/entitlements/EntitlementContext";
import { verifyPhysicianAccess } from "../features/nutrition/api";
import { useProfile } from "../features/profile/ProfileContext";
import { ProfilePhotoAvatar } from "../features/profile/ProfilePhoto";
import { verifyCoachAccess } from "../features/workoutReviews/api";
import { AppErrorNotice } from "../shared/AppErrorNotice";
import { LanguageSwitcher } from "../shared/LanguageSwitcher";
import { AppIcon, type IconName } from "../shared/AppIcon";
import { PwaInstallCard } from "../pwa/PwaInstallCard";
import { useTheme } from "../theme/ThemeProvider";
import "./more.css";

export function MorePage() {
  const { theme, setTheme } = useTheme();
  const { i18n } = useTranslation();
  const { user, logout } = useAuth();
  const { snapshot } = useEntitlements();
  const { profile, productMode, status } = useProfile();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const [isCoach, setIsCoach] = useState(false);
  const [isPhysician, setIsPhysician] = useState(false);
  const english = i18n.resolvedLanguage === "en";
  const l = bilingualCopy(english);
  const hasTraining = productMode === undefined || productMode === null
    || productMode === "training" || productMode === "both";
  const hasNutrition = productMode === "nutrition" || productMode === "both";
  const paidAccessEnd = (snapshot?.grants ?? [])
    .filter((grant) => grant.source === "subscription" && grant.ends_at !== null)
    .map((grant) => grant.ends_at as string)
    .sort((first, second) => new Date(second).getTime() - new Date(first).getTime())[0] ?? null;

  useEffect(() => {
    let active = true;
    void verifyCoachAccess()
      .then(() => { if (active) setIsCoach(true); })
      .catch(() => undefined);
    void verifyPhysicianAccess()
      .then(() => { if (active) setIsPhysician(true); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  if (user === null) return null;
  const accountLabel = profile?.display_name ?? user.email ?? user.phone_number ?? l("کاربر فیتیشن", "Fitician member");
  const accountContact = user.email ?? user.phone_number ?? "";

  function handleLogout() {
    setBusy(true);
    setError(null);
    void logout()
      .then(() => navigate("/login", { replace: true }))
      .catch((cause: unknown) => setError(cause))
      .finally(() => setBusy(false));
  }

  return (
    <main className="more-page fitician-page">
      <div className="more-page__container">
        <header className="more-page__heading">
          <h1>{l("بیشتر", "More")}</h1>
        </header>

        <section className="more-profile-card" aria-label={l("خلاصه پروفایل", "Profile summary")}>
          <ProfilePhotoAvatar
            className="more-profile-card__avatar"
            url={user.profile_photo_url}
            label={accountLabel}
          />
          <div>
            <strong>{accountLabel}</strong>
            <span>{accountContact}</span>
          </div>
          <Link to={status === "ready" ? "/profile" : "/onboarding"}>
            {status === "ready" ? l("پروفایل", "Profile") : l("تکمیل پروفایل", "Complete profile")}
          </Link>
        </section>

        <div className="more-page__grid">
          <MoreGroup title={l("تنظیمات", "Settings")}>
            <fieldset className="more-appearance">
              <legend>{l("ظاهر برنامه", "App appearance")}</legend>
              <div className="more-appearance__options">
                {(["dark", "light"] as const).map(value => (
                  <label key={value} className="more-appearance__option">
                    <input type="radio" name="fitician-appearance" value={value}
                      checked={theme === value} onChange={() => setTheme(value)} />
                    <span><span aria-hidden="true">{theme === value ? "✓" : ""}</span>{value === "dark" ? l("تیره", "Dark") : l("روشن", "Light")}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </MoreGroup>
          <MoreGroup title={l("محصول", "Product")}>
            {hasTraining && <MoreLink to="/exercises" icon="dumbbell" title={l("کتابخانه حرکات", "Exercise library")} subtitle={l("حرکت‌ها، اجرا و نکات ایمنی", "Exercises, execution, and safety notes")} />}
            <MoreLink to="/body-progress" icon="body" title={l("تحلیل بدن", "Body Analysis")} subtitle={l("جلسه‌ها و تحلیل‌های ثبت‌شده", "Saved sessions and analyses")} />
            {hasNutrition && <MoreLink to="/food-catalogue" icon="nutrition" title={l("کاتالوگ مواد غذایی", "Food catalogue")} subtitle={l("مرجع سریع ارزش غذایی", "Fast nutrition reference")} />}
            <MoreLink to="/meal-catalogue" icon="nutrition" title={l("کاتالوگ وعده‌های غذایی", "Meal catalogue")} subtitle={l("وعده‌هایی که فیتیشن در حال حاضر پشتیبانی می‌کند", "Meals currently supported by Fitician")} />
            {hasNutrition && <MoreLink to="/nutrition-tracking" icon="target" title={l("ثبت تغذیه", "Nutrition tracking")} subtitle={l("پیگیری ساده وضعیت روز", "Simple daily check-in")} />}
          </MoreGroup>

          <MoreGroup title={l("پشتیبانی و ارتباط با ما", "Support & contact")}><MoreLink to="/support" icon="shield" title={l("مرکز راهنما", "Help Center")} subtitle={l("راهنما و راه‌های تماس", "Help and contact details")} /><MoreLink to="/support/tickets" icon="profile" title={l("تیکت‌های من", "My tickets")} subtitle={l("پیگیری درخواست و پاسخ پشتیبانی", "Requests and support replies")} /><MoreLink to="/support/new" icon="profile" title={l("ارسال درخواست", "Submit a request")} subtitle={l("کمک از تیم فیتیشن", "Get help from Fitician")} /></MoreGroup>

          <MoreGroup title={l("حساب", "Account")}>
            <MoreLink to="/profile" icon="profile" title={l("اطلاعات پروفایل", "Profile information")} subtitle={l("مشخصات و تنظیمات برنامه", "Details and plan preferences")} />
            <MoreLink to="/delete-account" icon="lock" title={l("حذف حساب", "Delete account")} subtitle={l("مدیریت درخواست حذف و مهلت بازگشت", "Manage deletion and the grace period")} />
            <MoreLink to="/privacy" icon="shield" title={l("سیاست حریم خصوصی", "Privacy policy")} subtitle={l("نحوه استفاده و کنترل داده‌ها", "How data is used and controlled")} />
            <div className="more-language-row"><div><strong>{l("زبان", "Language")}</strong><span>{l("فارسی و English", "English and فارسی")}</span></div><LanguageSwitcher /></div>
          </MoreGroup>

          {(isCoach || isPhysician || user.is_admin) && (
            <MoreGroup title={l("فضاهای تخصصی", "Workspaces")}>
              {isCoach && <MoreLink to="/coach/workouts" icon="profile" title={l("فضای مربی", "Coach workspace")} />}
              {isPhysician && <MoreLink to="/physician/nutrition" icon="profile" title={l("فضای پزشک", "Physician workspace")} />}
              {user.is_admin && <MoreLink to="/admin/support" icon="shield" title={l("پشتیبانی", "Support workspace")} />}
              {user.is_admin && <MoreLink to="/admin/training-program-templates" icon="dumbbell" title={l("کتابخانه برنامه‌های تمرینی", "Training program library")} />}
              {user.is_admin && <MoreLink to="/admin/nutrition-programs" icon="nutrition" title={l("کاتالوگ برنامه‌های غذایی", "Nutrition program catalogue")} />}
              {user.is_admin && <MoreLink to="/admin/nutrition-monitoring" icon="settings" title={l("پایش تغذیه", "Nutrition monitoring")} />}
              {user.is_admin && <MoreLink to="/admin/ai-settings" icon="settings" title={l("تنظیمات هوش مصنوعی", "AI settings")} />}
              {user.is_admin && <MoreLink to="/admin/diagnostics" icon="settings" title={l("لاگینگ و دیباگینگ", "Logging & Debugging")} />}
              {user.is_admin && <MoreLink to="/admin/billing" icon="settings" title={i18n.t("adminAccess.title")} />}
            </MoreGroup>
          )}

          {snapshot && (
            <section className="more-access-card" aria-label={l("وضعیت دسترسی", "Access status")}>
              <div>
                <p>{l("بسته فعلی", "Current package")}</p>
                <strong>{i18n.t(`entitlements.packageLabels.${snapshot.primary_package}`, snapshot.primary_package)}</strong>
                {paidAccessEnd && <span>{i18n.t("billing.accessEnds", { date: formatTehranDateForLocale(paidAccessEnd, english ? "en" : "fa-IR") })}</span>}
              </div>
              {snapshot.trial.active && snapshot.trial.ends_at && (
                <span>{l("آزمایشی تا", "Trial ends")} {formatTehranDateForLocale(snapshot.trial.ends_at, english ? "en" : "fa-IR")}</span>
              )}
              <div className="more-access-card__actions">
                <Link to="/plans">{i18n.t("billing.viewPlans")}</Link>
                <Link to="/billing/history">{i18n.t("billing.purchaseHistory")}</Link>
              </div>
            </section>
          )}
        </div>

        <PwaInstallCard />

        {error !== null && (
          <AppErrorNotice
            audience="member"
            context="auth"
            error={error}
            locale={english ? "en" : "fa"}
            onRetry={handleLogout}
          />
        )}
        <button className="more-page__logout" type="button" disabled={busy} onClick={handleLogout}>
          {busy ? l("در حال خروج…", "Signing out…") : l("خروج از حساب", "Sign out")}
        </button>
      </div>
    </main>
  );
}

function MoreGroup({ title, children }: { title: string; children: ReactNode }) {
  return <section className="more-group" aria-label={title}><h2>{title}</h2><div>{children}</div></section>;
}

function MoreLink({ to, icon, title, subtitle }: { to: string; icon: IconName; title: string; subtitle?: string }) {
  return <Link className="more-row" to={to}><span className="more-row__icon"><AppIcon name={icon} /></span><span><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span><AppIcon className="more-row__chevron" name="chevron" /></Link>;
}
