"""Regression coverage for the cart -> configuration -> inquiry -> quote chain fixes."""
import json
import re
import unittest
from io import BytesIO

from pypdf import PdfReader
import pytest

from backend.config_repository import build_snapshot, get_saved_config, save_config
from backend.commerce_repository import create_commerce_share, import_share_to_cart
from backend.config_routes import InquiryQuoteRequest, saved_config_pdf
from backend.database import get_connection
from backend.inquiry_repository import inquiry_quote_items
from backend.pdf_service import configuration_pdf
from backend.pricing_service import round_money
from backend.quote_repository import _normalize_quote_items, save_quote
from backend.repository import get_product
from backend.seed import seed
from backend.user_repository import create_user
from tests.test_quote_history_snapshots import isolated


class QuoteFlowChainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        seed()

    def test_tool_accessory_inquiry_prices_are_major_units(self) -> None:
        inquiry = {"items": [{
            "item_type": "tool", "quantity": 2, "availability": "active",
            "snapshot": {"option_id": "tool-a", "name": "Tool A", "code": "T-A", "image_path": "",
                         "price_cny": 20.5, "price_usd": 4.1},
        }, {
            "item_type": "accessory", "quantity": 1, "availability": "active",
            "snapshot": {"option_id": "acc-a", "name": "Acc A", "code": "A-A", "image_path": "",
                         "price_cny": 0, "price_usd": 0},
        }]}
        rows = inquiry_quote_items(inquiry, "CNY")
        tool, accessory = rows
        self.assertEqual("20.50", tool["price_cny"])
        self.assertEqual("4.10", tool["price_usd"])
        self.assertEqual(0, tool["price"])
        self.assertTrue(tool["price_pending"])
        self.assertEqual("20.50", tool["reference_price"])
        self.assertTrue(accessory["price_pending"])
        self.assertEqual("0.00", accessory["price_cny"])
        for currency in ("CNY", "USD"):
            normalized = _normalize_quote_items(inquiry_quote_items(inquiry, currency), currency)
            self.assertTrue(all(line["price_pending"] and not line["price_overridden"] for line in normalized))

    def test_normalize_marks_all_non_free_zero_price_rows_pending(self) -> None:
        items = _normalize_quote_items([
            {"kind": "tool", "source_id": "t1", "name": "T", "quantity": 2, "price": 0},
            {"kind": "standalone_kit", "source_id": "k1", "name": "K", "quantity": 1, "price": 0},
            {"kind": "tool", "source_id": "t2", "name": "Gift", "quantity": 1, "price": 0,
             "auto_price_role": "free", "auto_price_group": "g1"},
            {"kind": "tool", "source_id": "t3", "name": "Paid", "quantity": 1, "price": 12.5},
        ])
        by_id = {item["source_id"]: item for item in items}
        self.assertTrue(by_id["t1"]["price_pending"])
        self.assertTrue(by_id["k1"]["price_pending"])
        self.assertFalse(by_id["t2"]["price_pending"])
        self.assertFalse(by_id["t3"]["price_pending"])

    def test_catalog_tools_with_base_like_ids_still_require_a_staff_price(self) -> None:
        item = {"kind": "tool", "source_id": "base-wrench", "price": 0, "price_pending": False}
        normalized, = _normalize_quote_items([item], source_quote=True)
        self.assertTrue(normalized["price_pending"])

    def test_zero_source_base_price_requires_review_if_the_selected_reference_is_positive(self) -> None:
        locked = {"kind": "surcharge", "source_id": "base-voltage", "price": 0, "locked": True,
                  "price_cny": 0, "price_usd": 17.5, "price_pending": False}
        self.assertFalse(_normalize_quote_items([locked], "CNY", source_quote=True)[0]["price_pending"])
        self.assertTrue(_normalize_quote_items([locked], "USD", source_quote=True)[0]["price_pending"])
        confirmed = {**locked, "zero_price_confirmed": True}
        self.assertFalse(_normalize_quote_items([confirmed], "USD", source_quote=True)[0]["price_pending"])

    def test_quote_quantity_must_be_a_bounded_integer(self) -> None:
        with self.assertRaisesRegex(ValueError, "正整数"):
            _normalize_quote_items([{"kind": "tool", "quantity": 1.5, "price": 10}])
        with self.assertRaisesRegex(ValueError, "不能超过"):
            _normalize_quote_items([{"kind": "tool", "quantity": 100000, "price": 10}])
        with self.assertRaisesRegex(ValueError, "至少为 1"):
            _normalize_quote_items([{"kind": "tool", "quantity": 0, "price": 10}])

    def test_money_rounding_is_half_up_across_the_chain(self) -> None:
        self.assertEqual(1.01, round_money(1.005))
        self.assertEqual(2.68, round_money(2.675))
        self.assertEqual(1.0, round_money(1.0))
        items = _normalize_quote_items([{"kind": "tool", "source_id": "t1", "name": "T",
                                         "quantity": 3, "price": 1.005}])
        self.assertEqual(1.01, items[0]["price"])

    def test_save_quote_total_uses_half_up_rounding(self) -> None:
        user = create_user("flow-total@example.invalid", None, "password123", "customer", "Flow Total")
        quote = save_quote(None, user["id"], "Rounding", [
            {"kind": "tool", "source_id": "t1", "name": "T", "quantity": 3, "price": 1.005,
             "price_cny": "0", "price_usd": "0", "availability": "snapshot_only"},
        ], 0)
        self.assertEqual(3.03, quote["total_price"])

    def test_saved_config_keeps_one_stable_document_code(self) -> None:
        user = create_user("flow-doc@example.invalid", None, "password123", "customer", "Flow Doc")
        product = get_product("cr1016")
        snapshot = build_snapshot(product["id"], product["colors"][0]["code"], {})
        saved = save_config(user["id"], "Stable document", product["id"], snapshot)
        self.assertRegex(saved["document_code"], r"^CFG-\d{8}-\d{6}-[A-Z0-9]{4}$")
        again = get_saved_config(saved["id"], user["id"], None)
        self.assertEqual(saved["document_code"], again["document_code"])
        content = configuration_pdf(again["snapshot"], customer=user, lang="zh",
                                    document_code=again["document_code"])
        self.assertEqual(b"%PDF", content[:4])
        other = save_config(user["id"], "Second document", product["id"], snapshot)
        self.assertNotEqual(saved["document_code"], other["document_code"])

    def test_inquiry_quote_request_accepts_explicit_language(self) -> None:
        request = InquiryQuoteRequest(version=1, currency="CNY", language="en")
        self.assertEqual("en", request.language)
        request = InquiryQuoteRequest(version=1, currency="USD")
        self.assertIsNone(request.language)
        with self.assertRaises(Exception):
            InquiryQuoteRequest(version=1, currency="CNY", language="fr")


    def test_imported_and_historical_configuration_pdfs_keep_their_numbers(self) -> None:
        sender = create_user("flow-doc-sender@example.invalid", None, "password123", "customer", "Sender")
        recipient = create_user("flow-doc-recipient@example.invalid", None, "password123", "customer", "Recipient")
        product = get_product("cr1016")
        snapshot = build_snapshot(product["id"], product["colors"][0]["code"], {})
        source = save_config(sender["id"], "Shared configuration", product["id"], snapshot)
        share = create_commerce_share([{"item_type": "device_config", "id": source["id"]}], sender["id"])
        import_share_to_cart(share["code"], recipient["id"], "flow-import-pdf")
        with get_connection() as db:
            item, = db.execute("SELECT id,document_code FROM saved_configs WHERE user_id=?", (recipient["id"],)).fetchall()
        self.assertRegex(item["document_code"], r"^CFG-\d{8}-\d{6}-[A-Z0-9]{4}$")

        def exported_numbers():
            numbers = []
            for language in ("zh", "en", "en"):
                content = saved_config_pdf(item["id"], language, recipient).body
                page = PdfReader(BytesIO(content)).pages[0].extract_text()
                numbers.append(re.search(r"CFG-[A-Z0-9-]+", page).group())
            return numbers

        self.assertEqual([item["document_code"]] * 3, exported_numbers())
        with get_connection() as db:
            db.execute("UPDATE saved_configs SET document_code=NULL WHERE id=?", (item["id"],))
        historical = exported_numbers()
        self.assertTrue(historical[0].startswith("CFG-LEGACY-"))
        self.assertEqual([historical[0]] * 3, historical)


