"""Staff list filters must run before item and delivery snapshot hydration."""
import json

import pytest
from backend import config, config_routes, database, database_upgrade, quote_repository
from backend.audit_repository import write_audit
from backend.auth_routes import current_user
from backend.main import app
from tests.test_quote_history_snapshots import isolated


@pytest.mark.parametrize("source_type", ["share", "inquiry"])
@pytest.mark.parametrize(("actor", "role"), [("a", "sales"), ("admin", "admin")])
def test_choose_own_source_quotes(isolated, source_type, actor, role):
    app.dependency_overrides[current_user] = lambda: {"id": actor, "role": role}
    other_type = "share" if source_type == "inquiry" else "inquiry"
    colleague = "admin" if actor == "a" else "a"
    with database.get_connection() as db:
        db.executemany("""
            INSERT INTO commerce_quotes(id,user_id,assigned_to,title,source_type,source_document_id,
                                        lifecycle_status,items_json,updated_at)
            VALUES(?,?,?,'Same reference 123456',?,?,?,'[]',?)
        """, [
            ("original", actor, None, source_type, "source", "draft", "2026-11-21"),
            ("handed-over", "b", actor, source_type, "source", "sent", "2026-11-22"),
            ("archived", actor, actor, source_type, "source", "archived", "2026-11-23"),
            ("colleague", colleague, "b", source_type, "source", "draft", "2026-11-24"),
            ("wrong-kind", actor, actor, other_type, "source", "draft", "2026-11-25"),
            ("wrong-source", actor, actor, source_type, "different", "draft", "2026-11-26"),
            ("title-only", actor, actor, "direct", None, "draft", "2026-11-27"),
        ])
        db.execute("INSERT INTO products(id,name,title_name) VALUES('p','Fixture','Fixture')")
        db.execute("INSERT INTO saved_configs(id,user_id,name,product_id,snapshot_json) VALUES('config',?,'Fixture','p','{}')", (actor,))
        db.execute("INSERT INTO quotes(id,user_id,config_id,title,items_json) VALUES('legacy',?,'config','123456','[]')", (actor,))

    url = "/api/v1/quotes"
    scope = {"source_type": source_type, "source_document_id": "source"}
    for page, expected in [(1, "handed-over"), (2, "original")]:
        response = isolated.get(url, params={**scope, "page": page, "page_size": 1, "include_archived": True})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["total"] == 2
        assert [item["id"] for item in result["items"]] == [expected]
    normal = {item["id"] for item in isolated.get(url, params={"query": "123456"}).json()["items"]}
    assert {"original", "legacy", "title-only", "archived"} <= normal
    assert ("colleague" in normal) == (role == "admin")
    for incomplete in [{"source_type": source_type}, {"source_document_id": "source"}]:
        assert isolated.get(url, params=incomplete).status_code == 422


def test_staff_quote_filters_and_page_hydration(tmp_path, monkeypatch):
    for module in (config, database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "test.db")
    database_upgrade.upgrade_database()
    item_json = json.dumps([{"kind": "custom", "name": "Synthetic line", "quantity": 2, "price": 3}])
    with database.get_connection() as db:
        db.executemany(
            "INSERT INTO users(id,role,display_name,email) VALUES (?,?,?,?)",
            [(identity, role, name, identity + "@example.invalid") for identity, role, name in
             [("a", "sales", "A"), ("b", "sales", "B"), ("customer", "customer", "Recipient")]],
        )
        db.execute("INSERT INTO products(id,name,title_name) VALUES('p','Fixture','Fixture')")
        db.execute("INSERT INTO saved_configs(id,user_id,name,product_id,snapshot_json) VALUES('cfg','a','Fixture','p','{}')")
        db.execute("""
            INSERT INTO quotes(id,user_id,config_id,title,items_json,created_at,updated_at)
            VALUES('legacy','a','cfg','Legacy quote',?,'2026-11-18 16:00:00','2026-11-20 04:00:00')
        """, (item_json,))
        db.executemany("""
            INSERT INTO commerce_quotes(id,user_id,assigned_to,title,source_code,items_json,lifecycle_status,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,'2026-11-18 15:59:59',?)
        """, [
            ("new", "b", "a", "Draft", "Straße", item_json, "draft", "2026-11-20 05:00:00"),
            ("foreign", "a", "b", "Overseas", "", item_json, "draft", "2026-11-20 06:00:00"),
            ("archived", "a", "a", "Archived", "", item_json, "archived", "2026-11-19 08:00:00"),
        ])
    write_audit("a", "quote_pdf_export", "commerce_quotes", "new", {"version": 1})
    write_audit("a", "quote_pdf_export", "quotes", "legacy", {"version": "2026-11-20 04:00:00"})
    calls = []
    decode = quote_repository._decode

    def count_decode(row, document_version):
        calls.append(row["id"])
        return decode(row, document_version)

    monkeypatch.setattr(quote_repository, "_decode", count_decode)

    def listing(page=None, page_size=1, role="sales", status="all", **filters):
        return config_routes.quotes(status, filters.get("query", ""), filters.get("include_archived", True),
                                   page, page_size, filters.get("created_from", ""),
                                   filters.get("created_to", ""), {"id": "a", "role": role})

    complete = listing()["items"]
    assert [quote["id"] for quote in complete] == ["new", "legacy", "archived"]
    calls.clear()
    page_two = listing(2)
    assert calls == ["legacy"]
    assert page_two == {"items": complete[1:2], "total": 3, "page": 2, "page_size": 1}
    assert listing(1, role="admin")["items"][0]["id"] == "foreign"
    assert listing(1, query="STRASSE")["items"][0]["id"] == "new"
    assert listing(1, created_from="2026-11-19")["items"][0]["id"] == "legacy"
    assert listing(1, include_archived=False)["total"] == 2
    assert listing(9, status="exported")["page"] == 2
    assert listing(1, status="unexported")["total"] == 0

    sent = quote_repository.save_quote(None, "a", "Sent", json.loads(item_json), 6,
                                       customer_email="customer@example.invalid", recipient_user_id="customer")
    quote_repository.deliver_quote(sent["id"], "a", recipient_user_id="customer",
                                  expected_version=sent["version"])
    working = quote_repository.get_quote(sent["id"])
    quote_repository.save_quote(
        None, "a", "Edited working draft", [dict(json.loads(item_json)[0], price=9)], 18,
        quote_id=sent["id"], expected_version=working["version"], recipient_user_id="customer",
    )
    page = config_routes.quotes("sent", "recipient", False, 1, 10, "", "", {"id": "a", "role": "sales"})
    assert page["total"] == 1
    visible, = page["items"]
    assert visible["id"] == sent["id"]
    assert visible["delivery_count"] == 1
    assert visible["total_price"] == 18
    assert visible["published_summary"]["total_price"] == 6
    assert visible["has_unsent_changes"]
