"""Resolve captured quote lines without assigning ambiguous historical configurations."""
import math
import re
from collections import defaultdict


DEVICE_PREFIX = re.compile(r"^(?:设备|Device)\s*(\d+)\s*[·,，:：-]?\s*", re.IGNORECASE)
DECIMAL_NUMBER = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?", re.ASCII | re.IGNORECASE)


def positive_integer(value):
    if isinstance(value, bool) or (isinstance(value, str) and not DECIMAL_NUMBER.fullmatch(value.strip())):
        return 0
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return 0
    return int(number) if 0 < number <= 2**53 - 1 and number.is_integer() else 0


def entry_quantity(entry):
    """Use an explicit row value even if invalid. Only missing values fall back."""
    if "quantity" in entry:
        return positive_integer(entry["quantity"])
    snapshot = entry.get("snapshot")
    return positive_integer(snapshot.get("quantity", 1) if isinstance(snapshot, dict) else 1)


def share_quote_quantity(item_type, snapshot, quantity):
    if not isinstance(snapshot, dict) or item_type not in ("device_config", "standalone_kit", "tool", "accessory"):
        return 0
    if item_type == "device_config":
        product = snapshot.get("product")
        if not isinstance(product, dict) or not any(str(product.get(key) or "").strip() for key in ("id", "name", "title_name")):
            return 0
    return positive_integer(quantity)


def line_price(item):
    try:
        price = float(item.get("price", item.get("quoted_price", 0)) or 0)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    return price if math.isfinite(price) and price > 0 else 0.0


def quote_device_links(items):
    """Index all products, including invalid ones, before resolving their children."""
    sequences, parents = {}, {}
    by_key, by_sequence, by_model = defaultdict(list), defaultdict(list), defaultdict(list)

    def sequence(item):
        label = DEVICE_PREFIX.match(str(item.get("device_label") or "").strip())
        return positive_integer(item.get("device_sequence")) or (positive_integer(label[1]) if label else 0)

    for index, item in enumerate(items):
        if not isinstance(item, dict) or str(item.get("kind") or "").strip().lower() != "product":
            continue
        number = sequence(item) or len(sequences) + 1
        sequences[index] = number
        by_sequence[number].append(index)
        key = str(item.get("device_key") or "").strip()
        if key:
            by_key[key].append(index)
        models = {DEVICE_PREFIX.sub("", str(item.get(field) or "").strip()).strip().casefold()
                  for field in ("device_label", "code", "model", "device", "name")}
        for model in models - {""}:
            by_model[model].append(index)

    for index, item in enumerate(items):
        if not isinstance(item, dict) or str(item.get("kind") or "option").strip().lower() not in ("option", "surcharge"):
            continue
        key = str(item.get("parent_device_key") or item.get("device_key") or "").strip()
        if key:
            matches = by_key.get(key, [])
        elif number := sequence(item):
            matches = by_sequence.get(number, [])
        else:
            model = str(item.get("device_label") or item.get("device") or item.get("model") or "").strip().casefold()
            matches = by_model.get(model, [])
        if len(matches) == 1:
            parents[index] = matches[0]
    return sequences, parents


def visible_quote_lines(items):
    sequences, parents = quote_device_links(items)
    for index, item in enumerate(items):
        if not isinstance(item, dict) or not positive_integer(item.get("quantity", 1)):
            continue
        parent = parents.get(index)
        if parent is not None and not positive_integer(items[parent].get("quantity", 1)):
            continue
        yield index, item, sequences.get(index), parent
