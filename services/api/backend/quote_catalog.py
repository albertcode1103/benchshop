"""Capture bilingual catalog rows for a staff-authored quote without writing a cart."""

from .catalog_cart_repository import _catalog_snapshot
from .catalog_refactor_repository import CatalogValidationError
from .config_repository import _build_v2_snapshot
from .database import get_connection
from .inquiry_repository import inquiry_quote_items
from .pricing_service import catalog_quote_amount
from .repository import get_public_product_snapshot
from .standalone_kit_repository import build_kit_snapshot


def _prices(row, prices, currency):
    reference = prices[currency]
    row.update(catalog_price_snapshot=True, price_cny=prices["CNY"], price_usd=prices["USD"],
               reference_price=reference, price=reference or 0, price_pending=reference is None)


def _device_label(sequence, model, language):
    return "{} {} · {}".format("Device" if language == "en" else "设备", sequence, model)


def _device_lines(selection):
    snapshots = {}
    with get_connection() as db:
        db.execute("BEGIN")
        for lang in ("zh", "en"):
            product = get_public_product_snapshot(selection.product_id, lang, _db=db)
            if product is None:
                raise CatalogValidationError("CATALOG_PRODUCT_NOT_FOUND", "product_id")
            if lang == "zh":
                base_groups = {"voltage" if g["type"] == "power" else g["type"] for g in product["base_option_groups"]}
                categories = base_groups | {c["id"] for c in product["optional_categories"]}
                for key, value in selection.selections.items():
                    if key not in categories or (key in base_groups and isinstance(value, list) and len(value) > 1):
                        raise CatalogValidationError("CATALOG_OPTION_NOT_AVAILABLE", "selections")
            snapshots[lang] = _build_v2_snapshot(product, selection.color, selection.selections, lang,
                                                 _db=db, allow_unpriced_variant=True)

    amounts = {}
    for currency, lang in (("CNY", "zh"), ("USD", "en")):
        for line in snapshots[lang]["pricing"]["lines"]:
            if line["kind"] == "base_price":
                key = ("product", selection.product_id)
            else:
                key = ("option" if line["kind"] == "optional" else "surcharge", line["source_id"])
            amounts.setdefault(key, {})[currency] = catalog_quote_amount(line["amount"], line["price_confirmed"] or line["is_free"])

    rows_by_language = {}
    for lang, snapshot in snapshots.items():
        entry = {"item_type": "device_config", "snapshot": snapshot, "availability": "active"}
        rows_by_language[lang] = inquiry_quote_items({"items": [entry]}, selection.currency, lang)
    result = rows_by_language[selection.language]
    by_identity = {lang: {(row["kind"], row["source_id"]): row for row in rows}
                   for lang, rows in rows_by_language.items()}
    for row in result:
        key = (row["kind"], row["source_id"])
        zh, en = by_identity["zh"][key], by_identity["en"][key]
        row.update(name_zh=zh["name"], name_en=en["name"],
                   category_name_zh=zh.get("category_name", ""), category_name_en=en.get("category_name", ""),
                   device_sequence=selection.device_sequence,
                   device_label=_device_label(selection.device_sequence, snapshots[selection.language]["product"]["name"], selection.language))
        if row["kind"] == "product":
            row["device_key"] = selection.device_key
            specs_by_language = {
                lang: {spec["key"]: spec for spec in item["device_specifications"]}
                for lang, item in (("zh", zh), ("en", en))
            }
            captured = []
            for spec_key in dict.fromkeys([*specs_by_language["zh"], *specs_by_language["en"]]):
                zh_spec = specs_by_language["zh"].get(spec_key, {})
                en_spec = specs_by_language["en"].get(spec_key, {})
                spec = specs_by_language[selection.language].get(spec_key) or zh_spec or en_spec
                captured.append(dict(spec, value_zh=zh_spec.get("value", ""), value_en=en_spec.get("value", "")))
            row["device_specifications"] = captured
        else:
            row["parent_device_key"] = selection.device_key
        _prices(row, amounts[key], selection.currency)
    return result


def catalog_quote_lines(selection):
    kind = selection.kind
    if kind == "product":
        return _device_lines(selection)
    if kind in ("option", "standalone_kit"):
        snapshot = build_kit_snapshot(selection.product_id, selection.option_id)
        prices = {key: catalog_quote_amount(value["amount"], value["price_confirmed"])
                  for key, value in snapshot["prices"].items()}
    else:
        snapshot = _catalog_snapshot(selection.option_id)
        if snapshot["catalog_type"] != ("tools" if kind == "tool" else "accessories"):
            raise CatalogValidationError("CATALOG_ITEM_NOT_AVAILABLE", "option_id")
        prices = {"CNY": catalog_quote_amount(snapshot["price_cny"]), "USD": catalog_quote_amount(snapshot["price_usd"])}
    row = {key: snapshot.get(key) for key in ("code", "image_path", "category_id", "category_name_zh",
           "category_name_en", "category_sort_order", "sort_order", "name_zh", "name_en")}
    row.update(kind=kind, source_id=selection.option_id, quantity=selection.quantity, availability="active",
               name=row["name_" + selection.language] or row["code"],
               category_name=row["category_name_" + selection.language] or "",
               sort_name=row["name_zh"] or row["code"])
    if kind == "option":
        row.update(configuration_role="optional", parent_device_key=selection.device_key, device_sequence=selection.device_sequence,
                   device_label=_device_label(selection.device_sequence, snapshot["product_model"], selection.language))
    elif kind == "standalone_kit":
        row.update(device_key=selection.product_id, device_label=snapshot["product_model"])
    _prices(row, prices, selection.currency)
    return [row]
