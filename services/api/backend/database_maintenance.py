"""Safe backup, verification and restore commands for the BOTEN SQLite database."""

import argparse
import os
import sqlite3
import stat
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Optional

from .config import DATABASE_PATH, PROJECT_DIR
from .database_upgrade import upgrade_database


DEFAULT_BACKUP_DIR = PROJECT_DIR / "backups"


def replace_verified_database(temporary: Path, target: Path, attempts: int = 5) -> None:
    """Atomically replace a verified SQLite file, tolerating short Windows locks."""
    for attempt in range(attempts):
        try:
            temporary.replace(target)
            return
        except PermissionError:
            if attempt + 1 == attempts:
                raise
            time.sleep(0.1 * (attempt + 1))


def verify_database(path: Path) -> None:
    if not path.is_file():
        raise FileNotFoundError("Database file not found: {}".format(path))
    connection = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        result = connection.execute("PRAGMA quick_check").fetchone()
    finally:
        connection.close()
    if not result or result[0] != "ok":
        raise RuntimeError("SQLite integrity check failed: {}".format(result[0] if result else "unknown"))


def create_backup(output_dir: Path = DEFAULT_BACKUP_DIR, keep: int = 30, *, source: Optional[Path] = None) -> Path:
    source = (source or DATABASE_PATH).resolve()
    verify_database(source)
    output_dir = output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    destination = output_dir / "boten-{}.db".format(stamp)
    os.close(os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    try:
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as source_connection, closing(
            sqlite3.connect(str(destination))
        ) as destination_connection:
            source_connection.backup(destination_connection)
        verify_database(destination)
    except Exception:
        destination.unlink(missing_ok=True)
        raise

    if keep > 0:
        backups = sorted(output_dir.glob("boten-*.db"), key=lambda path: path.stat().st_mtime, reverse=True)
        for expired in backups[keep:]:
            if expired.resolve().parent != output_dir:
                raise RuntimeError("Refusing to remove a backup outside {}".format(output_dir))
            expired.unlink()
    return destination


def restore_backup(source: Path, confirmation: str, safety_dir: Optional[Path] = None) -> Path:
    if confirmation != "RESTORE":
        raise ValueError("Restore requires --confirm RESTORE")
    source = source.resolve()
    target = DATABASE_PATH.resolve()
    if source == target:
        raise ValueError("Backup source and active database cannot be the same file")
    if os.getenv("BOTEN_ENV", "development").lower() == "production":
        if safety_dir is None or not safety_dir.resolve().is_relative_to(target.parent):
            raise ValueError("Production restore requires --safety-dir within the mounted data directory")
    safety_dir = safety_dir or DEFAULT_BACKUP_DIR
    verify_database(source)

    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".restore-", dir=target.parent) as stage:
        temporary = Path(stage) / target.name
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as source_connection, closing(
            sqlite3.connect(str(temporary))
        ) as target_connection:
            source_connection.backup(target_connection)
        upgrade_database(database_path=temporary, require_existing=True, backup_before_upgrade=False)
        if any(target.with_name(target.name + suffix).exists() for suffix in ("-wal", "-shm", "-journal")):
            raise RuntimeError("Stop database users and resolve SQLite sidecar files before restoring")
        safety_backup = create_backup(safety_dir, keep=0, source=target) if target.exists() else None
        temporary.chmod(stat.S_IMODE(target.stat().st_mode) if safety_backup else 0o600)
        replace_verified_database(temporary, target)
    return safety_backup or target


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Maintain the BOTEN SQLite database")
    commands = parser.add_subparsers(dest="command", required=True)

    backup = commands.add_parser("backup", help="Create and verify an online SQLite backup")
    backup.add_argument("--output-dir", type=Path, default=DEFAULT_BACKUP_DIR)
    backup.add_argument("--keep", type=int, default=30, help="Number of newest backups to keep; 0 keeps all")

    check = commands.add_parser("check", help="Run SQLite quick_check")
    check.add_argument("path", nargs="?", type=Path, default=DATABASE_PATH)

    restore = commands.add_parser("restore", help="Restore a verified backup")
    restore.add_argument("source", type=Path)
    restore.add_argument("--confirm", required=True, help="Must be exactly RESTORE")
    restore.add_argument("--safety-dir", type=Path)
    return parser


def main() -> None:
    arguments = build_parser().parse_args()
    if arguments.command == "backup":
        result = create_backup(arguments.output_dir, max(0, arguments.keep))
        print("Backup created: {}".format(result))
    elif arguments.command == "check":
        verify_database(arguments.path.resolve())
        print("Database check passed: {}".format(arguments.path.resolve()))
    else:
        safety = restore_backup(arguments.source, arguments.confirm, arguments.safety_dir)
        print("Restore completed. Pre-restore safety backup: {}".format(safety))


if __name__ == "__main__":
    main()
