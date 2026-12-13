import logging
import sqlite3
from contextlib import contextmanager
from contextvars import ContextVar
from time import perf_counter, time
from typing import Iterator

from .config import DATABASE_PATH

logger = logging.getLogger(__name__)
write_diagnostic_context: ContextVar[tuple[str, str] | None] = ContextVar("sqlite_write_diagnostic", default=None)


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(str(DATABASE_PATH), timeout=5.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    connection = connect()
    diagnostic = write_diagnostic_context.get()
    started = perf_counter() if diagnostic else 0.0
    started_at = time() if diagnostic else 0.0
    commit_started = None
    try:
        yield connection
        if diagnostic and connection.in_transaction:
            commit_started = perf_counter()
        connection.commit()
        if commit_started is not None:
            _log_write(diagnostic, started, started_at, commit_started)
    except Exception as error:
        if diagnostic and (connection.in_transaction or isinstance(error, sqlite3.Error)):
            _log_write(diagnostic, started, started_at, commit_started, error)
        connection.rollback()
        raise
    finally:
        connection.close()


def _log_write(diagnostic, started, started_at, commit_started, error=None) -> None:
    finished = perf_counter()
    elapsed_ms = (finished - started) * 1000
    commit_ms = None if commit_started is None else round((finished - commit_started) * 1000, 1)
    operation, request_id = diagnostic
    level = logging.WARNING if elapsed_ms >= 250 or isinstance(error, sqlite3.Error) else logging.DEBUG
    logger.log(level, "sqlite_write request_id=%s operation=%s outcome=%s started_epoch=%.3f elapsed_ms=%.1f commit_ms=%s sqlite_code=%s",
               request_id, operation, "rolled_back" if error else "committed", started_at, elapsed_ms, commit_ms,
               getattr(error, "sqlite_errorcode", None))


def initialize_database() -> None:
    from .database_upgrade import upgrade_database
    upgrade_database()
