from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

from backend import config, database


def test_migration_preserves_old_rows_and_guards_data(tmp_path, monkeypatch):
    path = tmp_path / 'migration.db'
    monkeypatch.setattr(config, 'DATABASE_PATH', path)
    monkeypatch.setattr(database, 'DATABASE_PATH', path)
    api = Path(__file__).resolve().parents[1] / 'services/api'
    cfg = Config(str(api / 'alembic.ini'))
    cfg.set_main_option('script_location', str(api / 'backend/migrations'))
    command.upgrade(cfg, '20261018_0034')
    with database.get_connection() as db:
        db.execute("INSERT INTO users(id,role,email) VALUES ('kit-migration-user','customer','kit-migration@example.invalid')")
        db.execute("INSERT INTO commerce_quotes(id,user_id,items_json,title) VALUES ('kit-old-quote','kit-migration-user','[]','preserve')")
        db.execute("INSERT INTO commerce_shares(id,code,created_by,expires_at) VALUES ('kit-old-share','123456','kit-migration-user','2099-01-01')")
        db.execute("INSERT INTO commerce_share_items(id,share_id,item_type,snapshot_json) VALUES ('kit-old-line','kit-old-share','tool','{}')")
    command.upgrade(cfg, '20261109_0035')
    with database.get_connection() as db:
        assert db.execute("SELECT title FROM commerce_quotes WHERE id='kit-old-quote'").fetchone()[0] == 'preserve'
        assert db.execute('PRAGMA foreign_key_list(customer_inquiry_items)').fetchone()[6] == 'CASCADE'
        assert db.execute('PRAGMA foreign_key_list(commerce_share_items)').fetchone()[6] == 'CASCADE'
        assert db.execute("SELECT item_type FROM commerce_share_items WHERE id='kit-old-line'").fetchone()[0] == 'tool'
        db.execute("INSERT INTO commerce_share_items(id,share_id,item_type,snapshot_json) VALUES ('kit-new-line','kit-old-share','standalone_kit','{}')")
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        db.execute("DELETE FROM commerce_share_items WHERE id='kit-new-line'")
    command.downgrade(cfg, '20261018_0034')
    command.upgrade(cfg, '20261109_0035')
    with database.get_connection() as db:
        db.execute("INSERT INTO commerce_share_items(id,share_id,item_type,snapshot_json) VALUES ('kit-new-again','kit-old-share','standalone_kit','{}')")
        db.execute("INSERT INTO saved_kit_items(id,user_id,quantity,snapshot_json) VALUES ('kit-row','kit-migration-user',1,'{}')")
    with pytest.raises(RuntimeError, match='Standalone kit data exists'):
        command.downgrade(cfg, '20261018_0034')
