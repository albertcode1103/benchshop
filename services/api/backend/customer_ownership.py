"""Registered customers, their current staff owner, and atomic handoffs."""
import hashlib
import json
import uuid
from contextlib import nullcontext

from .account_errors import AccountError
from .customer_profile_repository import _write_history
from .database import get_connection


def _account(db, customer_id, *, enabled=False):
    row = db.execute("""SELECT id, display_name, email, phone, address, enabled, created_at, updated_at
        FROM users WHERE id=? AND role='customer' AND deleted_at IS NULL""", (customer_id,)).fetchone()
    if not row or (enabled and not row["enabled"]):
        raise AccountError("QUOTE_RECIPIENT_UNAVAILABLE", status_code=404)
    return dict(row)


def _audit(db, actor_id, action, customer_id, **details):
    db.execute("""INSERT INTO audit_logs (id,user_id,action,entity_type,entity_id,details_json)
        VALUES (?,?,?,?,?,?)""", (uuid.uuid4().hex, actor_id, action, "customer_claims", customer_id, json.dumps(details)))


def customer_claim(db, customer_id):
    if not customer_id:
        return None
    return db.execute("SELECT * FROM customer_claims WHERE customer_user_id=?", (customer_id,)).fetchone()


def check_customer_owner(db, customer_id, actor, is_admin=False):
    owner = customer_claim(db, customer_id)
    if owner and owner["owner_id"] != actor and not is_admin:
        raise AccountError("CUSTOMER_ASSIGNED_ELSEWHERE", status_code=409)
    return owner


def _active_profile(db, owner, customer):
    return db.execute("""SELECT * FROM customer_profiles
        WHERE owner_id=? AND linked_user_id=? AND archived_at IS NULL""", (owner, customer)).fetchone()


def _profile_from_account(db, account, owner, actor, source=None):
    profile_id = uuid.uuid4().hex
    fields = dict(source) if source else account
    name = fields["display_name"] or account["display_name"] or account["email"] or account["phone"] or "客户"
    db.execute("""INSERT INTO customer_profiles
        (id,linked_user_id,display_name,email,phone,address,created_by,updated_by,owner_id)
        VALUES (?,?,?,?,?,?,?,?,?)""", (profile_id, account["id"], name, fields["email"] or "",
        fields["phone"] or "", fields["address"] or "", actor, actor, owner))
    _write_history(db, profile_id, actor, "created")
    return profile_id


def _work(db, customer_id):
    inquiries = [dict(row) for row in db.execute("""SELECT id,inquiry_number,status,assigned_to,version FROM customer_inquiries
        WHERE created_by=? AND status NOT IN ('closed','cancelled') ORDER BY id""", (customer_id,))]
    # A source may have been shared by a different person. It identifies the
    # customer only while the working quote has no explicit customer identity.
    quotes = [dict(row) for row in db.execute("""SELECT q.id,q.quote_number,q.title,q.lifecycle_status,q.version,q.customer_profile_id,
            COALESCE(q.assigned_to,q.user_id) AS assigned_to
        FROM commerce_quotes q WHERE q.lifecycle_status!='archived' AND COALESCE(
            q.recipient_user_id,
            (SELECT p.linked_user_id FROM customer_profiles p WHERE p.id=q.customer_profile_id),
            (SELECT i.created_by FROM customer_inquiries i JOIN users u ON u.id=i.created_by AND u.role='customer'
                WHERE i.id=COALESCE(q.source_inquiry_id, CASE WHEN q.source_type='inquiry' THEN q.source_document_id END)),
            (SELECT s.created_by FROM commerce_shares s JOIN users u ON u.id=s.created_by AND u.role='customer'
                WHERE s.id=COALESCE(q.source_share_id, CASE WHEN q.source_type='share' THEN q.source_document_id END)),
            (SELECT s.created_by FROM config_shares s JOIN users u ON u.id=s.created_by AND u.role='customer'
                WHERE q.source_type='share' AND s.id=q.source_document_id),
            (SELECT MIN(d.recipient_user_id) FROM quote_deliveries d WHERE d.quote_id=q.id AND d.status='delivered'
                HAVING COUNT(DISTINCT d.recipient_user_id)=1)
        )=? ORDER BY q.id""", (customer_id,))]
    return inquiries, quotes


