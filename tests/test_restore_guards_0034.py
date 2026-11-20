"""Pure local restore validation; never runs Docker or touches actual backups."""
from io import BytesIO
import json
import sqlite3
import tarfile

import pytest

from deploy.ops import common, full_restore


@pytest.mark.parametrize("name,kind", [("../escape", tarfile.REGTYPE), ("/absolute", tarfile.REGTYPE),
    ("uploads\\escape", tarfile.REGTYPE), ("uploads/link", tarfile.SYMTYPE),
    ("uploads/hardlink", tarfile.LNKTYPE), ("deploy/.env", tarfile.REGTYPE), ("boten.db/child", tarfile.REGTYPE)])
def test_unsafe_archive_is_rejected_before_creating_restore_tree(tmp_path, name, kind):
    archive = tmp_path / "unsafe.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        valid = tarfile.TarInfo("boten.db")
        valid.size = 3
        tar.addfile(valid, BytesIO(b"abc"))
        invalid = tarfile.TarInfo(name)
        invalid.type = kind
        invalid.linkname = "../../escape" if kind != tarfile.REGTYPE else ""
        tar.addfile(invalid, BytesIO())
    target = tmp_path / "restore"
    with pytest.raises(ValueError, match="Unsafe archive member|Invalid archive layout"):
        common.extract_safe(archive, target)
    assert not target.exists()


@pytest.fixture
def snapshot(tmp_path):
    root = tmp_path / "snapshot"
    root.mkdir()
    db = sqlite3.connect(root / "boten.db")
    try:
        db.executescript("CREATE TABLE alembic_version(version_num TEXT); INSERT INTO alembic_version VALUES ('20261012_0033'); CREATE TABLE sentinel(value TEXT); INSERT INTO sentinel VALUES ('preserve');")
        db.commit()
    finally:
        db.close()
    manifest = {"source": "ECS-formal", "revision": "20261012_0033", "counts": {"sentinel": 1},
                "referenced_uploads": 0, "files": {"boten.db": common.sha256(root / "boten.db")}}
    (root / "manifest.json").write_text(json.dumps(manifest))
    return root, manifest


def test_verified_snapshot_is_read_only_and_rejects_changed_database(snapshot):
    root, manifest = snapshot
    before = (root / "boten.db").read_bytes()
    assert common.verify_restore(root) == manifest
    assert (root / "boten.db").read_bytes() == before
    with (root / "boten.db").open("ab") as stream:
        stream.write(b"tampered")
    with pytest.raises(ValueError, match="File hash mismatch"):
        common.verify_restore(root)


@pytest.mark.parametrize("field,value,message", [("source", "NAS-debug", "Not a formal-source"),
    ("revision", "20261018_0034", "Database revision"), ("counts", {"sentinel": 2}, "Database counts"),
    ("referenced_uploads", 1, "Media reference count")])
def test_snapshot_manifest_claims_are_checked_against_contents(snapshot, field, value, message):
    root, manifest = snapshot
    (root / "manifest.json").write_text(json.dumps({**manifest, field: value}))
    with pytest.raises(ValueError, match=message):
        common.verify_restore(root)


def test_cleanup_refuses_non_disposable_target(tmp_path):
    target = tmp_path / "production"
    target.mkdir()
    sentinel = target / "keep.txt"
    sentinel.write_text("keep")
    with pytest.raises(ValueError, match="Refusing cleanup"):
        full_restore.remove_disposable(tmp_path, target, "full-site-" + "a" * 32)
    assert sentinel.read_text() == "keep"


def test_preflight_rejects_unverified_archive_before_any_docker_command(tmp_path, monkeypatch):
    (tmp_path / "archives").mkdir()
    archive = tmp_path / "archives/test.tar.gz"
    archive.write_bytes(b"unverified")
    def no_command(*args, **kwargs):
        pytest.fail("Unverified backup reached a subprocess")
    monkeypatch.setattr(full_restore.subprocess, "run", no_command)
    with pytest.raises(ValueError, match="Verified archive proof mismatch"):
        full_restore.preflight(tmp_path.resolve(), "sha256:" + "a" * 64, "sha256:" + "b" * 64, archive=archive)
