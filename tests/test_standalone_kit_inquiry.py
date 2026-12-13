from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from backend.database import get_connection
from backend.inquiry_repository import (
    InquiryError, cancel_customer_inquiry, create_cart_inquiry, get_staff_inquiry,
    inquiry_quote_items, list_staff_inquiries, update_staff_inquiry,
)
from backend.seed import seed
from backend.quote_repository import _normalize_quote_items
from backend.standalone_kit_repository import add_kit_to_cart


INQUIRY_CONTACT = {"phone_country": "US", "display_name": "Inquiry contact", "phone": "+1 (202) 555-0181"}


def test_both_request_models_require_country_name_and_phone():
    from pydantic import ValidationError
    from backend.config_routes import CartInquiryRequest, CurrentDeviceInquiryRequest

    for model, extra in (
        (CartInquiryRequest, {}),
        (CurrentDeviceInquiryRequest, {"product_id": "cr1016", "color": "Red"}),
    ):
        request = {"idempotency_key": "inquiry-contact-test", **extra}
        with pytest.raises(ValidationError):
            model(**request)
        for missing in INQUIRY_CONTACT:
            with pytest.raises(ValidationError):
                model(**request, contact={key: value for key, value in INQUIRY_CONTACT.items() if key != missing})
        assert model(**request, contact=INQUIRY_CONTACT).contact.email == ""


@pytest.mark.parametrize(("values", "field"), [
    ({"phone_country": "XX"}, "phone_country"),
    ({"display_name": " "}, "display_name"),
    ({"phone": "+44 2025550181"}, "phone"),
    ({"phone": "not-a-number"}, "phone"),
    ({"email": "invalid"}, "email"),
])
def test_invalid_contact_is_rejected_before_creating_an_inquiry(values, field):
    from backend.account_errors import AccountError

    with pytest.raises(AccountError) as failure:
        create_cart_inquiry("unused", "en", "", "inquiry-contact-test", contact={**INQUIRY_CONTACT, **values})
    assert failure.value.field == field


def test_kit_inquiry_and_quote_preserve_model_category_and_price():
    seed()
    with get_connection() as db:
        product_id, option_id = db.execute("""SELECT po.product_id,po.option_id FROM product_options po
            JOIN products p ON p.id=po.product_id JOIN options o ON o.id=po.option_id
            JOIN categories c ON c.id=o.category_id WHERE po.enabled=1 AND p.enabled=1 AND o.enabled=1
            AND o.deleted_at IS NULL AND c.enabled=1 AND c.catalog_type='optional' LIMIT 1""").fetchone()
        db.execute("INSERT INTO users(id,role,email) VALUES ('kit-inquiry-user','customer','kit-inquiry@example.invalid')")
    kit = add_kit_to_cart('kit-inquiry-user', product_id, option_id, 3)
    note = '请确认库存\n需要三件套件'
    inquiry = create_cart_inquiry('kit-inquiry-user', 'zh', note, 'kit-inquiry-request', contact=INQUIRY_CONTACT)
    assert inquiry["customer_name_snapshot"] == "Inquiry contact"
    assert inquiry["customer_country_snapshot"] == "US"
    assert inquiry["customer_phone_snapshot"] == "+12025550181"
    assert inquiry["customer_email_snapshot"] == ""
    with get_connection() as db:
        user = db.execute("SELECT email,phone,phone_country FROM users WHERE id='kit-inquiry-user'").fetchone()
        assert tuple(user) == ("kit-inquiry@example.invalid", None, None)
    assert len(inquiry['items']) == 1
    assert inquiry['items'][0]['item_type'] == 'standalone_kit'
    assert inquiry['items'][0]['availability'] == 'active'
    staff_list = list_staff_inquiries('kit-inquiry-admin', 'admin', query=inquiry['inquiry_number'])
    assert len(staff_list['items']) == 1
    assert staff_list['items'][0]['message'] == note
    assert staff_list['items'][0]['item_summary'] == [
        {'item_type': 'standalone_kit', 'item_count': 1, 'quantity': 3},
    ]
    assert get_staff_inquiry(inquiry['id'], 'kit-inquiry-admin', 'admin')['message'] == note
    rows = inquiry_quote_items(inquiry, 'CNY')
    assert len(rows) == 1
    assert rows[0]['kind'] == 'standalone_kit'
    assert rows[0]['quantity'] == 3
    assert rows[0]['device_label'] == kit['snapshot']['product_model']
    assert rows[0]['category_id'] == kit['snapshot']['category_id']
    assert float(rows[0]['price_cny']) == float(kit['snapshot']['prices']['CNY']['amount'])
    normalized = _normalize_quote_items(rows)
    assert normalized[0]['kind'] == 'standalone_kit'
    assert normalized[0]['device_key'] == product_id
    assert normalized[0]['parent_device_key'] is None
    rows[0]['price_pending'] = True
    rows[0]['price'] = 0
    assert _normalize_quote_items(rows)[0]['price_pending'] is True
    rows[0]['price'] = 50
    assert _normalize_quote_items(rows)[0]['price_pending'] is False
    with get_connection() as db:
        db.execute('UPDATE product_options SET enabled=0 WHERE product_id=? AND option_id=?', (product_id, option_id))
    from backend.inquiry_repository import get_customer_inquiry
    saved = get_customer_inquiry(inquiry['id'], 'kit-inquiry-user')
    assert saved['items'][0]['availability'] == 'inactive'
    with get_connection() as db:
        db.execute('UPDATE product_options SET enabled=1 WHERE product_id=? AND option_id=?', (product_id, option_id))
        db.execute("UPDATE saved_kit_items SET archived_at=CURRENT_TIMESTAMP WHERE id=?", (kit["id"],))
    replayed = create_cart_inquiry('kit-inquiry-user', 'zh', note, 'kit-inquiry-request', contact=INQUIRY_CONTACT)
    assert replayed['replayed'] and replayed['id'] == inquiry['id']

    with pytest.raises(InquiryError, match="^INQUIRY_REQUEST_CONFLICT$"):
        create_cart_inquiry('kit-inquiry-user', 'zh', '新备注', 'kit-inquiry-request', contact=INQUIRY_CONTACT)
    with pytest.raises(InquiryError, match="^INQUIRY_REQUEST_CONFLICT$"):
        create_cart_inquiry('kit-inquiry-user', 'zh', note, 'kit-inquiry-request',
                            contact={**INQUIRY_CONTACT, "display_name": "Changed contact"})

    from fastapi import Response
    from backend.config_routes import InquiryQuoteRequest, convert_inquiry_to_quote
    from backend.quote_repository import deliver_quote, save_quote

    with get_connection() as db:
        db.execute("INSERT INTO users(id,role,email) VALUES ('kit-inquiry-admin','admin','kit-admin@example.invalid')")
    converted = convert_inquiry_to_quote(inquiry["id"], InquiryQuoteRequest(version=inquiry["version"]),
                                        Response(), {"id": "kit-inquiry-admin", "role": "admin"})
    assert converted["inquiry"]["customer_phone_snapshot"] == "+12025550181"
    quote = converted["quote"]
    assert quote["customer_email"] == "kit-inquiry@example.invalid"
    assert not quote["customer_phone"]
    with pytest.raises(ValueError, match="Quote prices pending"):
        deliver_quote(quote["id"], "kit-inquiry-admin", expected_version=quote["version"])
    items = [{**item, "price_pending": False, "zero_price_confirmed": True} for item in quote["items"]]
    priced = save_quote(None, "kit-inquiry-admin", quote["title"], items, quote["total_price"],
                        quote_id=quote["id"], expected_version=quote["version"],
                        recipient_user_id="kit-inquiry-user", customer_email=quote["customer_email"],
                        source_type="inquiry", source_inquiry_id=inquiry["id"])
    delivered = deliver_quote(quote["id"], "kit-inquiry-admin", expected_version=priced["version"])
    assert delivered["recipient_user_id"] == "kit-inquiry-user"


