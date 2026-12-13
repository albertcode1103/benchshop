"""Short-lived, ordered IDs for an open staff customer history section."""
import sqlite3
from collections import OrderedDict
from secrets import token_urlsafe
from threading import Lock
from time import monotonic

from .account_errors import AccountError


_visits = OrderedDict()
_lock = Lock()
_lifetime = 30 * 60
_capacity = 128


def _remember(scope, identities):
    # An anonymous SQLite file can spill large lists to disk and vanishes on close.
    # It stores no quote snapshots, customer fields, or authorization decisions.
    index = sqlite3.connect("", check_same_thread=False)
    try:
        index.execute("PRAGMA cache_size=-64")
        index.execute("CREATE TABLE members (identity TEXT NOT NULL)")
        index.executemany("INSERT INTO members VALUES (?)", identities)
        index.commit()
    except BaseException:
        index.close()
        raise
    token = token_urlsafe(24)
    with _lock:
        now = monotonic()
        while _visits:
            _, expires, _ = next(iter(_visits.values()))
            if expires > now and len(_visits) < _capacity:
                break
            _, (_, _, oldest) = _visits.popitem(last=False)
            oldest.close()
        _visits[token] = (scope, now + _lifetime, index)
    return token + ".0"


def _members(token, position, scope, limit):
    with _lock:
        visit = _visits.get(token)
        if not visit or visit[0] != scope or visit[1] <= monotonic():
            raise AccountError("CUSTOMER_HISTORY_EXPIRED", status_code=410)
        return visit[2].execute("SELECT rowid,identity FROM members WHERE rowid>? ORDER BY rowid LIMIT ?",
                                (position, limit)).fetchall()


def history_page(db, sql, args, *, key, order, scope, page, size, cursor):
    """Call inside the same read transaction as the subject permission check."""
    if cursor is None:
        offset = (page - 1) * size
        ordered = f"FROM ({sql}) ORDER BY {order}"
        rows = db.execute(f"SELECT * {ordered} LIMIT ? OFFSET ?", (*args, size + 1, offset)).fetchall()
        more = len(rows) > size
        next_cursor = None
        if more:
            identities = db.execute(f"SELECT {key} {ordered} LIMIT -1 OFFSET ?", (*args, offset + size))
            next_cursor = _remember(scope, identities)
        return {"items": [dict(row) for row in rows[:size]], "has_more": more, "next_cursor": next_cursor}

    token, _, suffix = cursor.partition(".")
    if not suffix.isascii() or not suffix.isdigit() or len(suffix) > 18:
        raise AccountError("CUSTOMER_HISTORY_EXPIRED", status_code=410)
    position = int(suffix)
    items = []
    last_visible = position
    while members := _members(token, position, scope, size + 1):
        identities = [identity for _, identity in members]
        placeholders = ",".join("?" for _ in identities)
        rows = db.execute(f"SELECT * FROM ({sql}) WHERE {key} IN ({placeholders})", (*args, *identities))
        visible = {row[key]: row for row in rows}
        for position, identity in members:
            if identity not in visible:
                continue
            if len(items) == size:
                return {"items": items, "has_more": True, "next_cursor": f"{token}.{last_visible}"}
            items.append(dict(visible[identity]))
            last_visible = position
        if len(members) < size + 1:
            break
    return {"items": items, "has_more": False, "next_cursor": None}
