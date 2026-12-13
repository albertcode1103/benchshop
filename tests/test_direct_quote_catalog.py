from io import BytesIO

import pytest
from pypdf import PdfReader

from backend.auth_routes import current_user
from backend.database import get_connection
from backend.main import app
from backend.quote_repository import _normalize_quote_items
from tests.browser_direct_quote_fixtures import seed_direct_catalog
from tests.test_quote_history_snapshots import isolated


CATALOG = "/api/v1/staff/quote-catalog/lines"
DEVICE = dict(kind="product", product_id="rq-bench", color="rq-green", device_key="device-A", device_sequence=1,
              selections={"motor": "rq-motor-11", "voltage": "rq-power", "rq-kits": ["rq-kit"]})


@pytest.fixture
def client(isolated):
    seed_direct_catalog()
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    return isolated


def preview(client, **payload):
    response = client.post(CATALOG, json=payload)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_catalog_preview_access_and_current_mapping(client):
    assert client.post(CATALOG, json=dict(DEVICE, selections={"missing-group": "missing"})).status_code == 422
    assert client.post(CATALOG, json=dict(DEVICE, selections={"motor": ["rq-motor-11", "rq-motor-22"]})).status_code == 422
    assert client.post(CATALOG, json=dict(kind="standalone_kit", product_id="rq-bench", option_id="rq-tool")).status_code == 422
    assert client.post(CATALOG, json=dict(kind="tool", option_id="rq-accessory")).status_code == 422
    with get_connection() as db:
        db.execute("UPDATE product_options SET enabled=0 WHERE product_id='rq-bench' AND option_id='rq-kit'")
    assert client.post(CATALOG, json=DEVICE).status_code == 422
    app.dependency_overrides[current_user] = lambda: {"id": "customer", "role": "customer"}
    assert client.post(CATALOG, json=DEVICE).status_code == 403
    assert client.get("/api/v1/staff/reference-prices").status_code == 403


def test_same_order_options_keep_both_labels_and_their_currency_prices(client, monkeypatch):
    from backend import quote_catalog
    with get_connection() as db:
        db.execute("""INSERT INTO options(id,category_id,code,name,name_en,price,price_usd,sort_order)
                      SELECT 'rq-kit-2',category_id,'KIT-2','第二套件','Second kit',90,10,sort_order
                      FROM options WHERE id='rq-kit'""")
        db.execute("INSERT INTO product_options(product_id,option_id,mapping_id) VALUES ('rq-bench','rq-kit-2','rq-map-2')")
    # Localized order can differ from the capture language (e.g. a name sort).
    build = quote_catalog.inquiry_quote_items
    def localized_rows(entry, currency, lang):
        rows = build(entry, currency, lang)
        return rows[::-1] if lang == "en" else rows
    monkeypatch.setattr(quote_catalog, "inquiry_quote_items", localized_rows)
    selections = {**DEVICE["selections"], "rq-kits": ["rq-kit", "rq-kit-2"]}
    rows = preview(client, **dict(DEVICE, selections=selections), currency="USD")
    prices = {row["source_id"]: (row["name_zh"], row["name_en"], row["price_cny"], row["price"])
              for row in rows if row["kind"] == "option"}
    assert prices == {"rq-kit": ("喷油适配器", "Injector adapter", 125, 25),
                      "rq-kit-2": ("第二套件", "Second kit", 90, 10)}


