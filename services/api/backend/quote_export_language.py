"""Read-only PDF localization from captured bilingual source snapshots.

Labels never use today's catalog; images may use exact-ID current main images.
Custom line names and unsupported historical translations remain as captured.
"""
from copy import deepcopy
import json
from .database import get_connection
from .inquiry_repository import inquiry_quote_items
from .quote_lines import quote_device_links


def _source_entries(db, quote, language):
    rows = []
    if quote.get("source_inquiry_id"):
        rows = db.execute("SELECT item_type,source_id,snapshot_json FROM customer_inquiry_items WHERE inquiry_id=? ORDER BY sort_order,created_at,id", (quote["source_inquiry_id"],)).fetchall()
    elif quote.get("source_share_id"):
        rows = db.execute("SELECT item_type,source_id,snapshot_json FROM commerce_share_items WHERE share_id=? ORDER BY sort_order,created_at,id", (quote["source_share_id"],)).fetchall()
        if not rows:
            rows = db.execute("SELECT 'device_config' AS item_type,config_id AS source_id,snapshot_json FROM config_share_items WHERE share_id=? ORDER BY sort_order,created_at,id", (quote["source_share_id"],)).fetchall()
    entries = []
    for row in rows:
        try:
            stored = json.loads(row["snapshot_json"])
        except (TypeError, ValueError):
            continue
        if not isinstance(stored, dict): continue
        snapshot = stored.get(language) if "zh" in stored or "en" in stored else stored if stored.get("language", "zh") == language else None
        # Retain device positions even if a legacy translation is unavailable.
        entries.append({"item_type": row["item_type"], "source_id": row["source_id"], "snapshot": snapshot or {}})
    return entries


def _identities(items, links=None):
    sequences, parents = links if links is not None else quote_device_links(items)
    for index, item in enumerate(items):
        kind = item.get("kind")
        if kind in ("product", "option", "surcharge"):
            position = sequences.get(parents.get(index, index))
        elif kind == "standalone_kit":
            position = item.get("device_key") or ""
        else:
            position = 0
        yield (item.get("kind"), position, item.get("source_id")), item


def _localize_spec_values(specs, source_specs, target_specs):
    """Project captured values by unique key, keeping edits and row metadata."""
    def unique_specs(values):
        result = {}
        for spec in values if isinstance(values, list) else []:
            if isinstance(spec, dict) and isinstance(spec.get("key"), str):
                key = spec["key"]
                result[key] = spec if key not in result else None
        return result

    source = unique_specs(source_specs)
    target = unique_specs(target_specs)
    for spec in specs if isinstance(specs, list) else []:
        if not isinstance(spec, dict):
            continue
        original = source.get(spec.get("key"))
        translated = target.get(spec.get("key"))
        if original and translated and spec.get("value") == original.get("value") and translated.get("value"):
            spec["value"] = deepcopy(translated["value"])


def localize_quote_export(quote, language):
    result = deepcopy(quote)
    original_language = "en" if quote.get("language") == "en" else "zh"
    result["language"] = language
    if language == original_language:
        return result
    with get_connection() as db:
        original_entries = _source_entries(db, quote, original_language)
        target_entries = _source_entries(db, quote, language)
    original = dict(_identities(inquiry_quote_items({"items": original_entries}, quote.get("currency", "CNY")))) if original_entries else {}
    translated = dict(_identities(inquiry_quote_items({"items": target_entries}, quote.get("currency", "CNY")))) if target_entries else {}
    for identity, item in _identities(result.get("items") or []):
        if "name_zh" in item:
            # The picker captures both labels with each line, including lines
            # appended to a source quote. Staff may subsequently edit a label.
            for key in ("name", "category_name"):
                if item.get(key) == item.get(f"{key}_{original_language}") and item.get(f"{key}_{language}"):
                    item[key] = item[f"{key}_{language}"]
            for spec in item.get("device_specifications") or []:
                if spec.get("value") == spec.get("value_" + original_language) and spec.get("value_" + language):
                    spec["value"] = spec["value_" + language]
            continue
        source = original.get(identity, {}) if identity[1] is not None else {}
        target = translated.get(identity, {}) if identity[1] is not None else {}
        for key in ("name", "category_name"):
            # Do not silently replace salesperson edits or reorder categories.
            if source.get(key) and item.get(key) == source[key] and target.get(key):
                item[key] = deepcopy(target[key])
        _localize_spec_values(item.get("device_specifications"), source.get("device_specifications"), target.get("device_specifications"))
        if not target and language == "en":
            for key in ("name", "category_name"):
                if item.get(key + "_en"): item[key] = item[key + "_en"]
    return result


