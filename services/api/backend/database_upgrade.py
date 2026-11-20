"""Single database upgrade entry point for local and container startup."""
import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from .config import DATABASE_PATH


def upgrade_database(*, database_path=None, require_existing=None, backup_before_upgrade=True):
    path = (database_path or DATABASE_PATH).resolve()
    if require_existing is None:
        require_existing = os.getenv("BOTEN_ENV", "development").lower() == "production"
    if require_existing and not path.is_file():
        raise RuntimeError("Existing BenchShop database required")
    root = Path(__file__).resolve().parent.parent
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "backend" / "migrations"))
    config.attributes["database_path"] = path
    migrations = ScriptDirectory.from_config(config)
    expected = set(migrations.get_heads())
    known = {revision.revision for revision in migrations.walk_revisions()}
    core_tables = {"products", "options", "saved_configs", "users"}
    path.parent.mkdir(parents=True, exist_ok=True)
    actual = set()
    if path.exists():
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            if "alembic_version" in tables:
                actual = {row[0] for row in db.execute("SELECT version_num FROM alembic_version")}
            if tables or require_existing:
                if not actual or not actual <= known or not core_tables <= tables:
                    raise RuntimeError("Existing BenchShop database required: project tables or migration version invalid")
        if actual and actual != expected and backup_before_upgrade:
            from .database_maintenance import create_backup
            create_backup(path.parent / "migration-backups", keep=0, source=path)
    if actual != expected:
        command.upgrade(config, "head")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Database integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Database foreign key check failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--require-existing", dest="require_existing", action="store_true")
    mode.add_argument("--initialize", dest="require_existing", action="store_false")
    parser.set_defaults(require_existing=None)
    upgrade_database(require_existing=parser.parse_args().require_existing)
