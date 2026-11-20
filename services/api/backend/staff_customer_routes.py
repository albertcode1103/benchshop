"""Staff customer worklists and read-only customer activity."""
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from .account_errors import AccountError
from .config_routes import staff_user
from .auth_routes import require_admin
from .customer_ownership import _account, _active_profile, _audit, claim_customer, transfer_customer, transfer_preview
from .customer_profile_repository import _write_history, get_customer_profile, list_customer_profiles
from .database import get_connection
from .quote_lines import line_price
from .quote_repository import get_quote_revision, list_customer_quotes, visible_quote_summary

router = APIRouter(prefix="/api/v1/staff/customer-workspace", tags=["staff customers"])


class ClaimRequest(BaseModel):
    profile_id: str | None = Field(default=None, max_length=100)


class HandoffRequest(BaseModel):
    target: str = Field(min_length=1, max_length=100)
    token: str | None = Field(default=None, min_length=64, max_length=64)


@router.get("")
def customers(scope: str = Query(default="mine", pattern="^(mine|all|claimed|created)$"), query: str = Query(default="", max_length=200),
              ownership: str = Query(default="all", pattern="^(all|unclaimed|claimed)$"), page: int = Query(1, ge=1),
              page_size: int = Query(20, ge=1, le=50), user=Depends(staff_user)):
    if scope != "all":
        return list_customer_profiles(query=query, page=page, page_size=page_size, viewer_id=user["id"],
                                      is_admin=user["role"] == "admin", mine=True, source=scope, ownership=ownership)
    like = f"%{query.strip()}%"
    filters = """FROM users u LEFT JOIN customer_claims c ON c.customer_user_id=u.id
        LEFT JOIN users owner ON owner.id=c.owner_id
        WHERE u.role='customer' AND u.deleted_at IS NULL
        AND (u.display_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)
        AND (?='all' OR (?='unclaimed' AND c.owner_id IS NULL) OR (?='claimed' AND c.owner_id IS NOT NULL))"""
    arguments = (like, like, like, ownership, ownership, ownership)
    with get_connection() as db:
        total = db.execute("SELECT COUNT(*) " + filters, arguments).fetchone()[0]
        rows = db.execute("""SELECT u.id,u.display_name,u.email,u.phone,u.enabled,u.created_at,u.updated_at,
            c.owner_id,COALESCE(NULLIF(owner.display_name,''),owner.email) AS owner_name """ + filters
            + " ORDER BY c.owner_id IS NOT NULL,u.created_at DESC,u.id LIMIT ? OFFSET ?",
            (*arguments, page_size, (page - 1) * page_size)).fetchall()
    return {"items": [dict(row) for row in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/assignees")
def assignees(user=Depends(require_admin)):
    with get_connection() as db:
        return {"items": [dict(row) for row in db.execute("""SELECT id,display_name,email FROM users
            WHERE role IN ('sales','admin') AND enabled=1 AND deleted_at IS NULL ORDER BY display_name,id""")]}


@router.get("/handoffs")
def former_work(user=Depends(staff_user)):
    with get_connection() as db:
        rows = db.execute("""SELECT h.quote_id, r.created_at, json_extract(r.snapshot_json,'$.quote.title') AS title,
            json_extract(r.snapshot_json,'$.quote.quote_number') AS quote_number
            FROM quote_handoffs h JOIN quote_revisions r ON r.quote_id=h.quote_id
                AND r.revision_number=h.through_revision
            JOIN commerce_quotes q ON q.id=h.quote_id
            WHERE h.former_assignee=? AND COALESCE(q.assigned_to,q.user_id)!=?
            ORDER BY r.created_at DESC,r.id LIMIT 50""", (user["id"], user["id"])).fetchall()
    return {"items": [dict(row) for row in rows]}


@router.get("/profiles/{profile_id}")
def profile_detail(profile_id: str, user=Depends(staff_user)):
    profile = get_customer_profile(profile_id, viewer_id=user["id"], is_admin=user["role"] == "admin")
    if not profile:
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=404)
    with get_connection() as db:
        rows = db.execute("""SELECT id,quote_number,title,lifecycle_status,updated_at
            FROM commerce_quotes WHERE customer_profile_id=? AND (COALESCE(assigned_to,user_id)=? OR ?)
            ORDER BY updated_at DESC,id LIMIT 30""", (profile_id, user["id"], user["role"] == "admin")).fetchall()
    return {"profile": profile, "quotes": [dict(row) for row in rows]}


class ArchiveRequest(BaseModel):
    version: int = Field(ge=1)


@router.post("/profiles/{profile_id}/archive")
def archive_profile(profile_id: str, payload: ArchiveRequest, user=Depends(staff_user)):
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        profile = db.execute("SELECT * FROM customer_profiles WHERE id=? AND archived_at IS NULL", (profile_id,)).fetchone()
        if not profile or (profile["owner_id"] != user["id"] and user["role"] != "admin"):
            raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=404)
        if profile["version"] != payload.version:
            raise AccountError("CUSTOMER_TRANSFER_CONFLICT", status_code=409)
        if db.execute("SELECT 1 FROM customer_claims WHERE profile_id=?", (profile_id,)).fetchone():
            raise AccountError("CUSTOMER_TRANSFER_REQUIRED", status_code=409)
        db.execute("""UPDATE customer_profiles SET archived_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP,
            updated_by=?,version=version+1 WHERE id=?""", (user["id"], profile_id))
        _write_history(db, profile_id, user["id"], "updated")
        _audit(db, user["id"], "customer_profile_archive", profile_id)
    return {"archived": True}


