import type { BillingOfferCode, PaymentProviderCode } from "@fitician/core/billing";

import type { BillingApi } from "./billingApi";

export function externalBillingAllowed(platform: string, enabled: boolean, distribution: string): boolean {
  return platform === "android" && enabled && distribution === "direct";
}

export interface PurchaseKeyStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

type RecoveryApi = Pick<BillingApi, "createOrder" | "createCheckout" | "getPendingCheckouts" | "verifyPayment">;

export function createPaymentRecovery(api: RecoveryApi, store: PurchaseKeyStore, userId: string) {
  return {
    async begin(offer: BillingOfferCode, provider: PaymentProviderCode) {
      const key = `billing-${userId}-${provider}-${offer}`;
      const legacyKey = provider === "tetrapay" ? `billing-${userId}-${offer}` : null;
      let attempt = await store.get(key);
      if (!attempt) {
        const previousAttempt = legacyKey === null ? null : await store.get(legacyKey);
        attempt = previousAttempt || `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await store.set(key, attempt);
        if (previousAttempt && legacyKey !== null) await store.set(legacyKey, "");
      }
      const order = await api.createOrder({ offer_code: offer, provider, client_idempotency_key: attempt });
      if (["paid", "refunded", "cancelled", "expired", "failed"].includes(order.status)) {
        if (legacyKey !== null && await store.get(legacyKey)) await store.set(legacyKey, "");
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
