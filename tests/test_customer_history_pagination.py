"""Customer activity continuations against a synthetic, migrated database."""
import pytest
from fastapi.testclient import TestClient

from backend import config, customer_history_paging, database, database_upgrade, quote_repository
from backend.auth_routes import current_user
from backend.main import app
from .customer_history_fixtures import seed_history


BASE = "/api/v1/staff/customer-workspace"


@pytest.fixture
def history(tmp_path, monkeypatch):
    for module in (config, database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "history.db")
    database_upgrade.upgrade_database()
    profile_id = seed_history()
    viewer = {"id":"owner","role":"sales"}
    app.dependency_overrides[current_user] = lambda: viewer
    with TestClient(app) as client:
        yield client, viewer, profile_id
    app.dependency_overrides.pop(current_user, None)


def test_account_history_continues_only_requested_section_and_hydrates_page(history, monkeypatch):
    client, _, _ = history
    decoded = []
    statements = []
    original = quote_repository._decode_revision
    connect = database.connect

    def traced_connection():
        db = connect()
        db.set_trace_callback(statements.append)
        return db

    def count(row):
        if row:
            decoded.append(row["id"])
        return original(row)

    monkeypatch.setattr(quote_repository, "_decode_revision", count)
    monkeypatch.setattr(database, "connect", traced_connection)
    path = BASE + "/accounts/customer"
    first = client.get(path).json()
    assert len(decoded) == 30
    assert sum("quote_revisions" in sql.lower() for sql in statements) == 1
    assert first["has_more"] == {"quotes":True,"shares":True,"inquiries":True}
    assert all(len(first[section]) == 30 for section in first["has_more"])
    decoded.clear()
    statements.clear()
    for kind in ("shares", "inquiries"):
        last = client.get(f"{path}/activity/{kind}?page=2").json()
        assert [row["id"] for row in last["items"]] == ["30"]
        assert last["has_more"] is False
    assert not decoded
    assert not any("quote_revisions" in sql.lower() for sql in statements)
    last = client.get(path+"/activity/quotes?page=2").json()
    assert {row["id"] for row in last["items"]} == {f"{i:02}" for i in range(24)}
    assert set(decoded) <= {"rev"+f"{i:02}" for i in range(25)}
    assert sum("quote_revisions" in sql.lower() for sql in statements) == 1
    assert not last["has_more"]
    rows = {row["id"]:row for row in last["items"]}
    assert rows["00"]["title"] == "Sent 00" and rows["00"]["total_price"] == 14
    assert rows["21"]["prices_hidden"] and rows["21"]["total_price"] == 0
    assert rows["22"]["unavailable"] and rows["23"]["unavailable"]
    assert "Private working draft" not in str(last)
    assert client.get(path+"/quotes/21").status_code == client.get(path+"/quotes/23").status_code == 404
    assert client.get(BASE+"/accounts/owner/activity/quotes?page=2").status_code == 404
    assert client.get(path+"/activity/quotes?page=0").status_code == 422
    assert len(quote_repository.list_customer_quotes("customer")) == 54
    decoded.clear()
    statements.clear()
    page = client.get(path + "/activity/quotes", params={"cursor": first["next_cursor"]["quotes"], "page_size": 4}).json()
    assert [row["id"] for row in page["items"]] == ["23", "22", "21", "20"]
    assert sorted(decoded) == ["rev20", "rev21"]
    assert sum("quote_revisions" in sql.lower() for sql in statements) == 1


def test_profile_and_former_work_filter_before_paging(history):
    client, viewer, profile = history
    path = f"{BASE}/profiles/{profile}"
    first = client.get(path).json()
    assert len(first["quotes"]) == 30 and first["has_more"]["quotes"]
    last = client.get(path+"/quotes?page=2").json()
    assert [row["id"] for row in last["items"]] == [f"{i:02}" for i in range(30,54)]
    assert not last["has_more"]
    viewer["id"] = "former"
    assert client.get(path+"/quotes?page=2").status_code == 404
    initial = client.get(BASE+"/handoffs").json()
    assert len(initial["items"]) == 50 and initial["has_more"]
    handed = client.get(BASE+"/handoffs?page=2").json()
    assert [row["quote_id"] for row in handed["items"]] == ["50","51","52","53"]
    assert not handed["has_more"] and "Private working draft" not in str(handed)
    viewer.update(id="admin", role="admin")
    assert client.get(path+"/quotes?page=2").json()["items"][-1]["id"] == "54"
    assert not client.get(BASE+"/handoffs?page=1").json()["items"]


