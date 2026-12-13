from io import BytesIO

import pytest
from pypdf import PdfReader

from backend.pdf_service import quote_pdf
from backend.quote_repository import _normalize_quote_items


def test_custom_lines_preserve_order_and_distinguish_missing_price_from_zero():
    rows = _normalize_quote_items([
        {"kind": "custom", "name": "Shipping", "quantity": 1, "price_pending": True},
        {"kind": "custom", "name": "Packing", "quantity": 2, "price": 0},
        {"kind": "custom", "name": "Shipping", "quantity": 1, "price": 12.5},
    ])
    assert [row["name"] for row in rows] == ["Shipping", "Packing", "Shipping"]
    assert rows[0]["price_pending"] and not rows[1].get("price_pending")
    assert len({row["line_id"] for row in rows}) == 3
    with pytest.raises(ValueError):
        _normalize_quote_items([{"kind": "custom", "name": " ", "quantity": 1}])


@pytest.mark.parametrize("layout", ["text", "illustrated"])
def test_unpriced_quote_keeps_custom_quantity_without_price_columns(layout):
    quote = {
        "quote_number": "BTQ-20261115-0001",
        "language": "en",
        "currency": "CNY",
        "items": [{"kind": "custom", "name": "Shipping", "quantity": 2, "price": 4321.25}],
    }
    def extract(price_mode):
        pdf = quote_pdf(quote, layout=layout, price_mode=price_mode)
        return "\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages)

    unpriced = extract("unpriced")
    assert "Shipping" in unpriced and "Custom Items" in unpriced
    assert "Configuration List" in unpriced
    assert "4,321.25" not in unpriced and "8,642.50" not in unpriced
    assert "Unit Price" not in unpriced and "CNY" not in unpriced
    assert "4,321.25" in extract("priced")
    assert quote["items"][0]["price"] == 4321.25


def test_quote_read_receipt_matches_the_delivered_revision():
    from uuid import uuid4
    from backend.database import initialize_database
    from backend.quote_repository import (
        customer_quote_unread_count, deliver_quote, get_customer_quote, list_quotes, mark_customer_quote_read, save_quote,
    )
    from backend.user_repository import create_user

    initialize_database()
    sales = create_user(f"{uuid4().hex}@example.invalid", None, "password123", "sales")
    email = f"{uuid4().hex}@example.invalid"
    customer = create_user(email, None, "password123")
    line = {"kind": "custom", "name": "Shipping", "quantity": 1, "price": 12.5}
    quote = save_quote(None, sales["id"], "Quote revision", [line], 0,
                       customer_email=email, recipient_user_id=customer["id"])
    first = deliver_quote(quote["id"], sales["id"], expected_version=quote["version"])
    from backend import config_routes
    def detail():
        return config_routes.quote(quote["id"], user=sales)
    assert detail()["published_summary"]["revision_id"] == first["revision_id"]
    assert not detail()["has_unsent_changes"]
    assert get_customer_quote(quote["id"], customer["id"])["unread"]
    assert customer_quote_unread_count(customer["id"]) == 1
    current = list_quotes(sales["id"])[0]
    assert not current["has_unsent_changes"]
    draft = save_quote(None, sales["id"], "New working copy", [dict(line, price=50, quantity=3)], 0,
                      quote_id=quote["id"], expected_version=current["version"],
                      customer_email=email, recipient_user_id=customer["id"])
    summary = list_quotes(sales["id"])[0]
    assert summary["published_summary"]["total_price"] == 12.5
    assert summary["published_summary"]["order_overview"]["counts"] == {"custom": 1}
    assert summary["order_overview"]["counts"] == {"custom": 3}
    assert not list_quotes(sales["id"], status_filter="unexported")
    assert not list_quotes(sales["id"], status_filter="exported")
    assert summary["has_unsent_changes"]
    assert detail()["published_summary"] == summary["published_summary"]
    assert detail()["has_unsent_changes"]
    second = deliver_quote(quote["id"], sales["id"], expected_version=draft["version"])
    assert detail()["published_summary"]["revision_id"] == second["revision_id"]
    assert not detail()["has_unsent_changes"]
    assert not mark_customer_quote_read(quote["id"], customer["id"], first["revision_id"])
    assert get_customer_quote(quote["id"], customer["id"])["unread"]
    assert mark_customer_quote_read(quote["id"], customer["id"], second["revision_id"])
    assert not get_customer_quote(quote["id"], customer["id"])["unread"]
    assert customer_quote_unread_count(customer["id"]) == 0


