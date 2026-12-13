"""History snapshots and access checks against a disposable migrated database."""
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader
from backend import config, database, database_upgrade
from backend.auth_routes import current_user
from backend.main import app
from backend.quote_repository import (
    save_quote, quote_history, get_quote_revision, get_quote, deliver_quote,
    get_customer_quote, archive_quote,
)


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    for module in (config, database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "test.db")
    database_upgrade.upgrade_database()
    with database.get_connection() as db:
        for identity, role in [("a", "sales"), ("b", "sales"), ("admin", "admin"), ("customer", "customer")]:
            db.execute("INSERT INTO users(id,role,display_name,email) VALUES (?,?,?,?)",
                       (identity, role, identity, identity + "@example.invalid"))
    yield TestClient(app)
    app.dependency_overrides.pop(current_user, None)


def save(title="First", **kwargs):
    return save_quote(None, "a", title, [{"kind": "tool", "name": title, "quantity": 2, "price": 20}], 40, **kwargs)


def test_save_apply_conflict_and_delivery_immutability(isolated):
    first = save(customer_email="customer@example.invalid", recipient_user_id="customer")
    second = save("Second", quote_id=first["id"], expected_version=first["version"], customer_email="customer@example.invalid", recipient_user_id="customer")
    history = quote_history(first["id"], "a")
    assert [r["event"] for r in history["revisions"]] == ["saved", "created"]
    original = get_quote_revision(history["revisions"][-1]["id"])
    assert original["title"] == "First"
    deliver_quote(first["id"], "a", recipient_user_id="customer", expected_version=second["version"])
    current = get_quote(first["id"])
    applied = save(original["title"], quote_id=first["id"], expected_version=current["version"], recipient_user_id="customer")
    assert applied["version"] > current["version"]
    assert get_customer_quote(first["id"], "customer")["title"] == "Second"
    assert get_quote_revision(history["revisions"][-1]["id"])["title"] == "First"
    count = len(quote_history(first["id"])["revisions"])
    with pytest.raises(ValueError, match="version conflict"):
        save("Stale", quote_id=first["id"], expected_version=current["version"])
    assert len(quote_history(first["id"])["revisions"]) == count


def test_history_permissions_cross_quote_and_archived_preview(isolated):
    first, other = save(), save("Other")
    revision = quote_history(first["id"])["revisions"][0]["id"]
    url = f"/api/v1/staff/quotes/{first['id']}/history/{revision}"
    for identity, role, expected in [("a", "sales", 200), ("b", "sales", 404), ("admin", "admin", 200), ("customer", "customer", 403)]:
        app.dependency_overrides[current_user] = lambda identity=identity, role=role: {"id": identity, "role": role}
        assert isolated.get(url).status_code == expected
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    assert isolated.get(f"/api/v1/staff/quotes/{other['id']}/history/{revision}").status_code == 404
    archive_quote(first["id"], "a", user_id="a", expected_version=first["version"])
    result = isolated.get(url)
    assert result.status_code == 200 and result.json()["can_apply"] is False


def test_delivery_without_snapshot_never_exposes_working_draft(isolated):
    from backend.quote_repository import list_customer_quotes, customer_quote_unread_count

    quote = save(customer_email="customer@example.invalid", recipient_user_id="customer")
    deliver_quote(quote["id"], "a", recipient_user_id="customer", expected_version=quote["version"])
    with database.get_connection() as db:
        db.execute("UPDATE quote_deliveries SET revision_id=NULL WHERE quote_id=?", (quote["id"],))
    current = get_quote(quote["id"])
    save("Private draft", quote_id=quote["id"], expected_version=current["version"], recipient_user_id="customer")

    received, = list_customer_quotes("customer")
    assert received["unavailable"] and not received["items"] and not received["unread"]
    assert "Private draft" not in str(received)
    assert customer_quote_unread_count("customer") == 0
    assert get_customer_quote(quote["id"], "customer") is None


