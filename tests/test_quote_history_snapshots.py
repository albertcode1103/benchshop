"""History snapshots and access checks against a disposable migrated database."""
import pytest
from fastapi.testclient import TestClient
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
    first = save(customer_email="customer@example.invalid")
    second = save("Second", quote_id=first["id"], expected_version=first["version"], customer_email="customer@example.invalid")
    history = quote_history(first["id"], "a")
    assert [r["event"] for r in history["revisions"]] == ["saved", "created"]
    original = get_quote_revision(history["revisions"][-1]["id"])
    assert original["title"] == "First"
    deliver_quote(first["id"], "a", recipient_user_id="customer", expected_version=second["version"])
    current = get_quote(first["id"])
    applied = save(original["title"], quote_id=first["id"], expected_version=current["version"])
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

    quote = save(customer_email="customer@example.invalid")
    deliver_quote(quote["id"], "a", recipient_user_id="customer", expected_version=quote["version"])
    with database.get_connection() as db:
        db.execute("UPDATE quote_deliveries SET revision_id=NULL WHERE quote_id=?", (quote["id"],))
    current = get_quote(quote["id"])
    save("Private draft", quote_id=quote["id"], expected_version=current["version"])

    received, = list_customer_quotes("customer")
    assert received["unavailable"] and not received["items"] and not received["unread"]
    assert "Private draft" not in str(received)
    assert customer_quote_unread_count("customer") == 0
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
