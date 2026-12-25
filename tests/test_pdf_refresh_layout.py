from contextlib import contextmanager
from copy import deepcopy
from io import BytesIO
import sqlite3

import pytest
from PIL import Image
from pypdf import PdfReader

from backend import pdf_service, quote_export_language
from backend.config_routes import QuoteRequest
from backend.quote_repository import save_quote, get_quote, quote_history, get_quote_revision, deliver_quote, get_customer_quote
from tests.test_quote_history_snapshots import isolated


@pytest.fixture
def image_catalog(tmp_path, monkeypatch):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE product_colors(product_id,code,label,label_en,image_path,enabled,is_default,sort_order);
        CREATE TABLE options(id,image_path,deleted_at);
        CREATE TABLE product_options(product_id,option_id,image_override,enabled);
    """)
    web = tmp_path / "web"
    (web / "tb").mkdir(parents=True)
    for name, color in (("old", "red"), ("new", "blue"), ("override", "green")):
        Image.new("RGB", (120, 80), color).save(web / "tb" / f"{name}.png")
    db.execute("INSERT INTO product_colors VALUES('d','red','红色','Red','tb/new.png',1,1,0)")
    db.execute("INSERT INTO options VALUES('kit','tb/new.png',NULL)")
    db.execute("INSERT INTO product_options VALUES('d','kit','tb/override.png',1)")
    @contextmanager
    def connection():
        yield db
    monkeypatch.setattr(quote_export_language, "get_connection", connection)
    monkeypatch.setattr(pdf_service, "WEB_ROOT", web)
    yield db, web
    db.close()


@pytest.mark.parametrize("language, priced", [("zh", True), ("en", False)])
def test_illustrated_row_height_is_independent_of_image_shape(language, priced):
    cache = {}
    items = []
    for i, size in enumerate([(150, 100), (80, 160), (100, 100), (400, 60), None]):
        path = f"tb/{i}.png"
        if size:
            content = BytesIO()
            Image.new("RGB", size, "blue").save(content, format="PNG")
            cache[path] = (content.getvalue(), *size)
        items.append(dict(image_path=path, name="Adapter " * (22 if i == 1 else 1), quantity=1, price=2))
    table, total = pdf_service._item_table("Test", items, pdf_service._styles(), language,
        "USD", priced, grand_total=10, layout="illustrated", image_cache=cache)
    table.wrap(500, 800)
    mm = pdf_service.mm
    assert table._rowHeights[2:7] == [18 * mm] * 5
    assert table._rowHeights[1] < 18 * mm
    if priced:
        assert total == 10 and table._rowHeights[-1] < 18 * mm
    assert cache[items[-1]["image_path"]] is None
    for item in items[:-1]:
        _, width, height = cache[item["image_path"]]
        image = pdf_service._pdf_thumbnail(item, cache, pdf_service._styles())
        assert image.wrap(100, 100)[1] == 12 * mm
        assert image.drawHeight == pytest.approx(min(12, 22 * height / width) * mm)
        assert image.drawWidth / image.drawHeight == pytest.approx(width / height)


def sample_quote():
    return {"quote_number": "BTQ-20261116-0001", "language": "en", "currency": "CNY", "items": [
        {"kind": "product", "source_id": "d", "device_key": "first", "device_sequence": 1, "name": "Device", "color_code": "red", "image_path": "tb/old.png", "quantity": 1, "price": 100,
         "device_specifications": [{"key": "color", "value": "Red"}]},
        {"kind": "option", "source_id": "kit", "parent_device_key": "first", "name": "Adapter", "quantity": 1, "price": 20, "image_path": "tb/old.png"},
        {"kind": "standalone_kit", "source_id": "kit", "device_key": "d", "device_label": "BOTEN CR1016", "category_id": "test", "category_name": "Test Kits", "name": "Adapter", "quantity": 1, "price": 20},
        {"kind": "standalone_kit", "source_id": "kit", "device_key": "other", "device_label": "BOTEN CR318C", "category_id": "test", "category_name": "Test Kits", "name": "Adapter", "quantity": 1, "price": 20},
        {"kind": "tool", "source_id": "kit", "name": "Tool", "quantity": 1, "price": 20},
        {"kind": "accessory", "source_id": "kit", "name": "Accessory", "quantity": 1, "price": 20},
    ]}


@pytest.mark.parametrize("status", ["draft", "sent"])
def test_current_images_override_readable_history_and_embed_new_pixels(image_catalog, status):
    db, web = image_catalog
    quote = dict(sample_quote(), lifecycle_status=status)
    before = deepcopy(quote)
    changes = db.total_changes
    updated = quote_export_language.enrich_quote_export_images(quote)
    assert [i["image_path"] for i in updated["items"]] == ["tb/new.png", "tb/override.png", "tb/override.png", "tb/new.png", "tb/new.png", "tb/new.png"]
    assert quote == before and changes == db.total_changes
    reader = PdfReader(BytesIO(pdf_service.quote_pdf(updated, layout="illustrated")))
    pixels = [image.image.convert("RGB").getpixel((0, 0)) for page in reader.pages for image in page.images]
    assert (0, 0, 255) in pixels and (0, 128, 0) in pixels
    Image.new("RGB", (120, 80), "yellow").save(web / "tb/new.png")
    reader = PdfReader(BytesIO(pdf_service.quote_pdf(quote_export_language.enrich_quote_export_images(quote), layout="illustrated")))
    assert (255, 255, 0) in [i.image.convert("RGB").getpixel((0, 0)) for p in reader.pages for i in p.images]


def test_ambiguous_option_keeps_its_own_captured_image_and_translation(image_catalog, monkeypatch):
    first, option = sample_quote()["items"][:2]
    second = dict(first, device_key="second", device_sequence=2)
    historical = dict(option, parent_device_key=None, device_label="Device", name="Original", name_en="Own label")
    quote = {"language": "zh", "items": [first, second, historical]}
    def source_entries(db, current, language):
        return [{"item_type": "device_config", "snapshot": {"product": {"id": "d", "name": "Device"},
                 "categories": [{"id": "c", "options": [{"id": "kit", "name": "Original" if language == "zh"
                                                        else f"From device {number}"}]}]}} for number in (1, 2)]
    monkeypatch.setattr(quote_export_language, "_source_entries", source_entries)
    localized = quote_export_language.localize_quote_export(quote, "en")
    assert localized["items"][2]["name"] == "Own label"
    assert quote_export_language.enrich_quote_export_images(quote)["items"][2]["image_path"] == "tb/old.png"


def test_unavailable_color_and_model_image_fallbacks(image_catalog):
    db, web = image_catalog
    quote = sample_quote()
    quote["items"][0]["color_code"] = "removed"
    db.execute("UPDATE product_options SET image_override='tb/missing.png'")
    result = quote_export_language.enrich_quote_export_images(quote)
    assert result["items"][0]["image_path"] == "tb/old.png"
    assert result["items"][1]["image_path"] == "tb/new.png"
    db.execute("UPDATE options SET image_path='https://example.invalid/p.png'")
    result = quote_export_language.enrich_quote_export_images(quote)
    assert result["items"][1]["image_path"] == "tb/old.png"
    assert result["items"][2]["image_path"] == ""
    quote["items"][0].pop("color_code")
    assert quote_export_language.enrich_quote_export_images(quote)["items"][0]["image_path"] == "tb/new.png"
    quote["items"][0]["device_specifications"][0]["value"] = "Unknown old color"
    assert quote_export_language.enrich_quote_export_images(quote)["items"][0]["image_path"] == "tb/old.png"


def test_color_survives_save_revision_copy_and_delivery(isolated):
    items = sample_quote()["items"][:1]
    first = save_quote(None, "a", "Original", items, 100, customer_email="customer@example.invalid", recipient_user_id="customer")
    revision = quote_history(first["id"])["revisions"][0]["id"]
    items[0]["color_code"] = "green"
    second = save_quote(None, "a", "Edited", items, 100, quote_id=first["id"], expected_version=first["version"], customer_email="customer@example.invalid", recipient_user_id="customer")
    assert get_quote_revision(revision)["items"][0]["color_code"] == "red"
    assert get_quote(first["id"])["items"][0]["color_code"] == "green"
    copied = save_quote(None, "a", "Copy", second["items"], 100)
    assert copied["items"][0]["color_code"] == "green"
    deliver_quote(first["id"], "a", recipient_user_id="customer", expected_version=second["version"])
    assert get_customer_quote(first["id"], "customer")["items"][0]["color_code"] == "green"
    with pytest.raises(ValueError):
        QuoteRequest(items=[dict(items[0], color_code={"bad": True})])


@pytest.mark.parametrize("language", ["zh", "en"])
@pytest.mark.parametrize("layout", ["text", "illustrated"])
@pytest.mark.parametrize("price_mode", ["priced", "unpriced"])
def test_layout_amounts_and_long_tables(tmp_path, image_catalog, language, layout, price_mode):
    quote = sample_quote()
    quote.update(language=language)
    product = quote["items"][0]
    product["device_specifications"] += [{"key": "power", "value": "380V"}, {"key": "voltage", "value": "380V"}, {"key": "motor", "value": "22KW"}, {"key": "channel", "value": "4"}]
    quote["items"] = [product,
        {"kind": "surcharge", "configuration_role": "base_power", "parent_device_key": "first", "name": "Power charge", "quantity": 1, "price": 30},
        {"kind": "option", "source_id": "kit", "parent_device_key": "first", "category_id": "test", "category_name": "测试套件" if language == "zh" else "Test Kits", "name": "Free adapter", "quantity": 2, "price": 0},
        {"kind": "option", "source_id": "kit", "parent_device_key": "first", "category_id": "test", "category_name": "测试套件" if language == "zh" else "Test Kits", "name": "Charged adapter", "quantity": 1, "price": 20},
        *[dict(kind="tool", source_id=f"tool-{n}", code=f"TOOL-{n:03}", name="Long tool description / 长名称 " * 3, quantity=1, price=1, image_path="tb/new.png") for n in range(40)],
        {"kind": "custom", "name": "Shipping", "quantity": 1, "price": 10}]
    updated = quote_export_language.enrich_quote_export_images(quote) if layout == "illustrated" else quote
    pdf = pdf_service.quote_pdf(updated, layout=layout, price_mode=price_mode)
    (tmp_path / f"quote-{language}-{layout}-{price_mode}.pdf").write_bytes(pdf)
    reader = PdfReader(BytesIO(pdf))
    pages = reader.pages
    text = "\n".join(p.extract_text() for p in pages)
    if price_mode == "unpriced":
        title = "配置清单" if language == "zh" else "Configuration List"
    else:
        title = "报价单" if language == "zh" else "Price List"
    assert reader.metadata.title == title
    assert title in [line.strip() for line in pages[0].extract_text().splitlines()]
    assert "无价格版" not in text and "Prices omitted" not in text
    assert len(pages) > 1 and "TOOL-039" in text and "Shipping" in text
    assert text.count("380V") == (2 if price_mode == "priced" else 1)
    assert text.count("设备基础配置" if language == "zh" else "Base Device Configuration") == 1
    assert ("设备基本信息" if language == "zh" else "Basic Device Information") not in text
    assert "Free adapter" in text and "Charged adapter" in text
    if price_mode == "priced":
        assert "200.00" in text
        assert text.count("22KW") == 2
        assert "Power charge" not in text
        assert ("基础供电费用" if language == "zh" else "Base Power Charge") not in text
        assert ("设备基础价格" if language == "zh" else "Device Base Price") not in text
    else:
        assert "CNY" not in text and "200.00" not in text
        assert ("单价" if language == "zh" else "Unit Price") not in text
        assert "Power charge" not in text
    for page in pages:
        page_text = page.extract_text()
        if "TOOL-" in page_text:
            assert ("编号" if language == "zh" else "Part No.") in page_text


@pytest.mark.parametrize("language,motor,power", [
    ("en", "22KW SERVO MOTOR", "CONVERTER 220V-3PHASE"),
    ("zh", "22KW 伺服电机", "内置变频 220V-3相电"),
])
def test_priced_device_names_and_blank_power_pn(language, motor, power):
    product = dict(sample_quote()["items"][0], code="BOTEN CR1016", price=158000,
                   device_specifications=[{"key": "motor", "value": motor}, {"key": "voltage", "value": power}])
    supply = dict(kind="surcharge", category_id="voltage", code="HIDDEN-PN", id="internal",
                  name="Power charge", parent_device_key="first", quantity=1, price=3800)
    quote = dict(sample_quote(), language=language, items=[product, supply])
    before = deepcopy(quote)
    text = " ".join(PdfReader(BytesIO(pdf_service.quote_pdf(quote))).pages[0].extract_text().split())
    assert f"1 BOTEN CR1016 {motor} 1 CNY 158,000.00 CNY 158,000.00" in text
    assert f"2 {power} 1 CNY 3,800.00 CNY 3,800.00" in text
    assert "CNY 161,800.00" in text and "HIDDEN-PN" not in text
    assert quote == before


def test_device_basics_keeps_quote_quantity_and_legacy_power_without_price():
    quote = sample_quote()
    product = dict(quote["items"][0], quantity=3)
    quote["items"] = [
        product,
        {"kind": "surcharge", "category_id": "voltage", "parent_device_key": product["device_key"],
         "name": "380V three-phase", "quantity": 3, "price": 20},
    ]
    pdf = pdf_service.quote_pdf(quote, price_mode="unpriced")
    text = PdfReader(BytesIO(pdf)).pages[0].extract_text()
    assert "Qty\n3" in text
    assert "380V three-phase" in text
    assert "No.\n" not in text and "CNY" not in text


def test_changed_color_never_falls_back_to_source_old_color(image_catalog, monkeypatch):
    db, _ = image_catalog
    source = {"product": {"id": "d", "name": "Device", "image_path": "tb/old.png"}, "color": {"code": "red", "label": "Red"}}
    monkeypatch.setattr(quote_export_language, "_source_entries", lambda *args: [{"item_type": "device_config", "snapshot": source}])
    quote = sample_quote()
    quote["items"] = [dict(quote["items"][0], color_code="green", image_path="tb/missing.png")]
    assert quote_export_language.enrich_quote_export_images(quote)["items"][0]["image_path"] == ""
    quote["items"][0]["color_code"] = "red"
    db.execute("UPDATE product_colors SET image_path='tb/missing.png'")
    assert quote_export_language.enrich_quote_export_images(quote)["items"][0]["image_path"] == "tb/old.png"
    quote["items"][0].pop("color_code")
    assert quote_export_language.enrich_quote_export_images(quote)["items"][0]["image_path"] == "tb/old.png"


@pytest.mark.parametrize("language", ["zh", "en"])
def test_two_devices_and_mixed_export_modules(tmp_path, image_catalog, language):
    db, _ = image_catalog
    db.execute("INSERT INTO product_colors VALUES('d','green','绿色','Green','tb/override.png',1,0,1)")
    quote = sample_quote()
    first = quote["items"][0]
    second = dict(first, device_key="second", device_sequence=2, color_code="green", device_specifications=[{"key": "color", "value": "Green"}])
    quote["items"].insert(2, second)
    quote["language"] = language
    refreshed = quote_export_language.enrich_quote_export_images(quote)
    assert refreshed["items"][0]["image_path"] == "tb/new.png"
    assert refreshed["items"][2]["image_path"] == "tb/override.png"
    pdf = pdf_service.quote_pdf(refreshed, layout="illustrated")
    (tmp_path / f"mixed-quote-{language}.pdf").write_bytes(pdf)
    text = "\n".join(p.extract_text() for p in PdfReader(BytesIO(pdf)).pages)
    assert ("设备 2" if language == "zh" else "Device 2") in text
    assert "300.00" in text
    entries = []
    for quantity, code, color_image in [(3, "red", "tb/old.png"), (2, "green", "tb/missing.png")]:
        entries.append({"item_type": "device_config", "quantity": quantity, "snapshot": {
            "product": {"id": "d", "name": "Model-A", "image_path": "tb/override.png"},
            "color": {"code": code, "label": code, "image_path": color_image},
            "categories": [{"id": "power", "name": "Power", "options": [{"name": "380V"}]},
                           {"id": "test", "name": "Test Kits", "options": [{"name": "Kit", "quantity": 1}]}]}})
    entries += [{"item_type": kind, "source_id": kind, "quantity": 2,
                 "snapshot": {"option_id": kind, "code": "ITEM", "name": kind, "product_id": "d", "product_model": "Device", "category_name": "Test Kits", "category_id": "test"}}
                for kind in ("standalone_kit", "tool", "accessory")]
    for document_kind in ("configuration", "inquiry"):
        for layout in ("text", "illustrated"):
            pdf = pdf_service.commerce_bundle_pdf(entries, {}, lang=language, document_kind=document_kind,
                                                  layout=layout, is_share=document_kind == "configuration",
                                                  document_code="CFG-20261116-TEST")
            pages = PdfReader(BytesIO(pdf)).pages
            text = "\n".join(p.extract_text() for p in pages)
            base = "设备基础配置" if language == "zh" else "Base Device Configuration"
            qty = "数量" if language == "zh" else "Qty"
            assert text.count(base) == text.count("Model-A") == text.count("380V") == 2
            for block, count in zip(text.split(base)[1:], (3, 2)):
                assert f"{qty} {count}" in " ".join(block.split())
            assert ("设备基本信息" if language == "zh" else "Basic Device Information") not in text
            assert "CNY" not in text and ("单价" if language == "zh" else "Unit Price") not in text
            pixels = {img.image.convert("RGB").getpixel((0, 0)) for p in pages for img in p.images}
            for color in ((255, 0, 0), (0, 128, 0)):
                assert (color in pixels) == (layout == "illustrated")


@pytest.mark.parametrize(("kind", "lang"), [("configuration", "zh"), ("inquiry", "en")])
def test_paged_device_options_without_device_image(kind, lang):
    options = [{"name": f"Adapter {i}", "code": f"KIT-{i:03}", "sort_order": i} for i in range(90)]
    snapshot = {"product": {"name": "Model-A", "image_path": "tb/missing-device.png"},
                "categories": [{"id": "kits", "name": "Kits", "options": options}]}
    entry = {"item_type": "device_config", "quantity": 4, "snapshot": snapshot}
    data = pdf_service.commerce_bundle_pdf([entry], {}, lang=lang, document_kind=kind, layout="illustrated",
                                           is_share=kind == "configuration")
    pages = PdfReader(BytesIO(data)).pages
    texts = [page.extract_text() for page in pages]
    assert len(texts) > 1
    assert ("数量 4" if lang == "zh" else "Qty 4") in " ".join(texts[0].split())
    assert all("Kits" in text and ("编号" if lang == "zh" else "Part No.") in text for text in texts)
    assert [line.strip() for text in texts for line in text.splitlines() if line.strip().startswith("KIT-")] == [
        option["code"] for option in options
    ]


@pytest.mark.parametrize("language", ["zh", "en"])
def test_quote_pdf_orders_independent_kit_models_before_category_rank(language):
    items = [
        {"kind": "standalone_kit", "device_key": "model-b", "device_label": "Model B",
         "category_id": "early", "category_sort_order": 0, "code": "BTK-B01",
         "name": "Kit B", "quantity": 1, "price": 20, "catalog_order_version": 1},
        {"kind": "standalone_kit", "device_key": "model-a", "device_label": "Model A",
         "category_id": "late", "category_sort_order": 10, "code": "BTK-A01",
         "name": "Kit A", "quantity": 1, "price": 30, "catalog_order_version": 1},
    ]
    quote = {"quote_number": "BTQ-20261208-0001", "language": language, "currency": "CNY", "items": items}
    pdf = PdfReader(BytesIO(pdf_service.quote_pdf(quote)))
    text = "\n".join(page.extract_text() for page in pdf.pages)
    assert text.index("BTK-A01") < text.index("BTK-B01")
