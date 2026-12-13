"""Quotation persistence with backwards-compatible legacy reads."""

import json
import math
import re
import sqlite3
import uuid
import hashlib
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence

from .database import get_connection
from .catalog_order import catalog_code_key
from .commerce_repository import stored_share_is_empty
from .security import to_iso, utc_now
from .quote_categories import recover_quote_categories
from .quote_lines import DEVICE_PREFIX, line_price, positive_integer, quote_device_links, visible_quote_lines
from .pricing_service import catalog_quote_amount, round_money
from .account_errors import AccountError
from .audit_repository import write_audit
from .customer_ownership import check_customer_owner, claim_customer, quote_claim_impact


QUOTE_QUANTITY_LIMIT = 99999


QUOTE_ITEM_FIELDS = frozenset({
    'kind', 'line_id', 'source_id', 'id', 'name', 'name_zh', 'name_en', 'display_name', 'sort_name', 'code', 'image_path', 'color_code',
    'device_label', 'device_key', 'parent_device_key', 'device_sequence', 'model', 'device',
    'quantity', 'price', 'quoted_price', 'reference_price', 'price_cny', 'price_usd',
    'price_overridden', 'price_pending', 'zero_price_confirmed', 'locked', 'configuration_role', 'device_specifications',
    'category_id', 'category_name', 'category_name_zh', 'category_name_en', 'category_label', 'category_sort_order',
    'catalog_category_sort_order', 'sort_order', 'catalog_sort_order', 'catalog_order_version',
    'availability', 'captured_availability', 'availability_details',
    'auto_price_group', 'auto_price_role', 'price_currency', 'catalog_price_snapshot',
})


def _normalize_quote_items(items: Any, currency: str = "CNY", *, mark_catalog_order: bool = True,
                           preserve_order: bool = False, source_quote: bool = False) -> List[Dict[str, Any]]:
    if not isinstance(items, list) or not items:
        raise ValueError("报价单至少需要一条项目")
    normalized: List[Dict[str, Any]] = []
    sequences, parents = quote_device_links(items)
    allowed_kinds = {"product", "option", "surcharge", "standalone_kit", "tool", "accessory", "custom"}
    allowed_availability = {"active", "inactive", "missing", "snapshot_only"}
    for index, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            raise ValueError("第 {} 条报价项目格式不正确".format(index))
        try:
            quantity_value = float(item.get("quantity", 1))
            price = float(item.get("price", 0))
        except (TypeError, ValueError, OverflowError):
            raise ValueError("第 {} 条报价的数量或单价格式不正确".format(index))
        if (isinstance(item.get("quantity"), bool) or not math.isfinite(quantity_value)
                or quantity_value != int(quantity_value)
                or (quantity_value > 0 and not positive_integer(item.get("quantity", 1)))):
            raise ValueError("第 {} 条报价数量必须为正整数".format(index))
        quantity = int(quantity_value)
        if quantity < 1:
            raise ValueError("第 {} 条报价数量至少为 1".format(index))
        if quantity > QUOTE_QUANTITY_LIMIT:
            raise ValueError("第 {} 条报价数量不能超过 {}".format(index, QUOTE_QUANTITY_LIMIT))
        if not math.isfinite(price) or price < 0:
            raise ValueError("第 {} 条报价单价必须为非负数字".format(index))
        normalized_item = {key: value for key, value in item.items() if key in QUOTE_ITEM_FIELDS}
        if 'color_code' in normalized_item:
            color_code = normalized_item['color_code']
            if not isinstance(color_code, str) or len(color_code) > 100:
                raise ValueError("设备颜色编码必须为不超过 100 字符的文本")
            normalized_item['color_code'] = color_code.strip()
        kind = str(normalized_item.get("kind") or "option").strip().lower()
        if kind not in allowed_kinds:
            raise ValueError("第 {} 条报价项目类型不正确".format(index))
        line_id = _optional_text(normalized_item.get("line_id"), 100) or uuid.uuid4().hex
        if kind == "custom":
            name = item.get("name")
            if not isinstance(name, str) or not name.strip() or len(name.strip()) > 200:
                raise ValueError("自定义项目名称必须为 1–200 个字符")
            pending = "price" not in item or bool(item.get("price_pending") and price == 0)
            if not pending and item.get("price_currency", currency) != currency:
                raise ValueError("请按当前币种重新核对自定义项目单价")
            normalized.append(dict(kind=kind, line_id=line_id, name=name.strip(), quantity=quantity,
                                   price=round_money(price), quoted_price=round_money(price),
                                   price_currency=currency, price_pending=pending, price_overridden=True))
            continue
        availability = str(normalized_item.get("availability") or "active").strip().lower()
        if availability not in allowed_availability:
            availability = "snapshot_only"
        if kind == "product":
            number = sequences.get(index - 1, index)
            normalized_item["device_key"] = _optional_text(normalized_item.get("device_key"), 100) or "device-{}-{}".format(number, line_id[:8])
            normalized_item["parent_device_key"] = None
            normalized_item["device_sequence"] = number
        elif kind in ("option", "surcharge"):
            normalized_item["parent_device_key"] = _optional_text(normalized_item.get("parent_device_key") or normalized_item.get("device_key"), 100) or None
            normalized_item["device_sequence"] = positive_integer(normalized_item.get("device_sequence"))
        else:
            normalized_item["parent_device_key"] = None
            normalized_item["device_sequence"] = 0
        currency_field = "price_usd" if currency == "USD" else "price_cny"
        reference_price = normalized_item.get("reference_price")
        if normalized_item.get("catalog_price_snapshot"):
            reference_price = normalized_item.get(currency_field)
        elif reference_price is None:
            reference_price = normalized_item.get(currency_field, price)
        try:
            clean_reference_price = float(reference_price or 0)
        except (TypeError, ValueError, OverflowError):
            clean_reference_price = 0
        if not math.isfinite(clean_reference_price) or clean_reference_price < 0:
            clean_reference_price = 0
        normalized_item["kind"] = kind
        normalized_item["line_id"] = line_id
        normalized_item["availability"] = availability
        normalized_item["quantity"] = quantity
        normalized_item["price"] = round_money(price)
        if kind in ('standalone_kit', 'tool', 'accessory'):
            if mark_catalog_order:
                normalized_item['catalog_order_version'] = 1
        normalized_item["reference_price"] = (None if normalized_item.get("catalog_price_snapshot") and reference_price is None
                                              else round_money(clean_reference_price))
        normalized_item['price_pending'] = quote_price_pending(normalized_item, missing_price='price' not in item, source_quote=source_quote)
        if normalized_item['price_pending'] or price != 0 or normalized_item.get("zero_price_confirmed") is not True:
            normalized_item.pop("zero_price_confirmed", None)
        normalized_item["quoted_price"] = round_money(price)
        automatic_price = 0 if normalized_item.get("auto_price_role") == "free" and normalized_item.get("auto_price_group") else clean_reference_price
        normalized_item["price_overridden"] = not normalized_item["price_pending"] and (
            bool(normalized_item.get("price_overridden") or normalized_item.get("zero_price_confirmed"))
            or abs(price - automatic_price) >= 0.005)
        normalized.append(normalized_item)
    device_sequences: Dict[str, int] = {}
    for item in normalized:
        if item.get("kind") != "product":
            continue
        device_key = str(item.get("device_key") or "")
        if device_key in device_sequences:
            raise ValueError("报价设备标识重复")
        device_sequences[device_key] = int(item.get("device_sequence") or 0)
    for index, item in enumerate(normalized, start=1):
        if item.get("kind") not in ("option", "surcharge"):
            continue
        if index - 1 in parents:
            item["parent_device_key"] = normalized[parents[index - 1]]["device_key"]
        parent_key = item.get("parent_device_key")
        if parent_key and parent_key not in device_sequences:
            raise ValueError("第 {} 条配置找不到所属设备".format(index))
        if parent_key:
            item["device_sequence"] = device_sequences[parent_key]
    return normalized if preserve_order else _canonical_quote_items(normalized)