@pytest.mark.parametrize("competitor", ["cancel", "take"])
def test_staff_assignment_competes_for_one_inquiry_version(competitor):
    seed()
    customer = f"{competitor}-race-customer"
    staff = f"{competitor}-race-staff"
    second_staff = f"{competitor}-race-second"
    inquiry = f"{competitor}-race-inquiry"
    with get_connection() as db:
        db.executemany("INSERT INTO users(id,role,email) VALUES (?,?,?)", [
            (account, role, f"{account}@example.invalid") for account, role in
            [(customer, "customer"), (staff, "sales"), (second_staff, "sales")]
        ])
        db.execute("""INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,language,idempotency_key,item_count)
                      VALUES (?, ?, ?, 'cart', 'zh', ?, 1)""", (inquiry, inquiry, customer, inquiry))
        version = db.execute("SELECT version FROM customer_inquiries WHERE id=?", (inquiry,)).fetchone()[0]

    ready = Barrier(2)

    def compete(operation):
        ready.wait(timeout=10)
        try:
            return operation()["status"]
        except InquiryError as error:
            return str(error)

    with ThreadPoolExecutor(max_workers=2) as workers:
        if competitor == "cancel":
            rival = workers.submit(compete, lambda: cancel_customer_inquiry(inquiry, customer, version))
        else:
            rival = workers.submit(compete, lambda: update_staff_inquiry(inquiry, second_staff, "sales", version, "assigned", second_staff))
        assign = workers.submit(compete, lambda: update_staff_inquiry(inquiry, staff, "sales", version, "assigned", staff))
    results = [rival.result(), assign.result()]
    assert sum(value in {"cancelled", "assigned"} for value in results) == 1
    if competitor == "cancel":
        assert "INQUIRY_STATUS_CONFLICT" in results
    else:
        assert any(value in {"INQUIRY_ACCESS_DENIED", "INQUIRY_STATUS_CONFLICT"} for value in results)
    stored = get_staff_inquiry(inquiry, staff, "sales")
    assert stored["version"] == version + 1
    if competitor == "take":
        assert stored["assigned_to"] == (second_staff if results[0] == "assigned" else staff)