def test_share_prefill_uses_the_captured_prices_independently_of_language(isolated, monkeypatch):
    from backend import config_routes
    share = {"id": "synthetic", "document_version": 2, "items": [{
        "item_type": "device_config", "snapshot": {
            "product": {"id": "sample", "name": "Model", "base_price": 9999},
            "color": {"code": "red"}, "categories": [{"id": "power", "name": "Power", "options": [
                {"id": "power-1", "price": 777, "name": "220V"}]}]},
        "pricing_by_currency": {"CNY": {"base_price": 1250, "lines": [{"source_id": "power-1", "amount": 0}]},
                                "USD": {"base_price": 150, "lines": [{"source_id": "power-1", "amount": 17.5}]}},
    }, {
        "item_type": "tool", "quantity": 2, "reference_price": {"CNY": 20.5, "USD": 4.1},
        "snapshot": {"option_id": "tool-1", "name": "Torque wrench", "price_cny": 9999},
    }, {
        "item_type": "accessory", "quantity": 1, "snapshot": {"option_id": "acc-1", "name": "Adapter"},
    }]}
    monkeypatch.setattr(config_routes, "get_any_share", lambda *args, **kwargs: dict(share))
    for currency, base, power, tool in (("CNY", 1250, 0, 20.5), ("USD", 150, 17.5, 4.1)):
        for lang in ("zh", "en"):
            result = config_routes.preview_share("123456", lang, user={"id": "a"}, quote_currency=currency)
            rows = _normalize_quote_items(result["quote_items"], currency)
            assert [(r["kind"], r["quantity"], r["price"], r["price_pending"]) for r in rows] == [
                ("product", 1, base, False), ("surcharge", 1, power, False),
                ("tool", 2, tool, False), ("accessory", 1, 0, True)]
            assert rows[0]["device_specifications"][0]["label"] == ("外观颜色" if lang == "zh" else "Appearance")


