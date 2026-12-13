"""New isolated regression coverage for the 2026-10-18 candidate's contracts."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import sqlite3
from pathlib import Path
import subprocess

import pytest

from backend import config, config_routes, reauth_service
from backend.account_errors import AccountError
from backend.auth_routes import current_user
from backend.database import get_connection
from backend.main import app
from backend.quote_integrity_audit import audit_quote_links
from backend.quote_repository import save_quote
from backend.security import hash_password
from backend.user_repository import get_user_by_id
from tests.test_quote_history_snapshots import isolated


def actor(identity="a"):
    app.dependency_overrides[current_user] = lambda: get_user_by_id(identity)


def quote_payload(**changes):
    return {"title": "Receipt test", "items": [{"kind": "tool", "name": "Tool", "quantity": 2, "price": 10}],
            "idempotency_key": "save-request-0034", **changes}


def counts():
    with get_connection() as db:
        return tuple(db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                     for table in ("commerce_quotes", "quote_revisions", "quote_save_requests"))


def test_generic_audit_failure_warns_without_repeating_business_write(monkeypatch, caplog):
    import asyncio
    import sqlite3
    from fastapi import Request, Response
    from backend import main

    monkeypatch.setattr(main.logger, "disabled", False)
    request = Request({"type": "http", "method": "POST", "path": "/api/v1/quotes", "headers": []})
    request.state.request_id = "synthetic-audit-failure"
    request.state.current_user = {"id": "staff-id", "role": "sales"}
    writes = []

    async def write_business_record(_):
        writes.append(1)
        return Response(status_code=201)

    def fail_audit(*_):
        raise sqlite3.OperationalError("private-data")

    monkeypatch.setattr(main, "write_audit", fail_audit)
    response = asyncio.run(main.audit_mutations(request, write_business_record))
    assert response.status_code == 201 and writes == [1]
    assert "synthetic-audit-failure" in caplog.text and "OperationalError" in caplog.text
    assert "private-data" not in caplog.text


def test_save_replay_conflict_and_receipt_are_user_scoped(isolated):
    actor()
    original = isolated.post("/api/v1/quotes", json=quote_payload())
    assert original.status_code == 201
    replay = isolated.post("/api/v1/quotes", json=quote_payload())
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    assert replay.json()["id"] == original.json()["id"]
    conflict = isolated.post("/api/v1/quotes", json=quote_payload(title="Changed request"))
    assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "QUOTE_SAVE_REQUEST_CONFLICT"
    assert counts() == (1, 1, 1)
    url = "/api/v1/quotes/requests/save-request-0034"
    assert isolated.get(url).json()["quote"] == original.json()
    actor("b")
    assert isolated.get(url).status_code == 404
    other = isolated.post("/api/v1/quotes", json=quote_payload())
    assert other.status_code == 201 and other.json()["id"] != original.json()["id"]
    assert counts() == (2, 2, 2)


def test_edit_retry_returns_committed_receipt_without_new_revision(isolated):
    actor()
    first = isolated.post("/api/v1/quotes", json=quote_payload()).json()
    payload = quote_payload(quote_id=first["id"], version=first["version"], title="Edited", idempotency_key="edit-request-0034")
    saved = isolated.post("/api/v1/quotes", json=payload)
    assert saved.status_code == 201
    replay = isolated.post("/api/v1/quotes", json=payload)
    assert replay.status_code == 200
    assert replay.json()["version"] == saved.json()["version"]
    assert counts() == (1, 2, 2)
    stale = isolated.post("/api/v1/quotes", json={**payload, "idempotency_key": "new-stale-request"})
    assert stale.status_code == 409
    assert counts() == (1, 2, 2)


def test_concurrent_quote_retries_commit_once(isolated):
    def save(_):
        return save_quote(None, "a", "Concurrent", [{"kind": "tool", "name": "Tool", "quantity": 1, "price": 2}],
                          2, idempotency_key="concurrent-save")
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(save, range(4)))
    assert len({result["id"] for result in results}) == 1
    assert sum(bool(result.get("replayed")) for result in results) == 3
    assert counts() == (1, 1, 1)


def test_receipt_write_failure_rolls_back_quote_and_revision(isolated):
    with get_connection() as db:
        db.execute("CREATE TRIGGER reject_receipt BEFORE INSERT ON quote_save_requests BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END")
    with pytest.raises(sqlite3.IntegrityError, match="injected receipt failure"):
        save_quote(None, "a", "Rollback", [{"kind": "tool", "name": "Tool", "quantity": 1, "price": 2}],
                   2, idempotency_key="rollback-request")
    assert counts() == (0, 0, 0)


def seed_inquiry():
    with get_connection() as db:
        db.execute("""INSERT INTO customer_inquiries
            (id,inquiry_number,created_by,source_type,status,item_count,idempotency_key)
            VALUES ('inquiry','INQ-0034','customer','cart','new',1,'inquiry-0034')""")
        db.execute("""INSERT INTO customer_inquiry_items
            (id,inquiry_id,item_type,source_id,quantity,display_name,snapshot_json)
            VALUES ('item','inquiry','tool','tool',1,'Tool',?)""",
            (json.dumps({"name": "Tool", "name_zh": "Tool", "price_cny": 20, "price_usd": 2}),))


def test_inquiry_conversion_rollback_then_retry_preserves_first_link(isolated, monkeypatch):
    seed_inquiry()
    actor()
    url = "/api/v1/staff/inquiries/inquiry/convert-to-quote"
    payload = {"version": 1, "currency": "CNY", "idempotency_key": "convert-request-0034"}
    def fail(*args, **kwargs):
        raise RuntimeError("injected conversion failure")
    with monkeypatch.context() as patch:
        patch.setattr(config_routes, "mark_inquiry_quoted", fail)
        with pytest.raises(RuntimeError, match="injected conversion failure"):
            isolated.post(url, json=payload)
    assert counts() == (0, 0, 0)
    with get_connection() as db:
        assert tuple(db.execute("SELECT status,version,converted_quote_id FROM customer_inquiries").fetchone()) == ("new", 1, None)
    first = isolated.post(url, json=payload)
    assert first.status_code == 201, first.text
    replay = isolated.post(url, json=payload)
    assert replay.status_code == 200 and replay.json()["quote"]["id"] == first.json()["quote"]["id"]
    actor("b")
    second = isolated.post(url, json={**payload, "version": first.json()["inquiry"]["version"]})
    assert second.status_code == 201, second.text
    assert second.json()["quote"]["id"] != first.json()["quote"]["id"]
    assert second.json()["inquiry"]["converted_quote_id"] == first.json()["quote"]["id"]
    assert audit_quote_links(config.DATABASE_PATH)["issues"] == []


@pytest.fixture
def password_user(isolated, monkeypatch):
    with get_connection() as db:
        db.execute("UPDATE users SET password_hash=? WHERE id IN ('a','b')", (hash_password("CorrectPassword1"),))
    now = datetime(2026, 10, 26, tzinfo=timezone.utc)
    clock = [now]
    monkeypatch.setattr(reauth_service, "utc_now", lambda: clock[0])
    actor()
    return isolated, clock


def test_contact_and_password_share_persistent_lock_and_expiry(password_user):
    client, clock = password_user
    for attempt in range(1, 6):
        if attempt % 2:
            response = client.patch("/api/v1/auth/profile/contact", json={"current_password": "wrong", "email": "new@example.invalid"})
        else:
            response = client.post("/api/v1/auth/change-password", json={"current_password": "wrong", "new_password": "NextPassword1", "confirm_password": "NextPassword1"})
        assert response.status_code == (429 if attempt == 5 else 422)
        assert response.json()["error"]["params"]["attempts_remaining"] == 5 - attempt
    assert response.headers["Retry-After"] == "1800"
    with get_connection() as db:
        assert db.execute("SELECT failures FROM sensitive_reauth WHERE user_id='a'").fetchone()[0] == 5
    with pytest.raises(AccountError) as locked:
        reauth_service.verify_sensitive_password("a", "CorrectPassword1")
    assert locked.value.code == "ACCOUNT_SENSITIVE_REAUTH_LOCKED"
    # Another account and ordinary authenticated reads remain available.
    reauth_service.verify_sensitive_password("b", "CorrectPassword1")
    assert client.get("/api/v1/auth/me").status_code == 200
    assert get_user_by_id("a")["email"] == "a@example.invalid"
    clock[0] += timedelta(minutes=30)
    reauth_service.verify_sensitive_password("a", "CorrectPassword1")
    with get_connection() as db:
        assert tuple(db.execute("SELECT failures,locked_until FROM sensitive_reauth WHERE user_id='a'").fetchone()) == (0, None)


def test_success_resets_failures_and_current_hash_is_read_from_database(password_user):
    with pytest.raises(AccountError):
        reauth_service.verify_sensitive_password("a", "wrong")
    reauth_service.verify_sensitive_password("a", "CorrectPassword1")
    with get_connection() as db:
        assert db.execute("SELECT failures FROM sensitive_reauth WHERE user_id='a'").fetchone()[0] == 0
        db.execute("UPDATE users SET password_hash=? WHERE id='a'", (hash_password("ChangedPassword1"),))
    with pytest.raises(AccountError) as error:
        reauth_service.verify_sensitive_password("a", "CorrectPassword1")
    assert error.value.params["attempts_remaining"] == 4
    reauth_service.verify_sensitive_password("a", "ChangedPassword1")


def test_concurrent_failed_password_checks_do_not_lose_attempts(password_user):
    def attempt(_):
        try:
            reauth_service.verify_sensitive_password("a", "wrong")
        except AccountError as error:
            return error.code
    with ThreadPoolExecutor(max_workers=5) as pool:
        codes = list(pool.map(attempt, range(5)))
    assert codes.count("ACCOUNT_CURRENT_PASSWORD_INVALID") == 4
    assert codes.count("ACCOUNT_SENSITIVE_REAUTH_LOCKED") == 1
    with get_connection() as db:
        assert db.execute("SELECT failures FROM sensitive_reauth WHERE user_id='a'").fetchone()[0] == 5


@pytest.mark.parametrize("state", ["disabled", "deleted", "missing"])
def test_unavailable_account_cannot_reauthenticate(password_user, state):
    with get_connection() as db:
        if state == "disabled":
            db.execute("UPDATE users SET enabled=0 WHERE id='a'")
        elif state == "deleted":
            db.execute("UPDATE users SET deleted_at=CURRENT_TIMESTAMP WHERE id='a'")
    with pytest.raises(AccountError) as error:
        reauth_service.verify_sensitive_password("unknown" if state == "missing" else "a", "CorrectPassword1")
    assert error.value.code == "ACCOUNT_SESSION_EXPIRED"
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM sensitive_reauth").fetchone()[0] == 0


@pytest.mark.parametrize("case,code", [
    ("first", "FIRST_QUOTE_REFERENCE_INVALID"), ("empty", "QUOTED_WITHOUT_QUOTE"),
    ("unconverted", "QUOTE_WITHOUT_CONVERSION"), ("missing", "QUOTE_SOURCE_INQUIRY_MISSING"),
    ("mismatch", "QUOTE_INQUIRY_REFERENCE_MISMATCH"),
])
def test_reconciliation_reports_ids_without_mutating_or_exposing_contacts(isolated, case, code):
    seed_inquiry()
    saved = save_quote(None, "a", "Private title", [{"kind": "tool", "name": "Tool", "quantity": 1, "price": 2}], 2)
    with get_connection() as db:
        if case == "first":
            db.execute("UPDATE customer_inquiries SET converted_quote_id=?", (saved["id"],))
        elif case == "empty":
            db.execute("UPDATE customer_inquiries SET status='quoted'")
        else:
            db.execute("UPDATE commerce_quotes SET source_type='inquiry',source_document_id=?,source_inquiry_id=?",
                       ("absent" if case == "missing" else "inquiry", "inquiry" if case == "mismatch" else None))
            if case == "mismatch":
                db.execute("UPDATE commerce_quotes SET source_document_id='different'")
    before = hashlib.sha256(config.DATABASE_PATH.read_bytes()).hexdigest()
    report = audit_quote_links(config.DATABASE_PATH)
    assert code in {issue["code"] for issue in report["issues"]}
    assert report["read_only"] is True
    assert "Private title" not in json.dumps(report) and "example.invalid" not in json.dumps(report)
    assert hashlib.sha256(config.DATABASE_PATH.read_bytes()).hexdigest() == before


def test_readonly_audit_never_creates_missing_database(tmp_path):
    path = tmp_path / "absent.db"
    with pytest.raises(sqlite3.OperationalError):
        audit_quote_links(path)
    assert not path.exists()


def test_catalog_zero_quantity_requires_complete_current_version_map(isolated):
    from backend.catalog_cart_repository import save_catalog_item
    with get_connection() as db:
        db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('test-tools','Tools','tools')")
        db.execute("INSERT INTO options(id,category_id,code,name) VALUES ('test-tool','test-tools','TEST','Tool')")
    first = save_catalog_item("customer", "test-tool", 1)
    second = save_catalog_item("customer", "test-tool", 2)
    actor("customer")
    url = "/api/v1/cart/catalog-options/test-tool"
    versions = {item["id"]: item["version"] for item in (first, second)}
    for extra in ({}, {"expected_versions": {first["id"]: first["version"]}},
                  {"expected_versions": {**versions, second["id"]: second["version"] + 1}}):
        response = isolated.put(url, json={"quantity": 0, **extra})
        assert response.status_code == 409
        with get_connection() as db:
            assert db.execute("SELECT COUNT(*) FROM saved_catalog_items WHERE archived_at IS NULL").fetchone()[0] == 2
    assert isolated.put(url, json={"quantity": 0, "expected_versions": versions}).status_code == 204
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM saved_catalog_items WHERE archived_at IS NULL").fetchone()[0] == 0
        assert dict(db.execute("SELECT id,version FROM saved_catalog_items")) == {key: value + 1 for key, value in versions.items()}


def test_catalog_request_replay_conflict_and_receipt_rollback(isolated):
    from backend.catalog_cart_repository import save_catalog_item
    with get_connection() as db:
        db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('test-tools','Tools','tools')")
        db.execute("INSERT INTO options(id,category_id,code,name) VALUES ('test-tool','test-tools','TEST','Tool')")
    first = save_catalog_item("customer", "test-tool", 1, idempotency_key="catalog-create-0034")
    assert save_catalog_item("customer", "test-tool", 1, idempotency_key="catalog-create-0034") == first
    with pytest.raises(AccountError) as error:
        save_catalog_item("customer", "test-tool", 2, idempotency_key="catalog-create-0034")
    assert error.value.code == "CATALOG_CART_VERSION_CONFLICT"
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM saved_catalog_items").fetchone()[0] == 1
        db.execute("CREATE TRIGGER reject_cart_receipt BEFORE INSERT ON cart_requests BEGIN SELECT RAISE(ABORT, 'injected cart receipt failure'); END")
    with pytest.raises(sqlite3.IntegrityError, match="injected cart receipt failure"):
        save_catalog_item("customer", "test-tool", 2, idempotency_key="failed-catalog-create")
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM saved_catalog_items").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM cart_requests").fetchone()[0] == 1


def test_frontend_quote_save_recovery_state_machine():
    result = subprocess.run(["node", str(Path(__file__).with_name("quote_save_recovery_0034.cjs"))],
                            capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
