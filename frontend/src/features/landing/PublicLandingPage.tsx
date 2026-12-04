import { PublicDiscovery } from "../../seo/PublicDiscovery";
import "../../seo/public.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { BrandLogo } from "../../shared/BrandLogo";
import { LanguageSwitcher } from "../../shared/LanguageSwitcher";
import { IosPwaWelcome } from "./IosPwaWelcome";
import { BodyIntelligence } from "./BodyIntelligence";
import { CinematicStory } from "./CinematicStory";
import { ProcessStory } from "./ProcessStory";
import { SignupCampaignBanner } from "../campaigns/SignupCampaignBanner";
import "./publicLanding.css";
import "./landingStory.css";

function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  return reducedMotion;
}

// The synchronous head bootstrap is the single source of environment detection.
const subscribe = () => () => {};
const iosPwaSnapshot = () => document.documentElement.dataset.iosPwa === "true";
const serverSnapshot = () => false;

function subscribeToHeaderScroll(onScroll: () => void) {
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => window.removeEventListener("scroll", onScroll);
}

const headerScrollSnapshot = () => window.scrollY > 24;

export function PublicLandingPage() {
  const iosPwa = useSyncExternalStore(subscribe, iosPwaSnapshot, serverSnapshot);
  return iosPwa ? <IosPwaWelcome /> : <WebLandingPage />;
}

function WebLandingPage() {
  const { i18n, t } = useTranslation();
  const language = i18n.resolvedLanguage === "en" ? "en" : "fa";
  const reducedMotion = useReducedMotion();
  const headerScrolled = useSyncExternalStore(subscribeToHeaderScroll, headerScrollSnapshot, serverSnapshot);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <main
      className="public-landing fitician-page"
      data-language={language}
      data-reduced-motion={String(reducedMotion)}
      dir={language === "fa" ? "rtl" : "ltr"}
    >
      <header className="landing-header" data-scrolled={headerScrolled}>
        <Link
          className="landing-brand-logo"
          to="/"
          aria-label={t("common.brand")}
        >
          <BrandLogo testId="landing-brand-logo" />
          <span className="landing-brand-tagline" dir="ltr">Fit with Science</span>
        </Link>
        <nav className="landing-header__nav" aria-label={t("landing.menu.label")}>
          <a href="#how-it-works">{t("landing.menu.how")}</a>
          <a href="#body-analysis">{t("landing.menu.analysis")}</a>
          <Link to="/login">{t("landing.menu.signIn")}</Link>
        </nav>
        <div className="landing-header__actions">
          <LanguageSwitcher icon="globe" />
          <button
            className="landing-menu-button"
            type="button"
            aria-label={t(menuOpen ? "landing.menu.close" : "landing.menu.open")}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span aria-hidden="true" /><span aria-hidden="true" />
          </button>
        </div>
      </header>

      {menuOpen && (
        <aside className="landing-menu" role="dialog" aria-label={t("landing.menu.label")}>
          <button
            type="button"
            aria-label={t("landing.menu.close")}
            onClick={() => setMenuOpen(false)}
          >×</button>
          <nav>
            <a href="#how-it-works" onClick={() => setMenuOpen(false)}>{t("landing.menu.how")}</a>
            <a href="#body-analysis" onClick={() => setMenuOpen(false)}>{t("landing.menu.analysis")}</a>
            <Link to="/get-started">{t("landing.menu.build")}</Link>
            <Link to="/login">{t("landing.menu.signIn")}</Link>
          </nav>
        </aside>
      )}

      <div className="landing-campaign-slot">
        <SignupCampaignBanner surface="landing" />
      </div>

      <CinematicStory reducedMotion={reducedMotion} />
      <ProcessStory reducedMotion={reducedMotion} />
      <BodyIntelligence reducedMotion={reducedMotion} />

      <section className="landing-final" aria-labelledby="landing-final-title">
        <h2 id="landing-final-title" className="fitician-display">{t("landing.final.title")}</h2>
        <Link className="landing-primary-cta" to="/get-started">
          {t("landing.final.action")}<span aria-hidden="true">←</span>
        </Link>
      </section>
      <PublicDiscovery />
    </main>
  );
}