def test_legacy_expiry_does_not_limit_a_delivered_quote(isolated):
    quote = save(recipient_user_id="customer", customer_email="customer@example.invalid")
    delivery = deliver_quote(quote["id"], "a", recipient_user_id="customer", expected_version=quote["version"])
    with database.get_connection() as db:
        db.execute("UPDATE commerce_quotes SET valid_until='2001-01-01' WHERE id=?", (quote["id"],))
        db.execute("""UPDATE quote_revisions SET snapshot_json=json_set(snapshot_json, '$.quote.valid_until', '2000-01-01')
                      WHERE id=?""", (delivery["revision_id"],))
        db.execute("INSERT INTO users(id,role,display_name,email) VALUES ('stranger','customer','Other customer','other@example.invalid')")

    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    params = {"status": "sent", "page": 1}
    listing = isolated.get("/api/v1/quotes", params=params).json()
    assert [item["id"] for item in listing["items"]] == [quote["id"]]
    assert isolated.get("/api/v1/quotes", params={**params, "due": "true"}).json() == listing
    assert not listing["items"][0]["has_unsent_changes"]
    assert listing["items"][0]["published_summary"]["revision_id"] == delivery["revision_id"]

    inbox = "/api/v1/customer/me/quotes"
    detail = f"{inbox}/{quote['id']}"
    counter = "/api/v1/customer/me/quote-unread"
    app.dependency_overrides[current_user] = lambda: {"id": "stranger", "role": "customer"}
    assert isolated.get(counter).json()["unread_count"] == 0
    assert isolated.get(detail).status_code == isolated.get(detail + "/pdf").status_code == 404
    app.dependency_overrides[current_user] = lambda: {"id": "customer", "role": "customer"}
    assert isolated.get(counter).json()["unread_count"] == 1
    assert [item["id"] for item in isolated.get(inbox, params={"status": "unread"}).json()["items"]] == [quote["id"]]
    snapshot = isolated.get(detail, params={"defer_read": True}).json()
    assert snapshot["title"] == "First" and "valid_until" not in snapshot
    for lang in ("zh", "en"):
        pdf = isolated.get(detail + "/pdf", params={"lang": lang})
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
        text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf.content)).pages)
        assert "First" in text and "CNY 40.00" in text
        assert all(label not in text for label in ("2000-01-01", "有效期", "Valid Until"))
    assert isolated.get(counter).json()["unread_count"] == 0
    assert isolated.get(detail).status_code == 200
    with database.get_connection() as db:
        assert db.execute("SELECT json_extract(snapshot_json, '$.quote.valid_until') FROM quote_revisions WHERE id=?",
                          (delivery["revision_id"],)).fetchone()[0] == "2000-01-01"
    archive_quote(quote["id"], "a", expected_version=get_quote(quote["id"])["version"])
    assert isolated.get(detail + "/pdf").status_code == 409


def test_delivery_requires_saved_binding_and_completed_prices(isolated):
    with database.get_connection() as db:
        db.execute("INSERT INTO users(id,role,display_name,email) VALUES ('other','customer','Other','other@example.invalid')")
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}

    def draft(title, pending, recipient=None, previous=None):
        return save_quote(None, "a", title,
                          [{"kind": "tool", "name": "Service", "price": 0, "price_pending": pending}], 0,
                          quote_id=previous and previous["id"], expected_version=previous and previous["version"],
                          recipient_user_id=recipient,
                          customer_email=f"{recipient or 'customer'}@example.invalid")

    def send(quote, key="fixture-send", recipient="customer"):
        return isolated.post(f"/api/v1/staff/quotes/{quote['id']}/deliver",
                             json={"version": quote["version"], "recipient_user_id": recipient, "idempotency_key": key})

    unbound = draft("Manual", False)
    assert send(unbound).json()["error"]["code"] == "QUOTE_RECIPIENT_REQUIRED"
    assert isolated.get(f"/api/v1/quotes/{unbound['id']}/pdf").status_code == 200
    pending = draft("Bound pending", True, "customer", unbound)
    assert send(pending).json()["error"]["code"] == "QUOTE_PRICES_PENDING"
    zero = draft("Bound free", False, "customer", pending)
    sent = send(zero)
    assert sent.status_code == 200, sent.text
    assert send(zero).json()["revision_id"] == sent.json()["revision_id"]
    current = get_quote(zero["id"])
    with pytest.raises(ValueError, match="recipient locked"):
        draft("Changed address", False, "other", current)
    edited = draft("New version", False, "customer", current)
    assert get_customer_quote(edited["id"], "customer")["title"] == "Bound free"
    assert send(edited, key="fixture-resend").status_code == 200
    assert get_customer_quote(edited["id"], "customer")["title"] == "New version"
    copied = draft("New quote", False, "other")
    assert copied["id"] != edited["id"]
    assert send(copied, key="fixture-copy", recipient="other").status_code == 200
    assert get_customer_quote(edited["id"], "other") is None


