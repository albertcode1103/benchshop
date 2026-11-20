from io import BytesIO

from pypdf import PdfReader
from backend.pdf_service import commerce_bundle_pdf, quote_pdf


def test_kit_pdfs_show_group_without_fake_device_or_other_group():
    snapshot = {'product_id': 'device-a', 'product_model': 'MODEL-A', 'category_id': 'injector',
                'category_name': 'Injector kits', 'option_id': 'kit-a', 'code': 'KIT-A', 'name': 'Adapter'}
    entry = {'item_type': 'standalone_kit', 'source_id': 'kit-row', 'quantity': 2, 'snapshot': snapshot}
    configuration = commerce_bundle_pdf([entry], {}, lang='en')
    text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(configuration)).pages)
    assert 'MODEL-A' in text and 'Injector kits' in text and 'KIT-A' in text
    assert 'Other Items' not in text


def test_many_kits_span_pages_and_preserve_group_in_both_pdf_types():
    entries = []
    rows = []
    for index in range(100):
        code = f'KIT-{index:03d}'
        snapshot = {'product_id': 'model-a', 'product_model': 'MODEL-A', 'category_id': 'injector',
                    'category_name': 'Injector kits', 'option_id': code, 'code': code, 'name': 'Synthetic adapter'}
        entries.append({'item_type': 'standalone_kit', 'source_id': code, 'quantity': 2, 'snapshot': snapshot})
        rows.append({'kind': 'standalone_kit', 'device_key': 'model-a', 'device_label': 'MODEL-A',
                     'category_id': 'injector', 'category_name': 'Injector kits', 'code': code,
                     'name': 'Synthetic adapter', 'quantity': 2, 'price': 10})
    for pdf in (commerce_bundle_pdf(entries, {}, lang='en'), quote_pdf({'id': 'q', 'quote_number': 'BTQ-20261109-0002', 'language': 'en', 'currency': 'USD', 'items': rows})):
        pages = PdfReader(BytesIO(pdf)).pages
        assert len(pages) > 1
        text = '\n'.join(page.extract_text() for page in pages)
        assert all(code in text for code in ('MODEL-A', 'Injector kits', 'KIT-000', 'KIT-099'))
    quote = {'id': 'quote', 'quote_number': 'BTQ-20261109-0001', 'language': 'en', 'currency': 'USD', 'items': [{
        'kind': 'standalone_kit', 'device_key': 'device-a', 'device_label': 'MODEL-A',
        'category_id': 'injector', 'category_name': 'Injector kits', 'code': 'KIT-A',
        'name': 'Adapter', 'quantity': 2, 'price': 10}]}
    text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(quote_pdf(quote))).pages)
    assert 'MODEL-A' in text and 'Injector kits' in text and 'KIT-A' in text
    assert 'Other Items' not in text


def test_unconfirmed_kit_price_is_not_rendered_as_free():
    quote = {'id': 'q', 'quote_number': 'BTQ-20261109-0003', 'language': 'en', 'currency': 'USD', 'items': [{
        'kind': 'standalone_kit', 'device_key': 'm', 'device_label': 'M', 'category_id': 'c',
        'category_name': 'Kits', 'code': 'KIT-PENDING', 'name': 'Test', 'quantity': 1, 'price': 0, 'price_pending': True}]}
    text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(quote_pdf(quote))).pages)
    assert 'Pending' in text
    assert 'USD 0.00' not in text


def test_legacy_kit_labels_separate_models_and_categories_without_ids():
    rows = [{"kind": "standalone_kit", "device_label": model, "name": name, "category_name": category}
            for model, category, name in (("Model M", "Tooling", "Kit one"), ("Model N", "Tooling", "Kit two"),
                                           ("Model M", "Adapters", "Kit three"))]
    pdf = quote_pdf({"quote_number": "BTQ-20261118-0001", "language": "en", "items": rows})
    text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages)
    assert all(heading in text for heading in ("For Model M · Tooling", "For Model N · Tooling", "For Model M · Adapters"))

