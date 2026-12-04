import { expect, it, vi } from "vitest";

import type { BillingApi } from "./billingApi";
import { createPaymentRecovery, externalBillingAllowed } from "./paymentRecovery";

it("reuses the order key after a lost response and reopening the app", async () => {
  const keys = new Map<string, string>();
  const store = {
    get: async (key: string) => keys.get(key) ?? null,
    set: async (key: string, value: string) => { keys.set(key, value); },
  };
  const createOrder = vi.fn<BillingApi["createOrder"]>()
    .mockRejectedValueOnce(new Error("Order response lost"))
    .mockResolvedValue({ id: "original-order", provider: "tetrapay", status: "pending" } as Awaited<ReturnType<BillingApi["createOrder"]>>);
  const api = {
    createOrder,
    createCheckout: vi.fn<BillingApi["createCheckout"]>(),
    getPendingCheckouts: vi.fn<BillingApi["getPendingCheckouts"]>(),
    verifyPayment: vi.fn<BillingApi["verifyPayment"]>(),
  };
  await expect(createPaymentRecovery(api, store, "member").begin("training_4w", "tetrapay"))
    .rejects.toThrow("Order response lost");

  await createPaymentRecovery(api, store, "member").begin("training_4w", "tetrapay");
  expect(createOrder.mock.calls[0]?.[0]).toEqual(createOrder.mock.calls[1]?.[0]);
  expect(api.createCheckout).toHaveBeenCalledWith("original-order", { provider: "tetrapay" });
});

it("resumes a direct checkout created by the previous Android release", async () => {
  const legacyKey = "billing-member-training_4w";
  const scopedKey = "billing-member-tetrapay-training_4w";
  const keys = new Map([[legacyKey, "pending-purchase-key"]]);
  const store = {
    get: async (key: string) => keys.get(key) ?? null,
    set: async (key: string, value: string) => { keys.set(key, value); },
  };
  const api = {
    createOrder: vi.fn<BillingApi["createOrder"]>()
      .mockResolvedValue({ id: "original-order", provider: "tetrapay", status: "pending" } as Awaited<ReturnType<BillingApi["createOrder"]>>),
    createCheckout: vi.fn<BillingApi["createCheckout"]>(),
    getPendingCheckouts: vi.fn<BillingApi["getPendingCheckouts"]>(),
    verifyPayment: vi.fn<BillingApi["verifyPayment"]>(),
  };

  await createPaymentRecovery(api, store, "member").begin("training_4w", "tetrapay");

  expect(api.createOrder).toHaveBeenCalledWith({
    offer_code: "training_4w", provider: "tetrapay", client_idempotency_key: "pending-purchase-key",
  });
  expect(keys.get(scopedKey)).toBe("pending-purchase-key");
  expect(keys.get(legacyKey)).toBe("");
});

it("keeps store builds and iOS closed", () => {
  expect(externalBillingAllowed("android", true, "direct")).toBe(true);
  for (const args of [["ios", true, "direct"], ["android", true, "store"], ["android", false, "direct"]] as const) {
    expect(externalBillingAllowed(args[0], args[1], args[2])).toBe(false);
  }
});

it("reuses a persisted purchase key after app termination", async () => {
  const saved = new Map<string, string>();
  const store = { get: async (key: string) => saved.get(key) ?? null, set: async (key: string, value: string) => { saved.set(key, value); } };
  const api = {
    createOrder: vi.fn().mockResolvedValue({ id: "order-1", provider: "tetrapay" }),
    createCheckout: vi.fn().mockResolvedValue({ order_id: "order-1" }),
    getPendingCheckouts: vi.fn().mockResolvedValue([{provider: "tetrapay", transaction_id: "tx-1", provider_reference: "token"}]),
    verifyPayment: vi.fn().mockResolvedValue({verified: true}),
  };
  await createPaymentRecovery(api as never, store, "user-1").begin("training_4w", "tetrapay");
  await createPaymentRecovery(api as never, store, "user-1").begin("training_4w", "tetrapay");
  expect(api.createOrder.mock.calls[0][0].client_idempotency_key).toBe(api.createOrder.mock.calls[1][0].client_idempotency_key);
  const recovered = await createPaymentRecovery(api as never, store, "user-1").recover();
  expect(recovered[0]?.verified).toBe(true);
  expect(api.verifyPayment).toHaveBeenCalledWith("tetrapay", { transaction_id: "tx-1" });
});
