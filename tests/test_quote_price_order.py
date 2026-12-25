"""Regression cases for quote price validation and captured catalog ranks."""
import json
from io import BytesIO

import pytest
from pypdf import PdfReader

from backend.auth_routes import current_user
from backend.catalog_order import sort_value
from backend.database import get_connection
from backend.main import app
from backend.quote_repository import get_quote_revision
from tests.test_quote_history_snapshots import isolated


@pytest.mark.parametrize("currency", ["CNY", "USD"])
def test_quote_price_input_and_delivery(isolated, currency):
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    payload = dict(currency=currency, title="QA prices", supports_custom_items=True,
                   recipient_user_id="customer", customer_email="customer@example.invalid")
    for kind in ("custom", "tool"):
        for invalid in (True, False, 0.001, "0.004", "1e-500", -1, None, "NaN", "1_0"):
            item = dict(kind=kind, quantity=1, name="Invalid", price=invalid)
            response = isolated.post("/api/v1/quotes", json=dict(payload, items=[item]))
            assert response.status_code == 422, (kind, invalid, response.text)

    def create(items):
        response = isolated.post("/api/v1/quotes", json=dict(payload, items=items))
        assert response.is_success, response.text
        return response.json()

    def send(draft):
        return isolated.post(f"/api/v1/staff/quotes/{draft['id']}/deliver", json={
            "recipient_user_id": "customer", "version": draft["version"],
            "idempotency_key": "qa-send-" + draft["id"]})

    pending = create([dict(kind="custom", name="Missing", quantity=1)])
    assert pending["items"][0]["price_pending"]
    assert send(pending).status_code == 422
    with get_connection() as db:
        db.execute("UPDATE commerce_quotes SET items_json=? WHERE id=?",
                   (json.dumps([dict(kind="custom", name="Legacy", price=False, quantity=1)]), pending["id"]))
    blocked = send(pending)
    assert blocked.status_code == 422 and "QUOTE_PRICES_PENDING" in blocked.text
    assert create([dict(kind="custom", name="Rounded", price=0.005)])["total_price"] == 0.01
    draft = create([dict(kind="custom", name="Shipping", quantity=1, price=0),
                    dict(kind="tool", name="Sample", quantity=2, price="0.00", zero_price_confirmed=True)])
    reopened = isolated.get("/api/v1/quotes/" + draft["id"]).json()
    assert all(i["price"] == 0 and not i["price_pending"] for i in reopened["items"])
    receipt = send(reopened)
    assert receipt.is_success, receipt.text
    app.dependency_overrides[current_user] = lambda: {"id": "customer", "role": "customer"}
    received = isolated.get("/api/v1/customer/me/quotes/" + draft["id"]).json()
    assert received["total_price"] == 0
    assert [i["price"] for i in received["items"]] == [0, 0]


def test_catalog_rank_boundaries():
    for value in ("2.00", " 2 ", 2.0, 2):
        assert sort_value(value) == 2
    for value in ("", " ", True, False, "0x10", "2.3", 2.3, None):
        assert sort_value(value) == 2147483647
    assert sort_value("-1.0") == -1
    assert sort_value("0.0") == 0


def test_rank_order_in_sent_revision_and_downloads(isolated):
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    items = [dict(kind="tool", code=code, name="Tool", quantity=1, price=1.25, **rank)
             for code, rank in [
                 ("BTC-10", dict(sort_order=10)),
                 ("BTC-3", dict(sort_order="2.0")),
                 ("BTC-2", dict(sort_order="", catalog_sort_order=2)),
                 ("BTC-1", dict(sort_order=0, category_sort_order="3.0")),
                 ("BTC-4", dict(sort_order=None))]]
    for item in items:
        item.setdefault("catalog_category_sort_order", 2)
    result = isolated.post("/api/v1/quotes", json=dict(title="QA order", items=items,
                           recipient_user_id="customer", customer_email="customer@example.invalid"))
    assert result.is_success, result.text
    draft = result.json()
    expected = ["BTC-2", "BTC-3", "BTC-10", "BTC-4", "BTC-1"]
    def check(doc):
        assert [i["code"] for i in doc["items"]] == expected
        assert doc["total_price"] == 6.25
    check(draft)
    key = draft["id"]
    check(isolated.get("/api/v1/quotes/" + key).json())
    receipt = isolated.post(f"/api/v1/staff/quotes/{key}/deliver", json={
        "recipient_user_id": "customer", "version": draft["version"], "idempotency_key": "order-test"})
    assert receipt.is_success, receipt.text
    check(get_quote_revision(receipt.json()["revision_id"]))
    app.dependency_overrides[current_user] = lambda: {"id": "customer", "role": "customer"}
    url = "/api/v1/customer/me/quotes/" + key
    check(isolated.get(url).json())
    for lang in ("zh", "en"):
        pdf = isolated.get(url + "/pdf?lang=" + lang)
        assert pdf.is_success
        body = "".join(page.extract_text() for page in PdfReader(BytesIO(pdf.content)).pages)
        positions = [body.index(code + "\n") for code in expected]
        assert positions == sorted(positions)
