"""Offline 0040 recovery adapters. No default host, credentials or production command."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import uuid

REV = "20261122_0040"


def sync_tree(root):
    if os.name != "posix":
        return
    for p in [*reversed(sorted(root.rglob("*"))), root, root.parent]:
        fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def media_count(conn, root):
    refs = set()
    def visit(value):
        if isinstance(value, str):
            if value.startswith(("[", "{")):
                try:
                    visit(json.loads(value))
                except json.JSONDecodeError:
                    pass
            path = value.lstrip("/")
            if path.startswith("api/v1/media/"):
                path = "uploads/catalog/" + path[len("api/v1/media/"):]
            if path.startswith("uploads/"):
                target = root / path
                require(".." not in target.parts and target.resolve() == target and target.is_file(),
                        "missing or redirected media")
                refs.add(path)
        elif isinstance(value, (dict, list)):
            for item in value.values() if isinstance(value, dict) else value:
                visit(item)
    for (table,) in conn.execute("select name from sqlite_master where type='table'"):
        name = '"' + table.replace('"','""') + '"'
        for row in conn.execute("select * from " + name):
            for item in row:
                visit(item)
    return len(refs)


def read_db(root):
    db = root / "boten.db"
    require(db.is_file() and not db.is_symlink(), "missing database")
    for suffix in ("-wal", "-journal"):
        sidecar = root / ("boten.db" + suffix)
        require(not sidecar.is_symlink() and (not sidecar.exists() or not sidecar.stat().st_size),
                "database not checkpointed")
    # A root-owned read must not create a WAL or SHM in the application volume.
    return sqlite3.connect(db.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)


def check_db(root):
    conn = read_db(root)
    try:
        require(conn.execute("pragma integrity_check").fetchall() == [("ok",)], "integrity")
        require(not conn.execute("pragma foreign_key_check").fetchall(), "foreign keys")
        require(conn.execute("select version_num from alembic_version").fetchall() == [(REV,)], "revision")
        return media_count(conn, root)
    finally:
        conn.close()


def inventory(root):
    require(root.is_dir() and not root.is_symlink(), "invalid data path")
    result = {}
    for p in sorted(root.rglob("*")):
        require(not p.is_symlink() and not p.is_mount(), "unexpected link or mount")
        if p.is_dir():
            continue
        require(p.is_file() and p.stat().st_nlink == 1, "special or linked file")
        if p.parent == root and p.name == "boten.db-shm":
            continue
        if p.parent == root and p.name in ("boten.db-wal", "boten.db-journal"):
            require(not p.stat().st_size, "database not checkpointed")
            continue
        with p.open("rb") as f:
            result[p.relative_to(root).as_posix()] = [p.stat().st_size, hashlib.file_digest(f, "sha256").hexdigest()]
    return result


def fingerprint(root):
    return hashlib.sha256(json.dumps(inventory(root), sort_keys=True).encode()).hexdigest()


def portable(root):
    """Compare two SQLite backups independently of page headers or packaging."""
    h = hashlib.sha256()
    def add(parts):
        for v in parts:
            tag = type(v).__name__.encode()
            if isinstance(v, float):
                v = v.hex()
            value = v if isinstance(v, bytes) else str(v).encode()
            h.update(tag + b":" + len(value).to_bytes(8, "big") + value)
        h.update(b"\0")
    conn = read_db(root)
    try:
        for pragma in ("user_version", "application_id", "encoding"):
            add(conn.execute("pragma " + pragma).fetchone())
        for entry in conn.execute("select type,name,tbl_name,sql from sqlite_master order by type,name"):
            add(entry)
            if entry[0] != "table":
                continue
            table = '"' + entry[1].replace('"', '""') + '"'
            without = "WITHOUT ROWID" in (entry[3] or "").upper()
            query = ("select * from " + table if without else
                     "select _rowid_,* from " + table + " order by _rowid_")
            for row in conn.execute(query):
                add(row)
    finally:
        conn.close()
    uploads = {k:v for k,v in inventory(root).items() if k.startswith("uploads/")}
    add([json.dumps(uploads, sort_keys=True, separators=(",", ":"))])
    return h.hexdigest()


def write_once(path, row):
    """Publish only a complete, fsynced record. Never replace a prior decision."""
    data = json.dumps(row, sort_keys=True, separators=(",", ":")).encode()
    require(not path.is_symlink() and path.resolve() == path, "unsafe receipt path")
    if path.exists():
        require(path.is_file() and path.read_bytes() == data, "receipt conflict")
        return
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.link(tmp, path)
    finally:
        os.unlink(tmp)
    if os.name == "posix":
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


class Recovery:
    """Run only inside an externally locked window with a dedicated snapshot directory."""
    def __init__(self, data, vault, plan, drain_and_stop, stopped, acknowledge):
        self.data, self.vault = Path(data), Path(vault)
        for path in (self.data, self.vault):
            require(path.is_absolute() and path.resolve() == path and path.is_dir(), "unsafe directory")
        require(not self.data.is_relative_to(self.vault) and not self.vault.is_relative_to(self.data),
                "overlapping directories")
        self.plan, self.stop, self.stopped, self.ack = plan, drain_and_stop, stopped, acknowledge
        self.protected = self.boundary = None

    def pause(self, auth):
        require(auth.get("post_open_authorized") is True and auth.get("authorized_by"), "authorization")
        require(self.stop() is True and self.stopped() is True, "writers not drained")
        self.boundary = fingerprint(self.data)
        return dict(writers_paused=True, requests_drained=True)

    def snapshot(self):
        require(self.stopped() is True, "writer running")
        check_db(self.data)
        before = fingerprint(self.data)
        now = datetime.now(timezone.utc)
        stamp = now.strftime("%Y%m%dT%H%M%S%fZ")
        target = self.vault / stamp
        target.mkdir(mode=0o700)
        copy = target / "data"
        shutil.copytree(self.data, copy, symlinks=True, ignore=lambda p, names:
                        {"boten.db-wal", "boten.db-shm", "boten.db-journal"} if Path(p) == self.data else set())
        referenced = check_db(copy)
        require(self.stopped() is True and before == fingerprint(copy) == fingerprint(self.data),
                "snapshot drift")
        files = inventory(copy)
        receipt = dict(id=stamp, plan_id=self.plan, snapshot_at=now.isoformat(), revision=REV,
                       sha256=before, bytes=sum(x[0] for x in files.values()), files_verified=len(files),
                       referenced_uploads=referenced, content_sha256=portable(copy),
                       quick_check="ok", foreign_key_errors=0, verified=True)
        sync_tree(copy)
        return self.finish(receipt)

    def finish(self, request):
        receipt = dict(request)
        stamp = receipt["id"]
        require(len(stamp) == 22 and datetime.strptime(stamp, "%Y%m%dT%H%M%S%fZ")
                and receipt["plan_id"] == self.plan and receipt["revision"] == REV, "snapshot identity")
        target = self.vault / stamp
        copy = target / "data"
        before = receipt["sha256"]
        require(copy.resolve() == copy and self.stopped() and before == fingerprint(self.data)
                and fingerprint(copy) == before, "pending snapshot drift")
        require(check_db(copy) == receipt["referenced_uploads"] and portable(copy) == receipt["content_sha256"],
                "pending snapshot content")
        require(self.ack(copy, dict(receipt)) == before, "independent acknowledgement missing")
        require(fingerprint(copy) == before == fingerprint(self.data) and self.stopped(), "ack drift")
        receipt["acknowledged"] = True
        write_once(target / "receipt.json", receipt)
        return receipt

    def verify(self, stamp):
        require(len(stamp) == 22 and datetime.strptime(stamp, "%Y%m%dT%H%M%S%fZ"), "snapshot id")
        target = self.vault / stamp
        file = target / "receipt.json"
        require(file.resolve() == file, "redirected snapshot")
        receipt = json.loads(file.read_bytes())
        require(receipt["plan_id"] == self.plan and receipt["id"] == stamp and receipt["acknowledged"] is True,
                "wrong snapshot")
        require(check_db(target / "data") == receipt["referenced_uploads"], "reference drift")
        require(fingerprint(target / "data") == receipt["sha256"], "archive drift")
        require(portable(target / "data") == receipt["content_sha256"], "logical backup drift")
        return dict(receipt, sha256_verified=True)

    def protect(self, plan, auth):
        require(plan == self.plan and auth.get("post_open_authorized") is True and self.boundary, "no pause")
        saved = self.snapshot()
        require(saved["sha256"] == self.boundary, "writes after drain")
        self.protected = saved
        return saved

    def restore(self, final):
        require(self.protected and self.stopped() is True, "protection missing")
        saved = self.verify(self.protected["id"])
        source = self.verify(final["id"])
        require(saved["sha256"] == self.boundary == fingerprint(self.data)
                and source["sha256"] == final["sha256"] and source["id"] < saved["id"], "unsafe restore")
        parent = self.data.parent
        retained = parent / ("retained-" + uuid.uuid4().hex)
        with tempfile.TemporaryDirectory(dir=parent) as tmp:
            staged = Path(tmp) / "staged"
            shutil.copytree(self.vault / final["id"] / "data", staged, symlinks=True)
            check_db(staged)
            require(fingerprint(staged) == final["sha256"] and self.stopped() is True
                    and fingerprint(self.data) == self.boundary, "restore drift")
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                owner = self.data.stat()
                for p in [staged, *staged.rglob("*")]:
                    os.chown(p, owner.st_uid, owner.st_gid, follow_symlinks=False)
            sync_tree(staged)
            require(self.stopped() and fingerprint(self.data) == self.boundary, "late write")
            self.data.rename(retained)
            try:
                staged.rename(self.data)
                check_db(self.data)
                require(fingerprint(self.data) == final["sha256"], "restored bytes differ")
                sync_tree(self.data)
            except Exception:
                if self.data.exists():
                    self.data.rename(parent / ("failed-" + uuid.uuid4().hex))
                retained.rename(self.data)
                raise
        self.protected = None
        return dict(source, restored=True, restore_verified=True, retained=retained.name)

