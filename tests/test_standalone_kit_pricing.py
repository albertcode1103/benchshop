import pytest

from backend.catalog_refactor_repository import CatalogValidationError
from backend.database import get_connection
from backend.pricing_service import calculate_standalone_kit_price
from backend.seed import seed


def test_standalone_kit_uses_device_override_and_rejects_unmapped(request):
    seed()
    with get_connection() as db:
        row = db.execute("""
            SELECT po.product_id, po.option_id FROM product_options po
            JOIN options o ON o.id=po.option_id
            JOIN categories c ON c.id=o.category_id
            JOIN products p ON p.id=po.product_id
            WHERE po.enabled=1 AND o.enabled=1 AND o.deleted_at IS NULL
              AND c.enabled=1 AND c.catalog_type='optional' AND p.enabled=1 LIMIT 1
        """).fetchone()
        assert row is not None
        product_id, option_id = row
        original_mapping = db.execute("SELECT price_override, enabled FROM product_options WHERE product_id=? AND option_id=?", (product_id, option_id)).fetchone()
        original_usd = db.execute("SELECT price_usd FROM options WHERE id=?", (option_id,)).fetchone()[0]
        def restore():
            with get_connection() as cleanup:
                cleanup.execute("UPDATE product_options SET price_override=?, enabled=? WHERE product_id=? AND option_id=?", (original_mapping[0], original_mapping[1], product_id, option_id))
                cleanup.execute("UPDATE options SET price_usd=? WHERE id=?", (original_usd, option_id))
        request.addfinalizer(restore)
        db.execute("UPDATE product_options SET price_override=123 WHERE product_id=? AND option_id=?", (product_id, option_id))
    result = calculate_standalone_kit_price(product_id, option_id, currency="CNY")
    assert result["amount"] == "123.00"
    assert result["price_confirmed"] is True
    with pytest.raises(CatalogValidationError):
        calculate_standalone_kit_price(product_id, "missing-option", currency="CNY")
    with get_connection() as db:
        db.execute("UPDATE options SET price_usd=47 WHERE id=?", (option_id,))
    assert calculate_standalone_kit_price(product_id, option_id, currency="USD")["amount"] == "47.00"
    with get_connection() as db:
        db.execute("UPDATE product_options SET price_override=0, enabled=0 WHERE product_id=? AND option_id=?", (product_id, option_id))
    with pytest.raises(CatalogValidationError):
        calculate_standalone_kit_price(product_id, option_id, currency="CNY")
