import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest

from backend import readiness


@pytest.fixture(autouse=True)
def enable_readiness_logger(monkeypatch):
    # Other tests invoke Alembic, which disables previously registered loggers.
    monkeypatch.setattr(readiness.logger, "disabled", False)


def assert_diagnostic(caplog, *, reason, phase, code, name):
    records = [record for record in caplog.records if record.name == "backend.readiness"]
    record, = records
    message = record.getMessage()
    assert "database_readiness_failed " in message
    assert f"reason={reason} " in message
    assert f"phase={phase} " in message
    assert f"sqlite_code={code} " in message
    assert f"sqlite_name={name} " in message
    durations = re.search(r"elapsed_ms=([0-9.]+) phase_elapsed_ms=([0-9.]+)", message)
    assert durations is not None
    elapsed_ms, phase_elapsed_ms = map(float, durations.groups())
    assert elapsed_ms >= phase_elapsed_ms >= 0
    caplog.clear()
    return message, phase_elapsed_ms


def test_readiness_requires_current_schema_without_creating_database(caplog):
    config = Config()
    config.set_main_option("script_location", str(Path(readiness.__file__).parent / "migrations"))
    heads = ScriptDirectory.from_config(config).get_heads()
    with TemporaryDirectory() as directory:
        path = Path(directory) / "test.db"
        with patch.object(readiness, "DATABASE_PATH", path):
            assert readiness.database_ready() is False
            assert not path.exists()
            message, _ = assert_diagnostic(caplog, reason="sqlite_error", phase="open_database",
                                           code=sqlite3.SQLITE_CANTOPEN, name="SQLITE_CANTOPEN")
            assert path.name not in message and str(path.parent) not in message
            with closing(sqlite3.connect(str(path))) as db, db:
                db.execute("CREATE TABLE alembic_version (version_num TEXT)")
                db.execute("INSERT INTO alembic_version VALUES ('outdated')")
                db.execute("CREATE TABLE products (id INTEGER)")
            assert readiness.database_ready() is False
            assert_diagnostic(caplog, reason="schema_mismatch", phase="compare_revision", code=None, name=None)
            with closing(sqlite3.connect(str(path))) as db, db:
                db.execute("DELETE FROM alembic_version")
                db.executemany("INSERT INTO alembic_version VALUES (?)", [(head,) for head in heads])
            assert readiness.database_ready() is True
            assert not caplog.records
            with closing(sqlite3.connect(str(path))) as db, db:
                db.execute("DROP TABLE products")
            assert readiness.database_ready() is False
            message, _ = assert_diagnostic(caplog, reason="sqlite_error", phase="read_products",
                                           code=sqlite3.SQLITE_ERROR, name="SQLITE_ERROR")
            assert "no such table" not in message


def test_readiness_endpoint_reports_lock_then_recovers(tmp_path, monkeypatch, caplog):
    from backend.main import ready

    config = Config()
    config.set_main_option("script_location", str(Path(readiness.__file__).parent / "migrations"))
    path = tmp_path / "ready.db"
    monkeypatch.setattr(readiness, "DATABASE_PATH", path)
    with closing(sqlite3.connect(path)) as writer:
        writer.execute("CREATE TABLE alembic_version (version_num TEXT)")
        writer.executemany("INSERT INTO alembic_version VALUES (?)", [
            (head,) for head in ScriptDirectory.from_config(config).get_heads()
        ])
        writer.execute("CREATE TABLE products (id INTEGER)")
        writer.commit()
        writer.execute("BEGIN EXCLUSIVE")
        blocked = ready()
        assert blocked.status_code == 503 and json.loads(blocked.body) == {"status": "unavailable"}
        assert blocked.headers["Cache-Control"] == "no-store"
        _, wait_ms = assert_diagnostic(caplog, reason="lock_contention", phase="read_revision",
                                       code=sqlite3.SQLITE_BUSY, name="SQLITE_BUSY")
        assert wait_ms >= 1900
        writer.execute("INSERT INTO products VALUES (1)")
        writer.commit()
        recovered = ready()
    assert recovered.status_code == 200 and json.loads(recovered.body) == {"status": "ready"}
    assert recovered.headers["Cache-Control"] == "no-store"
    assert not caplog.records


def test_readiness_logs_corrupt_database_separately(tmp_path, monkeypatch, caplog):
    path = tmp_path / "damaged.db"
    original = b"not an SQLite database"
    path.write_bytes(original)
    monkeypatch.setattr(readiness, "DATABASE_PATH", path)
    assert readiness.database_ready() is False
    message, _ = assert_diagnostic(caplog, reason="sqlite_error", phase="read_revision",
                                   code=sqlite3.SQLITE_NOTADB, name="SQLITE_NOTADB")
    assert original.decode() not in message
    assert path.read_bytes() == original


def test_readiness_caches_only_the_expected_revision(tmp_path, monkeypatch):
    path = tmp_path / "ready.db"
    monkeypatch.setattr(readiness, "DATABASE_PATH", path)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE alembic_version (version_num TEXT)")
        db.execute("INSERT INTO alembic_version VALUES ('test-head')")
        db.execute("CREATE TABLE products (id INTEGER)")
    with patch.object(readiness.ScriptDirectory, "from_config") as script:
        script.return_value.get_heads.return_value = ["test-head"]
        readiness.expected_database_heads.cache_clear()
        try:
            assert all(readiness.database_ready() for _ in range(50))
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("UPDATE alembic_version SET version_num='old-head'")
            assert not readiness.database_ready()
            assert script.call_count == 1
        finally:
            readiness.expected_database_heads.cache_clear()
