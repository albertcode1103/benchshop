"""Regression coverage for the cart -> configuration -> inquiry -> quote chain fixes."""
import re
import unittest
from io import BytesIO

from pypdf import PdfReader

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
        self.assertFalse(tool["price_pending"])
        self.assertEqual("20.50", tool["reference_price"])
        self.assertTrue(accessory["price_pending"])
        self.assertEqual("0.00", accessory["price_cny"])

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


if __name__ == "__main__":
    unittest.main()
