import { useState, useSyncExternalStore } from "react";

import animation from "../../../../onboarding/F-first.gif";
import poster from "../../../../onboarding/F-first-poster.webp";
import { AppIcon } from "../../shared/AppIcon";
import type { ProductMode } from "../profile/types";

export type OnboardingLanguage = "fa" | "en";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(reducedMotionQuery);
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

function prefersReducedMotion() {
  return window.matchMedia?.(reducedMotionQuery).matches ?? false;
}

const modeCopy = {
  fa: {
    eyebrow: "شروع با مربی فیتیشن",
    title: "سلام، خوش اومدی!",
    subtitle: "قراره با هم یه برنامه مخصوص خودت بسازیم.",
    training: "برنامه تمرینی",
    nutrition: "برنامه تغذیه",
    both: "تمرین و تغذیه",
    recommended: "پیشنهاد فیتیشن برای تو",
    continue: "ادامه",
  },
  en: {
    eyebrow: "Start with your Fitician coach",
    title: "What would you like help with?",
    training: "Training plan",
    nutrition: "Nutrition plan",
    both: "Training and nutrition",
    recommended: "Fitician recommended",
    continue: "Continue",
  },
} as const;

export function ModeSelection({
  language,
  onChoose,
  disabled = false,
}: {
  language: OnboardingLanguage;
  onChoose: (mode: ProductMode) => void;
  disabled?: boolean;
}) {
  const [selected, setSelected] = useState<ProductMode | null>(null);
  const [animationFailed, setAnimationFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const reduceMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => true);
  const usePoster = reduceMotion || animationFailed;
  const noArtwork = usePoster && posterFailed;
  const text = modeCopy[language];
  const modes = [
    ["training", text.training, "dumbbell"],
    ["nutrition", text.nutrition, "nutrition"],
    ["both", text.both, "target"],
  ] as const;

  return (
    <section aria-busy={disabled} className="public-mode-selection">
      <p className="eyebrow eyebrow--accent">{text.eyebrow}</p>
      <h1 className="fitician-display">{text.title}</h1>
      {language === "fa" && <p>{modeCopy.fa.subtitle}</p>}
      <div className="onboarding-mode-hero" data-testid="onboarding-mode-hero">
        {!noArtwork && (
          <img
            alt=""
            className="onboarding-mode-hero__art"
            decoding="async"
            height={697}
            key={usePoster ? "poster" : "animation"}
            onError={() => { if (usePoster) setPosterFailed(true); else setAnimationFailed(true); }}
            src={usePoster ? poster : animation}
            width={557}
          />
        )}
        {modes.map(([mode, title, icon]) => (
          <button
            key={mode}
            className={`onboarding-mode-choice onboarding-mode-choice--${mode}`}
            data-artwork-unavailable={noArtwork || undefined}
            type="button"
            aria-label={title}
            aria-pressed={selected === mode}
            disabled={disabled}
            onClick={() => setSelected(mode)}
          >
            {noArtwork && <AppIcon name={icon} className="onboarding-mode-choice__icon" />}
            {selected === mode && <span aria-hidden="true" className="onboarding-mode-choice__check">✓</span>}
            <span className="onboarding-mode-choice__label">{title}</span>
            {mode === "both" && <span className="onboarding-mode-choice__badge">{text.recommended}</span>}
          </button>
        ))}
      </div>
      <button
        className="primary-button onboarding-mode-continue"
        disabled={disabled || selected === null}
        onClick={() => { if (selected !== null) onChoose(selected); }}
        type="button"
      >
        {text.continue}
      </button>
    </section>
  );
}