def _canonical_quote_items(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Keep device groups stable, then tools and accessories in catalog order."""
    def item_type(item: Dict[str, Any]) -> str:
        kind = str(item.get("kind") or "")
        if kind == "tool":
            return "tool"
        if kind == "standalone_kit":
            return "standalone_kit"
        if kind == "accessory":
            return "accessory"
        return "device_config"

    def safe_order(value: Any) -> int:
        try:
            return int(value)
        except (TypeError, ValueError, OverflowError):
            return 2147483647

    custom = [item for item in items if item.get("kind") == "custom"]
    indexed = [(index, item) for index, item in enumerate(items) if item.get("kind") != "custom"]
    ranks = {"device_config": 0, "standalone_kit": 1, "tool": 2, "accessory": 3}
    indexed.sort(key=lambda pair: (
        ranks[item_type(pair[1])],
        str(pair[1].get('device_key') or '') if item_type(pair[1]) == 'standalone_kit' else '',
        safe_order(pair[1].get("device_sequence")) if item_type(pair[1]) == "device_config" else safe_order(pair[1].get("category_sort_order", pair[1].get("catalog_category_sort_order"))),
        0 if pair[1].get("kind") == "product" else 1 if item_type(pair[1]) == "device_config" else safe_order(pair[1].get("sort_order", pair[1].get("catalog_sort_order"))),
        safe_order(pair[1].get("category_sort_order", pair[1].get("catalog_category_sort_order"))) if item_type(pair[1]) == "device_config" else catalog_code_key(pair[1].get("code")),
        safe_order(pair[1].get("sort_order", pair[1].get("catalog_sort_order"))) if item_type(pair[1]) == "device_config" else catalog_code_key(pair[1].get("sort_name") or pair[1].get("name")),
        pair[0],
    ))
    return [item for _, item in indexed] + custom


def _optional_text(value: Any, limit: int = 200) -> str:
    return str(value or "").strip()[:limit]


def _contact_matches_recipient(quote: Dict[str, Any], recipient: Any) -> bool:
    """A quote enters a customer's inbox only while its contact data agrees."""
    email = _optional_text(quote.get("customer_email"), 320).casefold()
    recipient_email = _optional_text(recipient["email"], 320).casefold()
    country = dict(recipient).get("phone_country")
    phone = canonical_quote_phone(quote.get("customer_phone"), country)
    recipient_phone = canonical_quote_phone(recipient["phone"], country)
    return email == recipient_email and phone == recipient_phone


def canonical_quote_phone(value: Any, country: Optional[str]) -> str:
    """Normalize a bound account's national snapshot; never guess by suffix."""
    from .account_validation import normalize_phone, PHONE_RE
    from .account_errors import AccountError
    text = _optional_text(value, 80)
    if not text or any(char.isalpha() for char in text):
        return text
    digits = re.sub(r"\D", "", text)
    if text.startswith('+'):
        international = '+' + digits
        return international if PHONE_RE.fullmatch(international) else text
    try:
        return normalize_phone(country, digits) or ''
    except AccountError:
        # Legacy accounts without a country remain exact-match only.
        return digits


def quote_save_receipt(user_id: str, key: str, *, db=None) -> Optional[Dict[str, Any]]:
    with (nullcontext(db) if db is not None else get_connection()) as connection:
        row = connection.execute('SELECT result_json FROM quote_save_requests WHERE user_id=? AND request_key=?', (user_id, key)).fetchone()
        return json.loads(row['result_json']) if row else None


def _saved_result(db, row, document_version, user_id, key, payload_hash):
    result = _decode(row, document_version=document_version)
    if key:
        db.execute('INSERT INTO quote_save_requests(user_id,request_key,payload_hash,quote_id,result_json) VALUES(?,?,?,?,?)',
                   (user_id, key, payload_hash, result['id'], json.dumps(result, ensure_ascii=False, allow_nan=False)))
    return result


def _resolve_quote_customer(db, customer_profile_id: Any, recipient_user_id: Any, *, actor_id: str = "", allow_any_owner: bool = False, retained_profile_id: Optional[str] = None) -> tuple[Optional[str], Optional[str]]:
    profile_id = _optional_text(customer_profile_id, 100) or None
    recipient_id = _optional_text(recipient_user_id, 100) or None
    if profile_id:
        profile = db.execute("SELECT linked_user_id, owner_id, archived_at FROM customer_profiles WHERE id = ?", (profile_id,)).fetchone()
        if profile is None:
            raise ValueError("Customer profile not found")
        if not allow_any_owner and profile["owner_id"] != actor_id and profile_id != retained_profile_id:
            raise ValueError("Customer profile access denied")
        if profile["archived_at"] and profile_id != retained_profile_id:
            raise ValueError("Customer profile access denied")
        linked_user_id = profile["linked_user_id"]
        if linked_user_id and recipient_id and recipient_id != linked_user_id:
            raise ValueError("Quote recipient/profile mismatch")
    if recipient_id:
        recipient = db.execute("SELECT id FROM users WHERE id = ? AND role = 'customer' AND deleted_at IS NULL", (recipient_id,)).fetchone()
        if recipient is None:
            raise ValueError("Quote recipient unavailable")
    return profile_id, recipient_id


QUOTE_LIFECYCLE_STATES = {"draft", "sent", "archived"}


def _quote_number_prefix() -> str:
    return "BTQ-{}-".format(datetime.now(timezone.utc).strftime("%Y%m%d"))


def _allocate_quote_number(db) -> str:
    """Allocate the next human-readable number while SQLite holds the write lock."""
    prefix = _quote_number_prefix()
    rows = db.execute(
        "SELECT quote_number FROM commerce_quotes WHERE quote_number LIKE ? ORDER BY quote_number DESC LIMIT 1",
        (prefix + "%",),
    ).fetchall()
    last = 0
    if rows and rows[0]["quote_number"]:
        suffix = str(rows[0]["quote_number"])[len(prefix):]
        try:
            last = int(suffix)
        except ValueError:
            last = 0
    return "{}{:04d}".format(prefix, last + 1)


def _decode_revision(row) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    payload = json.loads(row["snapshot_json"])
    quote = dict(payload.get("quote") or {})
    if not quote:
        return None
    quote.pop("valid_until", None)
    quote["revision"] = {
        "id": row["id"],
        "revision_number": int(row["revision_number"]),
        "created_by": row["created_by"],
        "created_at": row["created_at"],
    }
    quote["document_version"] = 2
    return quote


def _create_quote_revision(db, quote_id: str, created_by: str, event: str = "sent", *, previous_delivery=None) -> Dict[str, Any]:
    quote_row = db.execute("SELECT * FROM commerce_quotes WHERE id = ?", (quote_id,)).fetchone()
    if quote_row is None:
        raise ValueError("Quote not found")
    quote = _decode(quote_row, document_version=2)
    next_number = int(
        db.execute("SELECT COALESCE(MAX(revision_number), 0) + 1 FROM quote_revisions WHERE quote_id = ?", (quote_id,)).fetchone()[0]
    )
    revision_id = uuid.uuid4().hex
    quote["history_event"] = event
    quote["revision_number"] = next_number
    quote["revision_created_at"] = to_iso(utc_now())
    snapshot = {"schema_version": 1, "quote": quote}
    if previous_delivery is not None and previous_delivery["idempotency_key"]:
        # The inbox row is reused on resend. Keep its final read receipt outside
        # the immutable customer-facing quotation in the superseding revision.
        snapshot["previous_delivery"] = dict(previous_delivery)
    db.execute(
        "INSERT INTO quote_revisions (id, quote_id, revision_number, snapshot_json, created_by) VALUES (?, ?, ?, ?, ?)",
        (revision_id, quote_id, next_number, json.dumps(snapshot, ensure_ascii=False, allow_nan=False), created_by),
    )
    row = db.execute("SELECT * FROM quote_revisions WHERE id = ?", (revision_id,)).fetchone()
    return dict(row)


def get_quote_revision(revision_id: str) -> Optional[Dict[str, Any]]:
    if not revision_id:
        return None
    with get_connection() as db:
        row = db.execute("SELECT * FROM quote_revisions WHERE id = ?", (revision_id,)).fetchone()
    return _decode_revision(row)


def _legacy_delivery_transferred(db, quote_id: str, actor_id: str) -> bool:
    return db.execute("""
        SELECT 1 FROM quote_deliveries d
        JOIN customer_claims c ON c.customer_user_id=d.recipient_user_id
        WHERE d.quote_id=? AND d.document_version=1 AND d.status='delivered'
          AND c.owner_id<>? LIMIT 1
    """, (quote_id, actor_id)).fetchone() is not None


def save_quote(
    config_id: Optional[str],
    user_id: str,
    title: str,
    items: List[Dict[str, Any]],
    total_price: Any,
    quote_id: Optional[str] = None,
    currency: str = "CNY",
    source_share_id: Optional[str] = None,
    source_inquiry_id: Optional[str] = None,
    source_type: str = "direct",
    source_document_version: Optional[int] = None,
    source_document_id: Optional[str] = None,
    source_code: str = "",
    customer_name: str = "",
    customer_email: str = "",
    customer_phone: str = "",
    language: str = "zh",
    allow_any_owner: bool = False,
    expected_version: Optional[int] = None,
    customer_address: str = "",
    customer_profile_id: Optional[str] = None,
    recipient_user_id: Optional[str] = None,
    customer_mode: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    _db=None,
    _request_hash=None,
) -> Dict[str, Any]:
    key = _optional_text(idempotency_key, 80) or None
    if idempotency_key is not None and key is None:
        raise ValueError('Quote save request key invalid')
    request_values = {name: value for name, value in locals().copy().items()
                      if name not in {'_db', '_request_hash', 'key', 'idempotency_key', 'allow_any_owner'}}
    if currency not in ("CNY", "USD"):
        raise ValueError("报价货币仅支持人民币或美元")
    if customer_mode not in (None, "auto", "search", "manual"):
        raise ValueError("Customer mode invalid")
    source_quote = source_type in ("inquiry", "share") or bool(source_share_id or source_inquiry_id)
    normalized_items = _normalize_quote_items(items, currency, source_quote=source_quote)
    try:
        requested_total = float(total_price)
    except (TypeError, ValueError, OverflowError):
        raise ValueError("报价总价格式不正确")
    if not math.isfinite(requested_total) or requested_total < 0:
        raise ValueError("报价总价格式不正确")
    try:
        calculated_total = round_money(sum(round_money(item["quantity"] * item["price"]) for item in normalized_items))
    except (OverflowError, ValueError):
        raise ValueError("报价计算总额超出支持范围")
    if not math.isfinite(calculated_total):
        raise ValueError("报价计算总额超出支持范围")
    selected_language = "en" if language == "en" else "zh"
    clean_config_id = _optional_text(config_id, 100) or None
    clean_source_share_id = _optional_text(source_share_id, 100) or None
    clean_source_inquiry_id = _optional_text(source_inquiry_id, 100) or None
    clean_source_type = str(source_type or "direct").strip().lower()
    if clean_source_type not in ("direct", "share", "inquiry"):
        raise ValueError("Quote source invalid")
    clean_source_document_id = _optional_text(source_document_id, 100) or None
    if clean_source_type == "inquiry":
        clean_source_document_id = clean_source_document_id or clean_source_inquiry_id
    elif clean_source_type == "share":
        clean_source_document_id = clean_source_document_id or clean_source_share_id
    elif clean_source_document_id:
        raise ValueError("Quote source invalid")
    clean_title = _optional_text(title, 200) or ("Quotation" if selected_language == "en" else "配置报价单")
    payload_hash = _request_hash or hashlib.sha256(json.dumps(request_values, sort_keys=True, ensure_ascii=False, allow_nan=False).encode()).hexdigest()

    with (nullcontext(_db) if _db is not None else get_connection()) as db:
        if not db.in_transaction:
            db.execute('BEGIN IMMEDIATE')
        if key:
            previous = db.execute('SELECT payload_hash,result_json FROM quote_save_requests WHERE user_id=? AND request_key=?', (user_id, key)).fetchone()
            if previous:
                if previous['payload_hash'] != payload_hash:
                    raise ValueError('Quote save request conflict')
                return {**json.loads(previous['result_json']), 'replayed': True}
        prior = db.execute("SELECT customer_profile_id FROM commerce_quotes WHERE id = ?", (quote_id,)).fetchone() if quote_id else None
        clean_customer_profile_id, clean_recipient_user_id = _resolve_quote_customer(
            db, customer_profile_id, recipient_user_id, actor_id=user_id,
            allow_any_owner=allow_any_owner, retained_profile_id=prior["customer_profile_id"] if prior else None,
        )
        subject_id = clean_recipient_user_id
        if not subject_id and clean_source_type == "share":
            subject_id = _share_owner(db, clean_source_share_id or clean_source_document_id)
        elif not subject_id and clean_source_type == "inquiry":
            source = db.execute("SELECT created_by FROM customer_inquiries WHERE id=?",
                                (clean_source_inquiry_id or clean_source_document_id,)).fetchone()
            subject_id = source["created_by"] if source else None
        check_customer_owner(db, subject_id, user_id, allow_any_owner)
        if not quote_id and clean_source_document_id and find_active_quote_for_source(
            clean_source_type, clean_source_document_id, user_id, _db=db
        ):
            raise ValueError("Quote source already exists")
        if not quote_id:
            share_ids = {clean_source_share_id, clean_source_document_id if clean_source_type == "share" else None} - {None}
            if any(stored_share_is_empty(db, share_id) for share_id in share_ids):
                raise AccountError("QUOTE_SOURCE_SHARE_EMPTY", status_code=422)
        if not quote_id and not clean_customer_profile_id and not clean_recipient_user_id and customer_mode == "manual" and customer_name.strip():
            from .customer_profile_repository import create_customer_profile
            clean_customer_profile_id = create_customer_profile(created_by=user_id, display_name=customer_name,
                email=customer_email, phone=customer_phone, address=customer_address, _db=db)["id"]
        if clean_recipient_user_id:
            recipient = db.execute('SELECT phone_country FROM users WHERE id=?', (clean_recipient_user_id,)).fetchone()
            customer_phone = canonical_quote_phone(customer_phone, recipient['phone_country'])
        if clean_config_id:
            exists = db.execute("SELECT id FROM saved_configs WHERE id = ?", (clean_config_id,)).fetchone()
            if not exists:
                raise ValueError("Configuration not found")

        # Only the new share table is a valid foreign-key target here. Quotes
        # created from legacy shares remain editable, without an invalid link.
        if clean_source_share_id:
            share = db.execute("SELECT id FROM commerce_shares WHERE id = ?", (clean_source_share_id,)).fetchone()
            if share is None:
                clean_source_share_id = None
        if clean_source_inquiry_id:
            inquiry = db.execute("SELECT id FROM customer_inquiries WHERE id = ?", (clean_source_inquiry_id,)).fetchone()
            if inquiry is None:
                clean_source_inquiry_id = None

        if quote_id:
            new_row = db.execute(
                "SELECT COALESCE(assigned_to,user_id) AS assignee, lifecycle_status, version, quote_number, recipient_user_id FROM commerce_quotes WHERE id = ?",
                (quote_id,),
            ).fetchone()
            if new_row is not None:
                if not allow_any_owner and new_row["assignee"] != user_id:
                    raise ValueError("Quote access denied")
                if new_row["lifecycle_status"] == "archived":
                    raise ValueError("Quote archived")
                if expected_version is None or int(new_row["version"] or 1) != int(expected_version):
                    raise ValueError("Quote version conflict")
                if clean_recipient_user_id != new_row["recipient_user_id"] and db.execute(
                    "SELECT 1 FROM quote_deliveries WHERE quote_id=? LIMIT 1", (quote_id,),
                ).fetchone():
                    raise ValueError("Quote recipient locked")
                latest = db.execute("SELECT snapshot_json FROM quote_revisions WHERE quote_id = ? ORDER BY revision_number DESC LIMIT 1", (quote_id,)).fetchone()
                if latest is None or (json.loads(latest["snapshot_json"]).get("quote") or {}).get("version") != new_row["version"]:
                    _create_quote_revision(db, quote_id, user_id, "baseline")
                quote_number = new_row["quote_number"] or _allocate_quote_number(db)
                try:
                    cursor = db.execute(
                        """
                        UPDATE commerce_quotes
                        SET quote_number = ?, config_id = ?, source_share_id = ?, source_inquiry_id = ?,
                            source_type = ?, source_document_version = ?, source_document_id = ?, source_code = ?, title = ?,
                            customer_name = ?, customer_email = ?, customer_phone = ?, customer_address = ?, customer_profile_id = ?, recipient_user_id = ?, language = ?, customer_mode = COALESCE(?, customer_mode),
                            items_json = ?, total_price = ?, currency = ?,
                            version = version + 1, updated_at = CURRENT_TIMESTAMP
                        WHERE id = ? AND version = ?
                        """,
                        (
                            quote_number,
                            clean_config_id,
                            clean_source_share_id,
                            clean_source_inquiry_id,
                            clean_source_type,
                            source_document_version,
                            clean_source_document_id,
                            _optional_text(source_code, 100),
                            clean_title,
                            _optional_text(customer_name, 200),
                            _optional_text(customer_email, 320),
                            _optional_text(customer_phone, 80),
                            _optional_text(customer_address, 500),
                            clean_customer_profile_id,
                            clean_recipient_user_id,
                            selected_language,
                            customer_mode,
                            json.dumps(normalized_items, ensure_ascii=False, allow_nan=False),
                            calculated_total,
                            currency,
                            quote_id,
                            expected_version,
                        ),
                    )
                except sqlite3.IntegrityError as error:
                    if clean_source_type in ("share", "inquiry") and clean_source_document_id:
                        raise ValueError("Quote source already exists") from error
                    raise
                if not cursor.rowcount:
                    raise ValueError("Quote version conflict")
                _create_quote_revision(db, quote_id, user_id, "saved")
                row = db.execute("SELECT * FROM commerce_quotes WHERE id = ?", (quote_id,)).fetchone()
                return _saved_result(db, row, 2, user_id, key, payload_hash)

            legacy_row = db.execute("SELECT user_id FROM quotes WHERE id = ?", (quote_id,)).fetchone()
            if legacy_row is None:
                raise ValueError("Quote not found")
            if not allow_any_owner and legacy_row["user_id"] != user_id:
                raise ValueError("Quote access denied")
            if not allow_any_owner and _legacy_delivery_transferred(db, quote_id, user_id):
                raise ValueError("Quote access denied")
            if clean_config_id is None:
                raise ValueError("Configuration not found")
            db.execute(
                """
                UPDATE quotes
                SET config_id = ?, title = ?, items_json = ?, total_price = ?,
                    currency = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    clean_config_id,
                    clean_title,
                    json.dumps(normalized_items, ensure_ascii=False, allow_nan=False),
                    calculated_total,
                    currency,
                    to_iso(utc_now()),
                    quote_id,
                ),
            )
            row = db.execute("SELECT * FROM quotes WHERE id = ?", (quote_id,)).fetchone()
            return _saved_result(db, row, 1, user_id, key, payload_hash)

        new_quote_id = uuid.uuid4().hex
        quote_number = _allocate_quote_number(db)
        try:
            db.execute(
                """
                INSERT INTO commerce_quotes
                    (id, quote_number, config_id, source_share_id, source_inquiry_id,
                     source_type, source_document_version, source_document_id, source_code,
                     user_id, assigned_to, title,
                     customer_name, customer_email, customer_phone, customer_address, customer_profile_id, recipient_user_id, language, customer_mode, items_json,
                     total_price, currency)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_quote_id,
                    quote_number,
                    clean_config_id,
                    clean_source_share_id,
                    clean_source_inquiry_id,
                    clean_source_type,
                    source_document_version,
                    clean_source_document_id,
                    _optional_text(source_code, 100),
                    user_id,
                    user_id,
                    clean_title,
                    _optional_text(customer_name, 200),
                    _optional_text(customer_email, 320),
                    _optional_text(customer_phone, 80),
                    _optional_text(customer_address, 500),
                    clean_customer_profile_id,
                    clean_recipient_user_id,
                    selected_language,
                    customer_mode or "manual",
                    json.dumps(normalized_items, ensure_ascii=False, allow_nan=False),
                    calculated_total,
                    currency,
                ),
            )
        except sqlite3.IntegrityError as error:
            if clean_source_type in ("share", "inquiry") and clean_source_document_id:
                raise ValueError("Quote source already exists") from error
            raise
        _create_quote_revision(db, new_quote_id, user_id, "created")
        row = db.execute("SELECT * FROM commerce_quotes WHERE id = ?", (new_quote_id,)).fetchone()
        return _saved_result(db, row, 2, user_id, key, payload_hash)


