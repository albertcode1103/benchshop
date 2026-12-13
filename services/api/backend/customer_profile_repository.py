"""Shared sales-side customer profiles, independent from login accounts."""

import json
import sqlite3
import uuid
from contextlib import nullcontext
from typing import Any, Dict, Optional

from .database import get_connection
from .account_errors import AccountError
from .account_validation import normalize_email


def _text(value: Any, limit: int) -> str:
    result = str(value or "").strip()
    if len(result) > limit:
        raise ValueError("Customer field too long")
    return result


def _write_profile(db, sql, parameters):
    try:
        return db.execute(sql, parameters)
    except sqlite3.IntegrityError as error:
        if "idx_customer_profiles_owner_account" in str(error) or "customer_profiles.owner_id, customer_profiles.linked_user_id" in str(error):
            raise AccountError("CUSTOMER_PROFILE_ACCOUNT_EXISTS", status_code=409, field="linked_user_id") from error
        raise


def _decode(row) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    result = dict(row)
    result["version"] = int(result.get("version") or 1)
    return result


def _validate_profile(db, display_name: Any, email: Any, phone: Any, address: Any, linked_user_id: Any) -> Dict[str, Optional[str]]:
    values = {
        "display_name": _text(display_name, 200),
        "email": _text(email, 320),
        "phone": _text(phone, 80),
        "address": _text(address, 500),
        "linked_user_id": _text(linked_user_id, 100) or None,
    }
    if not values["display_name"]:
        raise ValueError("Customer name required")
    values["email"] = normalize_email(values["email"]) or ""
    if values["linked_user_id"]:
        user = db.execute(
            "SELECT id FROM users WHERE id = ? AND role = 'customer' AND deleted_at IS NULL",
            (values["linked_user_id"],),
        ).fetchone()
        if user is None:
            raise ValueError("Customer account unavailable")
    return values


def _write_history(db, profile_id: str, changed_by: str, event: str) -> None:
    profile = db.execute("SELECT * FROM customer_profiles WHERE id = ?", (profile_id,)).fetchone()
    db.execute(
        """INSERT INTO customer_profile_revisions (id, profile_id, revision_number, snapshot_json, changed_by, event)
           VALUES (?, ?, COALESCE((SELECT MAX(revision_number) + 1 FROM customer_profile_revisions WHERE profile_id = ?), 1), ?, ?, ?)""",
        (uuid.uuid4().hex, profile_id, profile_id, json.dumps(dict(profile), ensure_ascii=False), changed_by, event),
    )


