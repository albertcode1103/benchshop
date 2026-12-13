"""ISS-2026-098: price and presentation are independent throughout inquiry conversion."""
from io import BytesIO

from fastapi import Request, Response
from pypdf import PdfReader
import pytest

from backend import config_routes, database, database_upgrade
from backend.config_repository import build_snapshot, save_config
from backend.inquiry_repository import create_cart_inquiry, create_current_device_inquiry, list_staff_inquiries, update_staff_inquiry
from backend.pdf_identity import pdf_identity
from backend.repository import get_public_product_snapshot
from backend.seed import seed
from backend.user_repository import create_user


def test_customer_inquiry_list_batches_only_own_visible_page(tmp_path, monkeypatch):
    for module in (database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "profile-inquiries.db")
    monkeypatch.setenv("BOTEN_ENV", "development")
    seed()
    first = create_user("profile-first@example.invalid", "+12025550131", "password123", "customer", "First", phone_country="US")
    other = create_user("profile-other@example.invalid", "+12025550132", "password123", "customer", "Other", phone_country="US")
    product = get_public_product_snapshot("cr1016")
    selections = {"voltage": next(group for group in product["base_option_groups"] if group["type"] == "power")["options"][0]["id"]}
    for customer in (first, other):
        inquiry = create_current_device_inquiry(customer["id"], "cr1016", product["colors"][0]["code"], selections, "en", "", "list-inquiry", contact={
            "phone_country": "US", "display_name": customer["display_name"], "phone": "2025550186",
        })
        with database.get_connection() as db:
            db.execute("PRAGMA ignore_check_constraints=ON")  # Simulate older imported zero-quantity data.
            first_item = db.execute("SELECT snapshot_json FROM customer_inquiry_items WHERE inquiry_id=?", (inquiry["id"],)).fetchone()
            db.executemany(
                "INSERT INTO customer_inquiry_items (id, inquiry_id, item_type, quantity, sort_order, snapshot_json) VALUES (?, ?, 'device_config', ?, ?, ?)",
                [(inquiry["id"] + suffix, inquiry["id"], qty, order, snapshot) for order, (suffix, qty, snapshot) in enumerate((
                    ("bad", 1, "[]"), ("duplicate", 1, first_item["snapshot_json"]),
                    ("zero", 0, '{"en":{"product":{"name":"Invalid zero quantity"}}}'),
                ), 1)],
            )
    result = config_routes.customer_own_inquiries(page=9, page_size=1, query="", lang="en", user=first)
    assert result["total"] == result["page"] == 1
    row, = result["items"]
    assert row["created_by"] == first["id"]
    assert row["product_models"] == ["BOTEN CR1016"]
    assert "items" not in row