def test_working_copy_timestamp_does_not_change_customer_snapshot_read_state():
    from uuid import uuid4
    from backend.database import get_connection, initialize_database
    from backend.quote_repository import deliver_quote, get_customer_quote, mark_customer_quote_read, save_quote
    from backend.user_repository import create_user

    initialize_database()
    sales = create_user(f"{uuid4().hex}@example.invalid", None, "password123", "sales")
    email = f"{uuid4().hex}@example.invalid"
    customer = create_user(email, None, "password123")
    quote = save_quote(None, sales["id"], "Published", [{"kind": "custom", "name": "Packing", "price": 3}], 3,
                       customer_email=email, recipient_user_id=customer["id"])
    delivery = deliver_quote(quote["id"], sales["id"], expected_version=quote["version"])
    assert mark_customer_quote_read(quote["id"], customer["id"], delivery["revision_id"])
    with get_connection() as db:
        db.execute("UPDATE commerce_quotes SET title='Private', updated_at='2099-11-15 10:01:00' WHERE id=?", (quote["id"],))
    received = get_customer_quote(quote["id"], customer["id"])
    assert received["title"] == "Published" and not received["unread"]
    assert received["read_version"] == delivery["revision_id"]


def test_legacy_groups_resolve_only_identified_devices_and_filter_hidden_children():
    from backend.pdf_service import _quote_groups

    rows = [
        {"kind": "option", "name": "Early", "parent_device_key": "b", "device_sequence": 3},
        {"kind": "product", "code": "M", "device_key": "a", "device_sequence": 1},
        {"kind": "product", "code": "M", "device_key": "b", "device_sequence": 2},
        {"kind": "product", "code": "OFF", "device_label": "Device 3 · OFF", "quantity": None},
        {"kind": "product", "code": "ONLY", "device_sequence": 4},
        {"kind": "option", "name": "Ambiguous", "device_label": "M"},
        {"kind": "option", "name": "Unassigned"},
        {"kind": "surcharge", "name": "Numbered", "device_label": "设备 1 · M"},
        {"kind": "option", "name": "Unique", "device_label": "only"},
        {"kind": "option", "name": "Hidden by model", "device_label": "OFF"},
        {"kind": "option", "name": "Hidden by seq", "device_sequence": 3},
        {"kind": "accessory", "name": "Fraction", "quantity": 1.9},
    ]
    devices, tools, accessories, history = _quote_groups(rows)
    assert [[row["name"] for row in group["options"]] for group in devices] == [["Numbered"], ["Early"], ["Unique"]]
    assert {row["name"] for row in history} == {"Ambiguous", "Unassigned"}
    assert not tools and not accessories
    valid = _normalize_quote_items([r for r in rows if r.get("quantity", 1) == 1])
    assert next(r for r in valid if r.get("name") == "Ambiguous").get("parent_device_key") is None
    assert next(r for r in valid if r.get("name") == "Numbered")["parent_device_key"] == "a"