def create_customer_profile(*, created_by: str, display_name: Any, email: Any = "", phone: Any = "", address: Any = "", linked_user_id: Any = None, _db=None) -> Dict[str, Any]:
    profile_id = uuid.uuid4().hex
    with (nullcontext(_db) if _db is not None else get_connection()) as db:
        from .customer_ownership import check_customer_owner
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        values = _validate_profile(db, display_name, email, phone, address, linked_user_id)
        check_customer_owner(db, values["linked_user_id"], created_by)
        _write_profile(db,
            """INSERT INTO customer_profiles
               (id, linked_user_id, display_name, email, phone, address, created_by, updated_by, owner_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (profile_id, values["linked_user_id"], values["display_name"], values["email"], values["phone"], values["address"], created_by, created_by, created_by),
        )
        _write_history(db, profile_id, created_by, "created")
        row = db.execute("SELECT * FROM customer_profiles WHERE id = ?", (profile_id,)).fetchone()
    return _decode(row)  # type: ignore[return-value]


def get_customer_profile(profile_id: str, *, viewer_id: Optional[str] = None, is_admin: bool = False, _db=None) -> Optional[Dict[str, Any]]:
    with (nullcontext(_db) if _db is not None else get_connection()) as db:
        row = db.execute("SELECT * FROM customer_profiles WHERE id = ?{}".format("" if is_admin or viewer_id is None else " AND owner_id = ?"), (profile_id,) if is_admin or viewer_id is None else (profile_id, viewer_id)).fetchone()
    return _decode(row)


def list_customer_profiles(*, query: str = "", page: int = 1, page_size: int = 50, linked_user_id: Optional[str] = None,
                           viewer_id: Optional[str] = None, is_admin: bool = False, mine: bool = False,
                           source: str = "mine", ownership: str = "all") -> Dict[str, Any]:
    clean_query = _text(query, 200).casefold()
    clauses = ["archived_at IS NULL"]
    parameters = []
    if linked_user_id is not None:
        clauses.append("linked_user_id = ?")
        parameters.append(linked_user_id)
    if viewer_id is not None and (not is_admin or mine):
        clauses.append("owner_id = ?")
        parameters.append(viewer_id)
    claimed_profile = "EXISTS (SELECT 1 FROM customer_claims c WHERE c.profile_id = customer_profiles.id)"
    if source == "created":
        clauses.extend(["created_by = ?", f"NOT {claimed_profile}"])
        parameters.append(viewer_id)
    if source == "claimed" or ownership == "claimed":
        clauses.append(claimed_profile)
    if ownership == "unclaimed":
        clauses.append(f"NOT {claimed_profile}")
    if clean_query:
        pattern = "%{}%".format(clean_query)
        clauses.append("(lower(display_name) LIKE ? OR lower(email) LIKE ? OR phone LIKE ?)")
        parameters.extend([pattern, pattern, pattern])
    where = " WHERE {}".format(" AND ".join(clauses)) if clauses else ""
    safe_page = max(1, int(page or 1))
    safe_page_size = min(100, max(1, int(page_size or 50)))
    with get_connection() as db:
        total = int(db.execute("SELECT COUNT(*) FROM customer_profiles{}".format(where), parameters).fetchone()[0])
        rows = db.execute(
            "SELECT * FROM customer_profiles{} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?".format(where),
            [*parameters, safe_page_size, (safe_page - 1) * safe_page_size],
        ).fetchall()
        items = [_decode(row) for row in rows]
        if is_admin:
            for item in items:
                owner = db.execute("SELECT display_name,email FROM users WHERE id=?", (item["owner_id"],)).fetchone() if item["owner_id"] else None
                item["owner_name"] = (owner["display_name"] or owner["email"]) if owner else "待分配"
    return {"items": items, "total": total, "page": safe_page, "page_size": safe_page_size}


def update_customer_profile(profile_id: str, *, updated_by: str, display_name: Any, email: Any = "", phone: Any = "", address: Any = "", linked_user_id: Any = None, expected_version: Optional[int] = None, is_admin: bool = False) -> Dict[str, Any]:
    if expected_version is None:
        raise ValueError("Customer profile version required")
    with get_connection() as db:
        from .customer_ownership import check_customer_owner, customer_claim
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT * FROM customer_profiles WHERE id = ? AND archived_at IS NULL{}".format("" if is_admin else " AND owner_id = ?"), (profile_id,) if is_admin else (profile_id, updated_by)).fetchone()
        if existing is None:
            raise ValueError("Customer profile not found")
        values = _validate_profile(db, display_name, email, phone, address, linked_user_id)
        if values["linked_user_id"] != existing["linked_user_id"]:
            claim = customer_claim(db, existing["linked_user_id"])
            if claim and claim["profile_id"] == profile_id:
                raise AccountError("CUSTOMER_TRANSFER_REQUIRED", status_code=409)
            check_customer_owner(db, values["linked_user_id"], existing["owner_id"], is_admin)
        cursor = _write_profile(db,
            """UPDATE customer_profiles
               SET linked_user_id = ?, display_name = ?, email = ?, phone = ?, address = ?, updated_by = ?,
                   version = version + 1, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?{}""".format(" AND version = ?" if expected_version is not None else ""),
            [values["linked_user_id"], values["display_name"], values["email"], values["phone"], values["address"], updated_by, profile_id, *([expected_version] if expected_version is not None else [])],
        )
        if not cursor.rowcount:
            raise ValueError("Customer profile version conflict")
        _write_history(db, profile_id, updated_by, "updated")
        row = db.execute("SELECT * FROM customer_profiles WHERE id = ?", (profile_id,)).fetchone()
    return _decode(row)  # type: ignore[return-value]


def customer_profile_history(profile_id: str) -> Dict[str, Any]:
    with get_connection() as db:
        rows = db.execute(
            """SELECT r.id, r.revision_number, r.snapshot_json, r.changed_by, r.event, r.created_at,
                      COALESCE(NULLIF(u.display_name, ''), r.changed_by) AS changed_by_name
               FROM customer_profile_revisions r LEFT JOIN users u ON u.id = r.changed_by
               WHERE r.profile_id = ? ORDER BY r.revision_number DESC""",
            (profile_id,),
        ).fetchall()
    return {"items": [{**dict(row), "snapshot": json.loads(row["snapshot_json"])} for row in rows]}
