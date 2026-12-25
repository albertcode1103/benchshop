from backend.commerce_repository import _canonical_cart_order
from backend.inquiry_repository import inquiry_quote_items
from backend.pdf_service import _canonical_entries, _quote_item_sort
from backend.quote_repository import _canonical_quote_items
from backend.quote_repository import _normalize_quote_items
from backend.inquiry_repository import share_quote_items
from backend.quote_categories import recover_category_metadata
from backend.pdf_service import commerce_bundle_pdf, quote_pdf
from io import BytesIO
from pypdf import PdfReader
from backend.database import get_connection
from backend.seed import seed
from backend.catalog_cart_repository import _decode, save_catalog_item
from backend.commerce_repository import create_commerce_share, get_commerce_share
from backend.inquiry_repository import create_cart_inquiry
from backend.quote_repository import save_quote


def test_catalog_order_survives_inquiry_quote_and_pdf():
    snapshots = [
        {"option_id": "b", "code": "T-1", "name": "First alphabetically", "category_sort_order": 2, "sort_order": 0},
        {"option_id": "a10", "code": "T-10", "name": "Alpha", "category_sort_order": 1, "sort_order": 0},
        {"option_id": "a2", "code": "T-2", "name": "Zulu", "category_sort_order": 1, "sort_order": 0},
    ]
    loaded = [{"item_type": "tool", "source_id": s["option_id"], "display_name": s["name"],
               "catalog_category_sort_order": s["category_sort_order"], "catalog_sort_order": s["sort_order"],
               "payload": {"zh": s}} for s in snapshots]
    expected = ["a2", "a10", "b"]
    ordered = sorted(loaded, key=_canonical_cart_order)
    assert [item["source_id"] for item in ordered] == expected
    entries = [{"item_type": "tool", "source_id": item["source_id"], "quantity": 1, "snapshot": item["payload"]["zh"]} for item in ordered]
    assert [item["source_id"] for item in _canonical_entries(entries)] == expected
    quote = inquiry_quote_items({"items": entries})
    assert [(item["category_sort_order"], item["sort_order"]) for item in quote] == [(1, 0), (1, 0), (2, 0)]
    assert [item["source_id"] for item in _canonical_quote_items(quote)] == expected
    assert [item["source_id"] for item in _quote_item_sort(quote)] == expected
    for language in ("zh", "en"):
        document = commerce_bundle_pdf(entries, {}, language, document_code="TEST-ORDER")
        text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(document)).pages)
        assert text.index("T-2") < text.index("T-10") < text.index("T-1\n")
        document = quote_pdf({"id": "order", "quote_number": "BTQ-20261111-0001", "title": "Order", "currency": "CNY", "language": language, "items": quote})
        text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(document)).pages)
        assert text.index("T-2") < text.index("T-10") < text.index("T-1\n")


def _text(pdf):
    return "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(pdf)).pages)


def test_document_quantities_match_quote_conversion_and_skip_invalid_device_children():
    entries = [
        {"item_type": "device_config", "snapshot": {"product": {"id": "BADMODEL"}, "quantity": 0,
         "categories": [{"id": "test", "options": [{"code": "BADCHILD"}]}]}},
        {"item_type": "device_config", "snapshot": {"product": {"id": "GOODMODEL"}, "categories": [
            {"id": "power", "options": [{"name": "BADPOWER", "quantity": None}, {"name": "GOODPOWER"}]},
            {"id": "test", "options": [{"code": "BADOPTION", "quantity": 1.9}]}]}},
        {"item_type": "standalone_kit", "snapshot": {"code": "BADKIT", "quantity": False}},
        {"item_type": "tool", "snapshot": {"code": "GOODTOOL", "option_id": "t", "quantity": "2.0"}},
    ] + [{"item_type": "accessory", "quantity": value, "snapshot": {"code": f"BAD{i}", "quantity": 2}}
         for i, value in enumerate([None, True, "", "1.5", -1, 0, "1e10000"])]
    for lang in ("zh", "en"):
        for rows in (share_quote_items({"items": entries}, "USD", lang),
                     inquiry_quote_items({"items": entries}, "USD", lang)):
            assert [r["quantity"] for r in rows] == [1, 1, 2]
        for kind in ("configuration", "inquiry"):
            text = _text(commerce_bundle_pdf(entries, {}, lang, document_kind=kind))
            assert "BAD" not in text
            assert "GOODPOWER" in text and "GOODTOOL" in text


def test_equal_rank_device_options_keep_natural_order_through_new_delivery():
    options = [{"id": code, "code": code, "name": code, "sort_order": 0, "price": 15}
               for code in ("OPT-10", "OPT-2")]
    entries = [{"item_type": "device_config", "snapshot": {"product": {"id": "device"},
                "categories": [{"id": "opt", "name": "Options", "options": options}]}}]
    for lang in ("zh", "en"):
        rows = _normalize_quote_items(inquiry_quote_items({"items": entries}, language=lang))
        assert [r["code"] for r in rows[1:]] == ["OPT-2", "OPT-10"]
        for kind in ("configuration", "inquiry"):
            text = _text(commerce_bundle_pdf(entries, {}, lang, document_kind=kind))
            assert text.index("OPT-2") < text.index("OPT-10")
        for status in ("draft", "sent"):
            text = _text(quote_pdf({"language": lang, "currency": "CNY", "items": rows,
                                    "quote_number": "BTQ-20261215-0001", "lifecycle_status": status}))
            assert text.index("OPT-2") < text.index("OPT-10")


