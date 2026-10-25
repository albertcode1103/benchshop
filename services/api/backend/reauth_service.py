"""Persist the shared limit for contact/password reauthentication in SQLite."""
from datetime import datetime, timedelta
from math import ceil

from .account_errors import AccountError
from .database import get_connection
from .security import to_iso, utc_now, verify_password


def verify_sensitive_password(user_id: str, password: str) -> None:
    # Serialize the fresh credential check and counter update across workers.
    # Release this transaction before update_user opens its own connection;
    # routes use its optimistic version check to reject intervening changes.
    error = None
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        now = utc_now()
        user = connection.execute(
            "SELECT password_hash FROM users WHERE id = ? AND enabled = 1 AND deleted_at IS NULL",
            (user_id,),
        ).fetchone()
        if user is None:
            raise AccountError("ACCOUNT_SESSION_EXPIRED", status_code=401)
        counter = connection.execute(
            "SELECT failures, locked_until FROM sensitive_reauth WHERE user_id = ?", (user_id,),
        ).fetchone()
        locked_until = datetime.fromisoformat(counter["locked_until"]) if counter and counter["locked_until"] else None
        if locked_until and locked_until > now:
            error = _locked_error(locked_until, now)
        else:
            failures = counter["failures"] if counter and not locked_until else 0
            valid = bool(user["password_hash"] and verify_password(password, user["password_hash"]))
            failures = 0 if valid else failures + 1
            locked_until = now + timedelta(minutes=30) if failures >= 5 else None
            connection.execute(
                """INSERT INTO sensitive_reauth (user_id, failures, locked_until) VALUES (?, ?, ?)
                   ON CONFLICT(user_id) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until""",
                (user_id, failures, to_iso(locked_until) if locked_until else None),
            )
            if not valid:
                error = _locked_error(locked_until, now) if locked_until else AccountError(
                    "ACCOUNT_CURRENT_PASSWORD_INVALID", field="current_password",
                    params={"attempts_remaining": 5 - failures},
                )
    # Raising inside the context would roll back the failed-attempt increment.
    if error:
        raise error


def _locked_error(locked_until: datetime, now: datetime) -> AccountError:
    retry_after = max(1, ceil((locked_until - now).total_seconds()))
    return AccountError(
        "ACCOUNT_SENSITIVE_REAUTH_LOCKED", field="current_password", status_code=429,
        params={"attempts_remaining": 0, "locked_until": to_iso(locked_until), "retry_after": retry_after},
        headers={"Retry-After": str(retry_after)},
    )
