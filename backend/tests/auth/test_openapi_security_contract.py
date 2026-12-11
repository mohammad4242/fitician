import ast
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

from fastapi.dependencies.models import Dependant
from fastapi.routing import iter_route_contexts

from app.admin.dependencies import require_admin
from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import get_current_authentication, require_authenticated_mutation
from app.billing.dependencies import require_billing_write
from tests.auth.test_mobile_auth import ORIGIN, _password_login, _register
from tests.workout_reviews.test_review_access import _login, _user

_CONVERSATIONS = "/api/v1/program-conversations"
_ADMIN_MONITORING = "/api/v1/nutrition/admin/monitoring"


# These POST operations calculate a preview without writing a plan revision.
_READ_ONLY_POSTS = {
    f"/api/v1/nutrition/plans/{{plan_id}}/edits/{operation}/preview"
    for operation in ("remove-meal", "replace-meal", "replace-food")
}
_COOKIE_ORIGIN_GUARDS = {
    require_authenticated_mutation,
    require_billing_write,
    require_trusted_origin,
}
_MUTATIONS = {"DELETE", "PATCH", "POST", "PUT"}


def _dependency_calls(node: Dependant) -> Iterator[object]:
    yield node.call
    for dependency in node.dependencies:
        yield from _dependency_calls(dependency)


def _unsafe_runtime_calls(root: Path) -> list[str]:
    violations = []
    for path in sorted(root.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            has_unsafe_flag = any(
                isinstance(keyword.value, ast.Constant)
                and (
                    (keyword.arg == "shell" and keyword.value.value is True)
                    or (keyword.arg == "verify" and keyword.value.value is False)
                )
                for keyword in node.keywords
            )
            if (
                has_unsafe_flag
                or (isinstance(node.func, ast.Name) and node.func.id == "eval")
                or (
                    isinstance(node.func, ast.Attribute)
                    and isinstance(node.func.value, ast.Name)
                    and node.func.value.id == "pickle"
                    and node.func.attr in {"load", "loads"}
                )
            ):
                violations.append(f"{path.relative_to(root)}:{node.lineno}")
    return violations


def test_sensitive_routes_keep_bearer_authentication_in_openapi(client):
    document = client.app.openapi()
    assert document["components"]["securitySchemes"]["HTTPBearer"] == {
        "type": "http",
        "scheme": "bearer",
    }
    paths = document["paths"]
    operations = {
        (_ADMIN_MONITORING, "get"),
        ("/api/v1/nutrition/plan-bundles/{bundle_id}/select", "post"),
        (f"{_CONVERSATIONS}/{{kind}}/by-plan/{{plan_id}}", "get"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}", "get"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}", "post"),
        (f"{_CONVERSATIONS}/{{kind}}/{{review_id}}/read", "put"),
    }
    for path, method in operations:
        assert {"HTTPBearer": []} in paths[path][method]["security"]

    unguarded_cookie_routes = []
    unguarded_admin_routes = []
    for route in iter_route_contexts(client.app.routes):
        path = route.path_format
        if path not in paths or not hasattr(route, "dependant"):
            continue
        calls = set(_dependency_calls(route.dependant))
        if (path.startswith("/api/v1/admin/") or path == _ADMIN_MONITORING) and (
            require_admin not in calls
        ):
            unguarded_admin_routes.append(path)
        if get_current_authentication not in calls:
            continue
        for method in (route.methods or set()) & _MUTATIONS:
            if method == "POST" and path in _READ_ONLY_POSTS:
                continue
            if calls.isdisjoint(_COOKIE_ORIGIN_GUARDS):
                unguarded_cookie_routes.append((method, path))
            assert {"HTTPBearer": []} in paths[path][method.lower()]["security"]

    assert unguarded_admin_routes == []
    assert unguarded_cookie_routes == []
    repository = Path(__file__).resolve().parents[3]
    assert _unsafe_runtime_calls(repository / "backend/app") == []
    assert _unsafe_runtime_calls(repository / "agent-service/app") == []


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
    selection = client.post(
        f"/api/v1/nutrition/plan-bundles/{uuid4()}/select",
        json={"selected_plan_role": "budget"},
        headers=untrusted,
    )
    assert selection.status_code == 403
    assert selection.json()["detail"]["code"] == "TRUSTED_ORIGIN_REQUIRED"

    _register(client)
    tokens = _password_login(client)
    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}
    response = client.post(path, json=payload, headers=bearer)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "CONVERSATION_NOT_FOUND"
    assert client.get(_ADMIN_MONITORING, headers=bearer).status_code == 403
