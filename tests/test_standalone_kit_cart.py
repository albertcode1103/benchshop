import pytest

from backend.catalog_refactor_repository import CatalogValidationError
from backend.database import get_connection
from backend.seed import seed
from backend.standalone_kit_repository import add_kit_to_cart, list_kit_cart, update_kit_cart


def test_same_device_merges_but_different_device_remains_separate():
    seed()
    with get_connection() as db:
        row = db.execute("""SELECT po.option_id, MIN(po.product_id), MAX(po.product_id)
            FROM product_options po JOIN products p ON p.id=po.product_id
            JOIN options o ON o.id=po.option_id JOIN categories c ON c.id=o.category_id
            WHERE po.enabled=1 AND p.enabled=1 AND o.enabled=1 AND o.deleted_at IS NULL
              AND c.enabled=1 AND c.catalog_type='optional'
            GROUP BY po.option_id HAVING COUNT(DISTINCT po.product_id)>1 LIMIT 1""").fetchone()
        assert row is not None
        db.execute("INSERT INTO users(id, role, email) VALUES ('kit-test-user','customer','kit-test@example.invalid')")
    option_id, first, second = row
    add_kit_to_cart('kit-test-user', first, option_id, 2)
    add_kit_to_cart('kit-test-user', first, option_id, 3)
    add_kit_to_cart('kit-test-user', second, option_id, 1)
    items = list_kit_cart('kit-test-user')
    assert {(i['product_id'], i['quantity']) for i in items} == {(first, 5), (second, 1)}
    with pytest.raises(CatalogValidationError):
        add_kit_to_cart('kit-test-user', first, option_id, 0)
    saved = add_kit_to_cart('kit-test-user', first, option_id, 1, idempotency_key='kit-unique-request')
    replay = add_kit_to_cart('kit-test-user', first, option_id, 1, idempotency_key='kit-unique-request')
    assert replay == saved
    with pytest.raises(CatalogValidationError):
        update_kit_cart('kit-test-user', saved['id'], version=saved['version'] - 1, quantity=7)
    updated = update_kit_cart('kit-test-user', saved['id'], version=saved['version'], quantity=7)
    assert updated['quantity'] == 7