@pytest.mark.parametrize(("version", "product", "count"), [
    (2, {"id": "ignored-device"}, 0), (1, {}, 0), (1, {"description": "no identity"}, 0),
    (1, {"id": "legacy-device", "base_price": 400}, 1),
])
def test_empty_share_prefill_falls_back_only_to_an_identifiable_legacy_device(isolated, monkeypatch, version, product, count):
    from backend import config_routes
    share = {"id": "synthetic", "document_version": version, "items": [], "snapshot": {"product": product}}
    monkeypatch.setattr(config_routes, "get_any_share", lambda *args, **kwargs: dict(share))
    result = config_routes.preview_share("123456", "zh", user={"id": "a"}, quote_currency="CNY")
    assert len(result["quote_items"]) == count
    if count:
        assert result["quote_items"][0]["price"] == 400


def test_legacy_staff_preview_uses_both_saved_device_prices(isolated):
    from backend.auth_routes import current_user
    from backend.config_repository import create_share
    from backend.main import app
    seed()
    product = get_product("cr1016")
    config = save_config("customer", "Legacy device", product["id"],
                         build_snapshot(product["id"], product["colors"][0]["code"], {}))
    share = create_share(config["id"], "customer")
    with get_connection() as db:
        db.execute("UPDATE config_share_items SET snapshot_json=? WHERE share_id=?", (json.dumps({
            "zh": {"product": {"id": "sample", "base_price": 6300, "price_usd": 0}, "pricing": {"base_price": 6300}},
            "en": {"product": {"id": "sample", "base_price": 0, "price_usd": 930}, "pricing": {"base_price": 930}},
        }), share["id"]))
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    url = f"/api/v1/staff/shares/{share['code']}/preview"
    for lang, currency, want in (("zh", "USD", 930), ("en", "CNY", 6300)):
        response = isolated.get(url, params={"quote_currency": currency, "lang": lang})
        assert response.status_code == 200, response.text
        row, = response.json()["quote_items"]
        assert (row["price"], row["price_cny"], row["price_usd"]) == (want, 6300, 930)


def test_source_prefill_omits_explicit_invalid_quantities_and_keeps_missing_as_one():
    from backend.inquiry_repository import share_quote_items
    hidden_device = {"product": {"id": "hidden"}, "categories": [
        {"id": "optional", "options": [{"id": "hidden-child", "name": "Hidden"}]}]}
    excluded = [{"item_type": "device_config", "snapshot": hidden_device, "quantity": value}
                for value in (0, -1, 0.5, "bad", None, True)]
    excluded.append({"item_type": "accessory", "snapshot": {"option_id": "invalid", "quantity": 0}})
    assert share_quote_items({"document_version": 2, "items": excluded}, "CNY", "zh") == []

    entries = excluded + [{"item_type": "device_config", "snapshot": {"product": {"id": "kept"}, "categories": [
        {"id": "power", "options": [{"id": "skipped", "name": "Invalid", "quantity": 0}]},
        {"id": "optional", "options": [{"id": "opt", "quantity": "2.0"}]},
    ]}}, {"item_type": "tool", "snapshot": {"option_id": "tool", "quantity": 3}}]
    for rows in (share_quote_items({"items": entries}, "USD", "en"), inquiry_quote_items({"items": entries}, "USD")):
        assert [(r["source_id"], r["quantity"]) for r in rows] == [("kept", 1), ("opt", 2), ("tool", 3)]
        assert rows[0]["device_specifications"] == []


