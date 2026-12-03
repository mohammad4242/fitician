import type { BillingOfferCode, PaymentProviderCode } from "@fitician/core/billing";

import type { BillingApi } from "./billingApi";

export interface PurchaseKeyStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

type RecoveryApi = Pick<BillingApi, "createOrder" | "createCheckout" | "getPendingCheckouts" | "verifyPayment">;

export function createPaymentRecovery(api: RecoveryApi, store: PurchaseKeyStore, userId: string) {
  return {
    async begin(offer: BillingOfferCode, provider: PaymentProviderCode) {
      const key = `billing-${userId}-${provider}-${offer}`;
      let attempt = await store.get(key);
      if (!attempt) {
        attempt = `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await store.set(key, attempt);
      }
      const order = await api.createOrder({ offer_code: offer, provider, client_idempotency_key: attempt });
      if (["paid", "refunded", "cancelled", "expired", "failed"].includes(order.status)) {
        await store.set(key, "");
        return { orderStatus: order.status, checkout: null };
      }
      return {
        orderStatus: order.status,
        checkout: await api.createCheckout(order.id, { provider: order.provider }),
      };
    },
    async recover() {
      const pending = await api.getPendingCheckouts();
      const results = [];
      for (const checkout of pending.slice(0, 3)) {
        if (checkout.provider !== "tetrapay" || checkout.provider_reference === null) continue;
        results.push(await api.verifyPayment(checkout.provider, {
          transaction_id: checkout.transaction_id,
        }));
      }
      return results;
    },
  };
}
