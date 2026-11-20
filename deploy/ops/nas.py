#!/usr/bin/env python3
"""NAS-owned scheduling, backup receive and private operational records."""
import argparse
import datetime as dt
import json
import os
import re
from pathlib import Path
import selectors
import shutil
import socket
import ssl
import subprocess
import sys
import time
import urllib.request
import uuid

try:
    from . import common as c
except ImportError:
    import common as c

DEFAULT_ROOT = "/vol1/1000/Docker/benchshop-ecs-backup"
HOST = "benchshop.boten-diesel.com"


def ssh(root, key, command):
    accounts = {"monitor-key": "nas-monitor", "ops-backup-key": "nas-backup"}
    if key not in accounts:
        raise ValueError("Unsupported NAS SSH role")
    return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-o", "StrictHostKeyChecking=yes",
            "-o", "UserKnownHostsFile=" + str(root / "known_hosts"), "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3", "-i", str(root / key), accounts[key] + "@114.55.119.126", command]


def remote(root, command):
    payload = subprocess.check_output(ssh(root, "monitor-key", command), timeout=45, stderr=subprocess.DEVNULL)
    return json.loads(payload)


class BackupReceiveError(RuntimeError):
    def __init__(self, reason, ssh_exit_code):
        super().__init__(reason)
        self.reason = reason
        self.ssh_exit_code = ssh_exit_code


def ssh_failure_reason(exit_code, stderr):
    # Never persist raw SSH stderr: remote diagnostics can contain private data.
    message = stderr.lower()
    if exit_code == 255:
        if b"connection timed out" in message or b"operation timed out" in message:
            return "ssh_connection_timeout"
        if b"permission denied" in message:
            return "ssh_authentication_failed"
        if b"host key verification failed" in message or b"remote host identification has changed" in message:
            return "ssh_host_key_failed"
        return "ssh_transport_failed"
    return "remote_export_failed"


def receive(root, pending):
    process = subprocess.Popen(ssh(root, "ops-backup-key", "export"), stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
    start = progress = time.monotonic()
    stderr = b""
    metadata = None
    count = 0
    first_chunks = []
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ, "data")
    selector.register(process.stderr, selectors.EVENT_READ, "meta")
    try:
        with pending.open("xb") as out:
            os.chmod(pending, 0o600)
            while selector.get_map():
                error = c.transfer_expired(time.monotonic(), start, progress)
                if error:
                    raise TimeoutError(error)
                for key, _ in selector.select(timeout=1):
                    chunk = os.read(key.fileobj.fileno(), 65536)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    if key.data == "meta":
                        stderr = (stderr + chunk)[-32768:]
                        for line in stderr.split(b"\n")[:-1]:
                            if line.startswith(b"BENCHSHOP-METADATA "):
                                candidate = json.loads(line[len(b"BENCHSHOP-METADATA "):])
                                if not c.STAMP.fullmatch(candidate.get("id", "")) or candidate.get("source") != "ECS-formal":
                                    raise ValueError("Invalid export metadata")
                                if not c.space_ok(shutil.disk_usage(root).free, candidate["bytes"], candidate["expanded_bytes"]):
                                    raise OSError("Insufficient NAS space")
                                metadata = candidate
                                progress = time.monotonic()
                                for first in first_chunks:
                                    out.write(first)
                                    count += len(first)
                                first_chunks.clear()
                    else:
                        if metadata is None:
                            first_chunks.append(chunk)
                            if sum(map(len, first_chunks)) > 65536:
                                raise ValueError("Missing export metadata")
                            continue
                        if count + len(chunk) > metadata["bytes"]:
                            raise ValueError("Unexpected export length")
                        out.write(chunk)
                        count += len(chunk)
                        progress = time.monotonic()
                if metadata and count and count % (10 * 1024**2) < 65536 and shutil.disk_usage(root).free < 1024**3:
                    raise OSError("NAS reserve exhausted")
            exit_code = process.wait(timeout=10)
            if exit_code:
                raise BackupReceiveError(ssh_failure_reason(exit_code, stderr), exit_code)
            if not metadata or count != metadata["bytes"]:
                raise BackupReceiveError("export_incomplete", exit_code)
            out.flush()
            os.fsync(out.fileno())
        if c.sha256(pending) != metadata["sha256"]:
            raise ValueError("Archive transfer hash mismatch")
        return metadata, time.monotonic() - start
    finally:
        selector.close()
        if process.poll() is None:
            process.kill()
        process.wait()
        process.stdout.close()
        process.stderr.close()


