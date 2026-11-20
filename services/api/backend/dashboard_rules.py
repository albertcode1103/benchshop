"""Shared read-only work queue predicates. SQLite timestamps without offsets are UTC."""

from datetime import datetime, timezone


INQUIRY_BUSINESS_SQL = """CASE WHEN i.status IN ('closed','cancelled') THEN i.status
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q
        JOIN quote_deliveries d ON d.quote_id=q.id AND d.document_version=2 AND d.status='delivered'
        WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status='sent') THEN 'sent'
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status IN ('draft','sent')) THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM commerce_quotes q WHERE q.source_type='inquiry' AND q.source_document_id=i.id AND q.lifecycle_status='archived') THEN 'archived'
    WHEN i.status='quoted' THEN 'pending' ELSE i.status END"""


def utc_now():
    return datetime.now(timezone.utc)


def inquiry_queue_clause(actor_id, actor_role, queue, now):
    if queue not in ('followup', 'stale', 'unassigned'):
        return '', ()
    clause = " AND (" + INQUIRY_BUSINESS_SQL + ") IN ('new','assigned','contacted','pending')"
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


# Count each quote once, at its next active recipient expiry.
# An older delivery without a revision keeps the legacy quote validity.
DUE_QUOTES_SQL = """
    WITH published AS (
        SELECT q.id,
               CASE WHEN d.revision_id IS NULL THEN q.valid_until
                    WHEN json_valid(r.snapshot_json) THEN json_extract(r.snapshot_json,'$.quote.valid_until')
               END AS valid_until
        FROM commerce_quotes q
        JOIN quote_deliveries d ON d.quote_id=q.id AND d.document_version=2 AND d.status='delivered'
        LEFT JOIN quote_revisions r ON r.id=d.revision_id AND r.quote_id=q.id
        WHERE q.lifecycle_status='sent'
    ), dated AS (
        SELECT id, valid_until, CASE WHEN length(valid_until)=10
            THEN julianday(valid_until, '+1 day', '-8 hours') ELSE julianday(valid_until) END AS expires_at
        FROM published
    ), ranked AS (
        SELECT id, valid_until, expires_at,
               ROW_NUMBER() OVER (PARTITION BY id ORDER BY expires_at, valid_until) AS rank
        FROM dated WHERE expires_at > julianday(?) AND expires_at <= julianday(?) + 7
    )
    SELECT id, valid_until, expires_at FROM ranked WHERE rank=1
"""


def due_quote_order(db, now):
    rows = db.execute(
        'SELECT id FROM (' + DUE_QUOTES_SQL + ') ORDER BY expires_at, id',
        (now.isoformat(), now.isoformat()),
    )
    return {row[0]: index for index, row in enumerate(rows)}