def test_lost_delivery_recovers_the_original_receipt_after_read_and_resend(isolated):
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    quote = save(recipient_user_id="customer", customer_email="customer@example.invalid")
    path = f"/api/v1/staff/quotes/{quote['id']}"
    first = {"recipient_user_id": "customer", "version": quote["version"], "idempotency_key": "lost-response"}
    receipt_path = f"{path}/deliveries/requests/{first['idempotency_key']}"
    assert isolated.get(receipt_path).status_code == 404
    sent = isolated.post(path + "/deliver", json=first).json()
    get_customer_quote(quote["id"], "customer", mark_viewed=True)
    checked = isolated.get(receipt_path)
    assert checked.status_code == 200, checked.text
    original = checked.json()
    for field in ("id", "revision_id", "recipient_user_id", "delivered_at", "idempotency_key"):
        assert original[field] == sent[field]
    assert original["last_viewed_revision_id"] == sent["revision_id"]
    assert original["notification_state"] == "read"
    assert isolated.post(path + "/deliver", json=first).json()["notification_state"] == "read"
    assert isolated.post(path + "/deliver", json={**first, "version": first["version"] + 1}).status_code == 409

    latest = {**first, "version": get_quote(quote["id"])["version"], "idempotency_key": "another-send"}
    next_delivery = isolated.post(path + "/deliver", json=latest).json()
    assert next_delivery["revision_id"] != original["revision_id"]
    assert next_delivery["notification_state"] == "unread"
    assert isolated.get(receipt_path).json() == original
    replay = isolated.post(path + "/deliver", json=first)
    assert replay.status_code == 200 and replay.json()["revision_id"] == original["revision_id"]
    assert len(quote_history(quote["id"])["revisions"]) == 3
    assert get_customer_quote(quote["id"], "customer")["unread"]
    with database.get_connection() as db:
        assert db.execute("SELECT count(*) FROM audit_logs WHERE action='quote_deliver'").fetchone()[0] == 2
    other = save("Other quote", recipient_user_id="customer", customer_email="customer@example.invalid")
    assert isolated.get(receipt_path.replace(quote["id"], other["id"])).status_code == 404
    other_path = f"/api/v1/staff/quotes/{other['id']}"
    other_receipt = isolated.post(other_path + "/deliver", json={**first, "version":other["version"]})
    assert other_receipt.status_code == 200
    assert isolated.get(receipt_path).json() == original
    for identity, role in [("b", "sales"), ("admin", "admin"), ("customer", "customer")]:
        app.dependency_overrides[current_user] = lambda: {"id": identity, "role": role}
        assert isolated.get(receipt_path).status_code == (403 if role == "customer" else 404)
    for url in ("/api/v1/customer/me/quotes", f"/api/v1/customer/me/quotes/{quote['id']}"):
        public = isolated.get(url)
        assert public.status_code == 200 and "idempotency_key" not in public.text


def test_uncommitted_delivery_keeps_version_recipient_and_assignment_checks(isolated):
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    quote = save(recipient_user_id="customer", customer_email="customer@example.invalid")
    url = f"/api/v1/staff/quotes/{quote['id']}/deliver"
    review = isolated.get(f"/api/v1/quotes/{quote['id']}?for_delivery=true").json()["delivery_review"]
    attempt = {"version": quote["version"], "recipient_user_id": "customer",
               "claim_token": review["claim_token"], "idempotency_key": "uncommitted-request"}
    assert isolated.post(url, json={**attempt, "claim_token":"obsolete"}).json()["error"]["code"] == "QUOTE_CLAIM_CHANGED"
    edited = save("Edited", quote_id=quote["id"], expected_version=quote["version"],
                  recipient_user_id="customer", customer_email="customer@example.invalid")
    assert isolated.post(url, json=attempt).json()["error"]["code"] == "QUOTE_VERSION_CONFLICT"
    assert isolated.post(url, json={**attempt, "version":edited["version"], "recipient_user_id":"another"}).status_code == 422
    with database.get_connection() as db:
        db.execute("UPDATE commerce_quotes SET assigned_to='b' WHERE id=?", (quote["id"],))
    assert isolated.post(url, json=attempt).status_code == 404
    assert get_customer_quote(quote["id"], "customer") is None
    assert not any(row["event"] == "sent" for row in quote_history(quote["id"])["revisions"])