def test_missing_and_legacy_ranks_survive_conversion_and_reopening():
    options = [{"id": code, "code": code, "name": code} for code in ("OPT-10", "OPT-2")]
    entries = [{"item_type": "device_config", "snapshot": {"product": {"id": "d"},
                "categories": [{"id": "opt", "options": options}]}}]
    for code, rank in (("T-2", 5), ("T-10", 0)):
        entries.append({"item_type": "tool", "snapshot": {"option_id": code, "name": code,
                        "code": code, "sort_order": None, "catalog_sort_order": rank}})
    old = {"snapshot_json": '{"sort_order": null, "catalog_sort_order": 7, "category_sort_order": null}'}
    assert _decode(old)["catalog_sort_order"] == 7
    assert _decode(dict(old, catalog_sort_order=0))["catalog_sort_order"] == 0
    loaded = [{"item_type": "tool", "catalog_sort_order": None, "payload": {"zh": row["snapshot"]}}
              for row in entries[1:]]
    assert [item["payload"]["zh"]["code"] for item in sorted(loaded, key=_canonical_cart_order)] == ["T-10", "T-2"]
    for convert in (inquiry_quote_items, share_quote_items):
        rows = _normalize_quote_items(convert({"items": entries}, "CNY", "zh"))
        assert [r["code"] for r in rows[1:]] == ["OPT-2", "OPT-10", "T-10", "T-2"]
        recovered = recover_category_metadata(rows, entries)
        assert _canonical_quote_items(recovered) == rows
        assert _quote_item_sort(recovered) == rows


def test_tools_precede_accessories_regardless_of_input():
    entries = [
        {"item_type": "accessory", "source_id": "a", "quantity": 1, "snapshot": {"code": "A-1"}},
        {"item_type": "tool", "source_id": "t", "quantity": 1, "snapshot": {"code": "T-1"}},
    ]
    assert [item["item_type"] for item in _canonical_entries(entries)] == ["tool", "accessory"]
    quote = inquiry_quote_items({"items": entries})
    assert [item["kind"] for item in _quote_item_sort(quote)] == ["tool", "accessory"]


def test_sent_legacy_pdf_retains_previous_code_order():
    rows = [{"kind":"tool", "code": code, "name": code, "quantity":1, "price":1} for code in ('T-2', 'T-10')]
    quote = {"id":"legacy", "quote_number":"BTQ-20261111-0002", "title":"Legacy", "currency":"CNY", "language":"en", "lifecycle_status":"sent", "items":rows}
    text = '\n'.join(page.extract_text() or '' for page in PdfReader(BytesIO(quote_pdf(quote))).pages)
    assert text.index('T-10') < text.index('T-2')
    for row in rows:
        row['catalog_order_version'] = 1
    text = '\n'.join(page.extract_text() or '' for page in PdfReader(BytesIO(quote_pdf(quote))).pages)
    assert text.index('T-2') < text.index('T-10')


def test_legacy_quote_recovers_only_missing_sort_values_from_source_snapshot():
    entries = [{"item_type": "tool", "snapshot": {"option_id": "t", "category_sort_order": 3, "sort_order": 7}}]
    rows = [{"kind": "tool", "source_id": "t"}, {"kind": "tool", "source_id": "other", "sort_order": 9}]
    recovered = recover_category_metadata(rows, entries)
    assert (recovered[0]["category_sort_order"], recovered[0]["sort_order"]) == (3, 7)
    assert recovered[1] == rows[1]


def test_persisted_cart_share_inquiry_quote_and_pdf_order():
    seed()
    with get_connection() as db:
        db.execute("INSERT INTO users(id,role,email) VALUES ('order-customer','customer','order-customer@example.invalid')")
        db.execute("INSERT INTO users(id,role,email) VALUES ('order-sales','sales','order-sales@example.invalid')")
        db.execute("INSERT INTO categories(id,name,name_en,catalog_type,sort_order) VALUES ('order-first','First','First','tools',1),('order-second','Second','Second','tools',2),('order-acc','Accessory','Accessory','accessories',0)")
        for item_id, category, code in [('late','order-second','T-1'),('ten','order-first','T-10'),('two','order-first','T-2'),('acc','order-acc','ACC-1')]:
            db.execute("INSERT INTO options(id,category_id,code,name,name_en,price,sort_order) VALUES (?,?,?,?,?,20,0)", ('order-'+item_id,category,code,code,code))
    saved = [save_catalog_item('order-customer', 'order-'+item, 1) for item in ('acc','late','ten','two')]
    refs = [{"item_type": "accessory" if row['catalog_type'] == 'accessories' else 'tool', "id": row['id']} for row in saved]
    share = create_commerce_share(refs, 'order-customer')
    inquiry = create_cart_inquiry('order-customer', 'zh', '', 'order-inquiry',
                                  contact={"phone_country": "CN", "display_name": "Order customer", "phone": "15900000000"})
    expected = ['T-2', 'T-10', 'T-1', 'ACC-1']
    for language in ('zh', 'en'):
        items = get_commerce_share(share['code'], language, increment_view=False)['items']
        assert [item['snapshot']['code'] for item in items] == expected
    assert [item['snapshot']['code'] for item in inquiry['items']] == expected
    rows = inquiry_quote_items(inquiry)
    quote = save_quote(None, 'order-sales', 'Order', rows, 0, source_inquiry_id=inquiry['id'], source_type='inquiry')
    assert [item['code'] for item in quote['items']] == expected
    text = '\n'.join(page.extract_text() or '' for page in PdfReader(BytesIO(quote_pdf(quote))).pages)
    assert text.index('T-2') < text.index('T-10') < text.index('T-1\n') < text.index('ACC-1')
