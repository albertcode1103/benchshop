"""Reconstructed from the 0033 ownership migration and current HTTP contract.

These are new coverage, not recovered members of the historical 514-test suite.
"""
import pytest

from backend.auth_routes import current_user
from backend.database import get_connection
from backend.main import app
from tests.test_quote_history_snapshots import isolated


def actor(identity):
    app.dependency_overrides[current_user] = lambda: {
        "id": identity, "role": "admin" if identity == "admin" else "customer" if identity == "customer" else "sales",
    }


def profile(client, owner="a", **fields):
    actor(owner)
    response = client.post("/api/v1/staff/customer-profiles", json={
        "display_name": "Private customer", "email": "customer@example.invalid", **fields,
    })
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize("viewer,expected", [("a", 200), ("b", 404), ("admin", 200), ("customer", 403)])
def test_profile_detail_and_history_do_not_leak_to_other_sales(isolated, viewer, expected):
    saved = profile(isolated)
    actor(viewer)
    for suffix in ("", "/history"):
        response = isolated.get(f"/api/v1/staff/customer-profiles/{saved['id']}{suffix}")
        assert response.status_code == expected
        if expected != 200:
            assert "Private customer" not in response.text


def test_search_counts_and_account_links_are_scoped_to_owner(isolated):
    first = profile(isolated, linked_user_id="customer")
    second = profile(isolated, "b", linked_user_id="customer")
    for owner, expected in [("a", {first["id"]}), ("b", {second["id"]}), ("admin", {first["id"], second["id"]})]:
        actor(owner)
        result = isolated.get("/api/v1/staff/customer-profiles", params={"query": "Private", "linked_user_id": "customer"}).json()
        assert result["total"] == len(expected)
        assert {item["id"] for item in result["items"]} == expected
    actor("a")
    duplicate = isolated.post("/api/v1/staff/customer-profiles", json={"display_name": "Duplicate", "linked_user_id": "customer"})
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "CUSTOMER_PROFILE_ACCOUNT_EXISTS"
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM customer_profiles").fetchone()[0] == 2
        assert db.execute("SELECT COUNT(*) FROM customer_profile_revisions").fetchone()[0] == 2


def test_foreign_edit_and_stale_edit_preserve_profile_and_history(isolated):
    saved = profile(isolated)
    url = f"/api/v1/staff/customer-profiles/{saved['id']}"
    payload = {"display_name": "Changed", "version": saved["version"]}
    actor("b")
    assert isolated.put(url, json=payload).status_code == 404
    actor("a")
    changed = isolated.put(url, json=payload)
    assert changed.status_code == 200
    stale = isolated.put(url, json={**payload, "display_name": "Stale overwrite"})
    assert stale.status_code == 409
    assert isolated.get(url).json()["display_name"] == "Changed"
    assert len(isolated.get(url + "/history").json()["items"]) == 2


def test_quote_cannot_bind_another_sales_profile_but_admin_can(isolated):
    saved = profile(isolated)
    payload = {"title": "Private binding", "items": [{"kind": "tool", "name": "Tool", "quantity": 1, "price": 10}],
               "customer_profile_id": saved["id"], "customer_mode": "search"}
    actor("b")
    denied = isolated.post("/api/v1/quotes", json=payload)
    assert denied.status_code == 422
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM commerce_quotes").fetchone()[0] == 0
    actor("admin")
    accepted = isolated.post("/api/v1/quotes", json=payload)
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["customer_profile_id"] == saved["id"]
    assert accepted.json()["customer_mode"] == "search"
