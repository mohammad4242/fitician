import type {
  BillingCheckout,
  BillingPaymentResult,
} from "@fitician/core/billing";

import type { BillingApi } from "./billingApi";

export type PurchaseBillingApi = Pick<BillingApi, "verifyPayment">;
export type ExternalCheckoutOpener = (url: string) => Promise<unknown>;

export interface PurchaseService {
  completeCheckout(checkout: BillingCheckout): Promise<BillingPaymentResult | null>;
}

function isTetraPayCheckoutUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      && (!parsed.port || parsed.port === "443")
      && ["tetra98.com", "tetrapay.online"].some((domain) =>
        parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export function createPurchaseService(
  api: PurchaseBillingApi,
  openExternal?: ExternalCheckoutOpener,
): PurchaseService {
  return {
    async completeCheckout(checkout) {
      if (checkout.checkout_kind === "native") return null;
      if (checkout.provider === "tetrapay" && (!checkout.checkout_url || !isTetraPayCheckoutUrl(checkout.checkout_url))) {
        throw new Error("Invalid TetraPay checkout destination");
      }
      if (checkout.checkout_url?.match(/^https?:\/\//i)) {
        if (openExternal === undefined) throw new Error("An external checkout opener is required");
        await openExternal(checkout.checkout_url);
        return null;
      }
      if (checkout.provider_reference === null) {
        throw new Error("A local checkout requires a normalized provider reference");
      }
      return api.verifyPayment(checkout.provider, {
        provider_reference: checkout.provider_reference,
        transaction_id: checkout.transaction_id,
      });
    },
  };
}
