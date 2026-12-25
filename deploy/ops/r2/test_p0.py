from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import sqlite3
import sys

import pytest
from recovery import Recovery

sys.path[:0] = ["review", "review/tests"]
import test_r2_permission_controls as controls


def load(path):
    spec = importlib.util.spec_from_file_location("gate", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_legacy():
    old = load("inputs/release_handover.same-revision.py")
    new = load("review/release_handover.py")
    manifest = json.loads(Path("inputs/handover-20261208.json").read_bytes())
    status = json.loads(Path("inputs/status.json").read_bytes())
    assert old.digest(manifest) == status["bundle_sha256"]
    verified = old.parse_verify(Path("inputs/verify.log").read_text())
    assert verified["source_evidence"] == verified["compose_match"] == "True"
    for role in ("api", "web"):
        assert verified["current_"+role+"_id"] == manifest["images"]["candidate"][role]
    assert status["plan_id"] == manifest["plan_id"] == "20261208T125335Z"
    assert status["completed"] == list(old.STAGES) and status["next"] is None
    assert not old.manifest_errors(manifest)
    assert new.manifest_errors(manifest)
    assert old.MANAGED_ROOT != new.MANAGED_ROOT
    text = Path("review/benchshop-release-r2").read_text()
    assert '/plans-r2' in text and '/lib/benchshop-r2/' in text and 'r2 review only' in text
    assert '"/usr/local/bin/benchshop-release-r2"' in Path("review/release_handover.py").read_text()


@pytest.mark.parametrize("failure", ["start", "both", "after"])
def test_first_switch(tmp_path, failure):
    env = controls.make_tls_env(tmp_path, config_state="maintenance", stages=("preflight", "maintenance", "backup"))
    def fail(name, obj):
        if failure == "both" or (failure == "start" and obj["Image"] == controls.CAND["tls"]):
            raise RuntimeError("start failed")
    env.docker.start_hook = fail
    verify = env.controller._verify_state
    def check(image, *args, **kwargs):
        if failure == "after" and image == controls.CAND["tls"]:
            raise RuntimeError("probe failed")
        return verify(image, *args, **kwargs)
    env.controller._verify_state = check
    with pytest.raises(controls.tlsctl.TlsControlError):
        env.controller.switch_candidate()
    active = [c["Image"] for c in env.docker.containers.values() if c["State"]["Running"]]
    assert controls.PREV["tls"] not in active
    assert (controls.ROLL["tls"] in active) == (failure != "both")
    if failure != "both":
        assert env.probe.public("/")["code"] == 503


def test_data(tmp_path):
    data = tmp_path / "data"
    data.mkdir()
    vault = tmp_path / "vault"
    vault.mkdir()
    with sqlite3.connect(data / "boten.db") as db:
        db.executescript("create table alembic_version(version_num); insert into alembic_version values ('20261122_0040');")
    db.close()
    auth = dict(post_open_authorized=True, authorized_by="fixture")
    r = Recovery(data, vault, "fixture", lambda: True, lambda: True, lambda p, x:x["sha256"])
    original = r.snapshot()
    with pytest.raises(ValueError, match="authorization"):
        r.pause({})
    with pytest.raises(ValueError, match="acknowledgement"):
        Recovery(data, vault, "fixture", lambda: True, lambda: True, lambda *_: None).snapshot()
    corrupt = r.snapshot()
    (vault / corrupt["id"] / "data" / "extra").write_bytes(b"changed")
    with pytest.raises(ValueError, match="archive drift"):
        r.verify(corrupt["id"])
    with pytest.raises(ValueError):
        r.restore(original)
    (data / "extra").write_bytes(b"new")
    r.pause(auth)
    protected = r.protect("fixture", auth)
    (data / "extra").write_bytes(b"late")
    with pytest.raises(ValueError):
        r.restore(original)
    (data / "extra").write_bytes(b"new")
    r.restore(original)
    assert not (data / "extra").exists()
    assert (vault / protected["id"] / "data/extra").read_bytes() == b"new"

TIME = '2026-12-08T14:00:00+00:00'
def evidence(m, stage):
    version = "previous" if h.STAGES.index(stage) < 3 else "candidate"
    image = m["images"][version]
    revision = m["previous_revision" if version == "previous" else "revision"]
    maintained = stage in ("maintenance", "backup", "stack_ready", "tls_ready")
    config = {"preflight": "tls_rollback", "maintenance": "tls_maintenance",
              "backup": "tls_maintenance", "stack_ready": "tls_maintenance",
              "tls_ready": "tls_private", "published": "tls_switch"}[stage]
    backup = {"id": "20261208T140001000000Z", "time": "20261208T140001000000Z",
              "snapshot_at": "2026-12-08T14:00:01Z", "sha256": "f" * 64, "bytes": 100,
              "referenced_uploads": 2, "files_verified": 5, "quick_check": "ok",
              "foreign_key_errors": 0, "revision": m["previous_revision"], "source": "ECS-formal",
              "api_image": m["images"]["previous"]["api"], "verified": True, "acknowledged": True}
    return {"plan_id": m["plan_id"], "bundle_sha256": h.digest(m), "observed_at": h.now(),
            "verify_output": f"source_evidence=True\ncompose_match=True\ncurrent_api_id={image['api']} previous_match=True candidate_match=False\ncurrent_web_id={image['web']} previous_match=True candidate_match=False\n",
            "db_output": f"integrity: ok\nalembic_revision: {revision}\nforeign_key_violations: 0\n",
            "artifacts": deepcopy(m["artifacts"]),
            "tls": {"host_sha256": m["artifacts"][config]["sha256"],
                    "container_sha256": m["artifacts"][config]["sha256"], "loaded_current": True,
                    "routes": {"/": "http://web:8080", "/api/": "http://api:8001"}},
            "public": {route: {"code": 503 if maintained else 200, "marker": m["maintenance_marker"] if maintained else ""}
                       for route in ("/", "/admin/", "/api/v1/ready")},
            "stopped_stack": {'api': ['a' * 64, '2026-12-08T13:55:00Z', '2026-12-08T14:00:02Z', 'false'],
                              'web': ['b' * 64, '2026-12-08T13:55:00Z', '2026-12-08T14:00:00Z', 'false']},
            "api_running": stage not in ("maintenance", "backup"),
            "web_running": stage not in ("maintenance", "backup"),
            "writers_paused": True, "requests_drained": True, "stopped_at": TIME,
            "nas_backup": backup, "ecs_backup": {**backup, "sha256_verified": True},
            "wechat_enabled": False, "application_ready": True, "public_ready": True,
            "private_https": {"plan_id": m["plan_id"], "bundle_sha256": h.digest(m), "observed_at": h.now(), "location": "tls-container-loopback", "verified_certificate": True,
                              "homepage": 200, "api_ready": 200}}



def test_six_stage_replay(tmp_path, monkeypatch):
    global h
    h = load("inputs/release_handover.same-revision.py")
    m = json.loads(Path("inputs/handover-20261208.json").read_bytes())
    directory = tmp_path / m["plan_id"]
    h.pack(m, directory)
    monkeypatch.setattr(h, "actor", lambda: m["executors"]["application"][0])
    for i, stage in enumerate(h.STAGES):
        monkeypatch.setattr(h, "now", lambda: TIME if i < 2 else TIME.replace("00+00", "02+00"))
        h.record(directory, h.digest(m), stage, evidence(m, stage))
    ledger = h.read(directory / "ledger.json")
    assert len(h.validate_ledger(m, ledger)) == 6
    monkeypatch.setattr(h, "MANAGED_ROOT", tmp_path)
    monkeypatch.setattr(h, "protected", lambda path: path)
    (directory / "anchor.json").write_text(json.dumps(dict(bundle_sha256=h.digest(m))))
    before = (directory / "ledger.json").read_bytes()
    assert h.managed(m["plan_id"], "status") == json.loads(Path("inputs/status.json").read_bytes())
    assert before == (directory / "ledger.json").read_bytes()
    ledger["receipts"][2]["actor"] = "unknown"
    with pytest.raises(ValueError):
        h.validate_ledger(m, ledger)
