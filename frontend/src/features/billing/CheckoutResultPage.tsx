import { useAuthIdentity } from "../auth/AuthContext";
import { takePickerReturn, takePlanReturn } from "./planUpgrade";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { AppErrorNotice } from "../../shared/AppErrorNotice";
import { useEntitlements } from "../entitlements/EntitlementContext";
import { getOrder, verifyPayment, verifyTetraPayReturn } from "./api";
import "./billing.css";

export function CheckoutResultPage() {
  const { i18n, t } = useTranslation();
  const navigate = useNavigate();
  const userId = useAuthIdentity();
  const [searchParams] = useSearchParams();
  const { refresh } = useEntitlements();
  const [state, setState] = useState<"loading" | "success" | "failed" | "pending" | "expired">("loading");
  const [error, setError] = useState<unknown | null>(null);
  const english = i18n.resolvedLanguage === "en";

  const [attempt, setAttempt] = useState(0);
  const token = searchParams.get("token");
  const transactionId = searchParams.get("transaction_id");
  const orderId = searchParams.get("order_id");
  const providerReference = searchParams.get("provider_reference");

  useEffect(() => {
    let active = true;
    setError(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function restoreOrigin(verifiedOrderId: string, verified: boolean) {
      const returned = takePickerReturn(verifiedOrderId, userId, verified);
      if (returned === null) return false;
      navigate(returned.path, { replace: true, state: { planReturn: returned.context } });
      return true;
    }
    if (token === null && (transactionId === null || orderId === null)) {
      setState("failed");
      return () => { active = false; };
    }
    const verification = token !== null ? verifyTetraPayReturn(token)
      : getOrder(orderId!).then((order) => verifyPayment(order.provider, {
        transaction_id: transactionId!, provider_reference: providerReference,
      }));
    void verification.then(async (result) => {
      if (!active) return;
      if (result.verified && (token !== null || result.order_id === orderId)) {
        await refresh();
        // Keep the same idempotency key across reloads until server-confirmed completion.
        void getOrder(result.order_id)
          .then((order) => sessionStorage.removeItem(`fitician-billing-key:${order.offer_code}`))
          .catch(() => undefined);
        if (active) {
          if (restoreOrigin(result.order_id, true)) return;
          const destination = takePlanReturn(result.order_id);
          if (destination !== null) navigate(destination, { replace: true });
          else setState("success");
        }
      } else if (result.order_status === "expired") {
        if (!restoreOrigin(result.order_id, false)) setState("expired");
      } else if (["created", "pending"].includes(result.transaction_status)) {
        setState("pending");
        if (attempt < 4) timer = setTimeout(() => setAttempt((value) => value + 1), 15000);
      } else if (!restoreOrigin(result.order_id, false)) { setState("failed"); }
    }).catch((cause: unknown) => {
      if (!active) return;
      setError(cause);
      setState("pending");
    });
    return () => { active = false; clearTimeout(timer); };
  }, [navigate, orderId, providerReference, refresh, transactionId, token, attempt, userId]);

  const success = state === "success";
  return (
    <main className="billing-page fitician-page">
      <div className="billing-page__container billing-page__container--narrow">
        {state === "loading" && <p className="billing-status" role="status">{t("billing.paymentPending")}</p>}
        {error !== null && <AppErrorNotice audience="member" context="billing" error={error} locale={english ? "en" : "fa"} />}
        {state !== "loading" && (
          <section className={`billing-result billing-result--${success ? "success" : "failed"}`}>
            <p className="eyebrow eyebrow--accent">{t("billing.plans")}</p>
            <h1>{success ? t("billing.paymentSuccessful") : state === "pending" ? t("billing.paymentPending") : state === "expired" ? (english ? "The payment window expired" : "مهلت پرداخت تموم شد") : t("billing.paymentFailed")}</h1>
            <p>{success ? t("billing.accessActive") : state === "pending" ? t("billing.paymentPending") : t("billing.paymentFailed")}</p>
            <div className="billing-result__actions">
              {(state === "pending" || state === "expired") && <button className="billing-button billing-button--secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</button>}
              <Link className="billing-button billing-button--primary" to={success ? "/dashboard" : "/plans"}>
                {success ? t("common.brand") : t("billing.viewPlans")}
              </Link>
              <Link className="billing-button billing-button--secondary" to="/billing/history">
                {t("billing.purchaseHistory")}
              </Link>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
