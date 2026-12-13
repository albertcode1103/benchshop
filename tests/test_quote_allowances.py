import pytest
import json
import subprocess
from io import BytesIO
from pypdf import PdfReader
from pathlib import Path
from tests.test_quote_history_snapshots import isolated
from backend.auth_routes import current_user
from backend.main import app
from backend.quote_repository import get_quote_revision, quote_history, get_customer_quote
from pydantic import ValidationError
from backend.config_routes import QuoteRequest
from backend.quote_repository import _normalize_quote_items
from backend.pdf_service import _aggregate_quote_items


def allowance_items():
    return [
        dict(kind='product', name='Device', code='CR1016', device_key='d1', quantity=1, price=1000),
        dict(kind='option', name='Adapter', source_id='adapter', parent_device_key='d1', category_id='heui',
             line_id='free', quantity=2, price=0, reference_price=20, price_cny=20, price_usd=2,
             auto_price_group='original', auto_price_role='free'),
        dict(kind='option', name='Adapter', source_id='adapter', parent_device_key='d1', category_id='heui',
             line_id='charged', quantity=1, price=20, reference_price=20, price_cny=20, price_usd=2,
             auto_price_group='original', auto_price_role='charged'),
    ]


def test_allowance_save_normalization_and_pdf_keep_both_prices():
    request = QuoteRequest(items=allowance_items())
    normalized = _normalize_quote_items(request.items)
    assert normalized[1]['price_overridden'] is False
    assert normalized[1]['auto_price_role'] == 'free'
    assert normalized[1]['reference_price'] == 20
    assert normalized[2]['auto_price_group'] == 'original'
    assert [(x['quantity'], x['price']) for x in _aggregate_quote_items(normalized[1:])] == [(2, 0), (1, 20)]
    assert _normalize_quote_items(normalized) == normalized


def test_manual_changes_on_free_lines_remain_manual():
    items = allowance_items()
    items[1]['price'] = 3
    assert _normalize_quote_items(items)[1]['price_overridden'] is True
    items[1]['price'] = 0
    items[1]['price_overridden'] = True
    assert _normalize_quote_items(items)[1]['price_overridden'] is True


@pytest.mark.parametrize('patch', [
    {'auto_price_role': 'invalid'}, {'auto_price_group': 'x' * 101},
    {'auto_price_group': {}}, {'auto_price_group': ''}, {'auto_price_role': None},
])
def test_invalid_allowance_metadata_rejected(patch):
    items = allowance_items()
    items[1].update(patch)
    with pytest.raises(ValidationError):
        QuoteRequest(items=items)


@pytest.mark.parametrize('currency', ['CNY', 'USD'])
def test_allowance_http_roundtrip_history_customer_and_pdf(isolated, currency, tmp_path):
    app.dependency_overrides[current_user] = lambda: {'id': 'a', 'role': 'sales'}
    def auto(items):
        process = subprocess.run(['node', 'tests/quote_auto_price.cjs', '--json'],
            input=json.dumps({'items': items, 'currency': currency}),
            capture_output=True, text=True, check=True, cwd=Path(__file__).resolve().parents[1])
        return json.loads(process.stdout)['items']
    items = allowance_items()
    items[0].update(price_cny=1000, price_usd=100)
    items = auto(items)
    expected = 1020 if currency == 'CNY' else 102
    payload = dict(title='Adapter allowance', items=items, currency=currency, customer_email='customer@example.invalid', recipient_user_id='customer')
    response = isolated.post('/api/v1/quotes', json=payload)
    assert response.status_code == 201, response.text
    saved = response.json()
    url = f"/api/v1/quotes/{saved['id']}"
    reopened = isolated.get(url).json()
    assert reopened['total_price'] == expected
    assert reopened['items'][1]['price_overridden'] is False
    repriced = auto(reopened['items'])
    assert [(x['quantity'], x['price']) for x in repriced] == [(x['quantity'], x['price']) for x in reopened['items']]
    response = isolated.post('/api/v1/quotes', json={**payload, 'items': repriced, 'quote_id': saved['id'], 'version': reopened['version']})
    assert response.status_code == 201, response.text
    saved = response.json()
    revision_id = quote_history(saved['id'])['revisions'][-1]['id']
    historical = get_quote_revision(revision_id)
    assert historical['total_price'] == expected
    for lang in ('zh', 'en'):
        pdf = isolated.get(url + f'/pdf?lang={lang}')
        assert pdf.status_code == 200, pdf.text[:200] if pdf.status_code != 200 else ''
        assert pdf.content.startswith(b'%PDF-')
        text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(pdf.content)).pages)
        assert f'{expected:,.2f}' in text
        assert '0.00' in text
        assert ('20.00' if currency == 'CNY' else '2.00') in text
        (tmp_path / f'allowance-{currency}-{lang}.pdf').write_bytes(pdf.content)
    delivered = isolated.post(f"/api/v1/staff/quotes/{saved['id']}/deliver", json={'recipient_user_id':'customer', 'version':saved['version']})
    assert delivered.status_code == 200, delivered.text
    delivered_snapshot = get_customer_quote(saved['id'], 'customer')
    assert [(x['quantity'], x['price']) for x in delivered_snapshot['items']] == [(x['quantity'], x['price']) for x in reopened['items']]
    current = isolated.get(url).json()
    changed = [dict(item) for item in repriced]
    changed[-1].update(price=7, price_overridden=True)
    assert isolated.post('/api/v1/quotes', json={**payload, 'items':changed, 'quote_id':saved['id'], 'version':current['version']}).status_code == 201
    assert get_customer_quote(saved['id'], 'customer')['items'] == delivered_snapshot['items']
    assert get_quote_revision(revision_id)['items'] == historical['items']