@pytest.mark.parametrize("version", [1, 2])
def test_empty_existing_share_rejects_new_quote_but_keeps_existing_drafts_and_receipts(isolated, version):
    from backend.auth_routes import current_user
    from backend.config_repository import create_share
    from backend.main import app
    seed()
    product = get_product("cr1016")
    cfg = save_config("customer", "Source", product["id"], build_snapshot(product["id"], product["colors"][0]["code"], {}))
    if version == 2:
        share = create_commerce_share([{"item_type": "device_config", "id": cfg["id"]}], "customer")
    else:
        share = create_share(cfg["id"], "customer")
    # The quote language can change after staff open a Chinese-only share.
    table = "commerce_share_items" if version == 2 else "config_share_items"
    with get_connection() as db:
        db.execute(f"UPDATE {table} SET snapshot_json=json_remove(snapshot_json,'$.en') WHERE share_id=?", (share["id"],))
    app.dependency_overrides[current_user] = lambda: {"id": "a", "role": "sales"}
    preview = isolated.get(f"/api/v1/staff/shares/{share['code']}/preview?lang=zh&quote_currency=CNY")
    assert preview.json()["quote_items"][0]["kind"] == "product"
    payload = {"source_type": "share", "source_share_id": share["id"], "source_document_id": share["id"],
               "source_document_version": version, "language": "en", "idempotency_key": "existing-share-receipt",
               "items": [{"kind": "product", "name": "Fixture", "price": 10}]}
    saved = isolated.post("/api/v1/quotes", json=payload)
    assert saved.status_code == 201, saved.text
    with get_connection() as db:
        if version == 2:
            db.execute("UPDATE commerce_share_items SET snapshot_json=? WHERE share_id=?", ('{"zh":{"product":{}}}', share["id"]))
        else:
            db.execute("DELETE FROM config_share_items WHERE share_id=?", (share["id"],))
    assert isolated.post("/api/v1/quotes", json=payload).json()["id"] == saved.json()["id"]
    edit = {**payload, "quote_id": saved.json()["id"], "version": saved.json()["version"], "idempotency_key": "edit-empty-share"}
    assert isolated.post("/api/v1/quotes", json=edit).status_code == 201
    app.dependency_overrides[current_user] = lambda: {"id": "b", "role": "sales"}
    result = isolated.post("/api/v1/quotes", json={**payload, "idempotency_key": "another-quote-key"})
    assert result.status_code == 422, result.text
    assert result.json()["error"]["code"] == "QUOTE_SOURCE_SHARE_EMPTY"
    with get_connection() as db:
        assert db.execute("SELECT count(*) FROM commerce_quotes WHERE source_document_id=?", (share["id"],)).fetchone()[0] == 1
    assert isolated.post("/api/v1/quotes", json={"items": payload["items"]}).status_code == 201


@pytest.mark.parametrize("source_type", ["inquiry", "share"])
def test_historical_source_zero_requires_confirmation_before_delivery(isolated, source_type):
    from backend.quote_repository import deliver_quote, get_customer_quote, get_quote
    source = {"source_type": source_type, "source_document_id": "synthetic-source",
              "recipient_user_id": "customer", "customer_email": "customer@example.invalid"}
    old = {"kind": "tool", "source_id": "wrench", "name": "Wrench", "quantity": 1, "price": 0,
           "price_pending": False, "price_overridden": True, "reference_price": 25}
    draft = save_quote(None, "a", "Source pricing", [old], 0, **source)
    with get_connection() as db:
        db.execute("UPDATE commerce_quotes SET items_json=? WHERE id=?", (json.dumps([old]), draft["id"]))
    current = get_quote(draft["id"], include_summary=True)
    assert current["items"][0]["price_pending"] and current["price_pending"]
    assert not current["items"][0]["price_overridden"]
    with pytest.raises(ValueError, match="Quote prices pending"):
        deliver_quote(draft["id"], "a", expected_version=current["version"])
    items = [{**current["items"][0], "zero_price_confirmed": True, "price_pending": False},
             {"kind": "custom", "name": "Shipping", "quantity": 1, "price": 0},
             {"kind": "option", "name": "Gift", "quantity": 1, "price": 0, "reference_price": 20,
              "auto_price_group": "adapter", "auto_price_role": "free"}]
    priced = save_quote(None, "a", "Source pricing", items, 0, quote_id=draft["id"], expected_version=current["version"], **source)
    delivered = deliver_quote(draft["id"], "a", expected_version=priced["version"])
    assert delivered["recipient_user_id"] == "customer"
    published = get_customer_quote(draft["id"], "customer")
    current = get_quote(draft["id"])
    save_quote(None, "a", "Edited draft", [old], 0, quote_id=draft["id"], expected_version=current["version"], **source)
    assert get_customer_quote(draft["id"], "customer")["items"] == published["items"]
    assert get_quote(draft["id"], include_summary=True)["price_pending"]


if __name__ == "__main__":
    unittest.main()
