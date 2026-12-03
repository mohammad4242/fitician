import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { AppIcon } from "../../shared/AppIcon";
import { BrandLogo } from "../../shared/BrandLogo";

const BackSlot = createContext<HTMLDivElement | null | undefined>(undefined);

export function OnboardingHeader({
  brandLabel,
  brandTestId,
  children,
  note,
  actions,
  linkHome = true,
}: {
  brandLabel: string;
  brandTestId: string;
  children?: ReactNode;
  note?: string;
  actions?: ReactNode;
  linkHome?: boolean;
}) {
  const [backSlot, setBackSlot] = useState<HTMLDivElement | null>(null);
  const logo = <BrandLogo testId={brandTestId} />;

  return (
    <BackSlot.Provider value={backSlot}>
      <header className="public-onboarding__header" role="banner">
        <div className="public-onboarding__back" ref={setBackSlot} />
        {linkHome ? (
          <Link className="fitician-brand-link public-onboarding__brand" to="/" aria-label={brandLabel}>{logo}</Link>
        ) : (
          <div className="public-onboarding__brand" role="img" aria-label={brandLabel}>{logo}</div>
        )}
        {note ? <p className="public-onboarding__header-note">{note}</p> : actions}
      </header>
      {children}
    </BackSlot.Provider>
  );
}

export function OnboardingBackAction({ label, onBack }: { label: string; onBack: () => void }) {
  const slot = useContext(BackSlot);
  const button = (
    <button aria-label={label} className="guided-back-button" onClick={onBack} type="button">
      <AppIcon name="arrow" />
    </button>
  );

  if (slot === undefined) return <div className="guided-question__nav">{button}</div>;
  return slot === null ? null : createPortal(button, slot);
}
