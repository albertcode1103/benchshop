"""Shared sales customer profiles and quote delivery eligibility."""

import pytest
from fastapi.testclient import TestClient

from backend import config, database, database_upgrade
from backend.auth_routes import current_user
from backend.customer_profile_repository import (
    create_customer_profile,
    get_customer_profile,
    list_customer_profiles,
    update_customer_profile,
)
from backend.quote_repository import deliver_quote, save_quote
from backend.main import app


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    for module in (config, database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "test.db")
    database_upgrade.upgrade_database()
    with database.get_connection() as db:
        db.execute("INSERT INTO users(id, role, display_name, email, phone, phone_country) VALUES (?, ?, ?, ?, ?, ?)",
                   ("sales", "sales", "Sales", "sales@example.invalid", "13800000000", "CN"))
        db.execute("INSERT INTO users(id, role, display_name, email, phone, phone_country) VALUES (?, ?, ?, ?, ?, ?)",
                   ("customer", "customer", "Customer", "customer@example.invalid", "13900000000", "CN"))


def quote(**kwargs):
    return save_quote(
        None,
        "sales",
        "Customer quote",
        [{"kind": "tool", "name": "Tool", "quantity": 1, "price": 20}],
        20,
        **kwargs,
    )


def test_delivery_review_is_read_only_and_describes_the_claim(isolated):
    from backend import config_routes
    from backend.account_errors import AccountError

    sales = {"id": "sales", "role": "sales"}
    saved = quote(recipient_user_id="customer", customer_email="customer@example.invalid",
                  customer_phone="13900000000")
    review = config_routes.quote(saved["id"], user=sales, for_delivery=True)["delivery_review"]
    assert review["contact_matches"] is True
    assert review["claim"] == {"owner_name": "Sales", "inquiry_count": 0}
    with database.get_connection() as db:
        assert db.execute("SELECT count(*) FROM customer_claims").fetchone()[0] == 0
        db.execute("""INSERT INTO customer_inquiries
            (id,inquiry_number,source_type,created_by,idempotency_key,item_count)
            VALUES ('affected','BTI-AUDIT','cart','customer','audit-claim',1)""")
    with pytest.raises(AccountError) as conflict:
        deliver_quote(saved["id"], "sales", expected_version=saved["version"], claim_token=review["claim_token"])
    assert conflict.value.code == "QUOTE_CLAIM_CHANGED"
    updated = config_routes.quote(saved["id"], user=sales, for_delivery=True)["delivery_review"]
    assert updated["claim"]["inquiry_count"] == 1
    deliver_quote(saved["id"], "sales", expected_version=saved["version"], claim_token=updated["claim_token"])
    with database.get_connection() as db:
        assert db.execute("SELECT assigned_to FROM customer_inquiries WHERE id='affected'").fetchone()[0] == "sales"
        db.execute("UPDATE users SET phone='13900000001' WHERE id='customer'")
    after = config_routes.quote(saved["id"], user=sales, for_delivery=True)["delivery_review"]
    assert after["contact_matches"] is False
    assert after["claim"] is None


def test_shared_customer_profile_preserves_account_and_revisions(isolated):
    profile = create_customer_profile(
        created_by="sales",
        display_name="Manual customer",
        email="manual@example.invalid",
        phone="13600000000",
        address="Suzhou",
    )
    assert profile["linked_user_id"] is None
    assert list_customer_profiles(query="manual")["items"][0]["id"] == profile["id"]

    updated = update_customer_profile(
        profile["id"],
        updated_by="sales",
        display_name="Updated customer",
        email="manual@example.invalid",
        phone="13600000000",
        address="Shanghai",
        expected_version=profile["version"],
    )
    assert updated["version"] == profile["version"] + 1
    assert get_customer_profile(profile["id"])["address"] == "Shanghai"


def test_quote_persists_profile_and_recipient_and_rejects_changed_contact(isolated):
    profile = create_customer_profile(
        created_by="sales",
        display_name="Customer",
        email="customer@example.invalid",
        phone="13900000000",
        address="Suzhou",
        linked_user_id="customer",
    )
    saved = quote(
        customer_profile_id=profile["id"],
        recipient_user_id="customer",
        customer_name="Customer",
        customer_email="customer@example.invalid",
        customer_phone="13900000000",
        customer_address="Suzhou",
    )
    assert saved["customer_profile_id"] == profile["id"]
    assert saved["recipient_user_id"] == "customer"
    delivery = deliver_quote(saved["id"], "sales", expected_version=saved["version"])
    assert delivery["recipient_user_id"] == "customer"

    changed = quote(
        customer_profile_id=profile["id"],
        recipient_user_id="customer",
        customer_name="Customer",
        customer_email="other@example.invalid",
        customer_phone="13900000000",
        customer_address="Suzhou",
    )
    with pytest.raises(ValueError, match="Quote recipient contact mismatch"):
        deliver_quote(changed["id"], "sales", expected_version=changed["version"])


def test_staff_profile_api_is_shared_and_versioned(isolated):
    app.dependency_overrides[current_user] = lambda: {"id": "sales", "role": "sales"}
    client = TestClient(app)
    try:
        created = client.post("/api/v1/staff/customer-profiles", json={
            "display_name": "Shared customer", "email": "shared@example.invalid", "phone": "13700000000", "address": "Suzhou",
        })
        assert created.status_code == 201
        profile = created.json()
        listed = client.get("/api/v1/staff/customer-profiles?query=shared")
        assert listed.status_code == 200 and listed.json()["items"][0]["id"] == profile["id"]
        updated = client.put("/api/v1/staff/customer-profiles/{}".format(profile["id"]), json={
            "display_name": "Shared customer", "email": "shared@example.invalid", "phone": "13700000000", "address": "Wuxi", "version": profile["version"],
        })
        assert updated.status_code == 200
        history = client.get("/api/v1/staff/customer-profiles/{}/history".format(profile["id"]))
        assert [item["event"] for item in history.json()["items"]] == ["updated", "created"]
    finally:
        app.dependency_overrides.pop(current_user, None)
