"""Synthetic releases only: no network, Docker, SSH or production data."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest

from deploy.ops import release_handover as h


TIME = "2026-11-17T13:00:00+00:00"


def manifest():
    files = {key: {"path": "/opt/benchshop-production/releases/" + key,
                   "sha256": f"{index + 1:064x}", "owner": "root", "mode": "0600"}
             for index, key in enumerate(h.ARTIFACTS)}
    return {"schema": 1, "plan_id": "20261117T111539Z", "host": "benchshop.example.invalid",
            "window": {"start": "2026-11-17T12:00:00Z", "end": "2026-11-17T14:00:00Z"},
            "certificate_expires_at": "2027-01-01T00:00:00Z",
            "previous_revision": "20261109_0036", "revision": "20261115_0038",
            "wechat_enabled": False, "maintenance_marker": "ecs-0038",
            "executors": {"application": ["operator"], "tls": ["tls-owner"]},
            "images": {"previous": {"api": "sha256:" + "1" * 64, "web": "sha256:" + "2" * 64},
                       "candidate": {"api": "sha256:" + "3" * 64, "web": "sha256:" + "4" * 64}},
            "artifacts": files}


def evidence(m, stage):
    version = "previous" if h.STAGES.index(stage) < 3 else "candidate"
    image = m["images"][version]
    revision = m["previous_revision" if version == "previous" else "revision"]
    maintained = stage in ("maintenance", "backup", "stack_ready", "tls_ready")
    config = {"preflight": "tls_rollback", "maintenance": "tls_maintenance",
              "backup": "tls_maintenance", "stack_ready": "tls_maintenance",
              "tls_ready": "tls_private", "published": "tls_switch"}[stage]
    backup = {"id": "20261117T130001000000Z", "time": "20261117T130001000000Z",
              "snapshot_at": "2026-11-17T13:00:01Z", "sha256": "f" * 64, "bytes": 100,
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
            "stopped_stack": {'api': ['a' * 64, '2026-11-17T12:55:00Z', '2026-11-17T13:00:02Z', 'false'],
                              'web': ['b' * 64, '2026-11-17T12:55:00Z', '2026-11-17T13:00:00Z', 'false']},
            "api_running": stage not in ("maintenance", "backup"),
            "web_running": stage not in ("maintenance", "backup"),
            "writers_paused": True, "requests_drained": True, "stopped_at": TIME,
            "nas_backup": backup, "ecs_backup": {**backup, "sha256_verified": True},
            "wechat_enabled": False, "application_ready": True, "public_ready": True,
            "private_https": {"plan_id": m["plan_id"], "bundle_sha256": h.digest(m), "observed_at": h.now(), "location": "tls-container-loopback", "verified_certificate": True,
                              "homepage": 200, "api_ready": 200}}


@pytest.fixture
def release(tmp_path, monkeypatch):
    monkeypatch.setattr(h, "now", lambda: TIME)
    monkeypatch.setattr(h, "actor", lambda: "operator")
    m = manifest()
    root = tmp_path / "release"
    h.pack(m, root)
    return m, root, monkeypatch


def advance(release, through):
    m, root, patch = release
    receipts = []
    for stage in h.STAGES[:h.STAGES.index(through) + 1]:
        current = "2026-11-17T13:00:02+00:00" if h.STAGES.index(stage) >= 2 else TIME
        patch.setattr(h, "now", lambda: current)
        patch.setattr(h, "actor", lambda: "tls-owner" if stage == "tls_ready" else "operator")
        receipts.append(h.record(root, h.digest(m), stage, evidence(m, stage)))
    return receipts


@pytest.mark.parametrize('target', ['0038', '0039'])
def test_full_chain_and_retry(release, target):
    m, root, _ = release
    if target == '0039':
        m.update(previous_revision='20261115_0038', revision='20261118_0039', maintenance_marker='ecs-0039')
        h.atomic_write(root / 'handover.json', m)
        h.atomic_write(root / 'ledger.json', {'bundle_sha256': h.digest(m), 'receipts': []})
    receipts = advance(release, "published")
    before = (root / "ledger.json").read_bytes()
    assert h.record(root, h.digest(m), "published", receipts[-1]["evidence"]) == receipts[-1]
    assert (root / "ledger.json").read_bytes() == before
    assert h.validate_ledger(m, h.read(root / "ledger.json")) == receipts
    assert [r["stage"] for r in receipts] == list(h.STAGES)


def test_preflight_reports_all_missing_inputs(release):
    m, _, _ = release
    errors = h.check(m, {}, "preflight")
    assert len(errors) >= 25
    assert "artifact mismatch or unavailable previous_compose" in errors
    assert "evidence plan_id differs" in errors


@pytest.mark.parametrize("change", [
    lambda e: e.update(plan_id="20260101T000000Z"),
    lambda e: e.update(bundle_sha256="e" * 64),
    lambda e: e.update(observed_at="2026-11-17T12:50:00Z"),
    lambda e: e.update(observed_at="2026-11-17T13:01:00Z"),
    lambda e: e.update(verify_output=e["verify_output"].replace("compose_match=True", "compose_match=False")),
    lambda e: e["artifacts"]["compose"].update(sha256="e" * 64),
    lambda e: e["artifacts"]["plan"].update(mode="0666"),
    lambda e: e["tls"].update(loaded_current=False),
    lambda e: e["tls"].update(container_sha256="e" * 64),
])
def test_bad_preflight_leaves_ledger_unchanged(release, change):
    m, root, _ = release
    e = evidence(m, "preflight")
    change(e)
    before = (root / "ledger.json").read_bytes()
    with pytest.raises(ValueError):
        h.record(root, h.digest(m), "preflight", e)
    assert (root / "ledger.json").read_bytes() == before
    assert not (root / ".handover.lock").exists()


@pytest.mark.parametrize("change", [
    lambda e: e["nas_backup"].update(acknowledged=False),
    lambda e: e["ecs_backup"].update(sha256_verified=False),
    lambda e: e["ecs_backup"].update(sha256="e" * 64),
    lambda e: e["nas_backup"].update(api_image="sha256:" + "a" * 64),
    lambda e: e["nas_backup"].update(foreign_key_errors=1),
    lambda e: e.update(writers_paused=False),
    lambda e: e.update(api_running=True),
    lambda e: [e[k].update(snapshot_at=TIME) for k in ("nas_backup", "ecs_backup")],
    lambda e: [e[k].update(snapshot_at="2026-11-17T14:00:00Z") for k in ("nas_backup", "ecs_backup")],
])
def test_backup_failure_blocks_following_stage(release, change):
    m, root, patch = release
    advance(release, "maintenance")
    patch.setattr(h, "now", lambda: "2026-11-17T13:00:02Z")
    e = evidence(m, "backup")
    change(e)
    before = (root / "ledger.json").read_bytes()
    with pytest.raises(ValueError):
        h.record(root, h.digest(m), "backup", e)
    with pytest.raises(ValueError, match="order"):
        h.record(root, h.digest(m), "stack_ready", evidence(m, "stack_ready"))
    assert (root / "ledger.json").read_bytes() == before


@pytest.mark.parametrize("stage, field, value", [
    ("maintenance", "requests_drained", False),
    ("maintenance", "web_running", True),
    ("stack_ready", "wechat_enabled", True),
    ("stack_ready", "application_ready", False),
    ("tls_ready", "private_https", {"homepage": 200, "api_ready": 200}),
    ("published", "public_ready", False),
])
def test_stage_specific_gates(release, stage, field, value):
    m, root, patch = release
    advance(release, h.STAGES[h.STAGES.index(stage) - 1])
    patch.setattr(h, "actor", lambda: "tls-owner" if stage == "tls_ready" else "operator")
    e = evidence(m, stage)
    e[field] = value
    with pytest.raises(ValueError):
        h.record(root, h.digest(m), stage, e)


def test_tls_ready_does_not_mean_public_release(release):
    m, root, patch = release
    advance(release, "tls_ready")
    patch.setattr(h, "actor", lambda: "operator")
    e = evidence(m, "published")
    e["tls"]["routes"]["/"] = "http://web:80"
    with pytest.raises(ValueError, match="upstream"):
        h.record(root, h.digest(m), "published", e)
    assert h.read(root / "ledger.json")["receipts"][-1]["stage"] == "tls_ready"


def test_expired_window_and_wrong_executor(release):
    m, root, patch = release
    patch.setattr(h, "actor", lambda: "stranger")
    with pytest.raises(ValueError, match="executor"):
        h.record(root, h.digest(m), "preflight", evidence(m, "preflight"))
    patch.setattr(h, "actor", lambda: "operator")
    patch.setattr(h, "now", lambda: "2026-11-17T15:00:00Z")
    with pytest.raises(ValueError, match="expired"):
        h.record(root, h.digest(m), "preflight", evidence(m, "preflight"))


def test_bundle_drift_ledger_drift_and_lock(release):
    m, root, _ = release
    with pytest.raises(ValueError, match="SHA-256"):
        h.load_bundle(root, "a" * 64)
    advance(release, "preflight")
    data = h.read(root / "ledger.json")
    data["receipts"][0]["actor"] = "stranger"
    with pytest.raises(ValueError, match="chain"):
        h.validate_ledger(m, data)
    with h.locked(root):
        with pytest.raises(FileExistsError):
            h.record(root, h.digest(m), "maintenance", evidence(m, "maintenance"))


def test_retroactive_evidence_and_manifest_edit(release):
    m, root, patch = release
    advance(release, "preflight")
    patch.setattr(h, "now", lambda: "2026-11-17T13:00:02Z")
    e = evidence(m, "maintenance")
    e["observed_at"] = "2026-11-17T12:59:59Z"
    with pytest.raises(ValueError, match="predates"):
        h.record(root, h.digest(m), "maintenance", e)
    edited = deepcopy(m)
    edited["window"]["end"] = "2026-11-18T14:00:00Z"
    h.atomic_write(root / "handover.json", edited)
    with pytest.raises(ValueError, match="SHA-256"):
        h.load_bundle(root, h.digest(m))


def test_atomic_write_failure_preserves_receipts(release, monkeypatch):
    m, root, _ = release
    before = (root / "ledger.json").read_bytes()
    def fail(*args):
        raise OSError("simulated disk error")
    monkeypatch.setattr(h.os, "replace", fail)
    with pytest.raises(OSError):
        h.record(root, h.digest(m), "preflight", evidence(m, "preflight"))
    assert (root / "ledger.json").read_bytes() == before
    assert not list(root.glob(".receipt-*"))
    assert not (root / ".handover.lock").exists()


def test_path_and_schema_guards(tmp_path):
    m = manifest()
    m["artifacts"]["compose"]["path"] = "/etc/shadow"
    m["wechat_enabled"] = True
    with pytest.raises(ValueError, match="WeChat"):
        h.pack(m, tmp_path / "bad")
    assert not (tmp_path / "bad").exists()
    m = manifest()
    h.pack(m, tmp_path / "good")
    with pytest.raises(FileExistsError):
        h.pack(m, tmp_path / "good")


def test_cli_pack_status_and_failed_preflight(tmp_path):
    source = tmp_path / "manifest.json"
    source.write_bytes(h.encoded(manifest()))
    script = Path(h.__file__)
    directory = tmp_path / "package"
    result = subprocess.run([sys.executable, str(script), "pack", str(source), str(directory)],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    sha = json.loads(result.stdout)["bundle_sha256"]
    status = subprocess.run([sys.executable, str(script), "status", str(directory), "--sha256", sha],
                            capture_output=True, text=True)
    assert json.loads(status.stdout)["next"] == "preflight"
    missing = tmp_path / "missing.json"
    missing.write_text("{}")
    rejected = subprocess.run([sys.executable, str(script), "check", str(directory), "--sha256", sha,
                               "preflight", str(missing)], capture_output=True, text=True)
    assert rejected.returncode == 1
    assert len(json.loads(rejected.stdout)["errors"]) > 20


def test_collector_reuses_readonly_wrappers_and_keeps_errors(tmp_path, monkeypatch):
    m = manifest()
    raw = evidence(m, "preflight")
    calls = []
    monkeypatch.setitem(sys.modules, "pwd", SimpleNamespace(getpwuid=lambda uid: SimpleNamespace(pw_name="root")))
    actual = tmp_path / "artifact"
    actual.write_bytes(b"synthetic")
    monkeypatch.setattr(h, "plain_path", lambda _: actual)
    def runner(args):
        calls.append(args)
        if args[0] == "sudo":
            command = args[3]
            if args[2].endswith("benchshop-release"):
                assert command == "verify" and args[4] == m["plan_id"]
                return raw["verify_output"]
            if args[2].endswith("benchshop-ctl"):
                if command == "db-info":
                    return raw["db_output"]
                assert command == "ps"
                return "NAMES STATUS\nbenchshop-production-api-1 Up\nbenchshop-production-web-1 Up"
        if args[0] == "curl":
            if "-w" in args:
                return "200|"
            if args[-1].endswith("/available"):
                return '{"enabled":false}'
            if args[-1].endswith("/ready"):
                return '{"status":"ready"}'
            return "<html>synthetic</html>"
        raise OSError("read-only TLS entry unavailable")
    # read-only entry has no subcommand; handle failure without pretending success.
    def safe_runner(args):
        if args == ["sudo", "-n", "/usr/local/bin/benchshop-readonly"]:
            calls.append(args)
            raise OSError("read-only TLS entry unavailable")
        return runner(args)
    monkeypatch.setattr(h, "run", safe_runner)
    result = h.collect(m)
    assert result["collection_errors"] == ["tls"]
    assert result["public_ready"] is True and result["wechat_enabled"] is False
    assert result["api_running"] and result["web_running"]
    assert len(result["artifacts"]) == len(h.ARTIFACTS)
    assert any("TLS" in e for e in h.check(m, result, "preflight"))
    assert not any("apply" in c or "restart" in c or "docker" in c for c in calls)


def test_supplement_cannot_replace_observations():
    raw = {"plan_id": "synthetic", "tls": {"loaded_current": False}}
    assert h.attach(raw, {"writers_paused": True})["writers_paused"] is True
    for replacement in ({"tls": {"loaded_current": True}}, {"plan_id": "another"}, {"secret": "hidden"}):
        with pytest.raises(ValueError):
            h.attach(raw, replacement)


def test_atomic_write_preserves_read_permissions(tmp_path):
    target = tmp_path / "readable.json"
    target.write_text("{}")
    target.chmod(0o644)
    previous = target.stat().st_mode & 0o777
    h.atomic_write(target, {"updated": True})
    assert target.stat().st_mode & 0o777 == previous


def test_cli_record_uses_real_entrypoint(tmp_path):
    from datetime import datetime, timedelta, timezone
    current = datetime.now(timezone.utc)
    m = manifest()
    m["window"] = {"start": (current - timedelta(minutes=1)).isoformat(),
                   "end": (current + timedelta(hours=1)).isoformat()}
    m["certificate_expires_at"] = (current + timedelta(days=30)).isoformat()
    m["executors"] = {"application": [h.actor()], "tls": [h.actor()]}
    directory = tmp_path / "cli"
    h.pack(m, directory)
    payload = tmp_path / "evidence.json"
    payload.write_bytes(h.encoded(evidence(m, "preflight")))
    args = [sys.executable, h.__file__, "record", str(directory), "--sha256",
            h.digest(m), "preflight", str(payload)]
    result = subprocess.run(args, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["stage"] == "preflight"
    retry = subprocess.run(args, capture_output=True, text=True)
    assert retry.returncode == 0 and json.loads(retry.stdout) == json.loads(result.stdout)


def test_managed_adapter_with_synthetic_protected_paths(release, monkeypatch):
    m, root, _ = release
    managed_root = root.parent
    directory = managed_root / m["plan_id"]
    root.rename(directory)
    (directory / "anchor.json").write_bytes(h.encoded({"bundle_sha256": h.digest(m)}))
    monkeypatch.setattr(h, "MANAGED_ROOT", managed_root)
    monkeypatch.setattr(h, "protected", lambda p: h.plain_path(p))
    monkeypatch.setattr(h, "collect", lambda _: {**evidence(m, "preflight"), "collection_errors": []})
    assert h.managed(m["plan_id"], "check", "preflight")["passed"]
    with pytest.raises(ValueError, match="confirm"):
        h.managed(m["plan_id"], "record", "preflight")
    first = h.managed(m["plan_id"], "record", "preflight", True)
    assert h.managed(m["plan_id"], "record", "preflight", True) == first
    assert h.managed(m["plan_id"], "status")["next"] == "maintenance"
    with pytest.raises(ValueError, match="plan ID"):
        h.managed("../escape", "status")
    (directory / "anchor.json").write_bytes(h.encoded({"bundle_sha256": "a" * 64}))
    with pytest.raises(ValueError, match="SHA-256"):
        h.managed(m["plan_id"], "status")


def test_managed_requires_protected_files(tmp_path, monkeypatch):
    if h.os.name == "nt":
        with pytest.raises(ValueError, match="Linux"):
            h.protected(tmp_path)
    else:
        path = tmp_path / "writable"
        path.write_text("")
        path.chmod(0o666)
        with pytest.raises(ValueError, match="root-owned"):
            h.protected(path)


@pytest.mark.parametrize("fault, message", [
    (None, ""),
    ("missing backup", "requires recorded"),
    ("replay", "requires recorded"),
    ("candidate drift", "candidate API identity"),
    ("plan digest drift", "plan artifact mismatch"),
    ("compose drift", "Compose digest mismatch"),
    ("web copy", "web_nginx does not match"),
    ("verification from another build", "source verification digest mismatch"),
    ("import from another build", "API import receipt identity mismatch"),
    ("maintenance drift", "public probe mismatch"),
    ("writers restarted", "must both be stopped"),
    ("stopped again", "lifecycle changed"),
    ("recorded backup replaced", "Receipt chain mismatch"),
    ("ecs backup changed", "backup receipt mismatch sha256"),
    ("expired window", "window has expired"),
])
def test_managed_0039_apply_gate(release, fault, message):
    m, root, patch = release
    m.update(previous_revision="20261115_0038", revision="20261118_0039", maintenance_marker="ecs-0039")
    plan_path = Path("/opt/benchshop-production/releases/plans") / (m['plan_id'] + '.json')
    m['artifacts']['plan']['path'] = plan_path.as_posix()
    m['artifacts']['compose']['path'] = '/opt/benchshop-production/releases/compose.ecs.yml'
    m['artifacts']['release_entry']['path'] = '/usr/local/bin/benchshop-release'
    m['artifacts']['web_nginx']['path'] = '/opt/benchshop-production/deploy/ecs-web/nginx.conf'
    m['artifacts']['web_site']['path'] = '/opt/benchshop-production/deploy/ecs-web/site.conf'
    if fault == 'web copy':
        m['artifacts']['web_nginx']['path'] = '/opt/benchshop-production/releases/nginx-review.conf'
    plan = {'api_image_id': m['images']['candidate']['api'], 'web_image_id': m['images']['candidate']['web'],
            'previous_api_id': m['images']['previous']['api'], 'previous_web_id': m['images']['previous']['web'],
            'compose_ecs_sha256': m['artifacts']['compose']['sha256'], 'image_source': 'offline',
            'verification_sha256': m['artifacts']['source_verification']['sha256'],
            'api_source_image_id': 'sha256:' + '5' * 64, 'web_source_image_id': 'sha256:' + '6' * 64}
    if fault == 'verification from another build':
        plan['verification_sha256'] = 'c' * 64
    mapped = {}
    for service in ('api', 'web'):
        receipt = {'service': service, 'image_id': plan[f'{service}_image_id'],
                   'source_image_id': plan[f'{service}_source_image_id']}
        if fault == 'import from another build' and service == 'api':
            receipt['source_image_id'] = 'sha256:' + '7' * 64
        receipt_file = root.parent / f'{service}-import.json'
        receipt_file.write_bytes(h.encoded(receipt))
        item = m['artifacts'][f'{service}_import']
        item['sha256'] = hashlib.sha256(receipt_file.read_bytes()).hexdigest()
        mapped[item['path']] = receipt_file
    if fault == 'candidate drift':
        plan['api_image_id'] = 'sha256:' + 'a' * 64
    if fault == 'compose drift':
        plan['compose_ecs_sha256'] = 'b' * 64
    artifact = root.parent / 'synthetic-plan.json'
    artifact.write_bytes(h.encoded(plan))
    m['artifacts']['plan']['sha256'] = hashlib.sha256(artifact.read_bytes()).hexdigest()
    h.atomic_write(root / 'handover.json', m)
    h.atomic_write(root / 'ledger.json', {'bundle_sha256': h.digest(m), 'receipts': []})
    advance(release, {'missing backup': 'maintenance', 'replay': 'stack_ready'}.get(fault, 'backup'))
    directory = root.parent / m['plan_id']
    root.rename(directory)
    (directory / 'anchor.json').write_bytes(h.encoded({'bundle_sha256': h.digest(m)}))
    patch.setattr(h, 'MANAGED_ROOT', directory.parent)
    mapped[plan_path.as_posix()] = artifact
    patch.setattr(h, 'protected', lambda path: mapped.get(path.as_posix(), h.plain_path(path)))
    def observe(_):
        current = {**evidence(m, 'backup'), 'collection_errors': []}
        for key in ('writers_paused', 'requests_drained', 'stopped_at', 'nas_backup', 'ecs_backup'):
            del current[key]
        if fault == 'maintenance drift':
            current['public']['/api/v1/ready'] = {'code': 200, 'marker': ''}
        if fault == 'writers restarted':
            current['api_running'] = True
        return current
    patch.setattr(h, 'collect', observe)
    stack = evidence(m, 'backup')['stopped_stack']
    if fault == 'stopped again':
        stack['api'][2] = '2026-11-17T13:00:01.5Z'
    patch.setattr(h, 'stopped_stack', lambda: stack)
    ecs_backup = evidence(m, 'backup')['ecs_backup']
    if fault == 'ecs backup changed':
        ecs_backup['sha256'] = '0' * 64
    def backup_verify(command):
        assert command == ['sudo', '-n', '/usr/local/bin/benchshop-ctl', 'backup-verify', ecs_backup['id']]
        return json.dumps(ecs_backup)
    patch.setattr(h, 'run', backup_verify)
    if fault == 'recorded backup replaced':
        ledger = h.read(directory / 'ledger.json')
        ledger['receipts'][-1]['evidence']['nas_backup']['sha256'] = 'a' * 64
        h.atomic_write(directory / 'ledger.json', ledger)
    if fault == 'plan digest drift':
        artifact.write_bytes(artifact.read_bytes() + b' ')
    if fault == 'expired window':
        patch.setattr(h, 'now', lambda: '2026-11-17T14:15:00Z')
    ledger_bytes = (directory / 'ledger.json').read_bytes()
    if fault == 'recorded backup replaced':
        with pytest.raises(ValueError, match=message):
            h.managed(m['plan_id'], 'apply-gate')
    else:
        result = h.managed(m['plan_id'], 'apply-gate')
        assert result['passed'] is (fault is None)
        if fault is not None:
            assert any(message in error for error in result['errors'])
    assert (directory / 'ledger.json').read_bytes() == ledger_bytes


def test_stale_private_https_attestation(release):
    m, root, patch = release
    advance(release, "stack_ready")
    patch.setattr(h, "actor", lambda: "tls-owner")
    e = evidence(m, "tls_ready")
    e["private_https"]["observed_at"] = "2026-11-17T12:00:00Z"
    with pytest.raises(ValueError, match="attestation stale"):
        h.record(root, h.digest(m), "tls_ready", e)


@pytest.mark.parametrize("uid, mode, allowed", [(0, 0o755, True), (0, 0o777, False), (1000, 0o755, False)])
def test_protected_parent_checks_every_ancestor(monkeypatch, uid, mode, allowed):
    parent = SimpleNamespace(stat=lambda: SimpleNamespace(st_uid=uid, st_mode=mode))
    leaf = SimpleNamespace(stat=lambda: SimpleNamespace(st_uid=0, st_mode=0o600), parents=[parent])
    monkeypatch.setattr(h, "os", SimpleNamespace(name="posix"))
    monkeypatch.setattr(h, "plain_path", lambda p: leaf)
    if allowed:
        assert h.protected("synthetic") is leaf
    else:
        with pytest.raises(ValueError, match="root-owned"):
            h.protected("synthetic")
