import pytest

from backend.catalog_refactor_repository import CatalogValidationError
from backend.database import get_connection
from backend.seed import seed
from backend.standalone_kit_repository import build_kit_snapshot


def test_snapshot_captures_device_category_and_bilingual_prices():
    seed()
    with get_connection() as db:
        row = db.execute("""SELECT po.product_id, po.option_id FROM product_options po
            JOIN products p ON p.id=po.product_id JOIN options o ON o.id=po.option_id
            JOIN categories c ON c.id=o.category_id
            WHERE po.enabled=1 AND p.enabled=1 AND o.enabled=1 AND o.deleted_at IS NULL
              AND c.enabled=1 AND c.catalog_type='optional' LIMIT 1""").fetchone()
    product_id, option_id = row
    snapshot = build_kit_snapshot(product_id, option_id)
    assert snapshot['product_id'] == product_id
    assert snapshot['option_id'] == option_id
    assert snapshot['category_id']
    assert snapshot['product_model']
    assert set(snapshot['prices']) == {'CNY', 'USD'}
    assert snapshot['item_type'] == 'standalone_kit'
    with pytest.raises(CatalogValidationError):
        build_kit_snapshot(product_id, 'nonexistent')