def test_delivery_and_audit_commit_together(isolated):
    import sqlite3

    quote = save(recipient_user_id="customer", customer_email="customer@example.invalid")
    with database.get_connection() as db:
        db.execute("""CREATE TRIGGER fail_send_audit BEFORE INSERT ON audit_logs WHEN NEW.action='quote_deliver'
                      BEGIN SELECT RAISE(ABORT,'audit unavailable'); END""")
    with pytest.raises(sqlite3.IntegrityError, match="audit unavailable"):
        deliver_quote(quote["id"], "a", "customer", expected_version=quote["version"], idempotency_key="audit-rollback")
    assert get_quote(quote["id"])["version"] == quote["version"]
    assert get_customer_quote(quote["id"], "customer") is None


def test_preexisting_quote_is_captured_before_first_edit(isolated):
    first = save()
    with database.get_connection() as db:
        db.execute("DELETE FROM quote_revisions WHERE quote_id = ?", (first["id"],))
    save("Changed", quote_id=first["id"], expected_version=first["version"])
    rows = quote_history(first["id"])["revisions"]
    assert [row["event"] for row in rows] == ["saved", "baseline"]
    assert get_quote_revision(rows[-1]["id"])["title"] == "First"


def test_draft_export_status_tracks_success_and_current_version(isolated, monkeypatch):
    from backend import config_routes
    from backend.quote_repository import list_quotes

    first = save()

    def export(revision_id=None):
        return config_routes.quote_pdf(first["id"], lang=None, layout="text", price_mode="priced",
                                       revision_id=revision_id, user={"id": "a", "role": "sales"})

    def fail(*args, **kwargs):
        raise RuntimeError("PDF generation failed")

    monkeypatch.setattr(config_routes, "render_quote_pdf", fail)
    with pytest.raises(RuntimeError, match="PDF generation failed"):
        export()
    assert not list_quotes("a")[0].get("exported_at")
    assert [row["id"] for row in list_quotes("a", status_filter="unexported")] == [first["id"]]
    assert not list_quotes("a", status_filter="exported")

    monkeypatch.setattr(config_routes, "render_quote_pdf", lambda *args, **kwargs: b"%PDF")
    revision = quote_history(first["id"], "a")["revisions"][0]["id"]
    export(revision)
    assert not list_quotes("a")[0].get("exported_at")
    assert export().body == b"%PDF"
    assert list_quotes("a", status_filter="draft")[0].get("exported_at")
    assert not list_quotes("a", status_filter="unexported")
    assert [row["id"] for row in list_quotes("a", status_filter="exported")] == [first["id"]]
    assert get_quote(first["id"])["version"] == first["version"]
    assert get_quote(first["id"])["updated_at"] == first["updated_at"]

    save("Edited after export", quote_id=first["id"], expected_version=first["version"])
    assert not list_quotes("a")[0].get("exported_at")
    assert not list_quotes("a", status_filter="exported")
    assert export().body == b"%PDF"
    assert list_quotes("a")[0].get("exported_at")
    second = save_quote(None, "a", "Mixed quote", [
        {"kind": "product", "device_label": "Device 1 · BOTEN CR1016", "quantity": 2, "price": 10},
        {"kind": "option", "name": "Included option", "quantity": 7, "price": 0},
        {"kind": "standalone_kit", "name": "Kit", "quantity": 3, "price": 1},
        {"kind": "tool", "name": "Tool", "quantity": 4, "price": 1},
        {"kind": "accessory", "name": "Accessory", "quantity": 5, "price": 1},
        {"kind": "custom", "name": "Shipping", "quantity": 1, "price": 0},
    ], 0)
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    for status, expected in [("exported", first), ("unexported", second)]:
        response = isolated.get(f"/api/v1/quotes?status={status}&page=2&page_size=1")
        assert response.status_code == 200
        result = response.json()
        assert result["total"] == result["page"] == 1
        assert [row["id"] for row in result["items"]] == [expected["id"]]
        if status == "unexported":
            assert result["items"][0]["order_overview"] == {
                "counts": {"device": 2, "kit": 3, "tool": 4, "accessory": 5, "custom": 1},
                "models": ["BOTEN CR1016"],
            }
