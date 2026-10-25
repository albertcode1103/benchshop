"""Read-only PDF localization from captured bilingual source snapshots.

Labels never use today's catalog; images may use exact-ID current main images.
Custom line names and unsupported historical translations remain as captured.
"""
from copy import deepcopy
import json
from .database import get_connection
from .inquiry_repository import inquiry_quote_items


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


def _identities(items):
    sequence = 0
    for item in items:
        if item.get("kind") == "product": sequence += 1
        position = (item.get("device_sequence") or sequence) if item.get("kind") in ("product", "option", "surcharge") else 0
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
        source = original.get(identity, {})
        target = translated.get(identity, {})
        for key in ("name", "category_name"):
            # Do not silently replace salesperson edits or reorder categories.
            if source.get(key) and item.get(key) == source[key] and target.get(key):
                item[key] = deepcopy(target[key])
        _localize_spec_values(item.get("device_specifications"), source.get("device_specifications"), target.get("device_specifications"))
        if not target and language == "en":
            for key in ("name", "category_name"):
                if item.get(key + "_en"): item[key] = item[key + "_en"]
    return result


def enrich_quote_export_images(quote):
    """Prefer usable historical images, then exact-ID current main images.

    Export-only enrichment never changes stored quotes or their commercial data.
    Names and codes are never used to match a catalog record.
    """
    from .pdf_service import _pdf_image_content
    result = deepcopy(quote)
    language = "en" if quote.get("language") == "en" else "zh"
    cache = {}
    with get_connection() as db:
        entries = _source_entries(db, quote, language)
        try:
            captured = dict(_identities(inquiry_quote_items({"items": entries}, quote.get("currency", "CNY")))) if entries else {}
        except ValueError:
            captured = {}
        for identity, item in _identities(result.get("items") or []):
            reference = item.get("image_path") or item.get("image")
            if _pdf_image_content(reference, cache) is not None:
                continue
            reference = captured.get(identity, {}).get("image_path") or ""
            if _pdf_image_content(reference, cache) is not None:
                item["image_path"] = reference
                continue
            source_id = identity[2]
            row = None
            if source_id and item.get("kind") in ("option", "tool", "accessory"):
                row = db.execute("SELECT image_path FROM options WHERE id=? AND deleted_at IS NULL", (source_id,)).fetchone()
            elif source_id and item.get("kind") == "product":
                row = db.execute("SELECT image_path FROM product_colors WHERE product_id=? AND enabled=1 ORDER BY is_default DESC,sort_order,code LIMIT 1", (source_id,)).fetchone()
            if row and _pdf_image_content(row["image_path"], cache) is not None:
                item["image_path"] = row["image_path"]
            elif not item.get("image_path"):
                item["image_path"] = ""
    return result
