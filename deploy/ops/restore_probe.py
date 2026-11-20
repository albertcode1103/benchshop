"""Executed only inside the disposable API-image probe container by full_restore."""
import io
import base64
import hashlib
from contextlib import closing
import json
from pathlib import Path
import secrets
import re
import sqlite3
import ssl
import time
import urllib.request
from urllib.parse import quote as urlquote
import uuid
import zlib


def business_projection(path):
    """Stable private fingerprints of the original business tables."""
    with closing(sqlite3.connect(path)) as db:
        tables = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('alembic_version','quote_save_requests','sensitive_reauth') ORDER BY name")]
        result = {}
        for name in tables:
            quoted = '"' + name.replace('"', '""') + '"'
            rows = sorted(json.dumps(list(row), ensure_ascii=False, default=str) for row in db.execute('SELECT * FROM ' + quoted))
            result[name] = {'count': len(rows), 'sha256': hashlib.sha256('\n'.join(rows).encode()).hexdigest()}
        return result


def inspect_pdf(content):
    """Inspect ReportLab PDF objects and decoded text streams without dev libraries."""
    assert content.startswith(b'%PDF-') and content.rstrip().endswith(b'%%EOF')
    texts = []
    for object_match in re.finditer(rb'\d+ \d+ obj\b(.*?)endobj', content, re.S):
        match = re.search(rb'<<(.*?)>>\s*stream\r?\n(.*?)endstream', object_match[1], re.S)
        if match is None:
            continue
        dictionary, data = match.groups()
        if b'/Subtype /Image' in dictionary:
            continue
        if b'/ASCII85Decode' in dictionary:
            data = base64.a85decode(data.strip(), adobe=True)
        if b'/FlateDecode' in dictionary:
            data = zlib.decompress(data)
        texts.append(data)
    return {'pages': len(re.findall(rb'/Type\s*/Page\b', content)),
            'images': len(re.findall(rb'/Subtype\s*/Image\b', content)), 'text': b'\n'.join(texts)}