def _assign_inquiries(db, inquiries, owner):
    for inquiry in inquiries:
        if inquiry["assigned_to"] == owner:
            continue
        db.execute("""UPDATE customer_inquiries SET assigned_to=?, assigned_at=COALESCE(assigned_at,CURRENT_TIMESTAMP),
            status=CASE WHEN status='new' THEN 'assigned' ELSE status END,
            version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (owner, inquiry["id"]))


def _claimable_inquiries(db, customer_id, actor):
    inquiries, quotes = _work(db, customer_id)
    if any(record["assigned_to"] not in (None, "", actor) for record in [*inquiries, *quotes]):
        raise AccountError("CUSTOMER_TRANSFER_REQUIRED", status_code=409)
    return inquiries


def quote_claim_impact(db, customer_id, assignee, current_claim):
    """Bind the confirmation to exactly the customer and inquiries that will change hands."""
    if current_claim:
        return None, "owned:" + current_claim["owner_id"]
    inquiries = _claimable_inquiries(db, customer_id, assignee)
    affected = [row["id"] for row in inquiries if row["assigned_to"] != assignee]
    staff = db.execute("SELECT COALESCE(NULLIF(display_name,''),email,phone) FROM users WHERE id=?",
                       (assignee,)).fetchone()
    token = hashlib.sha256(json.dumps([customer_id, assignee, affected]).encode()).hexdigest()
    return {"owner_name": staff[0] if staff else "", "inquiry_count": len(affected)}, token


def claim_customer(customer_id, actor, profile_id=None, *, db=None):
    with (nullcontext(db) if db is not None else get_connection()) as connection:
        if not connection.in_transaction:
            connection.execute("BEGIN IMMEDIATE")
        account = _account(connection, customer_id, enabled=True)
        existing = check_customer_owner(connection, customer_id, actor)
        if existing:
            if profile_id and profile_id != existing["profile_id"]:
                raise AccountError("CUSTOMER_PROFILE_ACCOUNT_EXISTS", status_code=409)
            return dict(existing)
        inquiries = _claimable_inquiries(connection, customer_id, actor)
        linked = _active_profile(connection, actor, customer_id)
        if linked and profile_id and linked["id"] != profile_id:
            raise AccountError("CUSTOMER_PROFILE_ACCOUNT_EXISTS", status_code=409)
        if profile_id and not linked:
            cursor = connection.execute("""UPDATE customer_profiles SET linked_user_id=?,updated_by=?,
                version=version+1,updated_at=CURRENT_TIMESTAMP
                WHERE id=? AND owner_id=? AND archived_at IS NULL AND linked_user_id IS NULL""",
                (customer_id, actor, profile_id, actor))
            if cursor.rowcount != 1:
                raise AccountError("CUSTOMER_PROFILE_ACCOUNT_EXISTS", status_code=409)
            _write_history(connection, profile_id, actor, "updated")
        effective = profile_id or (linked["id"] if linked else _profile_from_account(connection, account, actor, actor))
        connection.execute("INSERT INTO customer_claims (customer_user_id,owner_id,profile_id) VALUES (?,?,?)",
                           (customer_id, actor, effective))
        _assign_inquiries(connection, inquiries, actor)
        _audit(connection, actor, "customer_claim", customer_id, profile_id=effective)
        return dict(customer_claim(connection, customer_id))


def _preview(db, customer_id, target):
    account = _account(db, customer_id, enabled=True)
    staff = db.execute("""SELECT id,display_name,email FROM users
        WHERE id=? AND role IN ('sales','admin') AND enabled=1 AND deleted_at IS NULL""", (target,)).fetchone()
    if not staff:
        raise AccountError("INQUIRY_ASSIGNEE_UNAVAILABLE", status_code=422)
    claim = customer_claim(db, customer_id)
    source = db.execute("SELECT * FROM customer_profiles WHERE id=?", (claim["profile_id"],)).fetchone() if claim else None
    target_profile = _active_profile(db, target, customer_id)
    inquiries, quotes = _work(db, customer_id)
    token_data = [account, target, dict(claim) if claim else None, dict(source) if source else None,
                  dict(target_profile) if target_profile else None, inquiries, quotes]
    token = hashlib.sha256(json.dumps(token_data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    differences = [name for name in ("display_name", "email", "phone", "address")
                   if source and target_profile and source[name] and target_profile[name] and source[name] != target_profile[name]]
    return {"token": token, "customer_id": customer_id, "owner_id": claim["owner_id"] if claim else None,
            "target": dict(staff), "inquiries": inquiries, "quotes": quotes, "profile_differences": differences}


def transfer_preview(customer_id, target):
    with get_connection() as db:
        db.execute("BEGIN")
        return _preview(db, customer_id, target)


def transfer_customer(customer_id, target, actor, token):
    from .quote_repository import _create_quote_revision

    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        preview = _preview(db, customer_id, target)
        if preview["token"] != token:
            raise AccountError("CUSTOMER_TRANSFER_CONFLICT", status_code=409)
        old_claim = customer_claim(db, customer_id)
        if old_claim and old_claim["owner_id"] == target:
            return dict(old_claim)
        source = db.execute("SELECT * FROM customer_profiles WHERE id=?", (old_claim["profile_id"],)).fetchone() if old_claim else None
        profile = _active_profile(db, target, customer_id)
        effective = profile["id"] if profile else _profile_from_account(db, _account(db, customer_id), target, actor, source)
        if profile and source:
            db.execute("""UPDATE customer_profiles SET display_name=COALESCE(NULLIF(display_name,''),?),
                email=COALESCE(NULLIF(email,''),?),phone=COALESCE(NULLIF(phone,''),?),address=COALESCE(NULLIF(address,''),?),
                updated_by=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?""",
                (source["display_name"], source["email"], source["phone"], source["address"], actor, effective))
            _write_history(db, effective, actor, "updated")
        db.execute("""INSERT INTO customer_claims (customer_user_id,owner_id,profile_id) VALUES (?,?,?)
            ON CONFLICT(customer_user_id) DO UPDATE SET owner_id=excluded.owner_id,profile_id=excluded.profile_id,
            version=customer_claims.version+1,updated_at=CURRENT_TIMESTAMP""", (customer_id, target, effective))
        if source and source["id"] != effective:
            db.execute("""UPDATE customer_profiles SET archived_at=CURRENT_TIMESTAMP,updated_by=?,
                version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (actor, source["id"]))
            _write_history(db, source["id"], actor, "updated")
        _assign_inquiries(db, preview["inquiries"], target)
        for quote in preview["quotes"]:
            if quote["assigned_to"] != target:
                snapshot = _create_quote_revision(db, quote["id"], actor, "handoff")
                db.execute("""INSERT INTO quote_handoffs (quote_id,former_assignee,through_revision) VALUES (?,?,?)
                    ON CONFLICT(quote_id,former_assignee) DO UPDATE SET through_revision=excluded.through_revision""",
                    (quote["id"], quote["assigned_to"], snapshot["revision_number"]))
            if quote["assigned_to"] != target or quote["customer_profile_id"] != effective:
                db.execute("""UPDATE commerce_quotes SET assigned_to=?,customer_profile_id=?,
                    version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?""", (target, effective, quote["id"]))
        _audit(db, actor, "customer_transfer", customer_id, previous_owner=preview["owner_id"],
               owner_id=target, inquiry_ids=[row["id"] for row in preview["inquiries"]],
               quote_ids=[row["id"] for row in preview["quotes"]])
        return dict(customer_claim(db, customer_id))