def _decode(row, document_version: int = 2):
    if not row:
        return None
    result = dict(row)
    result.pop("valid_until", None)
    raw_items = json.loads(result.pop("items_json"))
    hydrated_items = []
    for index, item in enumerate(raw_items, start=1):
        hydrated = dict(item) if isinstance(item, dict) else {"name": str(item)}
        if "quoted_price" in hydrated:
            hydrated.setdefault("price", hydrated["quoted_price"])
        hydrated.setdefault("line_id", "legacy-{}-{}".format(str(result.get("id") or "quote")[:8], index))
        hydrated_items.append(hydrated)
    source_quote = result.get("source_type") in ("inquiry", "share") or bool(result.get("source_share_id") or result.get("source_inquiry_id"))
    try:
        legacy_sent = result.get("lifecycle_status") == "sent" and not any(item.get("catalog_order_version") for item in hydrated_items)
        result["items"] = _normalize_quote_items(hydrated_items, result.get("currency") or "CNY", mark_catalog_order=False,
                                                 preserve_order=legacy_sent, source_quote=source_quote)
    except ValueError:
        # A malformed historical snapshot remains inspectable; validation is
        # deliberately enforced only if staff choose to save it again.
        result["items"] = hydrated_items
        if source_quote:
            for item in hydrated_items:
                if quote_price_pending(item, source_quote=True):
                    item.update(price_pending=True, price_overridden=False)
    result.setdefault("source_share_id", None)
    result.setdefault("source_inquiry_id", None)
    result.setdefault("source_type", "direct")
    result.setdefault("source_document_version", None)
    result.setdefault("source_document_id", None)
    result.setdefault("source_code", "")
    result.setdefault("customer_name", "")
    result.setdefault("customer_email", "")
    result.setdefault("customer_phone", "")
    result.setdefault("customer_address", "")
    result.setdefault("customer_profile_id", None)
    result.setdefault("recipient_user_id", None)
    result.setdefault("language", "zh")
    result["document_version"] = document_version
    return result