def main():
    context = ssl.create_default_context(cafile='/drill/ca.crt')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context))
    def request(path, payload=None, token=None, method=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        req = urllib.request.Request('https://restore.test' + urlquote(path, safe='/?=&'),
            data=json.dumps(payload).encode() if payload is not None else None, headers=headers, method=method)
        with opener.open(req, timeout=20) as response:
            body = response.read()
            return body if response.headers.get_content_type() != 'application/json' else json.loads(body)
    for _ in range(90):
        try:
            assert request('/api/v1/ready')['status'] == 'ready'
            break
        except (OSError, AssertionError):
            time.sleep(1)
    else:
        raise RuntimeError('HTTPS Web/API readiness timeout')
    assert b'<html' in request('/').lower()
    # Release configuration is part of recovery: a successful API probe alone
    # cannot detect an incomplete frontend bundle or an HTML fallback for images.
    manifest_text = request('/js/image-manifest.js').decode()
    manifest = json.loads(re.fullmatch(r'\s*window\.BenchShopStaticImages\s*=\s*(\{.*\})\s*;?\s*', manifest_text, re.S)[1])
    static_count = 0
    from PIL import Image
    for entry in {item['url']: item for entries in manifest.values() for item in entries}.values():
        with opener.open('https://restore.test' + entry['url'], timeout=20) as response:
            assert response.headers.get_content_type() == 'image/webp'
            assert 'max-age=31536000' in response.headers.get('Cache-Control', '')
            assert 'immutable' in response.headers.get('Cache-Control', '')
            assert response.headers.get('X-Content-Type-Options') == 'nosniff'
            assert response.headers.get('X-Frame-Options') == 'SAMEORIGIN'
            with Image.open(io.BytesIO(response.read())) as derivative:
                assert derivative.format == 'WEBP' and derivative.width == entry['width']
                derivative.load()
        static_count += 1
    for path in ('/', '/index.html', '/js/auth.js', '/js/cart.js'):
        with opener.open('https://restore.test' + path, timeout=20) as response:
            assert 'no-cache' in response.headers.get('Cache-Control', ''), path
    with opener.open('https://restore.test/assets/fonts/harmonyos-sans/HarmonyOS_Sans.ttf', timeout=20) as response:
        assert response.headers.get_content_type() == 'font/ttf'
        assert 'max-age=604800' in response.headers.get('Cache-Control', '')
    for path in ('/assets/image-variants/missing.webp', '/assets/image-variants/' + '0' * 64 + '-v2-160.webp',
                 '/.env', '/deploy/.env', '/data/boten.db', '/backend/main.py', '/tb/private.xlsx'):
        try:
            request(path)
        except urllib.error.HTTPError as error:
            assert error.code == 404, path
        else:
            raise AssertionError('Private/missing resource returned success: ' + path)
    assert business_projection('/data/boten.db') == json.loads(Path('/drill/pre-migration.json').read_text()), 'Migration changed original business rows'
    # Migration is deliberately candidate entrypoint's real migration, never stamp.
    with sqlite3.connect('/data/boten.db') as db:
        revision = db.execute('SELECT version_num FROM alembic_version').fetchone()[0]
        assert revision == '20261018_0034', 'Unexpected candidate revision'
        assert db.execute('PRAGMA quick_check').fetchone()[0] == 'ok'
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
        assert db.execute('SELECT count(*) FROM sessions').fetchone()[0] == 0
        assert db.execute('SELECT count(*) FROM users WHERE enabled=1').fetchone()[0] == 0
    from backend.user_repository import create_user
    password = secrets.token_urlsafe(32)
    suffix = uuid.uuid4().hex
    sales = create_user('sales-' + suffix + '@example.invalid', None, password, role='sales', display_name='RESTORE DRILL')
    with sqlite3.connect('/data/boten.db') as db:
        phone = next('+120255501{:02}'.format(i) for i in range(100)
                     if not db.execute('SELECT 1 FROM users WHERE phone=?', ('+120255501{:02}'.format(i),)).fetchone())
    customer = create_user('customer-' + suffix + '@example.invalid', phone, password, display_name='RESTORE DRILL CUSTOMER', phone_country='US')
    def login(user):
        response = request('/api/v1/auth/login', {'identifier': user['email'], 'password': password})
        assert response['user']['id'] == user['id']
        return response['session']['token']
    staff_token, customer_token = login(sales), login(customer)
    matches = request('/api/v1/staff/customers?query=' + phone[2:], token=staff_token)['items']
    selected = next(item for item in matches if item['id'] == customer['id'])
    assert selected['phone_e164'] == phone and selected['phone_country'] == 'US'
    # Existing product bitmap from candidate API static assets, validated as decodable.
    from PIL import Image
    image = next(p for p in Path('/app/apps/web/tb').rglob('*.png') if p.is_file() and 'site' not in p.parts)
    with Image.open(image) as source:
        source.verify()
    image_path = '/' + image.relative_to('/app/apps/web').as_posix()
    assert request(image_path), 'Candidate Web image missing product bitmap'
    # Synthetic catalog rows live only in this disposable restored copy. Real
    # cart/share/inquiry HTTP endpoints then exercise all three export paths.
    category_id, option_id = 'drill-category-' + suffix, 'drill-option-' + suffix
    with sqlite3.connect('/data/boten.db') as db:
        db.execute("INSERT INTO categories(id,name,name_en,catalog_type) VALUES(?,?,?,'tools')", (category_id, '恢复演练', 'Restore Drill'))
        db.execute('INSERT INTO options(id,category_id,code,name,name_en,image_path,price,price_usd) VALUES(?,?,?,?,?,?,?,?)',
                   (option_id, category_id, 'DRILL01', '恢复工具', 'Restore Tool', image_path, 1250, 200))
    saved_cart = request('/api/v1/cart/catalog-items', {'option_id': option_id, 'quantity': 2, 'idempotency_key': 'cart-' + suffix}, customer_token)
    share = request('/api/v1/cart/share', {'items': [{'item_type': 'tool', 'id': saved_cart['id']}], 'lang': 'zh', 'idempotency_key': 'share-' + suffix}, customer_token)
    inquiry = request('/api/v1/customer/inquiries/cart', {'lang': 'zh', 'message': 'RESTORE DRILL', 'idempotency_key': 'inquiry-' + suffix}, customer_token)
    converted = request('/api/v1/staff/inquiries/' + inquiry['id'] + '/convert-to-quote', {'version': inquiry['version']}, staff_token)
    assert converted['inquiry']['converted_quote_id'] == converted['quote']['id']
    payload = {'title': 'RESTORE DRILL 报价', 'currency': 'CNY', 'language': 'zh',
        'customer_name': customer['display_name'], 'customer_email': customer['email'], 'customer_phone': selected['phone_e164'],
        'recipient_user_id': customer['id'], 'customer_mode': 'manual', 'total_price': 25,
        'idempotency_key': 'drill-' + suffix,
        'items': [{'kind': 'tool', 'name': '恢复演练 Restore Tool', 'code': 'DRILL01',
                   'quantity': 2, 'price': 12.5, 'image_path': image_path}]}
    quote = request('/api/v1/quotes', payload, staff_token)
    quote_id = quote['id']
    reopened = request('/api/v1/quotes/' + quote_id, token=staff_token)
    assert reopened['title'] == payload['title'] and reopened['version'] == quote['version']
    request('/api/v1/staff/quotes/' + quote_id + '/deliver',
            {'recipient_user_id': customer['id'], 'version': reopened['version']}, staff_token)
    delivered = request('/api/v1/customer/me/quotes/' + quote_id, token=customer_token)
    assert delivered['title'] == payload['title']
    pdfs = {}
    documents = {'quote': '/api/v1/quotes/' + quote_id + '/pdf',
                 'share': '/api/v1/shares/' + share['code'] + '/pdf',
                 'inquiry': '/api/v1/staff/inquiries/' + inquiry['id'] + '/pdf'}
    before_export = request('/api/v1/quotes/' + quote_id, token=staff_token)
    for kind, endpoint in documents.items():
        for language in ('zh', 'en'):
            image_counts = {}
            for layout in ('text', 'illustrated'):
                started = time.monotonic()
                content = request(endpoint + '?lang=' + language + '&layout=' + layout, token=staff_token)
                pdf = inspect_pdf(content)
                assert pdf['pages'] and b'DRILL01' in pdf['text']
                if kind != 'quote':
                    assert b'Unit Price' not in pdf['text'] and b'25.00' not in pdf['text'], 'Configuration leaked price'
                image_counts[layout] = pdf['images']
                filename = kind + '-' + language + '-' + layout + '.pdf'
                Path('/samples', filename).write_bytes(content)
                pdfs[filename] = {'bytes': len(content), 'pages': pdf['pages'], 'images': pdf['images'], 'duration_seconds': time.monotonic() - started}
            assert image_counts['illustrated'] > image_counts['text'], 'Product image absent from illustrated PDF'
    assert request('/api/v1/quotes/' + quote_id, token=staff_token) == before_export, 'Export modified quote snapshot'
    cart_before = request('/api/v1/cart/catalog-items', token=customer_token)
    endpoint = '/api/v1/cart/catalog-options/' + option_id
    for body in ({'quantity': 0}, {'quantity': 0, 'expected_versions': {saved_cart['id']: saved_cart['version'] + 1}}):
        try:
            request(endpoint, body, customer_token, method='PUT')
        except urllib.error.HTTPError as error:
            assert error.code == 409
        else:
            raise AssertionError('Unversioned/stale zero-quantity deletion succeeded')
        assert request('/api/v1/cart/catalog-items', token=customer_token) == cart_before
    request(endpoint, {'quantity': 0, 'expected_versions': {saved_cart['id']: saved_cart['version']}}, customer_token, method='PUT')
    assert not request('/api/v1/cart/catalog-items', token=customer_token)['items']
    with sqlite3.connect('/data/boten.db') as db:
        assert db.execute('PRAGMA quick_check').fetchone()[0] == 'ok'
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
    print(json.dumps({'https_ca_verified': True, 'web_api_proxy': True, 'revision': revision,
        'static_variants_verified': static_count, 'static_cache_mime_and_404': True,
        'original_business_projection_preserved': True,
        'copied_sessions_removed': True, 'copied_accounts_disabled': True, 'synthetic_login': True,
        'quote_save_reopen_deliver_customer_view': True, 'zero_quantity_delete_requires_versions': True,
        'registered_phone_search_save_deliver': True,
        'product_bitmap': image_path, 'pdfs': pdfs}))


if __name__ == '__main__':
    main()