def notify(root, state, key, severity, now):
    event = c.event_update(state.setdefault("events", {}), key, severity, now)
    if event:
        c.append_log(root, "events", event)
    return event


def publish_encrypted_backup(root, archive, metadata, config):
    try:
        from . import encrypted_archive as encrypted
    except ImportError:
        import encrypted_archive as encrypted
    key_path = root / "backup-recovery.key"
    info = key_path.lstat()
    if key_path.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Backup key permissions are not private")
    key = key_path.read_bytes()
    target = Path(config["target"])
    encrypted.verify_target(target, config["mountpoint"], config["uuid"])
    destination = target / (metadata["id"] + ".tar.gz.aesgcm")
    encrypted.publish_verified(archive, destination, key, root, metadata["sha256"])
    return str(destination)


def backup(root, force=False):
    with c.lock_file(root / "pull.lock"):
        last = c.read_json(root / "last-success.json")
        attempt = c.read_json(root / "attempt.json")
        now = c.utcnow()
        config = c.read_json(root / "config.json")
        pending_ack_path = root / "pending-ack.json"
        pending_ack = c.read_json(pending_ack_path)
        if pending_ack:
            if (root / "require-encrypted-backup").exists() and (not config.get("encrypted_backup", {}).get("enabled") or not pending_ack.get("encrypted_archive")):
                raise ValueError("Required encrypted backup configuration or pending archive missing")
            if not force and now.timestamp() - attempt.get("last_attempt", 0) < 1800:
                return {"status": "ack_pending"}
            if last.get("time") == pending_ack.get("time") and last.get("acknowledged"):
                c.atomic_json(root / "attempt.json", {"last_attempt": now.timestamp(), "status": "success", "at": c.iso()})
                pending_ack_path.unlink()
                return last
            archive = Path(pending_ack["archive"])
            if archive.parent != root / "archives" or archive.is_symlink() or c.sha256(archive) != pending_ack["sha256"]:
                raise ValueError("Pending backup hash mismatch")
            if pending_ack.get("encrypted_archive"):
                try:
                    from . import encrypted_archive as encrypted
                except ImportError:
                    import encrypted_archive as encrypted
                enc = config.get("encrypted_backup", {})
                target = Path(enc["target"])
                encrypted.verify_target(target, enc["mountpoint"], enc["uuid"])
                cipher = target / (pending_ack["time"] + ".tar.gz.aesgcm")
                if str(cipher) != pending_ack["encrypted_archive"] or cipher.is_symlink():
                    raise ValueError("Pending encrypted backup path mismatch")
                import tempfile
                with tempfile.TemporaryDirectory(prefix="pending-ack-", dir=root) as directory:
                    restored = Path(directory) / "archive"
                    encrypted.decrypt_file(cipher, restored, (root / "backup-recovery.key").read_bytes())
                    if encrypted.sha256(restored) != pending_ack["sha256"]:
                        raise ValueError("Pending encrypted backup mismatch")
            if not acknowledge(root, pending_ack):
                c.atomic_json(root / "attempt.json", {"last_attempt": now.timestamp(), "status": "failed", "at": c.iso(now), "error": "AckPending", "failure_event": attempt.get("failure_event")})
                raise ValueError("Backup acknowledgement pending")
            c.atomic_json(root / "attempt.json", {"last_attempt": now.timestamp(), "status": "success", "at": c.iso()})
            pending_ack_path.unlink()
            return pending_ack
        if not force and not c.backup_due(last, attempt, now, config.get("initial_scheduled_at")):
            return {"status": "not_due"}
        failure_event = attempt.get("failure_event")
        c.atomic_json(root / "attempt.json", {"last_attempt": now.timestamp(), "status": "running", "at": c.iso(now), "failure_event": failure_event})
        pending = root / "archives" / (now.strftime("%Y%m%dT%H%M%S%fZ") + ".partial")
        pending.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            if (root / "require-encrypted-backup").exists() and not config.get("encrypted_backup", {}).get("enabled"):
                raise ValueError("Required encrypted backup configuration missing")
            estimated = last.get("bytes", 512 * 1024**2)
            expanded = last.get("expanded_bytes", 1024**3)
            if not c.space_ok(shutil.disk_usage(root).free, estimated, expanded):
                raise OSError("Insufficient NAS space")
            metadata, duration = receive(root, pending)
            stamp = metadata["id"]
            final = root / "archives" / (stamp + ".tar.gz")
            restore = root / "restore-drills" / stamp
            if final.exists():
                raise ValueError("Duplicate backup ID")
            c.extract_safe(pending, restore)
            manifest = c.verify_restore(restore)
            if manifest.get("snapshot_at") != metadata["snapshot_at"]:
                raise ValueError("Snapshot timestamp mismatch")
            pending.rename(final)
            encrypted_path = None
            if config.get("encrypted_backup", {}).get("enabled"):
                encrypted_path = publish_encrypted_backup(root, final, metadata, config["encrypted_backup"])
            result = {**metadata, "time": stamp, "archive": str(final), "restore": str(restore), "verified": True,
                      "revision": manifest["revision"], "files_verified": len(manifest["files"]),
                      "referenced_uploads": manifest["referenced_uploads"], "quick_check": "ok", "foreign_key_errors": 0,
                      "duration_seconds": duration, "completed_at": c.iso(), "acknowledged": False}
            if encrypted_path:
                result["encrypted_archive"] = encrypted_path
            c.atomic_json(root / "archives" / (stamp + ".verified.json"), result)
            c.atomic_json(pending_ack_path, result)
            if not acknowledge(root, result):
                raise ValueError("Backup acknowledgement pending")
            if not force and config.get("initial_scheduled_at"):
                config.pop("initial_scheduled_at")
                c.atomic_json(root / "config.json", config)
            c.atomic_json(root / "attempt.json", {"last_attempt": now.timestamp(), "status": "success", "at": c.iso()})
            pending_ack_path.unlink()
            c.append_log(root, "backup", {"status": "success", "id": stamp, "bytes": result["bytes"], "duration_seconds": duration})
            return result
        except Exception as error:
            if not failure_event:
                failure_event = {"id": uuid.uuid4().hex, "key": "backup_failure", "severity": "warning", "transition": "opened", "at": c.iso()}
                c.append_log(root, "events", failure_event)
            diagnostic = ({"reason": error.reason, "ssh_exit_code": error.ssh_exit_code}
                          if isinstance(error, BackupReceiveError) else {})
            c.atomic_json(root / "attempt.json", {"last_attempt": time.time(), "status": "failed", "at": c.iso(),
                                                  "error": type(error).__name__, "stage": "receive_or_verify", "failure_event": failure_event, **diagnostic})
            c.append_log(root, "backup", {"status": "failed", "error": type(error).__name__, **diagnostic})
            raise


