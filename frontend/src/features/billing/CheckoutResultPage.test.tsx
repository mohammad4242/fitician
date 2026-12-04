import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

import "../../i18n";

const billingApi = vi.hoisted(() => ({
  getOrder: vi.fn(),
  verifyPayment: vi.fn(),
  verifyTetraPayReturn: vi.fn(),
}));
const entitlementState = vi.hoisted(() => ({ refresh: vi.fn(async () => undefined) }));

vi.mock("./api", () => billingApi);
vi.mock("../auth/AuthContext", () => ({ useAuthIdentity: () => "member-1" }));
vi.mock("../entitlements/EntitlementContext", () => ({
  useEntitlements: () => ({
    snapshot: null,
    loading: false,
    error: null,
    refresh: entitlementState.refresh,
    retry: vi.fn(),
    hasEntitlement: () => false,
    quotaFor: () => null,
  }),
}));

import { CheckoutResultPage } from "./CheckoutResultPage";

beforeEach(() => {
  sessionStorage.clear();
  billingApi.verifyPayment.mockReset();
  billingApi.verifyTetraPayReturn.mockReset();
  billingApi.getOrder.mockReset();
  billingApi.getOrder.mockResolvedValue({ provider: "fake" });
  entitlementState.refresh.mockClear();
});

it("ignores callback status and verifies the token on the server", async () => {
  billingApi.verifyTetraPayReturn.mockResolvedValue({
    verified: false, transaction_status: "pending", order_status: "pending",
  });
  render(
    <MemoryRouter initialEntries={["/billing/checkout-result?token=provider-token&status=paid"]}>
      <CheckoutResultPage />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("heading", { name: "پرداخت در انتظار تأیید" })).toBeInTheDocument();
  expect(billingApi.verifyTetraPayReturn).toHaveBeenCalledWith("provider-token");
  expect(entitlementState.refresh).not.toHaveBeenCalled();
});

it("refreshes entitlements only after verified payment", async () => {
  billingApi.verifyPayment.mockResolvedValue({
    order_id: "order-1",
    transaction_id: "transaction-1",
    transaction_status: "verified",
    order_status: "paid",
    verified: true,
    access_grant_id: "grant-1",
  });

  render(<MemoryRouter initialEntries={["/billing/result?order_id=order-1&transaction_id=transaction-1&provider_reference=ref"]}><CheckoutResultPage /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "پرداختت تأیید شد" })).toBeInTheDocument();
  await waitFor(() => expect(entitlementState.refresh).toHaveBeenCalledOnce());
  expect(billingApi.getOrder).toHaveBeenCalledWith("order-1");
  expect(billingApi.verifyPayment).toHaveBeenCalledWith("fake", {
    transaction_id: "transaction-1",
    provider_reference: "ref",
  });
});

it("does not refresh entitlements after a failed payment", async () => {
  billingApi.verifyPayment.mockResolvedValue({
    order_id: "order-1",
    transaction_id: "transaction-1",
    transaction_status: "failed",
    order_status: "failed",
    verified: false,
    access_grant_id: null,
  });

  render(<MemoryRouter initialEntries={["/billing/result?order_id=order-1&transaction_id=transaction-1"]}><CheckoutResultPage /></MemoryRouter>);

  expect(await screen.findByRole("heading", { name: "پرداختت انجام نشد" })).toBeInTheDocument();
  expect(billingApi.getOrder).toHaveBeenCalledWith("order-1");
  expect(entitlementState.refresh).not.toHaveBeenCalled();
});

it("returns to the same plan only after server verification and entitlement refresh", async () => {
  sessionStorage.setItem("fitician.plan-return.order-1", "?required=nutrition.plan.generate&planId=preview-1&reason=day");
  billingApi.verifyTetraPayReturn.mockResolvedValue({
    order_id: "order-1",
    verified: true,
  });

  function ReturnedPlan() {
    const [params] = useSearchParams();
    return <p>Nutrition plan {params.get("planId")}</p>;
  }

  render(
    <MemoryRouter initialEntries={["/billing/checkout-result?token=verified-gateway-token"]}>
      <Routes>
        <Route path="/billing/checkout-result" element={<CheckoutResultPage />} />
        <Route path="/nutrition-estimate" element={<ReturnedPlan />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(await screen.findByText("Nutrition plan preview-1")).toBeInTheDocument();
  expect(entitlementState.refresh).toHaveBeenCalledOnce();
});

it.each([true, false])("restores the original page for checkout verified=%s without requiring a plan ID", async (verified) => {
  const intent = { product: "nutrition", reason: "generation", planId: null, operationId: "nutrition-order-1" };
  sessionStorage.setItem("fitician.picker-return.order-1", JSON.stringify({
    intent, userId: "member-1", search: "?section=plan", scrollY: 245, offerCode: "nutrition_4w",
  }));
  billingApi.verifyTetraPayReturn.mockResolvedValue({
    order_id: "order-1",
    verified,
    order_status: verified ? "paid" : "failed",
    transaction_status: verified ? "verified" : "failed",
  });

  function Origin() {
    const location = useLocation();
    const returned = location.state.planReturn;
    return <p>{location.search} {returned.intent.operationId} {String(returned.verified)} {returned.scrollY}</p>;
  }

  render(<MemoryRouter initialEntries={["/billing/checkout-result?token=test-token"]}><Routes>
    <Route path="/billing/checkout-result" element={<CheckoutResultPage />} />
    <Route path="/nutrition-estimate" element={<Origin />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText(`?section=plan nutrition-order-1 ${verified} 245`)).toBeInTheDocument();
  expect(entitlementState.refresh).toHaveBeenCalledTimes(verified ? 1 : 0);
  expect(sessionStorage.getItem("fitician.picker-return.order-1")).toBeNull();
});