def _current_image_references(db, item, product_id):
    """Match current images by catalog identity, including model overrides."""
    source_id = item.get("source_id")
    if not source_id:
        return []
    if item.get("kind") == "product":
        rows = db.execute("SELECT code,label,label_en,image_path FROM product_colors WHERE product_id=? AND enabled=1 ORDER BY is_default DESC,sort_order,code", (source_id,)).fetchall()
        code = item.get("color_code")
        color = next((spec.get("value") for spec in item.get("device_specifications") or [] if spec.get("key") == "color"), "")
        matches = [row for row in rows if row["code"] == code] if code else [row for row in rows if color and color in (row["code"], row["label"], row["label_en"])]
        return [matches[0]["image_path"]] if len(matches) == 1 else []
    if item.get("kind") not in ("option", "surcharge", "standalone_kit", "tool", "accessory"):
        return []
    row = db.execute("SELECT image_path FROM options WHERE id=? AND deleted_at IS NULL", (source_id,)).fetchone()
    if not row:
        return []
    references = []
    if product_id and item.get("kind") in ("option", "surcharge", "standalone_kit"):
        mapping = db.execute("SELECT image_override FROM product_options WHERE product_id=? AND option_id=? AND enabled=1", (product_id, source_id)).fetchone()
        if mapping:
            references.append(mapping["image_override"])
    references.append(row["image_path"])
    return references


def enrich_quote_export_images(quote):
    """Read current catalog images for this export, then usable captured images."""
    from .pdf_service import _pdf_image_content
    result = deepcopy(quote)
    language = "en" if quote.get("language") == "en" else "zh"
    image_cache = {}
    reference_cache = {}
    items = result.get("items") or []
    links = quote_device_links(items)
    _, parents = links
    with get_connection() as db:
        entries = _source_entries(db, quote, language)
        try:
            captured = dict(_identities(inquiry_quote_items({"items": entries}, quote.get("currency", "CNY")))) if entries else {}
        except ValueError:
            captured = {}
        for index, (identity, item) in enumerate(_identities(items, links)):
            parent = items[parents[index]] if index in parents else {}
            product_id = item.get("device_key") if item.get("kind") == "standalone_kit" else parent.get("source_id")
            color_value = tuple((spec.get("key"), spec.get("value")) for spec in item.get("device_specifications") or [])
            key = (item.get("kind"), item.get("source_id"), product_id, identity[1] is None, item.get("color_code"), color_value)
            if key not in reference_cache:
                reference_cache[key] = _current_image_references(db, item, product_id) if identity[1] is not None else []
            source = captured.get(identity, {}) if identity[1] is not None else {}
            source_image = source.get("image_path")
            if item.get("kind") == "product":
                if item.get("color_code") and source.get("color_code"):
                    same_color = item["color_code"] == source["color_code"]
                else:
                    current_color = next((s.get("value") for s in item.get("device_specifications") or [] if s.get("key") == "color"), "")
                    source_color = next((s.get("value") for s in source.get("device_specifications") or [] if s.get("key") == "color"), "")
                    same_color = bool(current_color and current_color == source_color)
                if not same_color:
                    source_image = None
            references = reference_cache[key] + [item.get("image_path") or item.get("image"), source_image]
            item["image_path"] = next((ref for ref in references if _pdf_image_content(ref, image_cache) is not None), "")
    return result