def acknowledge(root, record):
    if record.get("acknowledged"):
        return True
    try:
        response = subprocess.check_output(ssh(root, "ops-backup-key", "ack " + record["time"] + " " + record["sha256"]),
                                           timeout=45, stderr=subprocess.DEVNULL)
        if json.loads(response).get("acknowledged") != record["time"]:
            raise ValueError("Acknowledgement rejected")
        record["acknowledged"] = True
        c.atomic_json(root / "archives" / (record["time"] + ".verified.json"), record)
        c.atomic_json(root / "last-success.json", record)
        return True
    except (subprocess.SubprocessError, ValueError):
        c.append_log(root, "backup", {"status": "ack_pending", "id": record["time"]})
        return False


def fetch_public():
    ips = sorted({row[4][0] for row in socket.getaddrinfo(HOST, 443, type=socket.SOCK_STREAM)})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    start = time.monotonic()
    with opener.open("https://" + HOST + "/api/v1/ready", timeout=30) as response:
        status = response.status
        ready = json.loads(response.read(4096)).get("status")
    with socket.create_connection((HOST, 443), timeout=20) as connection:
        with ssl.create_default_context().wrap_socket(connection, server_hostname=HOST) as secured:
            expires = ssl.cert_time_to_seconds(secured.getpeercert()["notAfter"])
    if status != 200 or ready != "ready":
        raise ValueError("Ready not healthy")
    return {"status": status, "ready": ready, "dns": ips, "duration_seconds": time.monotonic() - start,
            "certificate_expires_at": c.iso(dt.datetime.fromtimestamp(expires, c.UTC)),
            "certificate_days": (expires - time.time()) / 86400}


