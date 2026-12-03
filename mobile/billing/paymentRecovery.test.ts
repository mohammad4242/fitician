import { expect, it, vi } from "vitest";

import type { BillingApi } from "./billingApi";
import { createPaymentRecovery } from "./paymentRecovery";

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