def test_missing_currency_reference_and_confirmed_zero(client):
    with get_connection() as db:
        db.execute("UPDATE product_price_variants SET enabled=0 WHERE product_id='rq-bench'")
        db.execute("UPDATE product_base_options SET price_cny_minor=0, price_usd_minor=0, is_free=1 WHERE id='rq-power'")
        db.execute("UPDATE product_options SET price_override=0 WHERE product_id='rq-bench' AND option_id='rq-kit'")
        db.execute("UPDATE options SET price_usd=0 WHERE id='rq-kit'")
    device, power, attached = preview(client, **DEVICE, currency="USD", language="en")
    assert device["price_cny"] is device["price_usd"] is None and device["price_pending"]
    assert power["price_usd"] == power["price"] == 0 and not power["price_pending"]
    assert attached["price_cny"] == 0 and attached["price_usd"] is None and attached["price_pending"]
    kit, = preview(client, kind="standalone_kit", product_id="rq-bench", option_id="rq-kit")
    assert kit["price"] == 0 and not kit["price_pending"] and kit["price_usd"] is None
    assert _normalize_quote_items([kit], "CNY", source_quote=True)[0]["price_pending"]
    switched, = _normalize_quote_items([dict(kit, price_pending=False)], "USD")
    assert switched["reference_price"] is None and switched["price_pending"]
    catalog = client.get("/api/v1/staff/reference-prices").json()
    record = next(item for item in catalog["options"] if item["id"] == "rq-kit")
    assert record["mappings"] == [{"product_id": "rq-bench", "price_cny": 0, "price_usd": None}]
    usd_kit, = preview(client, kind="standalone_kit", product_id="rq-bench", option_id="rq-kit", currency="USD")
    payload = dict(items=[device, power, attached, usd_kit], title="Manual pricing", currency="USD",
                   customer_email="customer@example.invalid", recipient_user_id="customer")
    draft = client.post("/api/v1/quotes", json=payload).json()
    url = f"/api/v1/staff/quotes/{draft['id']}/deliver"
    assert client.post(url, json={"version": draft["version"]}).status_code == 422
    pending = [row for row in draft["items"] if row["price_pending"]]
    assert len(pending) == 3 and all(row["reference_price"] is None for row in pending)
    for row in pending:
        row.update(price=0, price_pending=False, price_overridden=True, zero_price_confirmed=True)
    updated = client.post("/api/v1/quotes", json=dict(payload, quote_id=draft["id"], version=draft["version"],
                                                     items=draft["items"])).json()
    assert client.post(url, json={"version": updated["version"]}).status_code == 200


@pytest.mark.parametrize("language,currency", [("en", "CNY"), ("zh", "USD")])
def test_sent_quote_retains_both_languages_after_catalog_edits(client, language, currency):
    def lines(**selection):
        return preview(client, currency=currency, language=language, **selection)

    rows = lines(**DEVICE) + lines(**dict(DEVICE, device_key="device-B", device_sequence=2,
                                         selections={"motor": "rq-motor-22", "voltage": "rq-power"}))
    rows += lines(kind="standalone_kit", product_id="rq-bench", option_id="rq-kit", quantity=3)
    rows += lines(kind="tool", option_id="rq-tool", quantity=2) + lines(kind="accessory", option_id="rq-accessory")
    response = client.post("/api/v1/quotes", json=dict(items=rows, title="Synthetic", customer_email="customer@example.invalid",
                           recipient_user_id="customer", currency=currency, language=language))
    assert response.status_code == 201, response.text
    quote = response.json()
    assert all(row["catalog_price_snapshot"] for row in quote["items"])
    product_rows = [row for row in quote["items"] if row["kind"] == "product"]
    assert [row["device_key"] for row in product_rows] == ["device-A", "device-B"]
    attached, = [row for row in quote["items"] if row["kind"] == "option"]
    assert attached["parent_device_key"] == "device-A"
    amount = 3215 if currency == "CNY" else 643
    assert quote["total_price"] == amount
    delivered = client.post(f"/api/v1/staff/quotes/{quote['id']}/deliver", json={"version": quote["version"]})
    assert delivered.status_code == 200, delivered.text
    with get_connection() as db:
        db.execute("UPDATE options SET name='已改名', name_en='New catalog name', price=500, price_usd=100 WHERE id='rq-kit'")
        db.execute("UPDATE product_colors SET label='红色', label_en='Red' WHERE product_id='rq-bench'")
    app.dependency_overrides[current_user] = lambda: {"id": "customer", "role": "customer"}
    url = f"/api/v1/customer/me/quotes/{quote['id']}"
    received = client.get(url).json()
    assert all(row["catalog_price_snapshot"] for row in received["items"])
    assert received["read_version"] == delivered.json()["revision_id"]
    assert received["total_price"] == amount
    for lang, kit_name, color in (("en", "Injector adapter", "Green"), ("zh", "喷油适配器", "绿色")):
        response = client.get(url + "/pdf", params={"lang": lang})
        assert response.status_code == 200
        text = " ".join(page.extract_text() for page in PdfReader(BytesIO(response.content)).pages)
        assert text.count(kit_name) == 2 and text.count(color) == 2
        assert "New catalog name" not in text
        assert f"{currency} {amount:,.2f}" in " ".join(text.split())
