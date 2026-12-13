import json

from backend import database, database_upgrade
from backend.catalog_cart_repository import save_catalog_item
from backend.config_repository import build_snapshot, save_config
from backend.config_routes import catalog_cart_items, configs, kit_cart_items
from backend.database import get_connection
from backend.seed import seed
from backend.standalone_kit_repository import add_kit_to_cart


def test_cart_list_availability_is_localized_safe_and_independent_of_snapshot_data(tmp_path, monkeypatch):
    for module in (database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "cart-availability.db")
    seed()
    owner = {"id": "cart-availability-owner"}
    other = {"id": "cart-availability-other"}
    with get_connection() as db:
        db.executemany(
            "INSERT INTO users(id,role,email) VALUES (?,'customer',?)",
            [(user["id"], user["id"] + "@example.invalid") for user in (owner, other)],
        )
        product_id, option_id, color = db.execute("""
            SELECT p.id, o.id, (SELECT code FROM product_colors WHERE product_id=p.id LIMIT 1)
            FROM product_options po JOIN products p ON p.id=po.product_id
            JOIN options o ON o.id=po.option_id JOIN categories c ON c.id=o.category_id
            WHERE p.enabled=1 AND o.enabled=1 AND o.deleted_at IS NULL
              AND c.enabled=1 AND c.catalog_type='optional' AND po.enabled=1
            LIMIT 1
        """).fetchone()
        db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('avail-tools','Tools','tools')")
        db.execute("INSERT INTO options(id,category_id,name,name_en,code,price) VALUES ('avail-option','avail-tools','工具','Tool','AV-1',20)")
    snapshot = build_snapshot(product_id, color, {})
    device = save_config(owner["id"], "", product_id, snapshot)
    old = save_config(owner["id"], "historical", product_id, {**snapshot, "color": {"label": "Old color"}})
    kit = add_kit_to_cart(owner["id"], product_id, option_id, 2)
    tool = save_catalog_item(owner["id"], "avail-option", 2)
    save_config(other["id"], "", product_id, snapshot)

    def statuses(response):
        return {item["id"]: item["availability"] for item in response["items"]}

    assert statuses(configs("zh", owner)) == {device["id"]: "active", old["id"]: "snapshot_only"}
    assert statuses(configs("en", owner)) == statuses(configs("zh", owner))
    assert statuses(kit_cart_items(owner)) == {kit["id"]: "active"}
    assert statuses(catalog_cart_items("en", owner)) == {tool["id"]: "active"}
    assert "price_cny" not in json.dumps(catalog_cart_items("en", owner))
    assert "price_usd" not in json.dumps(configs("zh", owner))
    assert "prices" not in json.dumps(kit_cart_items(owner))
    assert catalog_cart_items("zh", other) == kit_cart_items(other) == {"items": []}
    with get_connection() as db:
        db.execute("UPDATE products SET enabled=0 WHERE id=?", (product_id,))
        db.execute("UPDATE options SET deleted_at=CURRENT_TIMESTAMP WHERE id='avail-option'")
    assert statuses(configs("zh", owner))[device["id"]] == "inactive"
    assert statuses(kit_cart_items(owner)) == {kit["id"]: "inactive"}
    assert statuses(catalog_cart_items("zh", owner)) == {tool["id"]: "missing"}