def test_account_visit_survives_new_shares_inquiries_and_resent_delivery(history):
    client, viewer, _ = history
    path = BASE + "/accounts/customer"
    first = client.get(path).json()
    with database.get_connection() as db:
        db.execute("""INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,item_count,
                      idempotency_key,created_at) VALUES ('new','new','customer','cart',1,'new','2027-01-01')""")
        db.execute("""INSERT INTO commerce_shares(id,code,created_by,created_at,expires_at)
                      VALUES ('30','new','customer','2027-01-01','2030-01-01')""")
        db.execute("""INSERT INTO quote_revisions(id,quote_id,revision_number,snapshot_json,created_by)
                      VALUES ('resent','23',2,'{"quote":{"id":"23","title":"Resent","history_event":"sent"}}','owner')""")
        db.execute("UPDATE quote_deliveries SET delivered_at='2027-01-01',revision_id='resent' WHERE id='23'")
        db.execute("UPDATE quote_deliveries SET status='withdrawn' WHERE id='00'")
    for kind, key, expected in (("shares", "code", ["C30"]), ("inquiries", "id", ["30"]),
                                ("quotes", "id", [f"{n:02}" for n in range(23, 0, -1)])):
        params = {"page": 2, "cursor": first.get("next_cursor", {}).get(kind, "")}
        response = client.get(f"{path}/activity/{kind}", params=params)
        assert response.status_code == 200
        page = response.json()
        assert [row[key] for row in page["items"]] == expected
        if kind == "quotes":
            assert page["items"][0]["title"] == "Resent"
            assert page["items"][1]["unavailable"]
        assert not page["has_more"]
        assert client.get(f"{path}/activity/{kind}", params=params).json() == page
    fresh = client.get(path).json()
    assert [fresh["shares"][0]["code"], fresh["inquiries"][0]["id"], fresh["quotes"][0]["id"]] == ["new","new","23"]
    cursor = first["next_cursor"]["quotes"]
    for url in (f"{path}/activity/shares", BASE + "/accounts/other/activity/quotes"):
        assert client.get(url, params={"cursor":cursor}).status_code == 410
    viewer["id"] = "former"
    assert client.get(f"{path}/activity/quotes", params={"cursor":cursor}).status_code == 410


def test_profile_visit_preserves_order_and_rechecks_current_access(history):
    client, _, profile = history
    path = f"{BASE}/profiles/{profile}"
    first = client.get(path).json()
    with database.get_connection() as db:
        db.execute("UPDATE commerce_quotes SET updated_at='2027-01-01',title='Changed' WHERE id='30'")
        db.execute("UPDATE commerce_quotes SET assigned_to='former' WHERE id='31'")
    params = {"cursor":first.get("next_cursor", {}).get("quotes", ""), "page":2, "page_size":5}
    result = client.get(path + "/quotes", params=params).json()
    assert [row["id"] for row in result["items"]] == ["30","32","33","34","35"]
    assert result["items"][0]["title"] == "Changed"
    assert client.get(path).json()["quotes"][0]["id"] == "30"
    last = client.get(path + "/quotes", params={"cursor":result["next_cursor"]}).json()
    assert [row["id"] for row in last["items"]] == [f"{n:02}" for n in range(36, 54)]
    assert not last["has_more"]
    with database.get_connection() as db:
        db.execute("UPDATE customer_profiles SET owner_id='former' WHERE id=?", (profile,))
    assert client.get(path + "/quotes", params=params).status_code == 404


def test_former_work_rechecks_current_handoff_without_losing_moved_record(history):
    client, viewer, _ = history
    viewer["id"] = "former"
    path = BASE + "/handoffs"
    first = client.get(path).json()
    with database.get_connection() as db:
        db.execute("""INSERT INTO quote_revisions(id,quote_id,revision_number,snapshot_json,created_by,created_at)
                      VALUES ('new','50',2,'{"quote":{"title":"Latest handoff"}}','owner','2027-01-01')""")
        db.execute("UPDATE quote_handoffs SET through_revision=2 WHERE quote_id='50'")
        db.execute("UPDATE commerce_quotes SET assigned_to='former' WHERE id='51'")
    result = client.get(path, params={"page":2,"cursor":first.get("next_cursor", "")}).json()
    assert [row["quote_id"] for row in result["items"]] == ["50","52","53"]
    assert result["items"][0]["title"] == "Latest handoff"
    assert client.get(path).json()["items"][0]["quote_id"] == "50"


def test_expired_or_evicted_visit_can_start_again_without_losing_rows(history, monkeypatch):
    client, _, profile = history
    path = f"{BASE}/profiles/{profile}/quotes"
    monkeypatch.setattr(customer_history_paging, "_capacity", 1)
    now = customer_history_paging.monotonic()
    monkeypatch.setattr(customer_history_paging, "monotonic", lambda: now)
    initial = client.get(path).json()
    next_visit = client.get(path).json()
    assert client.get(path, params={"cursor":initial["next_cursor"]}).status_code == 410
    now += customer_history_paging._lifetime + 1
    assert client.get(path, params={"cursor":next_visit["next_cursor"]}).status_code == 410
    fresh = client.get(path).json()
    end = client.get(path, params={"cursor":fresh["next_cursor"]}).json()
    assert [row["id"] for row in fresh["items"] + end["items"]] == [f"{i:02}" for i in range(54)]