def probe_image(path):
    if not path.startswith("/") or any(x in path for x in ("?", "#", "..")):
        raise ValueError("Invalid image probe path")
    output = subprocess.check_output(["curl", "--noproxy", "*", "--silent", "--show-error", "--max-time", "60",
                                      "--output", "/dev/null", "--write-out", "%{http_code} %{size_download} %{time_starttransfer} %{time_total}",
                                      "https://" + HOST + path], timeout=65, stderr=subprocess.DEVNULL).decode().split()
    return {"path": path, "status": int(output[0]), "bytes": int(float(output[1])),
            "ttfb_seconds": float(output[2]), "total_seconds": float(output[3])}


def encryption_configuration_valid(root):
    if not (root / "require-encrypted-backup").exists():
        return True
    try:
        config = c.read_json(root / "config.json").get("encrypted_backup", {})
        return bool(config.get("enabled") and all(config.get(k) for k in ("target", "mountpoint", "uuid"))
                    and (root / "backup-recovery.key").is_file())
    except (OSError, ValueError, TypeError):
        return False


def monitor(root):
    with c.lock_file(root / "monitor.lock"):
        state = c.read_json(root / "monitor-state.json")
        now = time.time()
        latest = state.setdefault("latest", {})
        notify(root, state, "encrypted_backup_config", "ok" if encryption_configuration_valid(root) else "warning", now)
        try:
            sample = remote(root, "metrics")
            prior = latest.get("resources", {})
            previous = prior.get("network")
            current = sample.get("network")
            if previous and current and previous["interface"] == current["interface"]:
                elapsed = (c.parse_time(sample["at"]) - c.parse_time(prior["at"])).total_seconds()
                if 0 < elapsed <= 120 and current["rx_bytes"] >= previous["rx_bytes"] and current["tx_bytes"] >= previous["tx_bytes"]:
                    sample["network_rates"] = {k + "_bytes_per_second": (current[k + "_bytes"] - previous[k + "_bytes"]) / elapsed for k in ("rx", "tx")}
            latest["resources"] = sample
            state["last_resource_success"] = now
            notify(root, state, "collection", "ok", now)
            sustained = state.setdefault("sustained", {})
            for field, key, seconds in (("cpu_pct_including_iowait", "cpu", 300), ("memory_pct", "memory", 600)):
                high = sample.get(field) is not None and sample[field] >= 85
                crossed = c.sustained(sustained, key, high, now, seconds)
                if not high or crossed:
                    notify(root, state, key, "warning" if crossed else "ok", now)
            for field in ("disk_pct", "inode_pct"):
                notify(root, state, "ecs_" + field, "critical" if sample[field] >= 90 else "warning" if sample[field] >= 80 else "ok", now)
            c.append_log(root, "metrics", {"status": "ok", "metrics": sample})
        except (subprocess.SubprocessError, ValueError, OSError) as error:
            c.append_log(root, "metrics", {"status": "failed", "error": type(error).__name__})
            if now - state.get("last_resource_success", state.setdefault("started_at", now)) > 300:
                notify(root, state, "collection", "warning", now)
        disk = shutil.disk_usage(root)
        latest["nas_capacity"] = {"free_bytes": disk.free, "used_pct": 100 * disk.used / disk.total}
        p = latest["nas_capacity"]["used_pct"]
        notify(root, state, "nas_disk", "critical" if p >= 90 else "warning" if p >= 80 else "ok", now)
        last = c.read_json(root / "last-success.json")
        attempt = c.read_json(root / "attempt.json")
        if last:
            latest["backup"] = {k: last.get(k) for k in ("time", "snapshot_at", "bytes", "sha256", "verified", "source", "acknowledged", "completed_at")}
            latest["backup"]["age_hours"] = (c.utcnow() - c.snapshot_time(last)).total_seconds() / 3600
            notify(root, state, "backup_age", "critical" if latest["backup"]["age_hours"] > 54 else "ok", now)
            if last.get("snapshot_at"):
                try:
                    with c.lock_file(root / "pull.lock"):
                        last = c.read_json(root / "last-success.json")
                        acknowledge(root, last)
                except BlockingIOError:
                    pass
            notify(root, state, "backup_ack", "warning" if last.get("snapshot_at") and not last.get("acknowledged") else "ok", now)
        else:
            notify(root, state, "backup_age", "critical", now)
        if attempt.get("failure_event") and attempt.get("status") in ("failed", "running"):
            event = attempt["failure_event"]
            state.setdefault("events", {})["backup_failure"] = {"severity": "warning", "successes": 0, "event_id": event["id"], "since": event["at"]}
        else:
            notify(root, state, "backup_failure", "ok", now)
        month = c.utcnow().astimezone(c.CST).strftime("%Y-%m")
        drill = c.read_json(root / "drill-reports" / (month + ".json"))
        latest["restore_drill"] = drill or {"status": "pending", "month": month}
        notify(root, state, "restore_drill", "ok" if drill.get("status") == "passed" else "warning", now)
        if now - state.get("last_health_attempt", 0) >= 295:
            state["last_health_attempt"] = now
            try:
                sample = remote(root, "health")
                latest["service"] = sample
                bad = any(x["status"] != "running" or x["health"] in ("unhealthy", "unknown") for x in sample["containers"])
                notify(root, state, "containers", "critical" if bad else "ok", now)
                notify(root, state, "health_collection", "ok", now)
                counts = sample["http_5m"]
                requests, errors = counts["requests"], counts["errors_5xx"]
                notify(root, state, "http_metrics", "warning" if not counts["available"] or counts.get("truncated") else "ok", now)
                if counts["available"]:
                    notify(root, state, "http_5xx", "warning" if errors >= 10 or (requests >= 20 and errors / requests >= .05) else "ok", now)
                notify(root, state, "export_backlog", "warning" if sample["unconfirmed_exports"] else "ok", now)
                cleanup_state = sample.get("cleanup", {})
                if cleanup_state:
                    overdue = (c.utcnow() - c.parse_time(cleanup_state["at"])).total_seconds() > 30 * 3600
                    notify(root, state, "ecs_cleanup", "warning" if overdue else "ok", now)
            except (subprocess.SubprocessError, ValueError, OSError) as error:
                notify(root, state, "health_collection", "warning", now)
                c.append_log(root, "health", {"status": "ssh_failed", "error": type(error).__name__})
            for attempt_number in range(2):
                try:
                    public = fetch_public()
                    latest["public"] = {"at": c.iso(), **public}
                    notify(root, state, "public_https", "ok", time.time())
                    days = public["certificate_days"]
                    notify(root, state, "certificate", "critical" if days <= 7 else "warning" if days <= 14 else "ok", now)
                    break
                except Exception as error:
                    if attempt_number == 0:
                        time.sleep(30)
                    else:
                        notify(root, state, "public_https", "critical", time.time())
                        latest["public_attempt"] = {"at": c.iso(), "status": "failed", "error": type(error).__name__, "cause": "undetermined"}
            c.append_log(root, "health", {"status": "sampled", "service": latest.get("service"), "public": latest.get("public"), "backup": latest.get("backup")})
        if now - state.get("last_image_attempt", 0) >= 3600:
            state["last_image_attempt"] = now
            config = c.read_json(root / "config.json")
            probes = []
            for path in config.get("image_paths", []):
                try:
                    probes.append({"at": c.iso(), **probe_image(path)})
                except Exception as error:
                    probes.append({"at": c.iso(), "path": path, "status": "failed", "error": type(error).__name__})
            latest["images"] = probes
            if probes:
                notify(root, state, "image_probe", "warning" if any(x["status"] != 200 for x in probes) else "ok", now)
            c.append_log(root, "images", {"probes": probes, "observer": "NAS; not mobile acceptance"})
        state["at"] = c.iso()
        daily_state = c.read_json(root / "daily-state.json")
        if daily_state:
            overdue = (c.utcnow() - c.parse_time(daily_state["at"])).total_seconds() > 30 * 3600
            notify(root, state, "nas_daily_maintenance", "warning" if overdue else "ok", now)
        c.atomic_json(root / "monitor-state.json", state)
        return {"status": "recorded", "at": state["at"]}


