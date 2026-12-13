"""Device-specific optional-kit snapshots for independent purchasing."""

import json
import uuid

from .catalog_refactor_repository import CatalogValidationError
from .database import get_connection
from .pricing_service import _major_to_minor, _minor_to_decimal_string


def build_kit_snapshot(product_id: str, option_id: str):
    with get_connection() as db:
        row = db.execute("""
            SELECT p.id AS product_id, p.name AS product_model,
                   p.title_name AS product_name_zh, p.title_name_en AS product_name_en,
                   c.id AS category_id, c.name AS category_name_zh,
                   c.name_en AS category_name_en, c.sort_order AS category_sort_order,
                   o.id AS option_id, o.code, o.name AS name_zh, o.name_en,
                   o.description AS description_zh, o.description_en,
                   o.notes AS note_zh, o.note_en,
                   COALESCE(po.image_override, o.image_path) AS image_path,
                   o.image_width, o.image_height, o.sort_order,
                   COALESCE(po.price_override, o.price) AS price_cny, o.price_usd,
                   po.price_override IS NOT NULL AS has_cny_override
            FROM product_options po JOIN products p ON p.id=po.product_id
            JOIN options o ON o.id=po.option_id JOIN categories c ON c.id=o.category_id
            WHERE po.product_id=? AND po.option_id=? AND po.enabled=1 AND p.enabled=1
              AND o.enabled=1 AND o.deleted_at IS NULL AND c.enabled=1
              AND c.catalog_type='optional'
        """, (product_id, option_id)).fetchone()
    if row is None:
        raise CatalogValidationError("CATALOG_OPTION_NOT_AVAILABLE", "option_id")
    snapshot = dict(row)
    has_cny_override = snapshot.pop("has_cny_override")
    snapshot['item_type'] = 'standalone_kit'
    snapshot['prices'] = {}
    for currency, field in (('CNY', 'price_cny'), ('USD', 'price_usd')):
        minor = _major_to_minor(snapshot.pop(field))
        snapshot['prices'][currency] = {'amount': _minor_to_decimal_string(minor),
                                        'price_confirmed': minor > 0 or (currency == 'CNY' and bool(has_cny_override))}
    return snapshot


def list_kit_cart(user_id: str):
    with get_connection() as db:
        rows = db.execute("SELECT * FROM saved_kit_items WHERE user_id=? AND archived_at IS NULL ORDER BY created_at, id", (user_id,)).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item['snapshot'] = json.loads(item.pop('snapshot_json'))
        items.append(item)
    return items


def add_kit_to_cart(user_id: str, product_id: str, option_id: str, quantity: int, *, idempotency_key=None):
    from .cart_requests import replay, remember
    if isinstance(quantity, bool) or not isinstance(quantity, int) or not 1 <= quantity <= 999:
        raise CatalogValidationError('CATALOG_QUANTITY_INVALID', 'quantity')
    with get_connection() as db:
        db.execute('BEGIN IMMEDIATE')
        payload = [product_id, option_id, quantity]
        previous = replay(db, user_id, idempotency_key, 'kit_create', payload)
        if previous is not None:
            return previous
        snapshot = build_kit_snapshot(product_id, option_id)
        row = db.execute('SELECT id, quantity FROM saved_kit_items WHERE user_id=? AND product_id=? AND option_id=? AND archived_at IS NULL', (user_id, product_id, option_id)).fetchone()
        if row:
            total = row['quantity'] + quantity
            if total > 999:
                raise CatalogValidationError('CATALOG_QUANTITY_INVALID', 'quantity')
            item_id = row['id']
            db.execute('UPDATE saved_kit_items SET quantity=?, version=version+1, updated_at=CURRENT_TIMESTAMP WHERE id=?', (total, item_id))
        else:
            item_id = uuid.uuid4().hex
            db.execute('INSERT INTO saved_kit_items(id,user_id,product_id,option_id,quantity,snapshot_json) VALUES (?,?,?,?,?,?)', (item_id, user_id, product_id, option_id, quantity, json.dumps(snapshot, ensure_ascii=False)))
        result = dict(db.execute('SELECT * FROM saved_kit_items WHERE id=?', (item_id,)).fetchone())
        result['snapshot'] = json.loads(result.pop('snapshot_json'))
        remember(db, user_id, idempotency_key, 'kit_create', payload, result)
    return result


def update_kit_cart(user_id: str, item_id: str, *, version: int, quantity: int):
    if isinstance(quantity, bool) or not isinstance(quantity, int) or not 0 <= quantity <= 999:
        raise CatalogValidationError('CATALOG_QUANTITY_INVALID', 'quantity')
    with get_connection() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM saved_kit_items WHERE user_id=? AND id=? AND archived_at IS NULL', (user_id, item_id)).fetchone()
        if row is None:
            raise CatalogValidationError('CATALOG_CART_ITEM_NOT_FOUND', 'item_id')
        if row['version'] != version:
            raise CatalogValidationError('CATALOG_CART_VERSION_CONFLICT', 'version', {'current_version': row['version']})
        if quantity == 0:
            db.execute('UPDATE saved_kit_items SET archived_at=CURRENT_TIMESTAMP, version=version+1, updated_at=CURRENT_TIMESTAMP WHERE id=?', (item_id,))
            return None
        db.execute('UPDATE saved_kit_items SET quantity=?, version=version+1, updated_at=CURRENT_TIMESTAMP WHERE id=?', (quantity, item_id))
        result = dict(db.execute('SELECT * FROM saved_kit_items WHERE id=?', (item_id,)).fetchone())
    result['snapshot'] = json.loads(result.pop('snapshot_json'))
    return result