def visible_quote_summary(quote: Dict[str, Any], *, include_items=False) -> Dict[str, Any]:
    items = quote.get("items") or []
    summary_types = {"product": "device", "standalone_kit": "kit", "tool": "tool",
                     "accessory": "accessory", "custom": "custom"}
    counts: Dict[str, int] = {}
    models: Dict[str, str] = {}
    configuration_quantity = 0
    total = 0.0 if items else line_price({"price": quote.get("total_price")})
    pending = False
    visible = []
    for _, item, _, _ in visible_quote_lines(items):
        quantity = positive_integer(item.get("quantity", 1))
        price = line_price(item)
        if include_items:
            visible.append(dict(item, quantity=quantity, price=price))
        total += round_money(price * quantity)
        pending = pending or quote_price_pending(item)
        kind = str(item.get("kind") or "")
        key = summary_types.get(kind)
        if not key and kind not in ("option", "surcharge"):
            continue
        if not key:
            configuration_quantity += quantity
            continue
        counts[key] = counts.get(key, 0) + quantity
        if kind == "product":
            label = str(item.get("device_label") or item.get("code") or item.get("name") or "")
            model = DEVICE_PREFIX.sub("", label.strip())
            if model:
                models.setdefault(model.casefold(), model)
    if configuration_quantity and not counts.get("device"):
        counts["other"] = configuration_quantity
    summary = {"total_price": round_money(total), "price_pending": pending,
               "order_overview": {"counts": counts, "models": list(models.values())}}
    if include_items:
        summary.update(items=visible, item_count=len(visible))
    return summary


def customer_quote_display(quote):
    if quote.get("prices_hidden"):
        return quote
    return {**quote, **visible_quote_summary(quote, include_items=True)}


def _published_quotes(db, user_id, quote_id=None, *, page_ids=None):
    if page_ids is not None and not page_ids:
        return {}
    filters = []
    params = [user_id, user_id]
    if quote_id is not None:
        filters.append("AND d.quote_id=?")
        params.append(quote_id)
    if page_ids is not None:
        placeholders = ",".join("?" for _ in page_ids)
        filters.append(f"AND d.quote_id IN ({placeholders})")
        params.extend(page_ids)
    rows = db.execute("""
        SELECT d.quote_id, d.revision_id, r.snapshot_json
        FROM quote_deliveries d JOIN quote_revisions r ON r.id=d.revision_id AND r.quote_id=d.quote_id
        JOIN commerce_quotes q ON q.id=d.quote_id
        WHERE d.status='delivered' AND q.lifecycle_status!='archived'
          AND (? IS NULL OR COALESCE(q.assigned_to,q.user_id)=?)
          AND json_extract(r.snapshot_json, '$.quote.history_event')='sent'
        {} ORDER BY julianday(d.delivered_at) DESC, r.revision_number DESC, d.id DESC
    """.format(" ".join(filters)), params)
    published = {}
    for row in rows:
        if row["quote_id"] in published:
            continue
        snapshot = json.loads(row["snapshot_json"]).get("quote") or {}
        if snapshot.get("id") == row["quote_id"] and customer_quote_is_unread(dict(snapshot, unread=True)):
            published[row["quote_id"]] = (row["revision_id"], snapshot)
    return published


def quote_price_pending(item, *, missing_price=False, source_quote=False):
    if line_price(item) > 0:
        return False
    if missing_price or item.get("price_pending") is True:
        return True
    kind = str(item.get("kind") or "option").strip().lower()
    gift = item.get("auto_price_role") == "free" and item.get("auto_price_group")
    if not source_quote and item.get("catalog_price_snapshot") is True:
        catalog_zero = item.get("reference_price") == 0 and 0 in (item.get("price_cny"), item.get("price_usd"))
        return not (catalog_zero or item.get("zero_price_confirmed") is True or gift)
    included = (
        kind == "product" or item.get("locked") is True
        or item.get("configuration_role") in ("base_device", "base_power")
        or str(item.get("source_id") or "").startswith("base-")
        or gift
    )
    if source_quote and kind != "custom" and not (kind == "option" and gift):
        # Older source drafts stored both flags as if a zero had been entered.
        # Only an explicit confirmation by the editor distinguishes that case.
        if kind in ("tool", "accessory", "standalone_kit") or not included or line_price({"price": item.get("reference_price")}) > 0:
            return item.get("zero_price_confirmed") is not True
    return not (included or item.get("zero_price_confirmed") is True or item.get("price_pending") is False)


def _add_staff_quote_summary(item, published):
    item.update(visible_quote_summary(item))
    item["published_summary"] = None
    item["has_unsent_changes"] = False
    if published:
        revision_id, snapshot = published
        item["published_summary"] = {"revision_id": revision_id, "currency": snapshot.get("currency"),
                                     **visible_quote_summary(snapshot)}
        content = ("title", "items", "currency", "customer_name", "customer_phone", "customer_email", "customer_address", "language")
        item["has_unsent_changes"] = any((item.get(key) or "") != (snapshot.get(key) or "") for key in content)


def _quote_delivery_summaries(db, ids=None):
    if ids is not None and not ids:
        return {}
    scope = ""
    if ids is not None:
        scope = "AND d.quote_id IN ({})".format(",".join("?" for _ in ids))
    rows = db.execute(f"""
        SELECT d.quote_id, COUNT(*) FILTER (WHERE d.status='delivered') AS delivery_count,
               COALESCE(GROUP_CONCAT(COALESCE(NULLIF(u.display_name, ''), u.email, u.phone), ', ')
                 FILTER (WHERE d.status='delivered'), '') AS recipient_summary,
               1 AS has_recipient_history
        FROM quote_deliveries d
        JOIN users u ON u.id = d.recipient_user_id
        WHERE 1=1 {scope}
        GROUP BY d.quote_id
    """, ids or ()).fetchall()
    return {row["quote_id"]: dict(row) for row in rows}


def _quote_export_dates(db, ids=None):
    if ids is not None and not ids:
        return {}
    scope = ""
    if ids is not None:
        scope = "AND entity_id IN ({})".format(",".join("?" for _ in ids))
    return {
        (row["entity_type"], row["entity_id"], row["quote_version"]): row["exported_at"]
        for row in db.execute(f"""
            SELECT entity_type, entity_id, json_extract(details_json, '$.version') AS quote_version,
                   MAX(created_at) AS exported_at
            FROM audit_logs
            WHERE action = 'quote_pdf_export' {scope}
            GROUP BY entity_type, entity_id, quote_version
        """, ids or ())
    }


def _quote_export_date(row, exports):
    version = row.get("version") or row["updated_at"]
    entity_type = "commerce_quotes" if row["document_version"] == 2 else "quotes"
    return exports.get((entity_type, row["id"], version))


def _quote_created_in_window(row, created_from, created_to):
    try:
        stamp = datetime.fromisoformat(row["created_at"])
    except (KeyError, TypeError, ValueError):
        return False
    day = stamp.replace(tzinfo=stamp.tzinfo or timezone.utc).astimezone(timezone(timedelta(hours=8))).date().isoformat()
    return (not created_from or day >= created_from) and (not created_to or day <= created_to)


