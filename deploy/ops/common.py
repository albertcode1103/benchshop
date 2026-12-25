"""Shared scheduling, archive validation and event safety primitives."""
import contextlib
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import tarfile
import time
import uuid

STAMP = re.compile(r"^\d{8}T\d{12}Z$")
UTC = dt.timezone.utc
CST = dt.timezone(dt.timedelta(hours=8))


def utcnow():
    return dt.datetime.now(UTC)


def iso(value=None):
    return (value or utcnow()).isoformat().replace("+00:00", "Z")


def parse_time(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def snapshot_time(record):
    if record.get("snapshot_at"):
        return parse_time(record["snapshot_at"])
    return dt.datetime.strptime(record["time"], "%Y%m%dT%H%M%S%fZ").replace(tzinfo=UTC)


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {} if default is None else default


def atomic_json(path, value):
    path = Path(path)
    payload = json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with temp.open("xb") as f:
            os.chmod(temp, 0o600)
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def backup_due(last, attempt, now, initial_at=None):
    if attempt.get("last_attempt") and now.timestamp() - attempt["last_attempt"] < 1800:
        return False
    if initial_at:
        return now >= parse_time(initial_at)
    return not last or (now - snapshot_time(last)).total_seconds() >= 48 * 3600


def space_ok(free, archive_bytes, expanded_bytes):
    return free >= max(5 * 1024**3, 2 * (archive_bytes + expanded_bytes))


def stream_delay(byte_count, elapsed, rate):
    return max(0, byte_count / rate - elapsed)


def transfer_expired(now, start, progress, idle=300, total=21600):
    if now - start > total:
        return "total_timeout"
    if now - progress > idle:
        return "no_progress"
    return None


@contextlib.contextmanager
def lock_file(path, blocking=False):
    import fcntl
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with path.open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        yield


def append_log(root, category, record):
    guard_directories(root, ("logs",))
    directory = Path(root) / "logs"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    date = utcnow().astimezone(CST).strftime("%Y-%m-%d")
    path = directory / (date + "-" + category + ".jsonl")
    if path.is_symlink():
        raise ValueError("Symlink log file")
    line = json.dumps({"at": iso(), **record}, ensure_ascii=False) + "\n"
    with path.open("a", encoding="utf-8") as f:
        os.chmod(path, 0o600)
        f.write(line)


def guard_directories(root, names):
    root = Path(root)
    if root.is_symlink():
        raise ValueError("Symlink root")
    for name in names:
        path = root
        for part in PurePosixPath(name).parts:
            path = path / part
            if path.is_symlink():
                raise ValueError("Symlink operational directory")


def extract_safe(archive, destination):
    destination = Path(destination)
    if destination.exists():
        raise ValueError("Restore destination already exists")
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        names = set()
        for member in members:
            path = PurePosixPath(member.name)
            if (not path.parts or path.is_absolute() or ".." in path.parts
                    or "\\" in member.name or member.name in names
                    or not (member.isfile() or member.isdir())
                    or path.parts[0] not in ("boten.db", "uploads", "manifest.json", "recovery.json")):
                raise ValueError("Unsafe archive member")
            if path.parts[0] != "uploads" and (len(path.parts) != 1 or not member.isfile()):
                raise ValueError("Invalid archive layout")
            names.add(member.name)
        destination.mkdir(parents=True, mode=0o700)
        # Debian NAS Python 3.11.2 has no tar extraction filter. We validate all
        # members first, then write regular files ourselves into a fresh tree.
        import shutil
        for member in members:
            target = destination / member.name
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True, mode=0o700)
            else:
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                with tar.extractfile(member) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output)
    for path in destination.rglob("*"):
        os.chmod(path, 0o700 if path.is_dir() else 0o600)


