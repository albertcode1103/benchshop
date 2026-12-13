import os
import sqlite3
import subprocess
import sys
import pytest
from contextlib import closing
from pathlib import Path
from alembic.config import Config
from alembic.script import ScriptDirectory


def test_catalog_home_image_migration_round_trip(tmp_path):
    from alembic import command

    root = Path(__file__).resolve().parents[1] / "services/api"
    path = tmp_path / "catalog.db"
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "backend/migrations"))
    config.attributes["database_path"] = path
    command.upgrade(config, "20261118_0039")
    with closing(sqlite3.connect(path)) as db:
        original = db.execute("SELECT id, name, version FROM categories ORDER BY id").fetchall()
    assert original

    command.upgrade(config, "20261122_0040")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("UPDATE categories SET home_image_path = ? WHERE id = ?", ("/api/v1/media/" + "a" * 32 + ".png", original[0][0]))
    command.downgrade(config, "20261118_0039")
    with closing(sqlite3.connect(path)) as db:
        assert "home_image_path" not in {row[1] for row in db.execute("PRAGMA table_info(categories)")}
        assert db.execute("SELECT id, name, version FROM categories ORDER BY id").fetchall() == original
    command.upgrade(config, "20261122_0040")
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT COUNT(*) FROM categories WHERE home_image_path IS NOT NULL").fetchone() == (0,)
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_existing_database_is_required_and_head_is_rechecked(tmp_path):
    path = tmp_path / "startup.db"
    env = dict(os.environ, BOTEN_DATABASE_PATH=str(path), BOTEN_ENV="development")

    def upgrade(*args):
        return subprocess.run([sys.executable, "-m", "backend.database_upgrade", *args],
                              env=env, capture_output=True, text=True, timeout=120)

    refused = upgrade("--require-existing")
    assert refused.returncode and "Existing BenchShop database required" in refused.stderr
    assert not path.exists()
    initialized = upgrade("--initialize")
    assert initialized.returncode == 0, initialized.stderr
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE fk_parent (id INTEGER PRIMARY KEY)")
        db.execute("CREATE TABLE fk_child (parent_id INTEGER REFERENCES fk_parent(id))")
        db.execute("INSERT INTO fk_child VALUES (1)")
    for _ in range(2):
        result = upgrade("--require-existing")
        assert result.returncode and "foreign key check failed" in result.stderr


def test_restore_rejects_foreign_sqlite_before_replacing(tmp_path, monkeypatch):
    from backend import database_maintenance, database_upgrade

    target = tmp_path / "active.db"
    source = tmp_path / "foreign.db"
    monkeypatch.setattr(database_upgrade, "DATABASE_PATH", target)
    monkeypatch.setattr(database_maintenance, "DATABASE_PATH", target)
    database_upgrade.upgrade_database()
    original = target.read_bytes()
    with closing(sqlite3.connect(source)) as db, db:
        db.execute("CREATE TABLE unrelated (value TEXT)")
    with pytest.raises(RuntimeError):
        database_maintenance.restore_backup(source, "RESTORE", tmp_path / "safety")
    assert target.read_bytes() == original


def test_legacy_and_drifted_upgrade_preserves_data_and_backups(tmp_path):
    root = Path(__file__).resolve().parents[1]
    path = tmp_path / "upgrade.db"
    env = dict(os.environ, BOTEN_DATABASE_PATH=str(path))
    alembic = Config(str(root / "services/api/alembic.ini"))
    alembic.set_main_option("script_location", str(root / "services/api/backend/migrations"))
    head = ScriptDirectory.from_config(alembic).get_current_head()

    def run(*args):
        result = subprocess.run([sys.executable, *args], cwd=root, env=env,
                                capture_output=True, text=True, timeout=120)
        assert result.returncode == 0, result.stdout + result.stderr

    run("-m", "alembic", "-c", "services/api/alembic.ini", "upgrade", "20260905_0018")
    with closing(sqlite3.connect(str(path))) as db, db:
        db.execute("CREATE TABLE upgrade_sentinel (value TEXT)")
        db.execute("INSERT INTO upgrade_sentinel VALUES ('preserve me')")
    run("-m", "backend.database_upgrade")
    assert len(list((tmp_path / "migration-backups").glob("*.db"))) == 1
    # Simulate the old initializer having added fields without advancing version.
    with closing(sqlite3.connect(str(path))) as db, db:
        db.execute("UPDATE alembic_version SET version_num = '20260905_0018'")
    run("-m", "backend.database_upgrade")
    assert len(list((tmp_path / "migration-backups").glob("*.db"))) == 2
    run("-m", "backend.database_upgrade")
    assert len(list((tmp_path / "migration-backups").glob("*.db"))) == 2
    with closing(sqlite3.connect(str(path))) as db:
        assert db.execute("SELECT value FROM upgrade_sentinel").fetchall() == [('preserve me',)]
        assert db.execute("PRAGMA integrity_check").fetchone() == ('ok',)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (head,)
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert {"customer_claims", "quote_handoffs", "wechat_identities", "wechat_oauth_flows"} <= tables
        assert "auth_provider" in {row[1] for row in db.execute("PRAGMA table_info(sessions)")}
