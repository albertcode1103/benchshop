"""Stable natural ordering for catalog codes across business documents."""
import re


def catalog_code_key(value):
    text = str(value or "").strip().lower()
    return tuple((1, int(part)) if part.isascii() and part.isdigit() else (0, part)
                 for part in re.split(r"([0-9]+)", text) if part)


def legacy_sort_value(value):
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return 2147483647


def sort_value(value):
    """Match detailCatalogRank, including integral decimal strings from snapshots."""
    if isinstance(value, str):
        value = value.strip()
        if not re.fullmatch(r"[+-]?[0-9]+(?:\.0+)?", value):
            return 2147483647
        value = value.partition(".")[0]
    elif isinstance(value, bool) or (isinstance(value, float) and not value.is_integer()):
        return 2147483647
    rank = legacy_sort_value(value)
    return rank if -2147483648 <= rank <= 2147483647 else 2147483647


def captured_rank(item, field, fallback=None):
    """Keep zero ranks. Older snapshots used catalog_* names."""
    for key in (field, "catalog_" + field):
        if item.get(key) not in (None, ""):
            return item[key]
    return fallback


def catalog_item_key(item):
    return (sort_value(captured_rank(item, "category_sort_order")),
            sort_value(captured_rank(item, "sort_order")),
            catalog_code_key(item.get("code")),
            catalog_code_key(item.get("sort_name") or item.get("name")))


def quote_item_key(item):
    """Current quotes only. Stable sorting preserves custom lines and exact ties."""
    kind = item.get("kind")
    if kind in ("product", "option", "surcharge"):
        return (0, sort_value(item.get("device_sequence")), 0 if kind == "product" else 1,
                *catalog_item_key(item))
    if kind == "standalone_kit":
        model = item.get("device_key") or item.get("device_label") or item.get("device")
        return (1, str(model or "").strip(), *catalog_item_key(item))
    if kind in ("tool", "accessory"):
        return (2 if kind == "tool" else 3, *catalog_item_key(item))
    return (4 if kind == "custom" else 5,)