def test_staff_detail_list_and_pdf_use_visible_rows_from_the_correct_version():
    import json
    from uuid import uuid4
    from fastapi import HTTPException
    from backend import config_routes
    from backend.database import get_connection, initialize_database
    from backend.quote_repository import deliver_quote, get_quote_revision, list_quotes, save_quote, withdraw_quote_delivery
    from backend.user_repository import create_user

    initialize_database()
    sales = create_user(f"{uuid4().hex}@example.invalid", None, "password123", "sales")
    customer = create_user(f"{uuid4().hex}@example.invalid", None, "password123")
    quote = save_quote(None, sales["id"], "Historical", [{"kind": "custom", "name": "Seed", "price": 3}], 3,
                       language="en", customer_email=customer["email"], recipient_user_id=customer["id"])
    rows = [
        {"kind": "product", "device_key": "hidden", "code": "M", "quantity": 0, "price": 900},
        {"kind": "option", "parent_device_key": "hidden", "name": "Hidden child", "price": 0, "price_pending": True},
        {"kind": "surcharge", "device_sequence": 1, "name": "Hidden power", "price": 800},
        {"kind": "product", "device_key": "visible", "code": "M", "name": "Visible device", "price": 10},
        {"kind": "option", "device_label": "M", "name": "Ambiguous kit", "quantity": 2, "price": 1.25},
        {"kind": "standalone_kit", "device_key": "hidden", "name": "Standalone", "quoted_price": 2},
        {"kind": "custom", "name": "Freight", "quantity": 2, "price": 1.55},
        {"kind": "tool", "name": "Invalid tool", "quantity": "bad", "price_pending": True},
    ]
    with get_connection() as db:
        db.execute("UPDATE commerce_quotes SET items_json=?,total_price=9999 WHERE id=?", (json.dumps(rows), quote["id"]))
    delivery = deliver_quote(quote["id"], sales["id"], expected_version=quote["version"])
    snapshot = get_quote_revision(delivery["revision_id"])
    current = config_routes.quote(quote["id"], user=sales)
    for view in (current, list_quotes(sales["id"])[0], current["published_summary"]):
        assert view["total_price"] == 17.6 and not view["price_pending"]
        assert view["order_overview"] == {"counts": {"device": 1, "kit": 1, "custom": 2}, "models": ["M"]}
    assert not current["has_unsent_changes"]
    inbox = config_routes.customer_own_quotes(query="", user=customer)
    received = config_routes.customer_own_quote(quote["id"], defer_read=True, user=customer)
    assert inbox["unread_count"] == config_routes.customer_quote_unread(user=customer)["unread_count"] == 1
    for view in (inbox["items"][0], received):
        assert view["total_price"] == 17.6 and not view["price_pending"]
        assert [item["name"] for item in view["items"]] == ["Visible device", "Ambiguous kit", "Standalone", "Freight"]
        assert [item["price"] for item in view["items"]] == [10, 1.25, 2, 1.55]
    from fastapi import Request
    response = config_routes.customer_own_quote_pdf(
        quote["id"], Request({"type": "http", "query_string": b""}), lang="en", defer_read=False, user=customer)
    text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(response.body)).pages)
    assert "CNY 17.60" in text and "Historical Configurations" in text and "Device 2 - M" in text
    assert response.headers["X-Quote-Read-Version"] == delivery["revision_id"]
    assert config_routes.customer_quote_unread(user=customer)["unread_count"] == 0
    with pytest.raises(HTTPException) as denied:
        config_routes.quote(quote["id"], user={"id": "different-sales-user", "role": "sales"})
    assert denied.value.status_code == 404
    assert snapshot["total_price"] == 9999
    from backend import staff_customer_routes
    preview = staff_customer_routes.received_quote(customer["id"], quote["id"], user=sales)
    shared, = staff_customer_routes.account_detail(customer["id"], user=sales)["quotes"]
    for view in (preview, shared):
        assert view["total_price"] == 17.6 and not view["price_pending"]
    assert preview["items"][1]["parent_device_key"] == "hidden"
    assert preview["items"][3]["quantity"] == 1 and preview["items"][3]["device_key"] == "visible"
    assert "recipient_user_id" not in preview and "reference_price" not in preview["items"][0]
    for source in (snapshot, current):
        pdf = "\n".join(page.extract_text() for page in PdfReader(BytesIO(quote_pdf(source))).pages)
        assert "Device 2 - M" in pdf and "Historical Configurations" in pdf and "Ambiguous kit" in pdf
        assert "CNY 17.60" in pdf and "Standalone" in pdf and "Freight" in pdf
        assert all(text not in pdf for text in ("Hidden child", "Hidden power", "Invalid tool", "9,999.00"))
    assert withdraw_quote_delivery(quote["id"], assignee_id=sales["id"]) == 1
    assert config_routes.quote(quote["id"], user=sales)["published_summary"] is None
    assert get_quote_revision(delivery["revision_id"]) == snapshot


def test_legacy_usd_quote_decodes_manual_quoted_price_without_repricing():
    import json
    from backend.quote_repository import _decode

    item = {"kind": "tool", "name": "Manual", "quoted_price": 3.25, "price_usd": 8, "quantity": 2}
    quote = _decode({"id": "old", "currency": "USD", "items_json": json.dumps([item])}, document_version=1)
    line, = quote["items"]
    assert line["price"] == line["quoted_price"] == 3.25
    assert line["price_overridden"] and not line["price_pending"]