def verify_restore(destination, allowed_sources=("ECS-formal",)):
    root = Path(destination)
    manifest = read_json(root / "manifest.json")
    if manifest.get("source") not in allowed_sources:
        raise ValueError("Not a formal-source snapshot")
    actual = {str(p.relative_to(root)).replace("\\", "/") for p in root.rglob("*") if p.is_file()}
    if actual != set(manifest["files"]) | {"manifest.json"}:
        raise ValueError("Manifest file set mismatch")
    for name, expected in manifest["files"].items():
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or "\\" in name:
            raise ValueError("Unsafe manifest path")
        if sha256(root / name) != expected:
            raise ValueError("File hash mismatch")
    with contextlib.closing(sqlite3.connect((root / "boten.db").as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("pragma quick_check").fetchone()[0] != "ok":
            raise ValueError("Database integrity")
        if db.execute("pragma foreign_key_check").fetchall():
            raise ValueError("Database foreign keys")
        if db.execute("select version_num from alembic_version").fetchone()[0] != manifest["revision"]:
            raise ValueError("Database revision")
        for table, count in manifest["counts"].items():
            if db.execute('select count(*) from "' + table.replace('"', '""') + '"').fetchone()[0] != count:
                raise ValueError("Database counts")
        refs = set()
        def strings(value):
            if isinstance(value, str):
                yield value
                if value[:1] in "[{":
                    try:
                        yield from strings(json.loads(value))
                    except ValueError:
                        pass
            elif isinstance(value, list):
                for item in value:
                    yield from strings(item)
            elif isinstance(value, dict):
                for item in value.values():
                    yield from strings(item)
        for table in manifest["counts"]:
            quoted = '"' + table.replace('"', '""') + '"'
            for col in db.execute("pragma table_info(" + quoted + ")").fetchall():
                if col[2].upper() not in ("TEXT", "VARCHAR"):
                    continue
                for row in db.execute('select "' + col[1].replace('"', '""') + '" from ' + quoted):
                    for value in strings(row[0]):
                        clean = value.lstrip("/")
                        if clean.startswith("api/v1/media/"):
                            clean = "uploads/catalog/" + clean[len("api/v1/media/"):]
                        if not clean.startswith("uploads/"):
                            continue
                        if ".." in PurePosixPath(clean).parts or not (root / clean).is_file():
                            raise ValueError("Missing/unsafe media reference")
                        refs.add(clean)
        if len(refs) != manifest["referenced_uploads"]:
            raise ValueError("Media reference count")
    return manifest


def retention_preview(root, last, now):
    root = Path(root)
    if root.is_symlink() or any((root / d).is_symlink() for d in ("archives", "restore-drills")):
        raise ValueError("Symlink backup root")
    actions = {"delete": [], "unknown": []}
    for archive in sorted((root / "archives").glob("*.tar.gz")):
        stamp = archive.name[:-7]
        restore = root / "restore-drills" / stamp
        proof = archive.with_name(stamp + ".verified.json")
        if (not STAMP.fullmatch(stamp) or archive.is_symlink() or restore.is_symlink()
                or proof.is_symlink() or not proof.is_file()):
            actions["unknown"].append(archive.name)
            continue
        record = read_json(proof)
        if not record.get("verified") or record.get("sha256") != sha256(archive):
            actions["unknown"].append(archive.name)
            continue
        if stamp == last.get("time") or (now - snapshot_time(record)).total_seconds() <= 30 * 86400:
            continue
        if restore.exists() and any(p.is_symlink() for p in restore.rglob("*")):
            actions["unknown"].append(stamp)
            continue
        actions["delete"].append({"id": stamp, "archive": str(archive), "restore": str(restore), "proof": str(proof)})
    return actions


def event_update(state, key, severity, now):
    previous = state.get(key, {"severity": "ok", "successes": 0})
    old = previous["severity"]
    if severity == "ok":
        if old == "ok":
            return None
        previous["successes"] = previous.get("successes", 0) + 1
        state[key] = previous
        if previous["successes"] < 2:
            return None
        transition = "recovered"
    else:
        previous["successes"] = 0
        state[key] = previous
        if old == severity:
            return None
        if old == "critical" and severity == "warning":
            return None
        transition = "opened" if old == "ok" else "escalated"
    event = {"id": uuid.uuid4().hex, "key": key, "severity": severity,
             "transition": transition, "at": iso(dt.datetime.fromtimestamp(now, UTC))}
    state[key] = {"severity": severity, "successes": 0, "event_id": event["id"], "since": event["at"]}
    return event


def sustained(state, key, bad, now, seconds, max_gap=120):
    previous = state.get(key)
    if not bad:
        state.pop(key, None)
        return False
    if previous is None or now - previous["last"] > max_gap:
        previous = {"start": now}
    previous["last"] = now
    state[key] = previous
    return now - previous["start"] >= seconds


def image_config_id(archive, source_id):
    """Anchor a Docker 29 OCI index ID to Docker 28's config-content ID."""
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", source_id):
        raise ValueError("Invalid source image digest")
    with tarfile.open(archive, "r:gz") as tar:
        def read(name):
            try:
                member = tar.getmember(name)
            except KeyError as error:
                raise ValueError("Missing image identity blob") from error
            if not member.isfile() or member.size > 1024**2:
                raise ValueError("Invalid image identity blob")
            return tar.extractfile(member).read()
        manifests = json.loads(read("manifest.json"))
        if len(manifests) != 1:
            raise ValueError("Expected one exported API image")
        config = read(manifests[0]["Config"])
        config_id = "sha256:" + hashlib.sha256(config).hexdigest()
        if source_id == config_id:
            return config_id
        def linked(digest, depth=0):
            if depth > 8 or not re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
                raise ValueError("Invalid image descriptor")
            data = read("blobs/sha256/" + digest[7:])
            if "sha256:" + hashlib.sha256(data).hexdigest() != digest:
                raise ValueError("Image descriptor hash mismatch")
            node = json.loads(data)
            if node.get("config", {}).get("digest") == config_id:
                return True
            return any(linked(child["digest"], depth + 1) for child in node.get("manifests", []))
        if not linked(source_id):
            raise ValueError("Source image/config identity mismatch")
        return config_id
