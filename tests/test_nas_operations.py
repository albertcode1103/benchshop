"""NAS scheduling and redacted daily reporting; no remote connections."""
import datetime as dt
import json
import hashlib
from deploy.ops import common


def test_nas_ssh_uses_only_scoped_service_accounts(tmp_path):
    import pytest
    from deploy.ops import nas
    monitor = nas.ssh(tmp_path, 'monitor-key', 'metrics')
    backup = nas.ssh(tmp_path, 'ops-backup-key', 'export')
    image = nas.ssh(tmp_path, 'ops-backup-key', 'api-image sha256:abcd')
    assert monitor[-2:] == ['nas-monitor@114.55.119.126', 'metrics']
    assert backup[-2:] == ['nas-backup@114.55.119.126', 'export']
    assert image[-2:] == ['nas-backup@114.55.119.126', 'api-image sha256:abcd']
    assert 'StrictHostKeyChecking=yes' in monitor and 'StrictHostKeyChecking=yes' in backup
    with pytest.raises(ValueError):
        nas.ssh(tmp_path, 'unexpected-key', 'metrics')


def test_backups_are_due_after_48_hours_and_retry_is_throttled():
    now = dt.datetime(2026, 11, 1, 8, tzinfo=dt.timezone.utc)
    last = {"snapshot_at": common.iso(now - dt.timedelta(hours=48))}
    assert common.backup_due(last, {}, now)
    assert not common.backup_due({"snapshot_at": common.iso(now - dt.timedelta(hours=47, minutes=59))}, {}, now)
    assert not common.backup_due(last, {"last_attempt": now.timestamp() - 60}, now)


def test_daily_observations_report_failures_without_copying_private_payload(tmp_path):
    from deploy.ops import nas
    now = dt.datetime(2026, 11, 1, 20, tzinfo=dt.timezone.utc)
    logs = tmp_path / "logs"
    logs.mkdir()
    records = [
        {"at": "2026-11-01T01:00:00Z", "status": "ok", "metrics": {"cpu_pct_including_iowait": 10, "memory_pct": 20}},
        {"at": "2026-11-01T02:00:00Z", "status": "failed", "error": "TimeoutExpired", "token": "PRIVATE"},
        {"at": "2026-10-30T01:00:00Z", "status": "failed", "error": "Old"},
    ]
    (logs / "2026-11-01-metrics.jsonl").write_text("\n".join(json.dumps(x) for x in records), encoding="utf-8")
    (logs / "2026-11-01-health.jsonl").write_text(json.dumps({"at": "2026-11-01T03:00:00Z", "status": "sampled", "public": {"status": 503}, "service": {"http_5m": {"errors_5xx": 2}, "containers": []}}), encoding="utf-8")
    result = nas.daily_observations(tmp_path, now)
    assert result["metrics_samples"] == 2
    assert result["cpu_mean_pct"] == 10
    assert len(result["issues"]) == 3
    assert "PRIVATE" not in json.dumps(result)
    assert "Old" not in json.dumps(result)
    assert result["application_log_scope"] == "sampled health/HTTP errors; raw application traces not collected"


def test_daily_observations_include_job_runner_and_restore_failures(tmp_path):
    from deploy.ops import nas
    now = dt.datetime(2026, 11, 1, 20, tzinfo=dt.timezone.utc)
    logs = tmp_path / "logs"
    logs.mkdir()
    for category in ("runner", "restore"):
        (logs / f"2026-11-01-{category}.jsonl").write_text(json.dumps({"at": "2026-11-01T03:00:00Z", "status": "failed", "error": "RuntimeError", "action": "daily-due"}), encoding="utf-8")
    result = nas.daily_observations(tmp_path, now)
    assert {x["category"] for x in result["issues"]} == {"runner", "restore"}
    assert all(x["action"] == "daily-due" for x in result["issues"])


def test_ssh_failure_reason_is_safe_and_specific():
    from deploy.ops import nas
    assert nas.ssh_failure_reason(255, b"ssh: connect to host 1.2.3.4 port 22: Connection timed out") == "ssh_connection_timeout"
    assert nas.ssh_failure_reason(255, b"Permission denied (publickey).") == "ssh_authentication_failed"
    assert nas.ssh_failure_reason(255, b"Host key verification failed.") == "ssh_host_key_failed"
    assert nas.ssh_failure_reason(1, b"PRIVATE SERVER PAYLOAD") == "remote_export_failed"


def test_backup_transport_failure_preserves_last_success_and_logs_reason(tmp_path, monkeypatch):
    from contextlib import nullcontext
    import pytest
    from deploy.ops import nas
    last = {"time": "previous", "sha256": "previous-hash"}
    (tmp_path / "last-success.json").write_text(json.dumps(last), encoding="utf-8")
    monkeypatch.setattr(common, "lock_file", lambda *a, **kw: nullcontext())
    monkeypatch.setattr(common, "space_ok", lambda *a: True)
    def fail(*a):
        raise nas.BackupReceiveError("ssh_connection_timeout", 255)
    monkeypatch.setattr(nas, "receive", fail)
    with pytest.raises(nas.BackupReceiveError):
        nas.backup(tmp_path, force=True)
    assert json.loads((tmp_path / "last-success.json").read_text()) == last
    attempt = json.loads((tmp_path / "attempt.json").read_text())
    assert attempt["reason"] == "ssh_connection_timeout"
    assert attempt["ssh_exit_code"] == 255
    log = next((tmp_path / "logs").glob("*-backup.jsonl")).read_text()
    assert '"reason": "ssh_connection_timeout"' in log


