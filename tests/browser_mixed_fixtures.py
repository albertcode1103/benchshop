"""Synthetic mixed snapshots and PDF assertions for the isolated browser matrix."""
import json
from PIL import Image, ImageDraw


def seed_mixed_quotes(users, upload_dir):
    from backend.quote_repository import save_quote, deliver_quote
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = '1234567890abcdef1234567890abcdef.png'
    picture = Image.new('RGB', (240, 120), '#e5eff8')
    ImageDraw.Draw(picture).rectangle((25, 20, 215, 100), fill='#215b89')
    picture.save(upload_dir / filename)
    items = []
    for device in (1, 2):
        key = f'mixed-device-{device}'
        items.append(dict(kind='product', code=f'DEV{device}', name=f'合成设备 Synthetic Device {device}',
                          line_id=key, device_key=key, device_sequence=device, quantity=1, price=1000,
                          device_specifications=[{'key': 'voltage', 'value': '380V'}, {'key': 'motor', 'value': '15kW'}]))
        items.append(dict(kind='surcharge', code=f'BASE{device}', name='基础电源 Base Power', line_id=f'base-{device}',
                          parent_device_key=key, device_sequence=device, quantity=1, price=50, category_name='基础配置 / Basic Configuration'))
        for index in range(1, 19):
            items.append(dict(kind='option', code=f'OPT{device}-{index:02}', name=f'可选配置 Optional Configuration {index:02}',
                              line_id=f'option-{device}-{index}', parent_device_key=key, device_sequence=device,
                              quantity=2, price=10, category_name='可选配置 / Optional Configuration', sort_order=index))
    for kind, prefix in [('tool', 'TOOL'), ('accessory', 'ACC')]:
        for index in range(1, 13):
            items.append(dict(kind=kind, code=f'{prefix}-{index:02}', name=f'混合项目 Mixed Item {index:02}',
                              line_id=f'{kind}-{index}', quantity=2, price=5, sort_order=index))
    for item in items:
        item['image_path'] = '/api/v1/media/' + filename
    total = sum(item['quantity'] * item['price'] for item in items)
    quotes = {}
    for language in ('zh', 'en'):
        for width in (1440, 393, 320):
            quote = save_quote(None, users['a']['id'], f'Mixed {language} {width}', items, total,
                               customer_name=users['customer']['display_name'], customer_email=users['customer']['email'],
                               recipient_user_id=users['customer']['id'], customer_mode='search', language=language)
            deliver_quote(quote['id'], users['a']['id'], users['customer']['id'], expected_version=quote['version'])
            quotes[f'{language}-{width}'] = quote
    return quotes


def verify_mixed_pdfs(output, quotes):
    from pypdf import PdfReader
    results = []
    for language in ('zh', 'en'):
        for layout in ('text', 'illustrated'):
            filename = f'mixed-{language}-{layout}.pdf'
            reader = PdfReader(output / filename)
            texts = [page.extract_text() for page in reader.pages]
            all_text = '\n'.join(texts)
            quote = quotes[f'{language}-1440']
            assert len(reader.pages) >= 3, filename
            for item in quote['items']:
                # Device codes occur in both the group heading and the base-price row.
                assert all_text.count(item['code']) == (2 if item['kind'] == 'product' else 1), (filename, item['code'])
            assert f"{quote['total_price']:,.2f}" in all_text, filename
            for index, text in enumerate(texts, 1):
                for label in (['创建时间', 'PDF导出时间'] if language == 'zh' else ['Created:', 'PDF exported:']):
                    assert label in text, (filename, index, label)
                assert f'{index} / {len(texts)}' in text, (filename, index, 'page numbering')
            images = sum(len(page.images) for page in reader.pages)
            if layout == 'illustrated':
                assert images > len(reader.pages), (filename, 'item image missing')
            else:
                assert images == len(reader.pages), (filename, 'unexpected item image')
            results.append(dict(file=filename, pages=len(texts), lines=len(quote['items']), total=quote['total_price'], images=images, passed=True))
    (output / 'pdf-checks.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
