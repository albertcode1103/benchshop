"""Live catalog checks for saved configurations and commerce documents."""

from .database import get_connection


def _options(snapshot):
    categories = snapshot.get("categories")
    if not isinstance(categories, list):
        return []
    return [
        str(option["id"])
        for category in categories
        if isinstance(category, dict) and isinstance(category.get("options"), list)
        for option in category["options"]
        if isinstance(option, dict) and option.get("id")
    ]


def _product_id(item_type, snapshot):
    product = snapshot.get("product")
    if item_type == "device_config":
        return str(product.get("id") or "").strip() if isinstance(product, dict) else ""
    return str(snapshot.get("product_id") or "").strip() if item_type == "standalone_kit" else ""


def _select_rows(db, statement, values):
    values = sorted(values - {""})
    for offset in range(0, len(values), 400):
        chunk = values[offset:offset + 400]
        yield from db.execute(statement.format(",".join("?" for _ in chunk)), chunk)


class DocumentAvailability:
    """Load only the catalog references needed by the supplied saved items."""

    def __init__(self, entries):
        products, options, base_options, kit_options = set(), set(), set(), set()
        for item_type, snapshot in entries:
            if not isinstance(snapshot, dict):
                continue
            product_id = _product_id(item_type, snapshot)
            if product_id:
                products.add(product_id)
            if item_type == "device_config":
                selected = _options(snapshot)
                options.update(selected)
                base_options.update(selected)
            else:
                option_id = str(snapshot.get("option_id") or "").strip()
                if option_id:
                    options.add(option_id)
                if option_id and item_type == "standalone_kit":
                    kit_options.add(option_id)
        if not products and not options:
            self.products, self.options, self.base, self.mappings = {}, {}, {}, {}
            return
        with get_connection() as db:
            self.products = {
                row["id"]: row["enabled"]
                for row in _select_rows(db, "SELECT id, enabled FROM products WHERE id IN ({})", products)
            }
            self.options = {row["id"]: row for row in _select_rows(db, """
                SELECT o.id, o.enabled, o.deleted_at, c.enabled AS category_enabled, c.catalog_type
                FROM options o LEFT JOIN categories c ON c.id=o.category_id WHERE o.id IN ({})
            """, options)}
            self.base = {(row["product_id"], row["id"]): row for row in _select_rows(db, """
                SELECT o.id, o.enabled, NULL AS deleted_at, g.enabled AS category_enabled, g.product_id
                FROM product_base_options o JOIN product_base_option_groups g ON g.id=o.group_id
                WHERE o.id IN ({})
            """, base_options)}
            self.mappings = {
                (row["product_id"], row["option_id"]): row["enabled"]
                for row in _select_rows(db, """
                    SELECT product_id, option_id, enabled FROM product_options WHERE option_id IN ({})
                """, kit_options)
                if row["product_id"] in self.products
            }

    def check(self, item_type, snapshot):
        if not isinstance(snapshot, dict) or not snapshot:
            return {"status": "snapshot_only", "details": ["SNAPSHOT_EMPTY"]}
        product_id = _product_id(item_type, snapshot)
        if item_type == "device_config":
            if not product_id:
                return {"status": "snapshot_only", "details": ["PRODUCT_REFERENCE_MISSING"]}
            if product_id not in self.products:
                return {"status": "missing", "details": [product_id]}
            if not self.products[product_id]:
                return {"status": "inactive", "details": [product_id]}
            selected = _options(snapshot)
            found = {key: self.base.get((product_id, key)) or self.options.get(key) for key in selected}
            missing = [key for key in selected if found[key] is None or found[key]["deleted_at"]]
            if missing:
                return {"status": "missing", "details": missing}
            inactive = [key for key in selected if not (found[key]["enabled"] and found[key]["category_enabled"])]
            if inactive:
                return {"status": "inactive", "details": inactive}
            color = snapshot.get("color")
            if not isinstance(color, dict) or not str(color.get("code") or "").strip():
                return {"status": "snapshot_only", "details": ["COLOR_REFERENCE_MISSING"]}
        else:
            option_id = str(snapshot.get("option_id") or "").strip()
            option = self.options.get(option_id)
            if item_type == "standalone_kit":
                identifiers = [product_id, option_id]
                if product_id not in self.products or option is None or option["deleted_at"] or option["catalog_type"] != "optional":
                    return {"status": "missing", "details": identifiers}
                if not all((self.products[product_id], option["enabled"], option["category_enabled"],
                            self.mappings.get((product_id, option_id)))):
                    return {"status": "inactive", "details": identifiers}
            else:
                if not option_id:
                    return {"status": "snapshot_only", "details": ["CATALOG_REFERENCE_MISSING"]}
                expected_type = "tools" if item_type == "tool" else "accessories"
                if option is None or option["deleted_at"] or option["catalog_type"] != expected_type:
                    return {"status": "missing", "details": [option_id]}
                if not (option["enabled"] and option["category_enabled"]):
                    return {"status": "inactive", "details": [option_id]}
        return {"status": "active", "details": []}


def add_cart_availability(items, kind):
    if items:
        references = []
        for item in items:
            item_type = kind(item)
            snapshot = item["snapshot"]
            if item_type != "device_config":
                snapshot = {**(snapshot if isinstance(snapshot, dict) else {}),
                            "option_id": item.get("option_id"), "product_id": item.get("product_id")}
            references.append((item_type, snapshot))
        lookup = DocumentAvailability(references)
        for item, (item_type, snapshot) in zip(items, references):
            item["availability"] = lookup.check(item_type, snapshot)["status"]
    return items