def test_required_encryption_cannot_silently_fall_back(tmp_path, monkeypatch):
    from contextlib import nullcontext
    import pytest
    from deploy.ops import nas
    (tmp_path / "require-encrypted-backup").write_text("enabled", encoding="utf-8")
    previous = {"time": "previous", "sha256": "old"}
    (tmp_path / "last-success.json").write_text(json.dumps(previous), encoding="utf-8")
    monkeypatch.setattr(common, "lock_file", lambda *a, **kw: nullcontext())
    monkeypatch.setattr(common, "space_ok", lambda *a: True)
    called = []
    monkeypatch.setattr(nas, "receive", lambda *a: called.append(True))
    with pytest.raises(ValueError, match="encrypted"):
        nas.backup(tmp_path, force=True)
    assert not called
    assert json.loads((tmp_path / "last-success.json").read_text()) == previous


def test_failed_ack_does_not_advance_last_success(tmp_path, monkeypatch):
    from contextlib import nullcontext
    import pytest
    from deploy.ops import nas
    previous = {"time": "previous", "sha256": "old"}
    (tmp_path / "last-success.json").write_text(json.dumps(previous), encoding="utf-8")
    monkeypatch.setattr(common, "lock_file", lambda *a, **kw: nullcontext())
    monkeypatch.setattr(common, "space_ok", lambda *a: True)
    def receive(_root, path):
        path.write_bytes(b"synthetic")
        return {"id": "20261109T111507239606Z", "snapshot_at": "stamp", "sha256": hashlib.sha256(b"synthetic").hexdigest(), "bytes": 9}, 1
    monkeypatch.setattr(nas, "receive", receive)
    monkeypatch.setattr(common, "extract_safe", lambda *a: None)
    monkeypatch.setattr(common, "verify_restore", lambda *a: {"snapshot_at": "stamp", "revision": "test", "files": [], "referenced_uploads": 0})
    monkeypatch.setattr(nas.subprocess, "check_output", lambda *a, **kw: (_ for _ in ()).throw(nas.subprocess.TimeoutExpired("ssh", 45)))
    with pytest.raises(Exception):
        nas.backup(tmp_path, force=True)
    assert json.loads((tmp_path / "last-success.json").read_text()) == previous
    assert (tmp_path / "pending-ack.json").exists()
    failure = json.loads((tmp_path / "attempt.json").read_text())["failure_event"]
    with pytest.raises(ValueError):
        nas.backup(tmp_path, force=True)
    assert json.loads((tmp_path / "attempt.json").read_text())["failure_event"] == failure
    monkeypatch.setattr(nas, "receive", lambda *a: pytest.fail("must retry acknowledgement without exporting again"))
    monkeypatch.setattr(nas.subprocess, "check_output", lambda *a, **kw: json.dumps({"acknowledged": "20261109T111507239606Z"}).encode())
    result = nas.backup(tmp_path, force=True)
    assert result["acknowledged"] is True
    assert json.loads((tmp_path / "last-success.json").read_text())["time"] == "20261109T111507239606Z"
    assert not (tmp_path / "pending-ack.json").exists()


def test_acknowledged_pending_recovers_attempt_after_interruption(tmp_path, monkeypatch):
    from contextlib import nullcontext
    from deploy.ops import nas
    record = {"time": "20261109T111507239606Z", "acknowledged": True}
    (tmp_path / "last-success.json").write_text(json.dumps(record), encoding="utf-8")
    (tmp_path / "pending-ack.json").write_text(json.dumps({**record, "acknowledged": False}), encoding="utf-8")
    (tmp_path / "attempt.json").write_text(json.dumps({"status": "failed", "failure_event": {"id": "old"}}), encoding="utf-8")
    monkeypatch.setattr(common, "lock_file", lambda *a, **kw: nullcontext())
    assert nas.backup(tmp_path, force=True) == record
    assert json.loads((tmp_path / "attempt.json").read_text())["status"] == "success"
    assert not (tmp_path / "pending-ack.json").exists()


def test_encryption_monitor_flags_missing_required_configuration(tmp_path):
    from deploy.ops import nas
    assert nas.encryption_configuration_valid(tmp_path)
    (tmp_path / "require-encrypted-backup").write_text("enabled", encoding="utf-8")
    assert not nas.encryption_configuration_valid(tmp_path)
    (tmp_path / "config.json").write_text(json.dumps({"encrypted_backup": {"enabled": True, "target": "/target", "mountpoint": "/volume", "uuid": "uuid"}}), encoding="utf-8")
    (tmp_path / "backup-recovery.key").write_bytes(b"x" * 32)
    assert nas.encryption_configuration_valid(tmp_path)