@router.get("/accounts/{customer_id}")
def account_detail(customer_id: str, user=Depends(staff_user)):
    with get_connection() as db:
        customer = _account(db, customer_id)
        owner = db.execute("""SELECT c.owner_id, COALESCE(NULLIF(u.display_name,''),u.email) AS owner_name
            FROM customer_claims c JOIN users u ON u.id=c.owner_id WHERE c.customer_user_id=?""", (customer_id,)).fetchone()
        own = _active_profile(db, user["id"], customer_id)
        matches = db.execute("""SELECT id,display_name,email,phone FROM customer_profiles
            WHERE owner_id=? AND archived_at IS NULL AND linked_user_id IS NULL AND
            ((? != '' AND lower(email)=lower(?)) OR (? != '' AND phone=?))
            ORDER BY updated_at DESC,id LIMIT 10""", (user["id"], customer["email"] or "", customer["email"] or "",
            customer["phone"] or "", customer["phone"] or "")).fetchall()
        shares = db.execute("""SELECT id,code,title,active,expires_at,created_at FROM commerce_shares WHERE created_by=?
            UNION ALL SELECT s.id,s.code,c.name,s.active,s.expires_at,s.created_at FROM config_shares s
            JOIN saved_configs c ON c.id=s.config_id WHERE s.created_by=?
            ORDER BY created_at DESC,id LIMIT 30""", (customer_id, customer_id)).fetchall()
        inquiries = db.execute("""SELECT id,inquiry_number,status,item_count,created_at FROM customer_inquiries
            WHERE created_by=? ORDER BY created_at DESC,id LIMIT 30""", (customer_id,)).fetchall()
    quotes = []
    for quote in list_customer_quotes(customer_id)[:30]:
        delivery = quote["delivery"]
        keys = ("id", "quote_number", "title", "currency", "total_price", "prices_hidden", "lifecycle_status")
        values = {key: quote.get(key) for key in keys}
        if quote.get("unavailable"):
            values = {"id": quote["id"], "quote_number": quote.get("quote_number"), "unavailable": True}
        elif not quote.get("prices_hidden"):
            values.update(visible_quote_summary(quote))
        quotes.append({**values, "delivered_at": delivery["delivered_at"]})
    return {"customer": customer, "owner": dict(owner) if owner else None, "profile_id": own["id"] if own else None,
            "matches": [dict(row) for row in matches], "shares": [dict(row) for row in shares],
            "inquiries": [dict(row) for row in inquiries], "quotes": quotes}


@router.get("/accounts/{customer_id}/quotes/{quote_id}")
def received_quote(customer_id: str, quote_id: str, user=Depends(staff_user)):
    with get_connection() as db:
        _account(db, customer_id)
        delivery = db.execute("""SELECT d.revision_id,d.delivered_at
            FROM quote_deliveries d JOIN commerce_quotes q ON q.id=d.quote_id
            WHERE d.recipient_user_id=? AND d.quote_id=? AND d.status='delivered'
              AND q.lifecycle_status!='archived'""", (customer_id, quote_id)).fetchone()
    revision = get_quote_revision(delivery["revision_id"]) if delivery else None
    if not revision or revision.get("id") != quote_id or revision.get("history_event") != "sent":
        raise AccountError("QUOTE_NOT_FOUND", status_code=404)
    fields = ("id", "quote_number", "title", "currency", "valid_until")
    item_fields = ("kind", "name", "code", "price_pending", "device_label", "device", "model",
                   "device_key", "parent_device_key", "device_sequence", "category_id", "category_name",
                   "category_name_en", "category_sort_order", "sort_order", "configuration_role", "auto_price_role")
    items = revision.get("items") or []
    # Keep invalid device identities so their children and ambiguous legacy labels still resolve correctly.
    rows = [{**{key: item[key] for key in item_fields if key in item},
             "quantity": item.get("quantity", 1), "price": line_price(item)} for item in items if isinstance(item, dict)]
    return {**{key: revision.get(key) for key in fields}, **visible_quote_summary(revision),
            "delivered_at": delivery["delivered_at"], "items": rows}


@router.post("/accounts/{customer_id}/claim")
def claim(customer_id: str, payload: ClaimRequest, user=Depends(staff_user)):
    return claim_customer(customer_id, user["id"], payload.profile_id)


@router.post("/accounts/{customer_id}/transfer/preview")
def preview(customer_id: str, payload: HandoffRequest, user=Depends(require_admin)):
    return transfer_preview(customer_id, payload.target)


@router.post("/accounts/{customer_id}/transfer")
def transfer(customer_id: str, payload: HandoffRequest, user=Depends(require_admin)):
    return transfer_customer(customer_id, payload.target, user["id"], payload.token)
