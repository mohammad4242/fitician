from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.billing.enums import BillingOfferCode
from app.billing.models import BillingOfferConfig

ORIGIN = {"Origin": "http://localhost:5173"}


def purchase_preview_offer(
    client: TestClient, db: Session, offer_code: BillingOfferCode, plan_path: str
) -> None:
    db.add(
        BillingOfferConfig(
            offer_code=offer_code, price_irr=1_000_000, currency="IRR", is_active=True
        )
    )
    db.flush()
    order = client.post(
        "/api/v1/billing/orders",
        headers=ORIGIN,
        json={
            "offer_code": offer_code,
            "provider": "fake",
            "client_idempotency_key": "test-preview",
        },
    )
    assert order.status_code == 201, order.text
    checkout_path = f"/api/v1/billing/orders/{order.json()['id']}/checkout"

    def checkout():
        response = client.post(checkout_path, headers=ORIGIN, json={"provider": "fake"})
        assert response.status_code == 200, response.text
        return {key: response.json()[key] for key in ("transaction_id", "provider_reference")}

    def verify(payment):
        response = client.post(
            "/api/v1/billing/providers/fake/verify", headers=ORIGIN, json=payment
        )
        assert response.status_code == 200, response.text
        return response.json()

    pending = checkout()
    assert client.get(plan_path).json()["is_preview"]
    assert client.get(f"{plan_path}/pdf").status_code == 403
    client.app.state.billing_providers["fake"].set_outcome(pending["transaction_id"], "failed")
    assert not verify(pending)["verified"]
    assert client.get(plan_path).json()["is_preview"]

    verified = verify(checkout())
    assert verified["verified"]
    assert verified["access_grant_id"]
