"""Shared read-only work queue predicates. SQLite timestamps without offsets are UTC."""

from datetime import datetime, timezone


INQUIRY_BUSINESS_SQL = """CASE WHEN i.status IN ('closed','cancelled') THEN i.status
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q
        JOIN quote_deliveries d ON d.quote_id=q.id AND d.document_version=2 AND d.status='delivered'
        WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status='sent') THEN 'sent'
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status IN ('draft','sent')) THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status='archived') THEN 'archived'
    WHEN i.status='quoted' THEN 'pending' ELSE i.status END"""


INQUIRY_STAGES = ("waiting", "working", "delivered", "ended")
INQUIRY_STAGE_SQL = """CASE
    WHEN i.status IN ('closed','cancelled') THEN 'ended'
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q
        JOIN quote_deliveries d ON d.quote_id=q.id AND d.document_version=2 AND d.status='delivered'
        WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status='sent'
          AND d.recipient_user_id=i.created_by) THEN 'delivered'
    WHEN i.status='new' AND NULLIF(i.assigned_to,'') IS NULL THEN 'waiting'
    ELSE 'working' END"""


def utc_now():
    return datetime.now(timezone.utc)


def inquiry_queue_clause(actor_id, actor_role, queue, now):
    if queue not in ('followup', 'stale', 'unassigned'):
        return '', ()
    clause = " AND (" + INQUIRY_STAGE_SQL + ") IN ('waiting','working')"
    params = []
    if queue == 'unassigned':
        clause += " AND NULLIF(i.assigned_to,'') IS NULL"
    elif actor_role != 'admin':
        clause += ' AND i.assigned_to = ?'
        params.append(actor_id)
    if queue == 'stale':
        clause += " AND julianday(COALESCE(NULLIF(i.updated_at,''),i.created_at)) < julianday(?) - 3"
        params.append(now.isoformat())
    return clause, tuple(params)


def beijing_day(column):
    """Local calendar dates for stored UTC datetimes, including offset ISO dates."""
    return "date(" + column + ", '+8 hours')"
