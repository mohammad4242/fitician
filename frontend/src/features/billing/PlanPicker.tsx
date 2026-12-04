/* oxlint-disable react/only-export-components -- shared picker and its context */
import { createCorrelationId, type PlanUpgradeIntent } from "@fitician/core";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { useAuthIdentity } from "../auth/AuthContext";
import { PlanOffers } from "./PlansPage";
import type { PlanReturn } from "./planUpgrade";

type OpenPicker = (intent: Omit<PlanUpgradeIntent, "operationId"> & { operationId?: string }) => void;
const Picker = createContext<OpenPicker>(() => undefined);

export function usePlanPicker() {
  return useContext(Picker);
}

export function usePlanReturn(product: PlanUpgradeIntent["product"]) {
  const { state } = useLocation();
  const userId = useAuthIdentity();
  const returned = (state as { planReturn?: PlanReturn } | null)?.planReturn;
  return returned?.userId === userId && returned?.intent.product === product ? returned : null;
}

export function PlanPickerProvider({ children }: { children: ReactNode }) {
  const [intent, setIntent] = useState<PlanUpgradeIntent | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const userId = useAuthIdentity();
  const { i18n } = useTranslation();
  const english = i18n.resolvedLanguage === "en";

  useEffect(() => {
    if (intent === null || dialog.current === null) return;
    const element = dialog.current;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (typeof element.showModal === "function") element.showModal();
    else element.open = true;
    closeButton.current?.focus({ preventScroll: true });
    const opener = trigger.current;
    return () => {
      element.close?.();
      document.body.style.overflow = oldOverflow;
      opener?.focus({ preventScroll: true });
    };
  }, [intent]);

  return (
    <Picker.Provider value={(next) => {
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setIntent({ ...next, operationId: next.operationId ?? createCorrelationId() });
    }}>
      {children}
      {intent && (
        <dialog
          aria-labelledby="plan-picker-title"
          aria-modal="true"
          className="fitician-plan-picker"
          dir={english ? "ltr" : "rtl"}
          onCancel={(event) => { event.preventDefault(); setIntent(null); }}
          onClick={(event) => { if (event.target === event.currentTarget) setIntent(null); }}
          onKeyDown={(event) => { if (event.key === "Escape") setIntent(null); }}
          ref={dialog}
        >
          <div className="fitician-plan-picker__surface billing-page">
            <button aria-label={english ? "Close" : "بستن"} className="fitician-plan-picker__close" onClick={() => setIntent(null)} ref={closeButton} type="button">×</button>
            <PlanOffers
              embedded
              product={intent.product}
              reason={intent.reason}
              onBuy={(offer) => {
                if (userId === null) return;
                const planReturn: PlanReturn = {
                  intent, userId, search: location.search, scrollY: window.scrollY, offerCode: offer.offer_code,
                };
                setIntent(null);
                navigate(`/billing/checkout/${offer.offer_code}`, { state: { offer, planReturn } });
              }}
            />
          </div>
        </dialog>
      )}
    </Picker.Provider>
  );
}