def cleanup(root, apply=False):
    with c.lock_file(root / "pull.lock"):
        last = c.read_json(root / "last-success.json")
        preview = c.retention_preview(root, last, c.utcnow())
        preview["apply"] = apply
        c.append_log(root, "cleanup", preview)
        if apply:
            for item in preview["delete"]:
                proof = c.read_json(item["proof"])
                encrypted_path = proof.get("encrypted_archive")
                if encrypted_path:
                    try:
                        from . import encrypted_archive as encrypted
                    except ImportError:
                        import encrypted_archive as encrypted
                    config = c.read_json(root / "config.json").get("encrypted_backup", {})
                    if not config.get("enabled") or not c.STAMP.fullmatch(item["id"]):
                        raise ValueError("Encrypted retention configuration missing")
                    target = Path(config["target"])
                    encrypted.verify_target(target, config["mountpoint"], config["uuid"])
                    old_cipher = target / (item["id"] + ".tar.gz.aesgcm")
                    if str(old_cipher) != encrypted_path or old_cipher.is_symlink() or not old_cipher.is_file():
                        raise ValueError("Encrypted archive retention mismatch")
                    newest = target / (last.get("time", "") + ".tar.gz.aesgcm")
                    if (not c.STAMP.fullmatch(last.get("time", "")) or str(newest) != last.get("encrypted_archive")
                            or newest.is_symlink() or not newest.is_file()):
                        raise ValueError("Latest encrypted backup missing")
                    import tempfile
                    with tempfile.TemporaryDirectory(prefix="retention-check-", dir=root) as tmp:
                        restored = Path(tmp) / "latest.tar.gz"
                        encrypted.decrypt_file(newest, restored, (root / "backup-recovery.key").read_bytes())
                        if encrypted.sha256(restored) != last.get("sha256"):
                            raise ValueError("Latest encrypted backup invalid")
                archive = Path(item["archive"])
                restore = Path(item["restore"])
                if restore.exists():
                    shutil.rmtree(restore)
                archive.unlink()
                if encrypted_path:
                    old_cipher.unlink()
                Path(item["proof"]).unlink()
            for path in (root / "archives").glob("*.partial"):
                if not path.is_symlink() and c.STAMP.fullmatch(path.name[:-8]) and time.time() - path.stat().st_mtime > 7 * 86400:
                    c.append_log(root, "cleanup", {"partial_deleted": path.name})
                    path.unlink()
        return preview