def list_quotes(
    user_id: Optional[str] = None,
    status_filter: str = "all",
    include_archived: bool = True,
    query: str = "",
    created_from: str = "",
    created_to: str = "",
    *,
    page: Optional[int] = None,
    page_size: int = 20,
    own_source: Optional[tuple[str, str]] = None,
) -> List[Dict[str, Any]] | Dict[str, Any]:
    """Filter the metadata across both document formats before hydrating the selected page."""
    restriction = "WHERE q.user_id = ?" if user_id else ""
    params = (user_id,) if user_id else ()
    current_restriction = "WHERE COALESCE(q.assigned_to, q.user_id) = ?" if user_id or own_source else ""
    current_params = params
    if own_source:
        current_restriction += " AND q.source_type = ? AND q.source_document_id = ? AND q.lifecycle_status != 'archived'"
        current_params = (user_id, *own_source)
    paged = page is not None
    new_fields = (
        "q.id, q.quote_number, q.title, q.customer_name, q.customer_email, q.customer_phone, "
        "q.source_code, q.lifecycle_status, q.version, q.created_at, q.updated_at"
    ) if paged else "q.*"
    legacy_fields = "q.id, q.title, q.created_at, q.updated_at" if paged else "q.*"
    search = str(query or "").strip().casefold()
    export_filter = status_filter in ("exported", "unexported")
    with get_connection() as db:
        db.execute("BEGIN")
        new_rows = db.execute(
            f"""
            SELECT {new_fields}, u.display_name, u.email, u.phone,
                   COALESCE(NULLIF(q.customer_phone, ''),
                       (SELECT i.customer_phone_snapshot FROM customer_inquiries i WHERE i.id = q.source_inquiry_id),
                       (SELECT customer.phone FROM commerce_shares s JOIN users customer ON customer.id = s.created_by WHERE s.id = q.source_share_id),
                       ''
                   ) AS resolved_customer_phone
            FROM commerce_quotes q JOIN users u ON u.id = COALESCE(q.assigned_to, q.user_id)
            {current_restriction}
            ORDER BY q.updated_at DESC, q.id DESC
            """,
            current_params,
        ).fetchall()
        legacy_rows = [] if own_source else db.execute(
            f"""
            SELECT {legacy_fields}, u.display_name, u.email, u.phone, '' AS customer_phone
            FROM quotes q JOIN users u ON u.id = q.user_id
            {restriction} ORDER BY q.updated_at DESC
            """,
            params,
        ).fetchall()
        rows = [dict(row, document_version=2) for row in new_rows]
        rows.extend(dict(row, document_version=1, lifecycle_status="draft") for row in legacy_rows)
        if created_from or created_to:
            rows = [row for row in rows if _quote_created_in_window(row, created_from, created_to)]
        if not include_archived:
            rows = [row for row in rows if row["lifecycle_status"] != "archived"]
        if status_filter != "all":
            lifecycle = "draft" if export_filter else status_filter
            rows = [row for row in rows if row["lifecycle_status"] == lifecycle]
        if export_filter:
            exports = _quote_export_dates(db)
            rows = [row for row in rows if bool(_quote_export_date(row, exports)) == (status_filter == "exported")]
        if search:
            deliveries = _quote_delivery_summaries(db)
            searchable_fields = (
                "quote_number", "title", "customer_name", "customer_email", "resolved_customer_phone",
                "source_code", "display_name", "email", "phone",
            )
            rows = [row for row in rows if any(search in str(row.get(field) or "").casefold() for field in searchable_fields)
                    or search in (deliveries.get(row["id"], {}).get("recipient_summary") or "").casefold()]

        rows.sort(key=lambda row: str(row["updated_at"] or ""), reverse=True)
        total = len(rows)
        if paged:
            page = min(page, max(1, (total + page_size - 1) // page_size))
            rows = rows[(page - 1) * page_size:page * page_size]
        ids = [row["id"] for row in rows] if paged else None
        if not search:
            deliveries = _quote_delivery_summaries(db, ids)
        if not export_filter:
            draft_ids = [row["id"] for row in rows if row["lifecycle_status"] == "draft"]
            exports = _quote_export_dates(db, draft_ids if paged else None)
        current_ids = [row["id"] for row in rows if row["document_version"] == 2]
        published = _published_quotes(db, user_id, page_ids=current_ids if paged else None)
        details = {}
        if paged:
            for number, table in ((2, "commerce_quotes"), (1, "quotes")):
                selected = [row["id"] for row in rows if row["document_version"] == number]
                if selected:
                    placeholders = ",".join("?" for _ in selected)
                    for row in db.execute(f"SELECT * FROM {table} WHERE id IN ({placeholders})", selected):
                        details[number, row["id"]] = dict(row)
        recipient_ids = {item.get("recipient_user_id") for item in (details.values() if paged else rows)} - {None, ""}
        available_recipients = set()
        if recipient_ids:
            placeholders = ",".join("?" for _ in recipient_ids)
            available_recipients = {row[0] for row in db.execute(
                f"SELECT id FROM users WHERE id IN ({placeholders}) AND role='customer' AND enabled=1 AND deleted_at IS NULL",
                tuple(recipient_ids),
            )}

    items = []
    for row in rows:
        document_version = row["document_version"]
        data = {**details[document_version, row["id"]], **row} if paged else row
        item = _decode(data, document_version)
        item["recipient_available"] = item.get("recipient_user_id") in available_recipients
        if item["lifecycle_status"] == "draft":
            item["exported_at"] = _quote_export_date(item, exports)
        _add_staff_quote_summary(item, published.get(item["id"]))
        if not item.get("customer_phone"):
            item["customer_phone"] = item.pop("resolved_customer_phone", "")
        item.update(deliveries.get(item["id"], {"delivery_count": 0, "recipient_summary": "", "has_recipient_history": False}))
        items.append(item)
    if paged:
        return {"items": items, "total": total, "page": page, "page_size": page_size}
    return items


def get_quote(quote_id: str, user_id: Optional[str] = None, *, include_summary: bool = False) -> Optional[Dict[str, Any]]:
    owner_clause = "AND COALESCE(q.assigned_to,q.user_id) = ?" if user_id else ""
    params = (quote_id, user_id) if user_id else (quote_id,)
    with get_connection() as db:
        if include_summary:
            db.execute("BEGIN")
        row = db.execute(
            """
            SELECT q.*, u.display_name, u.email, u.phone
            FROM commerce_quotes q LEFT JOIN users u ON u.id = q.user_id
            WHERE q.id = ? {}
            """.format(owner_clause),
            params,
        ).fetchone()
        if row is not None:
            result = _decode(row, 2)
        else:
            row = db.execute(
                """
                SELECT q.*, u.display_name, u.email, u.phone
                FROM quotes q LEFT JOIN users u ON u.id = q.user_id
                WHERE q.id = ? {}
                """.format("AND q.user_id = ?" if user_id else ""),
                params,
            ).fetchone()
            result = _decode(row, 1)
        if include_summary and result is not None:
            _add_staff_quote_summary(result, _published_quotes(db, user_id, quote_id).get(quote_id))
            result["recipient_available"] = bool(db.execute(
                "SELECT 1 FROM users WHERE id=? AND role='customer' AND enabled=1 AND deleted_at IS NULL", (result.get("recipient_user_id"),),
            ).fetchone())
            result["has_recipient_history"] = bool(db.execute(
                "SELECT 1 FROM quote_deliveries WHERE quote_id=? LIMIT 1", (quote_id,),
            ).fetchone())
        result = recover_quote_categories(db, result)
    if result is not None:
        result["quoted_by"] = {
            "display_name": result.get("display_name") or "",
            "email": result.get("email") or "",
            "phone": result.get("phone") or "",
        }
    return result


def find_active_quote_for_source(source_type: str, source_document_id: str, user_id: str, *, _db=None) -> Optional[Dict[str, Any]]:
    if source_type not in ("share", "inquiry") or not source_document_id or not user_id:
        return None
    with (nullcontext(_db) if _db is not None else get_connection()) as db:
        row = db.execute(
            """
            SELECT * FROM commerce_quotes
            WHERE source_type = ? AND source_document_id = ? AND COALESCE(assigned_to,user_id) = ?
              AND lifecycle_status != 'archived'
            ORDER BY updated_at DESC, id DESC LIMIT 2
            """,
            (source_type, source_document_id, user_id),
        ).fetchall()
    if len(row) > 1:
        raise AccountError("CUSTOMER_QUOTE_SELECTION_REQUIRED", status_code=409)
    return _decode(row[0] if row else None, 2)


def quote_source_summaries(source_type: str, source_ids: Sequence[str], current_user_id: str, *,
                           include_archived_links: bool = False) -> Dict[str, Dict[str, Any]]:
    clean_ids = list(dict.fromkeys(str(value) for value in source_ids if value))
    if source_type not in ("share", "inquiry") or not clean_ids:
        return {}
    placeholders = ",".join("?" for _ in clean_ids)
    with get_connection() as db:
        rows = db.execute(
            """
            SELECT q.id, q.quote_number, q.source_document_id, COALESCE(q.assigned_to,q.user_id) AS user_id, q.lifecycle_status, q.updated_at,
                   EXISTS(SELECT 1 FROM quote_deliveries d WHERE d.quote_id=q.id AND d.status='delivered') AS delivered,
                   COALESCE(NULLIF(u.display_name, ''), u.email, u.phone, q.assigned_to, q.user_id) AS quoted_by_name
            FROM commerce_quotes q
            JOIN users u ON u.id = COALESCE(q.assigned_to,q.user_id)
            WHERE q.source_type = ? AND q.source_document_id IN ({})
            ORDER BY q.updated_at DESC, q.id DESC
            """.format(placeholders),
            (source_type, *clean_ids),
        ).fetchall()
    summaries: Dict[str, Dict[str, Any]] = {
        source_id: {"quote_count": 0, "historical_quote_count": 0, "quoted_by": [], "quote_links": [], "own_quote_count": 0, "own_latest_quote_id": None, "latest_quote_at": None}
        for source_id in clean_ids
    }
    seen_people: Dict[str, set] = {source_id: set() for source_id in clean_ids}
    for row in rows:
        source_id = row["source_document_id"]
        summary = summaries[source_id]
        if summary["latest_quote_at"] is None:
            summary["latest_quote_at"] = row["updated_at"]
        if include_archived_links or row["lifecycle_status"] != "archived":
            summary["quote_links"].append({
                "id": row["id"], **({"quote_number": row["quote_number"]} if include_archived_links else {}),
                "user_id": row["user_id"], "display_name": row["quoted_by_name"],
                "lifecycle_status": row["lifecycle_status"], "updated_at": row["updated_at"],
                "own": row["user_id"] == current_user_id,
            })
        if row["lifecycle_status"] == "archived":
            summary["historical_quote_count"] += 1
            continue
        summary["quote_count"] += 1
        count_key = "sent_quote_count" if row["delivered"] else "draft_quote_count"
        summary[count_key] = summary.get(count_key, 0) + 1
        if row["user_id"] not in seen_people[source_id]:
            seen_people[source_id].add(row["user_id"])
            summary["quoted_by"].append({"id": row["user_id"], "display_name": row["quoted_by_name"]})
        if row["user_id"] == current_user_id:
            summary["own_quote_count"] += 1
            if summary["own_latest_quote_id"] is None:
                summary["own_latest_quote_id"] = row["id"]
    return summaries


def _share_owner(db, share_id: Optional[str]) -> Optional[str]:
    if not share_id:
        return None
    row = db.execute("SELECT created_by FROM commerce_shares WHERE id = ?", (share_id,)).fetchone()
    if row is None:
        row = db.execute("SELECT created_by FROM config_shares WHERE id = ?", (share_id,)).fetchone()
    return row["created_by"] if row else None


def quote_delivery_review(quote, actor_id, is_admin=False):
    recipient_id = quote.get("recipient_user_id")
    with get_connection() as db:
        db.execute("BEGIN")
        recipient = db.execute("""SELECT id,display_name,email,phone,phone_country FROM users
            WHERE id=? AND role='customer' AND enabled=1 AND deleted_at IS NULL""", (recipient_id,)).fetchone()
        if recipient is None:
            return {"recipient": None}
        assignment = check_customer_owner(db, recipient_id, actor_id, is_admin)
        claim, token = quote_claim_impact(db, recipient_id, quote.get("assigned_to") or quote["user_id"], assignment)
        return {"recipient": dict(recipient), "contact_matches": _contact_matches_recipient(quote, recipient),
                "claim": claim, "claim_token": token}


def _delivery_receipt(db, quote_id, actor_id, key):
    current = db.execute("SELECT * FROM quote_deliveries WHERE quote_id=? AND delivered_by=? AND idempotency_key=?",
                         (quote_id, actor_id, key)).fetchone()
    if current:
        return dict(current)
    older = db.execute("""
        SELECT json_extract(snapshot_json, '$.previous_delivery') FROM quote_revisions
        WHERE quote_id=? AND json_extract(snapshot_json, '$.previous_delivery.delivered_by')=?
          AND json_extract(snapshot_json, '$.previous_delivery.idempotency_key')=?
        LIMIT 1
    """, (quote_id, actor_id, key)).fetchone()
    return json.loads(older[0]) if older else None


def quote_delivery_receipt(quote_id, actor_id, key, *, is_admin=False):
    with get_connection() as db:
        db.execute("BEGIN")
        quote = db.execute("SELECT COALESCE(assigned_to,user_id) FROM commerce_quotes WHERE id=?", (quote_id,)).fetchone()
        if not quote or (not is_admin and quote[0] != actor_id):
            raise AccountError("QUOTE_NOT_FOUND", status_code=404)
        return _delivery_receipt(db, quote_id, actor_id, key)


def deliver_quote(
    quote_id: str,
    delivered_by: str,
    recipient_user_id: Optional[str] = None,
    source_share_id: Optional[str] = None,
    expected_version: Optional[int] = None,
    idempotency_key: Optional[str] = None,
    *,
    allow_any_owner: bool = False,
    claim_token: Optional[str] = None,
) -> Dict[str, Any]:
    quote = get_quote(quote_id)
    if quote is None:
        raise ValueError("Quote not found")
    document_version = int(quote.get("document_version") or 2)
    resolved_share_id = quote.get("source_share_id")
    clean_idempotency_key = _optional_text(idempotency_key, 80) or None
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        assignee = quote.get("assigned_to") or quote["user_id"]
        if document_version == 2:
            handler = db.execute("SELECT COALESCE(assigned_to,user_id) FROM commerce_quotes WHERE id=?", (quote_id,)).fetchone()
            if not handler:
                raise ValueError("Quote not found")
            assignee = handler[0]
        if not allow_any_owner and assignee != delivered_by:
            raise ValueError("Quote not found")
        if document_version == 1 and not allow_any_owner and _legacy_delivery_transferred(db, quote_id, delivered_by):
            raise ValueError("Quote access denied")
        if clean_idempotency_key:
            replay = _delivery_receipt(db, quote_id, delivered_by, clean_idempotency_key)
            if replay is not None:
                if recipient_user_id and replay["recipient_user_id"] != recipient_user_id:
                    raise AccountError("QUOTE_VERSION_CONFLICT", status_code=409)
                if expected_version is not None and replay["revision_id"]:
                    sent_version = db.execute("""
                        SELECT json_extract(snapshot_json,'$.quote.version') FROM quote_revisions
                        WHERE quote_id=? AND id=?
                    """, (quote_id, replay["revision_id"])).fetchone()
                    # Sending increments the version immediately before it takes the snapshot.
                    if not sent_version or sent_version[0] != expected_version + 1:
                        raise AccountError("QUOTE_VERSION_CONFLICT", status_code=409)
                return {**replay, "replayed": True}
            if db.execute("SELECT 1 FROM quote_deliveries WHERE delivered_by=? AND idempotency_key=?",
                          (delivered_by, clean_idempotency_key)).fetchone():
                raise AccountError("QUOTE_VERSION_CONFLICT", status_code=409)
        if document_version == 1:
            raise ValueError("Quote requires a published revision")
        recipient_id = quote.get("recipient_user_id")
        if not recipient_id:
            raise ValueError("Quote recipient required")
        if recipient_user_id and recipient_user_id != recipient_id:
            raise ValueError("Quote recipient/profile mismatch")
        recipient = db.execute(
            "SELECT id, display_name, email, phone, phone_country, role, enabled, deleted_at FROM users WHERE id = ?",
            (recipient_id,),
        ).fetchone()
        if recipient is None or recipient["role"] != "customer" or not recipient["enabled"] or recipient["deleted_at"]:
            raise ValueError("Quote recipient unavailable")
        if not _contact_matches_recipient(quote, recipient):
            raise ValueError("Quote recipient contact mismatch")
        assignment = check_customer_owner(db, recipient_id, delivered_by, allow_any_owner)
        if claim_token is not None and quote_claim_impact(db, recipient_id, assignee, assignment)[1] != claim_token:
            raise AccountError("QUOTE_CLAIM_CHANGED", status_code=409)
        revision_id = None
        existing = db.execute(
            "SELECT * FROM quote_deliveries WHERE quote_id = ? AND recipient_user_id = ?",
            (quote_id, recipient_id),
        ).fetchone()
        if document_version == 2:
            current = db.execute(
                "SELECT lifecycle_status, quote_number, version FROM commerce_quotes WHERE id = ?",
                (quote_id,),
            ).fetchone()
            if current is None:
                raise ValueError("Quote not found")
            if current["lifecycle_status"] == "archived":
                raise ValueError("Quote archived")
            if expected_version is None or int(current["version"] or 1) != int(expected_version) or quote["version"] != current["version"]:
                raise ValueError("Quote version conflict")
            if any(quote_price_pending(item)
                   for _, item, _, _ in visible_quote_lines(quote.get("items") or [])):
                raise ValueError("Quote prices pending")
            profile_id = quote.get("customer_profile_id")
            profile = db.execute("SELECT linked_user_id,owner_id,archived_at FROM customer_profiles WHERE id=?",
                                 (profile_id,)).fetchone() if profile_id else None
            if profile and profile["linked_user_id"] not in (None, recipient_id):
                raise ValueError("Quote recipient/profile mismatch")
            if not assignment:
                if profile and (profile["archived_at"] or profile["owner_id"] != assignee):
                    raise ValueError("Quote recipient/profile mismatch")
                assignment = claim_customer(recipient_id, assignee, profile_id if profile else None, db=db)
            quote_number = current["quote_number"] or _allocate_quote_number(db)
            db.execute(
                """
                UPDATE commerce_quotes
                SET quote_number = ?, lifecycle_status = 'sent',
                    customer_profile_id=?, recipient_user_id=?,
                    sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP),
                    version = version + 1, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (quote_number, assignment["profile_id"], recipient_id, quote_id),
            )
            revision_id = _create_quote_revision(db, quote_id, delivered_by, previous_delivery=existing)["id"]
        if existing:
            delivery_id = existing["id"]
            db.execute(
                """
                UPDATE quote_deliveries
                SET document_version = ?, revision_id = ?, source_share_id = ?, delivered_by = ?,
                    status = 'delivered', delivered_at = ?,
                    viewed_at = NULL, withdrawn_at = NULL,
                    last_viewed_revision_id = NULL, notification_state = 'unread',
                    idempotency_key = ?
                WHERE id = ?
                """,
                (document_version, revision_id, resolved_share_id, delivered_by, to_iso(utc_now()), clean_idempotency_key, delivery_id),
            )
        else:
            delivery_id = uuid.uuid4().hex
            db.execute(
                """
                INSERT INTO quote_deliveries
                    (id, quote_id, document_version, revision_id, recipient_user_id,
                     source_share_id, delivered_by, delivered_at, notification_state, idempotency_key)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?)
                """,
                (delivery_id, quote_id, document_version, revision_id, recipient_id, resolved_share_id, delivered_by, to_iso(utc_now()), clean_idempotency_key),
            )
        row = db.execute("SELECT * FROM quote_deliveries WHERE id = ?", (delivery_id,)).fetchone()
        write_audit(delivered_by, "quote_deliver", "quote_deliveries", delivery_id,
                    {"quote_id": quote_id, "recipient_user_id": recipient_id, "source_share_id": resolved_share_id or ""}, db=db)
    result = dict(row)
    result["replayed"] = False
    result["recipient"] = {
        "id": recipient["id"], "display_name": recipient["display_name"],
        "email": recipient["email"], "phone": recipient["phone"],
    }
    return result


def withdraw_quote_delivery(quote_id: str, recipient_user_id: Optional[str] = None, *, assignee_id: Optional[str] = None) -> int:
    parameters: List[Any] = [quote_id]
    recipient_clause = ""
    if recipient_user_id:
        recipient_clause = " AND recipient_user_id = ?"
        parameters.append(recipient_user_id)
    with get_connection() as db:
        if assignee_id:
            db.execute("BEGIN IMMEDIATE")
            current = db.execute("SELECT COALESCE(assigned_to,user_id) FROM commerce_quotes WHERE id=? UNION ALL SELECT user_id FROM quotes WHERE id=?",
                                 (quote_id, quote_id)).fetchone()
            if not current or current[0] != assignee_id:
                raise AccountError("QUOTE_NOT_FOUND", status_code=404)
            if _legacy_delivery_transferred(db, quote_id, assignee_id):
                raise AccountError("QUOTE_NOT_FOUND", status_code=404)
        cursor = db.execute(
            "UPDATE quote_deliveries SET status = 'withdrawn', withdrawn_at = CURRENT_TIMESTAMP WHERE quote_id = ? AND status = 'delivered'{}".format(recipient_clause),
            parameters,
        )
    return cursor.rowcount


def archive_quote(
    quote_id: str,
    archived_by: str,
    *,
    user_id: Optional[str] = None,
    expected_version: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """Archive a quote without removing its deliveries or immutable revisions.

    A sent quotation remains available to its recipient through the revision that
    was delivered.  Archiving only prevents staff from editing or re-sending the
    working document until it is explicitly restored.
    """
    owner_clause = "AND COALESCE(assigned_to,user_id) = ?" if user_id else ""
    parameters: List[Any] = [quote_id]
    if user_id:
        parameters.append(user_id)
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT * FROM commerce_quotes WHERE id = ? {}".format(owner_clause), parameters
        ).fetchone()
        if row is None:
            return None
        if row["lifecycle_status"] == "archived":
            raise ValueError("Quote already archived")
        if expected_version is not None and int(row["version"] or 1) != int(expected_version):
            raise ValueError("Quote version conflict")
        db.execute(
            """
            UPDATE commerce_quotes
            SET lifecycle_status = 'archived', archived_at = CURRENT_TIMESTAMP,
                archived_by = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (archived_by, quote_id),
        )
        saved = db.execute("SELECT * FROM commerce_quotes WHERE id = ?", (quote_id,)).fetchone()
    return _decode(saved, document_version=2)


def restore_quote(
    quote_id: str,
    restored_by: str,
    *,
    user_id: Optional[str] = None,
    expected_version: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """Restore an archived quote to its appropriate editable lifecycle state."""
    owner_clause = "AND COALESCE(assigned_to,user_id) = ?" if user_id else ""
    parameters: List[Any] = [quote_id]
    if user_id:
        parameters.append(user_id)
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT * FROM commerce_quotes WHERE id = ? {}".format(owner_clause), parameters
        ).fetchone()
        if row is None:
            return None
        if row["lifecycle_status"] != "archived":
            raise ValueError("Quote not archived")
        if expected_version is not None and int(row["version"] or 1) != int(expected_version):
            raise ValueError("Quote version conflict")
        # A previously delivered quote returns to sent; otherwise it remains an
        # editable draft.  The original delivery history is deliberately kept.
        delivered = db.execute(
            "SELECT 1 FROM quote_deliveries WHERE quote_id = ? LIMIT 1", (quote_id,)
        ).fetchone()
        restored_status = "sent" if delivered else "draft"
        try:
            db.execute(
                """
                UPDATE commerce_quotes
                SET lifecycle_status = ?, archived_at = NULL, archived_by = NULL,
                    version = version + 1, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (restored_status, quote_id),
            )
        except sqlite3.IntegrityError as error:
            raise ValueError("Quote source already exists") from error
        saved = db.execute("SELECT * FROM commerce_quotes WHERE id = ?", (quote_id,)).fetchone()
    return _decode(saved, document_version=2)


def quote_history(quote_id: str, user_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Return audit-friendly immutable revision and delivery history for staff."""
    owner_clause = "AND COALESCE(q.assigned_to,q.user_id) = ?" if user_id else ""
    parameters: List[Any] = [quote_id]
    if user_id:
        parameters.append(user_id)
    with get_connection() as db:
        quote = db.execute(
            "SELECT q.* FROM commerce_quotes q WHERE q.id = ? {}".format(owner_clause), parameters
        ).fetchone()
        former = quote is None and bool(user_id)
        through = None
        if former:
            handoff = db.execute("""SELECT through_revision FROM quote_handoffs
                WHERE quote_id=? AND former_assignee=?""", (quote_id, user_id)).fetchone()
            if handoff:
                through = handoff["through_revision"]
                snapshot = db.execute("""SELECT * FROM quote_revisions WHERE quote_id=? AND revision_number=?""",
                                      (quote_id, through)).fetchone()
                previous = _decode_revision(snapshot)
            else:
                return None
        elif quote is None:
            return None
        revisions = db.execute(
            """
            SELECT r.id, r.revision_number, r.created_at,
                   json_extract(r.snapshot_json, '$.quote.version') AS record_version,
                   COALESCE(json_extract(r.snapshot_json, '$.quote.history_event'), 'sent') AS event,
                   COALESCE(NULLIF(u.display_name, ''), u.email, u.phone, r.created_by) AS created_by_name
            FROM quote_revisions r LEFT JOIN users u ON u.id = r.created_by
            WHERE r.quote_id = ? AND (? IS NULL OR r.revision_number <= ?) ORDER BY r.revision_number DESC
            """,
            (quote_id, through, through),
        ).fetchall()
        deliveries = [] if former else db.execute(
            """
            SELECT d.id, d.status, d.delivered_at, d.withdrawn_at, d.viewed_at,
                   d.notification_state, r.revision_number,
                   COALESCE(NULLIF(recipient.display_name, ''), recipient.email, recipient.phone, d.recipient_user_id) AS recipient_name,
                   COALESCE(NULLIF(sender.display_name, ''), sender.email, sender.phone, d.delivered_by) AS delivered_by_name
            FROM quote_deliveries d
            LEFT JOIN quote_revisions r ON r.id = d.revision_id
            LEFT JOIN users recipient ON recipient.id = d.recipient_user_id
            LEFT JOIN users sender ON sender.id = d.delivered_by
            WHERE d.quote_id = ? ORDER BY julianday(d.delivered_at) DESC, d.id DESC
            """,
            (quote_id,),
        ).fetchall()
    return {
        "quote": previous if former else _decode(quote, document_version=2),
        "read_only": former,
        "revisions": [dict(row) for row in revisions],
        "deliveries": [dict(row) for row in deliveries],
    }


def staff_quote_revision_for(quote_id: str, revision_id: str, user_id: Optional[str]):
    with get_connection() as db:
        row = db.execute("""SELECT revision.* FROM quote_revisions revision
            JOIN commerce_quotes q ON q.id=revision.quote_id
            LEFT JOIN quote_handoffs h ON h.quote_id=q.id AND h.former_assignee=?
            WHERE q.id=? AND revision.id=? AND
              (? IS NULL OR COALESCE(q.assigned_to,q.user_id)=? OR revision.revision_number<=h.through_revision)""",
            (user_id, quote_id, revision_id, user_id, user_id)).fetchone()
    return _decode_revision(row)


def _sent_delivery_quote(delivery, quote) -> Optional[Dict[str, Any]]:
    if quote and quote.get("id") == delivery["quote_id"] and quote.get("history_event") == "sent":
        return quote
    return None


def list_customer_quotes(user_id: str) -> List[Dict[str, Any]]:
    with get_connection() as db:
        db.execute("BEGIN")
        quotes, _ = customer_quote_history_page(db, user_id)
    return quotes


CUSTOMER_HISTORY_DELIVERIES = """
        SELECT d.*, q.quote_number AS historical_number, q.lifecycle_status, q.archived_at,
               q.updated_at AS current_updated_at, u.display_name AS sender_name, u.email AS sender_email,
               u.phone AS sender_phone
        FROM quote_deliveries d
        LEFT JOIN commerce_quotes q ON q.id=d.quote_id AND d.document_version=2
        LEFT JOIN users u ON u.id = d.delivered_by
        WHERE d.recipient_user_id = ? AND d.status = 'delivered'
        """
CUSTOMER_HISTORY_DELIVERY_ORDER = "julianday(delivered_at) DESC, id DESC"


def customer_quote_history_page(db, user_id: str, page_size: Optional[int] = None, offset: int = 0):
    deliveries = db.execute(
        CUSTOMER_HISTORY_DELIVERIES + f" ORDER BY {CUSTOMER_HISTORY_DELIVERY_ORDER} LIMIT ? OFFSET ?",
        (user_id, page_size + 1 if page_size is not None else -1, offset),
    ).fetchall()
    has_more = page_size is not None and len(deliveries) > page_size
    if has_more:
        deliveries = deliveries[:page_size]
    return hydrate_customer_deliveries(db, user_id, deliveries), has_more


def hydrate_customer_deliveries(db, user_id, deliveries):
    snapshots = {}
    # Bound SQLite parameters even for the original, unpaginated customer list.
    for start in range(0, len(deliveries), 500):
        ids = [row["id"] for row in deliveries[start:start+500]]
        placeholders = ",".join("?" for _ in ids)
        rows = db.execute(f"""SELECT r.* FROM quote_deliveries d JOIN quote_revisions r
            ON r.id=d.revision_id AND r.quote_id=d.quote_id
            WHERE d.recipient_user_id=? AND d.status='delivered' AND d.id IN ({placeholders})""", (user_id, *ids))
        snapshots.update((row["id"], _decode_revision(row)) for row in rows)
    results = []
    for delivery in deliveries:
        delivery_data = dict(delivery)
        delivery_data.pop("idempotency_key", None)
        historical_number = delivery_data.pop("historical_number")
        lifecycle_status = delivery_data.pop("lifecycle_status")
        archived_at = delivery_data.pop("archived_at")
        current_updated_at = delivery_data.pop("current_updated_at")
        quote = _sent_delivery_quote(delivery_data, snapshots.get(delivery_data["revision_id"]))
        if quote is None:
            quote = {"id": delivery_data["quote_id"], "quote_number": historical_number,
                     "unavailable": True, "prices_hidden": True, "items": [], "item_count": 0}
        elif lifecycle_status == "archived":
            quote = _archived_customer_quote(quote, {"archived_at": archived_at, "updated_at": current_updated_at})
        quote["delivery"] = delivery_data
        quote["sender"] = {
            "display_name": delivery_data.pop("sender_name", "") or "",
            "email": delivery_data.pop("sender_email", "") or "",
            "phone": delivery_data.pop("sender_phone", "") or "",
        }
        quote["unread"] = not quote.get("prices_hidden") and delivery_data["last_viewed_revision_id"] != delivery_data["revision_id"]
        results.append(quote)
    return results


def customer_quote_read_version(quote: Dict[str, Any]) -> str:
    return quote["delivery"]["revision_id"]


def mark_customer_quote_read(quote_id: str, user_id: str, version: str) -> bool:
    with get_connection() as db:
        cursor = db.execute("""
            UPDATE quote_deliveries
            SET viewed_at = ?, last_viewed_revision_id = revision_id, notification_state = 'read'
            WHERE quote_id=? AND recipient_user_id=? AND status='delivered'
              AND revision_id=? AND EXISTS (
                  SELECT 1 FROM quote_revisions r WHERE r.id=quote_deliveries.revision_id
                    AND r.quote_id=quote_deliveries.quote_id
                    AND json_extract(r.snapshot_json, '$.quote.history_event')='sent'
              )
        """, (to_iso(utc_now()), quote_id, user_id, version))
        return cursor.rowcount == 1


def customer_quote_is_unread(quote: Dict[str, Any]) -> bool:
    return bool(quote.get("unread") and quote.get("lifecycle_status") != "archived" and not quote.get("prices_hidden"))


def customer_quote_unread_count(user_id: str) -> int:
    # Only read metadata needed by the avatar, without hydrating line items.
    with get_connection() as db:
        return db.execute("""
            SELECT COUNT(*)
            FROM quote_deliveries d
            JOIN commerce_quotes q ON d.document_version=2 AND q.id=d.quote_id
            JOIN quote_revisions r ON r.id=d.revision_id AND r.quote_id=d.quote_id
            WHERE d.recipient_user_id=? AND d.status='delivered'
              AND q.lifecycle_status != 'archived' AND d.last_viewed_revision_id IS NOT d.revision_id
              AND json_extract(r.snapshot_json, '$.quote.history_event')='sent'
              AND NOT EXISTS (
                  SELECT 1 FROM personal_business_visibility v
                  WHERE v.user_id=d.recipient_user_id AND v.resource_type='quotes'
                    AND v.resource_id=d.quote_id AND v.hidden=1
              )
        """, (user_id,)).fetchone()[0]


def get_customer_quote(quote_id: str, user_id: str, mark_viewed: bool = False) -> Optional[Dict[str, Any]]:
    with get_connection() as db:
        delivery = db.execute(
            """
            SELECT d.*, q.lifecycle_status, q.archived_at, q.updated_at AS current_updated_at,
                   u.display_name AS sender_name, u.email AS sender_email,
                   u.phone AS sender_phone
            FROM quote_deliveries d
            LEFT JOIN commerce_quotes q ON q.id=d.quote_id AND d.document_version=2
            LEFT JOIN users u ON u.id = d.delivered_by
            WHERE d.quote_id = ? AND d.recipient_user_id = ? AND d.status = 'delivered'
            """,
            (quote_id, user_id),
        ).fetchone()
        if delivery is None:
            return None
    delivery_data = dict(delivery)
    delivery_data.pop("idempotency_key", None)
    result = _sent_delivery_quote(delivery_data, get_quote_revision(delivery_data["revision_id"]))
    if result is None:
        return None
    lifecycle_status = delivery_data.pop("lifecycle_status")
    archived_at = delivery_data.pop("archived_at")
    current_updated_at = delivery_data.pop("current_updated_at")
    if lifecycle_status == "archived":
        result = _archived_customer_quote(result, {"archived_at": archived_at, "updated_at": current_updated_at})
    result["delivery"] = delivery_data
    result["read_version"] = customer_quote_read_version(result)
    marked = mark_viewed and mark_customer_quote_read(quote_id, user_id, result["read_version"])
    if marked:
        delivery_data["viewed_at"] = to_iso(utc_now())
        delivery_data["last_viewed_revision_id"] = delivery_data["revision_id"]
        delivery_data["notification_state"] = "read"
    result["sender"] = {
        "display_name": delivery_data.pop("sender_name", "") or "",
        "email": delivery_data.pop("sender_email", "") or "",
        "phone": delivery_data.pop("sender_phone", "") or "",
    }
    result["unread"] = not result.get("prices_hidden") and delivery_data["last_viewed_revision_id"] != delivery_data["revision_id"]
    return result


def _archived_customer_quote(delivered_quote: Dict[str, Any], current_quote: Dict[str, Any]) -> Dict[str, Any]:
    """Keep a customer-visible history row without exposing withdrawn pricing."""
    result = dict(delivered_quote)
    result.update({
        "lifecycle_status": "archived",
        "archived_at": current_quote.get("archived_at"),
        "updated_at": current_quote.get("updated_at") or result.get("updated_at"),
        "items": [],
        "item_count": 0,
        "total_price": 0,
        "prices_hidden": True,
    })
    return result


def delete_quote(quote_id: str, user_id: Optional[str] = None) -> bool:
    owner_clause = "AND COALESCE(assigned_to,user_id) = ?" if user_id else ""
    params = (quote_id, user_id) if user_id else (quote_id,)
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        commerce = db.execute("SELECT lifecycle_status FROM commerce_quotes WHERE id = ? {}".format(owner_clause), params).fetchone()
        if commerce is not None:
            if commerce["lifecycle_status"] != "draft":
                raise ValueError("Quote sent deletion forbidden")
            cursor = db.execute("DELETE FROM commerce_quotes WHERE id = ? {}".format(owner_clause), params)
            return bool(cursor.rowcount)
        delivery = db.execute("SELECT 1 FROM quote_deliveries WHERE quote_id = ? LIMIT 1", (quote_id,)).fetchone()
        if delivery is not None:
            raise ValueError("Quote sent deletion forbidden")
        cursor = db.execute("DELETE FROM quotes WHERE id = ? {}".format("AND user_id = ?" if user_id else ""), params)
    return cursor.rowcount > 0


def list_reference_prices() -> Dict[str, Any]:
    with get_connection() as db:
        products = db.execute(
            "SELECT id, name, title_name, name_en, title_name_en, base_price, price_usd, sort_order FROM products WHERE enabled = 1 ORDER BY sort_order, id"
        ).fetchall()
        product_states = db.execute("SELECT id, enabled FROM products").fetchall()
        options = db.execute(
            """
            SELECT o.id, o.code, o.name, o.name_en, o.price, o.price_usd, o.image_path,
                   o.sort_order, c.id AS category_id, c.name AS category_name,
                   c.name_en AS category_name_en, c.catalog_type,
                   c.sort_order AS category_sort_order
            FROM options o
            JOIN categories c ON c.id = o.category_id
            WHERE o.enabled = 1 AND o.deleted_at IS NULL AND c.enabled = 1
            ORDER BY CASE c.catalog_type WHEN 'optional' THEN 0 WHEN 'tools' THEN 1 WHEN 'accessories' THEN 2 ELSE 3 END,
                     c.sort_order, o.sort_order, o.id
            """
        ).fetchall()
        mappings = {}
        for mapping in db.execute("""
            SELECT po.option_id, po.product_id, po.price_override
            FROM product_options po JOIN products p ON p.id = po.product_id
            WHERE po.enabled = 1 AND p.enabled = 1 ORDER BY p.sort_order, p.id
        """):
            mappings.setdefault(mapping["option_id"], []).append(mapping)
        option_states = db.execute(
            """
            SELECT o.id, o.enabled, o.deleted_at, c.enabled AS category_enabled
            FROM options o
            LEFT JOIN categories c ON c.id = o.category_id
            """
        ).fetchall()
        base_option_states = db.execute(
            """
            SELECT o.id, o.enabled, g.enabled AS group_enabled, p.enabled AS product_enabled
            FROM product_base_options o
            JOIN product_base_option_groups g ON g.id = o.group_id
            JOIN products p ON p.id = g.product_id
            """
        ).fetchall()
    option_results = []
    for row in options:
        item = dict(row)
        item["mappings"] = [
            {"product_id": mapping["product_id"],
             "price_cny": catalog_quote_amount(mapping["price_override"] if mapping["price_override"] is not None else item["price"],
                                               confirmed=mapping["price_override"] is not None),
             "price_usd": catalog_quote_amount(item["price_usd"])}
            for mapping in mappings.get(item["id"], [])
        ]
        item["product_ids"] = [mapping["product_id"] for mapping in item["mappings"]]
        item["availability"] = "active"
        option_results.append(item)
    product_availability = {
        str(row["id"]): "active" if row["enabled"] else "inactive"
        for row in product_states
    }
    option_availability = {}
    for row in option_states:
        if row["deleted_at"]:
            status = "missing"
        elif row["enabled"] and row["category_enabled"]:
            status = "active"
        else:
            status = "inactive"
        option_availability[str(row["id"])] = status
    for row in base_option_states:
        option_availability[str(row["id"])] = (
            "active" if row["enabled"] and row["group_enabled"] and row["product_enabled"] else "inactive"
        )
    return {
        "products": [dict(row) for row in products],
        "options": option_results,
        "product_availability": product_availability,
        "option_availability": option_availability,
    }
