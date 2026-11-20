import pytest
from backend.account_errors import AccountError
from backend.commerce_repository import archive_cart_items, create_commerce_share, get_any_share, import_share_to_cart
from backend.database import get_connection
from backend.seed import seed
from backend.standalone_kit_repository import add_kit_to_cart, list_kit_cart


def test_share_and_import_keep_device_identity_and_quantity():
    seed()
    with get_connection() as db:
        option, product_a, product_b = db.execute("""SELECT po.option_id,MIN(po.product_id),MAX(po.product_id)
            FROM product_options po JOIN products p ON p.id=po.product_id JOIN options o ON o.id=po.option_id
            JOIN categories c ON c.id=o.category_id WHERE po.enabled=1 AND p.enabled=1 AND o.enabled=1
            AND o.deleted_at IS NULL AND c.enabled=1 AND c.catalog_type='optional'
            GROUP BY po.option_id HAVING COUNT(DISTINCT po.product_id)>1 LIMIT 1""").fetchone()
        for identity in ('kit-share-owner', 'kit-share-reader'):
            db.execute("INSERT INTO users(id,role,email) VALUES (?,'customer',?)", (identity, identity + '@example.invalid'))
    first = add_kit_to_cart('kit-share-owner', product_a, option, 2)
    second = add_kit_to_cart('kit-share-owner', product_b, option, 3)
    refs = [{'item_type': 'standalone_kit', 'id': item['id']} for item in (first, second)]
    share = create_commerce_share(refs, 'kit-share-owner')
    restored = get_any_share(share['code'], 'zh', increment_view=False)
    assert {item['snapshot']['product_id'] for item in restored['items']} == {product_a, product_b}
    result = import_share_to_cart(share['code'], 'kit-share-reader', 'kit-share-import-1')
    assert result['imported_count'] == 2
    assert {(i['product_id'], i['quantity']) for i in list_kit_cart('kit-share-reader')} == {(product_a, 2), (product_b, 3)}
    assert import_share_to_cart(share['code'], 'kit-share-reader', 'kit-share-import-1')['replayed'] is True
    with pytest.raises(AccountError):
        archive_cart_items([{'item_type': 'standalone_kit', 'id': first['id'], 'version': first['version'] + 1}], 'kit-share-owner')
    assert archive_cart_items([{'item_type': 'standalone_kit', 'id': first['id'], 'version': first['version']}], 'kit-share-owner') == 1