@pytest.mark.parametrize("source", ("current_device", "cart"))
@pytest.mark.parametrize("language", ("zh", "en"))
@pytest.mark.parametrize("currency", ("CNY", "USD"))
def test_inquiry_quote_uses_captured_currency_through_customer_pdf(tmp_path, monkeypatch, source, language, currency):
    for module in (database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "synthetic.db")
    monkeypatch.setenv("BOTEN_ENV", "development")
    monkeypatch.setenv("BOTEN_WECHAT_WEB_ENABLED", "0")
    seed()
    registered_phone = "+12025550157"
    customer = create_user("inquiry-pricing@example.invalid", registered_phone, "password123", "customer",
                           "Synthetic inquiry customer", phone_country="US")
    sales = create_user("sales-pricing@example.invalid", None, "password123", "sales", "Synthetic sales")
    product_id = "cr1016"
    product = get_public_product_snapshot(product_id)
    color = product["colors"][0]["code"]
    power = next(group for group in product["base_option_groups"] if group["type"] == "power")["options"][0]
    category = next(category for category in product["optional_categories"] if category["options"])
    option = category["options"][0]
    selections = {"voltage": power["id"], category["id"]: [option["id"]]}
    with database.get_connection() as db:
        db.execute("UPDATE product_price_variants SET price_cny_minor=15842125, price_usd_minor=2345765 WHERE product_id=?", (product_id,))
        db.execute("UPDATE product_base_options SET price_cny_minor=0, price_usd_minor=7325 WHERE id=?", (power["id"],))
        db.execute("UPDATE product_options SET price_override=245.55 WHERE product_id=? AND option_id=?", (product_id, option["id"]))
        db.execute("UPDATE options SET price_usd=91.45 WHERE id=?", (option["id"],))
    short_regional_phone = language == "en" and source == "cart"
    contact = {"phone_country": "AT" if short_regional_phone else "US", "display_name": "Inquiry contact",
               "phone": "1234" if short_regional_phone else "2025550186"}
    if language == "en":
        contact["email"] = "inquiry-contact@example.invalid"
    if source == "cart":
        save_config(customer["id"], "Synthetic cart", product_id, build_snapshot(product_id, color, selections, language))
        inquiry = create_cart_inquiry(customer["id"], language, "", "matrix-cart", contact=contact)
    else:
        inquiry = create_current_device_inquiry(customer["id"], product_id, color, selections, language, "",
                                               "matrix-device", contact=contact)
    assert inquiry["source_type"] == source
    assert inquiry["customer_email_snapshot"] == contact.get("email", "")
    assert inquiry["customer_phone_snapshot"] == ("+431234" if short_regional_phone else "+12025550186")
    for query in ("+43 1234" if short_regional_phone else "(202) 555-0186", contact.get("email") or customer["email"]):
        found = list_staff_inquiries(sales["id"], "sales", query=query, language=language)
        assert [item["id"] for item in found["items"]] == [inquiry["id"]]
        expected_country_name = "Austria" if short_regional_phone else ("United States" if language == "en" else "美国")
        assert found["items"][0]["customer_country_name"] == expected_country_name
    # Changing reference prices after capture must not reprice an existing inquiry.
    with database.get_connection() as db:
        db.execute("UPDATE product_price_variants SET price_cny_minor=1, price_usd_minor=2 WHERE product_id=?", (product_id,))
        db.execute("UPDATE product_base_options SET price_cny_minor=3, price_usd_minor=4 WHERE id=?", (power["id"],))
        db.execute("UPDATE product_options SET price_override=5 WHERE product_id=? AND option_id=?", (product_id, option["id"]))
        db.execute("UPDATE options SET price_usd=6 WHERE id=?", (option["id"],))

    assigned = update_staff_inquiry(inquiry["id"], sales["id"], "sales", inquiry["version"], "assigned", sales["id"])
    payload = config_routes.InquiryQuoteRequest(version=assigned["version"], currency=currency, language=language)
    created = config_routes.convert_inquiry_to_quote(inquiry["id"], payload, Response(), user=sales)["quote"]
    draft = config_routes.quote(created["id"], user=sales)
    expected_rows = {
        "CNY": {"product": 158421.25, "surcharge": 0, "option": 245.55},
        "USD": {"product": 23457.65, "surcharge": 73.25, "option": 91.45},
    }[currency]
    expected_total = {"CNY": 158666.80, "USD": 23622.35}[currency]
    assert draft["total_price"] == expected_total
    assert {item["kind"]: item["price"] for item in draft["items"]} == expected_rows
    assert draft["language"] == language
    assert draft["currency"] == currency
    assert draft["recipient_user_id"] == customer["id"]
    assert draft["customer_email"] == customer["email"]
    assert draft["customer_phone"] == registered_phone

    delivery = config_routes.send_quote_to_customer(draft["id"], config_routes.QuoteDeliveryRequest(
        version=draft["version"], recipient_user_id=customer["id"], idempotency_key="matrix-deliver"), user=sales)
    published = config_routes.staff_quote_revision(draft["id"], delivery["revision_id"], user=sales)["quote"]
    received = config_routes.customer_own_quote(draft["id"], defer_read=True, user=customer)
    for view in (published, received):
        assert view["total_price"] == draft["total_price"]
        assert view["currency"] == draft["currency"]
        assert {item["kind"]: item["price"] for item in view["items"]} == expected_rows
    assert received["read_version"] == delivery["revision_id"]

    request = Request({"type": "http", "method": "GET", "headers": [], "query_string": b""})
    for pdf_language in ("zh", "en"):
        pdf = config_routes.customer_own_quote_pdf(draft["id"], request, lang=pdf_language, defer_read=True, user=customer)
        assert pdf.status_code == 200
        assert pdf.media_type == "application/pdf"
        assert pdf.headers["X-Quote-Read-Version"] == delivery["revision_id"]
        text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf.body)).pages)
        assert pdf_identity("quote", draft["quote_number"]) in text
        for amount in (expected_total, *expected_rows.values()):
            assert f"{currency} {amount:,.2f}" in " ".join(text.split())
        (tmp_path / f"{source}-{language}-{currency}-pdf-{pdf_language}.pdf").write_bytes(pdf.body)
