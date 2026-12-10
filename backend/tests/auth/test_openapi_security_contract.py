from uuid import uuid4

from tests.auth.test_mobile_auth import ORIGIN, _password_login, _register
from tests.workout_reviews.test_review_access import _login, _user

_CONVERSATIONS = "/api/v1/program-conversations"
_ADMIN_MONITORING = "/api/v1/nutrition/admin/monitoring"


def test_sensitive_routes_keep_bearer_authentication_in_openapi(client):
    document = client.app.openapi()
    assert document["components"]["securitySchemes"]["HTTPBearer"] == {
        "type": "http",
        "scheme": "bearer",
    }
    paths = document["paths"]
    operations = {
        (_ADMIN_MONITORING, "get"),
        (f"{_CONVERSATIONS}/{{kind}}/by-plan/{{plan_id}}", "get"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}", "get"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}", "post"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}/read", "put"),
    }
    for path, method in operations:
        assert {"HTTPBearer": []} in paths[path][method]["security"]


def test_sensitive_operations_distinguish_cookie_origin_bearer_and_role(client, db, test_settings):
    path = f"{_CONVERSATIONS}/workout/{uuid4()}"
    payload = {"body": "Hello", "request_id": str(uuid4())}
    assert client.get(path).status_code == 401
    assert client.get(_ADMIN_MONITORING).status_code == 401

    member = _user(db)
    _login(client, db, test_settings, member)
    assert client.get(_ADMIN_MONITORING).status_code == 403
    assert client.post(path, json=payload).status_code == 403
    untrusted = {"Origin": "https://untrusted.example"}
    assert client.post(path, json=payload, headers=untrusted).status_code == 403
    assert client.put(f"{path}/read", json={"message_id": str(uuid4())}).status_code == 403
    assert client.post(path, json=payload, headers=ORIGIN).status_code == 404

    _register(client)
    tokens = _password_login(client)
    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}
    response = client.post(path, json=payload, headers=bearer)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "CONVERSATION_NOT_FOUND"
    assert client.get(_ADMIN_MONITORING, headers=bearer).status_code == 403