def daily_observations(root, now):
    """Last 24 hours of sampled facts, never raw request/user payloads."""
    cutoff = now - dt.timedelta(hours=24)
    issues, metrics = [], []
    samples = 0
    categories = {"metrics", "health", "backup", "events", "images", "runner", "restore", "cleanup"}
    for path in sorted((Path(root) / "logs").glob("*.jsonl")):
        category = path.stem[11:]
        if path.is_symlink() or category not in categories:
            continue
        # Only current/previous local dates can intersect this rolling window.
        if path.name[:10] < cutoff.astimezone(c.CST).strftime("%Y-%m-%d"):
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                stamp = c.parse_time(row["at"])
            except (ValueError, KeyError, TypeError):
                issues.append({"category": category, "kind": "invalid_log_record"})
                continue
            if not cutoff <= stamp <= now:
                continue
            base = {"at": row["at"], "category": category}
            if row.get("status") in ("failed", "ssh_failed"):
                error_type = row.get("error")
                issue = {**base, "kind": "collection_or_job_failed",
                         "error_type": error_type if isinstance(error_type, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_.]{0,79}", error_type) else "redacted"}
                if row.get("action") in ("backup", "force-backup", "monitor", "cleanup-preview", "daily", "daily-due", "adopt-history"):
                    issue["action"] = row["action"]
                issues.append(issue)
            if category == "metrics":
                samples += 1
                if row.get("status") == "ok":
                    metrics.append(row["metrics"])
            elif category == "health":
                public = row.get("public") or {}
                if public and (public.get("status") != 200 or public.get("ready") != "ready"):
                    issues.append({**base, "kind": "public_probe_failed"})
                service = row.get("service") or {}
                if service.get("http_5m", {}).get("errors_5xx", 0):
                    issues.append({**base, "kind": "http_5xx_window", "errors": service["http_5m"]["errors_5xx"]})
                if any(x.get("status") != "running" or x.get("health") in ("unhealthy", "unknown") for x in service.get("containers", [])):
                    issues.append({**base, "kind": "container_unhealthy"})
            elif category == "events":
                issues.append({**base, "kind": "alert_transition", "key": row.get("key"), "severity": row.get("severity"), "transition": row.get("transition")})
            elif category == "images" and any(x.get("status") != 200 for x in row.get("probes", [])):
                issues.append({**base, "kind": "image_probe_failed"})
    cpu = [x["cpu_pct_including_iowait"] for x in metrics if "cpu_pct_including_iowait" in x]
    return {"window_start": c.iso(cutoff), "window_end": c.iso(now), "metrics_samples": samples,
            "cpu_mean_pct": sum(cpu) / len(cpu) if cpu else None, "cpu_max_pct": max(cpu) if cpu else None,
            "issues": issues, "application_log_scope": "sampled health/HTTP errors; raw application traces not collected"}


def daily(root):
    c.guard_directories(root, ("logs", "daily", "archives", "restore-drills", "image-cache"))
    with c.lock_file(root / "daily.lock"):
        cleanup(root, True)
        try:
            with c.lock_file(root / "image.lock"):
                for path in (root / "image-cache").glob("*.partial"):
                    if not path.is_symlink() and re.fullmatch(r"[a-f0-9]{64}\.partial", path.name) and time.time() - path.stat().st_mtime > 7 * 86400:
                        c.append_log(root, "cleanup", {"image_partial_deleted": path.name})
                        path.unlink()
        except BlockingIOError:
            pass
        now = c.utcnow()
        for path in (root / "logs").glob("*.jsonl"):
            try:
                date = dt.datetime.strptime(path.name[:10], "%Y-%m-%d").replace(tzinfo=c.CST)
            except ValueError:
                continue
            if not path.is_symlink() and (now - date).total_seconds() > 30 * 86400:
                path.unlink()
        state = c.read_json(root / "monitor-state.json")
        summary = {"at": c.iso(), "latest": state.get("latest", {}), "events": state.get("events", {}), "observations": daily_observations(root, now), "backup_interval_hours": 48}
        directory = root / "daily"
        c.atomic_json(directory / (now.astimezone(c.CST).strftime("%Y-%m-%d") + ".json"), summary)
        for path in directory.glob("*.json"):
            try:
                date = dt.datetime.strptime(path.stem, "%Y-%m-%d").replace(tzinfo=c.CST)
            except ValueError:
                continue
            if not path.is_symlink() and (now - date).days > 30:
                path.unlink()
        c.atomic_json(root / "daily-state.json", {"at": c.iso(), "status": "success"})
        return {"status": "daily_complete"}


def daily_due(root):
    now = c.utcnow().astimezone(c.CST)
    last = c.read_json(root / "daily-state.json")
    if now.hour < 4 or (last and c.parse_time(last["at"]).astimezone(c.CST).date() == now.date()):
        return {"status": "not_due"}
    return daily(root)


def adopt_history(root):
    """Validate recognized ordinary legacy archives before adding retention proofs."""
    c.guard_directories(root, ("history-check", "archives", "restore-drills", "logs"))
    results = []
    with c.lock_file(root / "pull.lock"):
        for archive in sorted((root / "archives").glob("*.tar.gz")):
            stamp = archive.name[:-7]
            restore = root / "restore-drills" / stamp
            proof = archive.with_name(stamp + ".verified.json")
            if proof.exists() or not c.STAMP.fullmatch(stamp) or archive.is_symlink() or restore.is_symlink() or not restore.is_dir():
                continue
            # Check the actual archive too; legacy unpacked contents alone are insufficient.
            check = root / "history-check" / stamp
            try:
                c.extract_safe(archive, check)
                manifest = c.verify_restore(check, ("ECS-formal", "ECS-debug"))
                if c.sha256(check / "manifest.json") != c.sha256(restore / "manifest.json"):
                    raise ValueError("Legacy restore evidence differs")
                record = {"verified": True, "sha256": c.sha256(archive), "time": stamp,
                          "snapshot_at": manifest.get("snapshot_at") or c.iso(c.snapshot_time({"time": stamp})),
                          "source": manifest["source"], "legacy": True}
                c.atomic_json(proof, record)
                results.append({"id": stamp, "status": "verified", "source": record["source"]})
            except Exception as error:
                results.append({"id": stamp, "status": "unrecognized", "error": type(error).__name__})
            finally:
                if check.exists() and not check.is_symlink():
                    shutil.rmtree(check)
        c.append_log(root, "cleanup", {"history_adoption": results})
    return results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("backup", "force-backup", "monitor", "cleanup-preview", "daily", "daily-due", "adopt-history"))
    parser.add_argument("--root", default=DEFAULT_ROOT)
    args = parser.parse_args()
    os.umask(0o077)
    root = Path(args.root).absolute()
    c.guard_directories(root, ("logs", "daily", "archives", "restore-drills", "monthly-drills", "drill-reports", "image-cache", "history-check"))
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    try:
        if args.action in ("backup", "force-backup"):
            result = backup(root, args.action == "force-backup")
        elif args.action == "monitor":
            result = monitor(root)
        elif args.action == "daily":
            result = daily(root)
        elif args.action == "daily-due":
            result = daily_due(root)
        elif args.action == "adopt-history":
            result = adopt_history(root)
        else:
            result = cleanup(root)
        print(json.dumps(result))
    except BlockingIOError:
        print(json.dumps({"status": "already_running"}))
    except Exception as error:
        c.append_log(root, "runner", {"status": "failed", "action": args.action, "error": type(error).__name__})
        print(json.dumps({"status": "failed", "error": type(error).__name__}), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
