"""Synthetic history preservation across the actual 0032 -> 0033 -> 0034 chain."""
from pathlib import Path
import sqlite3

from alembic import command
from alembic.config import Config
import pytest

from backend import config, database


@pytest.fixture
def migration(tmp_path, monkeypatch):
    path = tmp_path / "migration.db"
    monkeypatch.setattr(config, "DATABASE_PATH", path)
    monkeypatch.setattr(database, "DATABASE_PATH", path)
    api = Path(__file__).resolve().parents[1] / "services/api"
    cfg = Config(str(api / "alembic.ini"))
    cfg.set_main_option("script_location", str(api / "backend/migrations"))
    return cfg


def test_private_migration_preserves_ids_revisions_quotes_and_orphan_owners(migration):
    command.upgrade(migration, "20260921_0032")
    with database.get_connection() as db:
        for identity, role, deleted in [("a", "sales", None), ("b", "sales", None),
                                        ("gone", "sales", "2026-10-01"), ("customer", "customer", None)]:
            db.execute("INSERT INTO users(id,role,deleted_at,email) VALUES (?,?,?,?)", (identity, role, deleted, identity + "@example.invalid"))
        for owner in ("a", "gone", "customer"):
            db.execute("INSERT INTO customer_profiles(id,display_name,created_by,updated_by,linked_user_id,version) VALUES (?,?,?,?,?,7)",
                       (owner, "Preserved contact", owner, owner, "customer" if owner == "a" else None))
            db.execute("INSERT INTO customer_profile_revisions(id,profile_id,revision_number,snapshot_json,changed_by,event) VALUES (?,?,1,?,?,'created')",
                       ("revision-" + owner, owner, '{"original":true}', owner))
        db.execute("INSERT INTO commerce_quotes(id,user_id,items_json,customer_profile_id,recipient_user_id) VALUES ('quote','a','[]','a','customer')")
        revisions = [tuple(row) for row in db.execute("SELECT * FROM customer_profile_revisions ORDER BY id")]
    command.upgrade(migration, "20261012_0033")
    with database.get_connection() as db:
        assert dict(db.execute("SELECT id,owner_id FROM customer_profiles")) == {"a": "a", "gone": None, "customer": None}
        assert [tuple(row) for row in db.execute("SELECT * FROM customer_profile_revisions ORDER BY id")] == revisions
        assert tuple(db.execute("SELECT customer_profile_id,recipient_user_id FROM commerce_quotes").fetchone()) == ("a", "customer")
        assert {row[0] for row in db.execute("SELECT version FROM customer_profiles")} == {7}
        # One account can be linked once per owner, without losing old profile IDs.
        db.execute("INSERT INTO customer_profiles(id,created_by,updated_by,owner_id,linked_user_id) VALUES ('b','b','b','b','customer')")
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("INSERT INTO customer_profiles(id,created_by,updated_by,owner_id,linked_user_id) VALUES ('duplicate','a','a','a','customer')")
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        db.execute("UPDATE customer_profiles SET owner_id='b',linked_user_id=NULL WHERE id='a'")
        db.execute("UPDATE alembic_version SET version_num='20260921_0032'")
    # A drifted version row must not reassign owners already changed after migration.
    command.upgrade(migration, "20261012_0033")
    with database.get_connection() as db:
        assert db.execute("SELECT owner_id FROM customer_profiles WHERE id='a'").fetchone()[0] == "b"


def test_audit_migration_preserves_business_rows_and_enforces_receipt_constraints(migration):
    command.upgrade(migration, "20261012_0033")
    with database.get_connection() as db:
        db.execute("INSERT INTO users(id,role,email) VALUES ('a','sales','a@example.invalid')")
        db.execute("INSERT INTO commerce_quotes(id,user_id,items_json,title) VALUES ('quote','a','[]','Keep me')")
        before = tuple(db.execute("SELECT * FROM commerce_quotes").fetchone())
    command.upgrade(migration, "20261018_0034")
    with database.get_connection() as db:
        assert tuple(db.execute("SELECT * FROM commerce_quotes").fetchone()) == before
        db.execute("INSERT INTO quote_save_requests VALUES ('a','key','hash','quote','{}',CURRENT_TIMESTAMP)")
        db.execute("INSERT INTO sensitive_reauth(user_id,failures) VALUES ('a',4)")
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("INSERT INTO quote_save_requests VALUES ('a','key','hash','quote','{}',CURRENT_TIMESTAMP)")
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("UPDATE sensitive_reauth SET failures=-1")
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
    command.downgrade(migration, "20261012_0033")
    with database.get_connection() as db:
        assert tuple(db.execute("SELECT * FROM commerce_quotes").fetchone()) == before
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert not {"quote_save_requests", "sensitive_reauth"} & tables
    command.upgrade(migration, "20261018_0034")
    with database.get_connection() as db:
        assert tuple(db.execute("SELECT * FROM commerce_quotes").fetchone()) == before
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_unknown_private_index_is_rejected_instead_of_reassigning_data(migration):
    command.upgrade(migration, "20261012_0033")
    with database.get_connection() as db:
        db.execute("DROP INDEX idx_customer_profiles_owner_account")
        db.execute("CREATE INDEX idx_customer_profiles_owner_account ON customer_profiles(owner_id,linked_user_id)")
        db.execute("UPDATE alembic_version SET version_num='20260921_0032'")
    with pytest.raises(RuntimeError, match="Unrecognized private customer profile schema"):
        command.upgrade(migration, "20261012_0033")
