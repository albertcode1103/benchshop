"""Read-only database readiness checks without creating a missing database."""
import logging
import sqlite3
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from time import perf_counter, time

from alembic.config import Config
from alembic.script import ScriptDirectory

from .config import DATABASE_PATH

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def expected_database_heads() -> frozenset[str]:
    root = Path(__file__).resolve().parent.parent
    config = Config()
    config.set_main_option("script_location", str(root / "backend" / "migrations"))
    return frozenset(ScriptDirectory.from_config(config).get_heads())


def database_ready(request_id: str = "-") -> bool:
    started = perf_counter()
    started_at = time()
    expected = expected_database_heads()
    phase, phase_started = "open_database", perf_counter()
    sqlite_code = sqlite_name = None
    try:
        with closing(sqlite3.connect(DATABASE_PATH.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
            phase, phase_started = "read_revision", perf_counter()
            actual = {row[0] for row in db.execute("SELECT version_num FROM alembic_version")}
            phase, phase_started = "read_products", perf_counter()
            db.execute("SELECT id FROM products LIMIT 1").fetchall()
        phase, phase_started = "compare_revision", perf_counter()
        if actual == expected:
            return True
        reason = "schema_mismatch"
    except sqlite3.Error as error:
        sqlite_code = getattr(error, "sqlite_errorcode", None)
        sqlite_name = getattr(error, "sqlite_errorname", None)
        primary_code = sqlite_code & 0xff if sqlite_code is not None else None
        reason = "lock_contention" if primary_code in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) else "sqlite_error"

    finished = perf_counter()
    logger.warning(
        "database_readiness_failed request_id=%s reason=%s phase=%s sqlite_code=%s sqlite_name=%s started_epoch=%.3f elapsed_ms=%.1f phase_elapsed_ms=%.1f",
        request_id, reason, phase, sqlite_code, sqlite_name, started_at, (finished - started) * 1000, (finished - phase_started) * 1000,
    )
    return False
