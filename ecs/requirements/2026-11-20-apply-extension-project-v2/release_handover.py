"""File-based release coordination. All service operations stay in existing wrappers."""

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


STAGES = ("preflight", "maintenance", "backup", "stack_ready", "tls_ready", "published")
ARTIFACTS = (
    "plan", "api_import", "web_import", "source_verification", "compose",
    "web_nginx", "web_site", "tls_maintenance", "tls_private", "tls_switch",
    "tls_rollback", "previous_compose", "previous_release_entry", "release_entry",
    "renewal_receipt",
)
DIGEST = re.compile(r"[a-f0-9]{64}")
IMAGE = re.compile(r"sha256:[a-f0-9]{64}")
PLAN = re.compile(r"\d{8}T\d{6}Z")
MAX_AGE = 300
MANAGED_ROOT = Path("/opt/benchshop-handover")
RELEASES = Path("/opt/benchshop-production/releases")
TRANSITION_0039 = ("20261115_0038", "20261118_0039")


def timestamp(value):
    value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value.utcoffset() is None:
        raise ValueError("Timestamp must have a timezone")
    return value


def now():
    return datetime.now(timezone.utc).isoformat()


def actor():
    if os.name == "posix":
        import pwd
        return pwd.getpwuid(os.geteuid()).pw_name
    return getpass.getuser()


def protected(path):
    path = plain_path(path)
    if os.name != "posix":
        raise ValueError("Managed entry requires Linux ownership checks")
    for part in (path, *path.parents):
        info = part.stat()
        if info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError("Managed path must be root-owned and not group/other writable")
    return path


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def read(path):
    return json.loads(Path(path).read_bytes())


def plain_path(path):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink():
            raise ValueError("Symlink path rejected")
    return path


def atomic_write(path, value):
    path = plain_path(path)
    fd, temporary = tempfile.mkstemp(prefix=".receipt-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(encoded(value))
            stream.flush()
            os.fsync(stream.fileno())
        # Preserve an explicitly granted read-only group/public view across updates.
        if path.exists():
            os.chmod(temporary, path.stat().st_mode & 0o777)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


@contextmanager
def locked(directory):
    directory = plain_path(directory)
    lock = directory / ".handover.lock"
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        os.close(fd)
        yield
    finally:
        lock.unlink()


def manifest_errors(manifest):
    errors = []
    if not isinstance(manifest, dict):
        return ["manifest must be an object"]
    def require(ok, message):
        if not ok:
            errors.append(message)
    require(manifest.get("schema") == 1, "schema must be 1")
    require(bool(PLAN.fullmatch(str(manifest.get("plan_id", "")))), "invalid plan_id")
    require(manifest.get("wechat_enabled") is False, "WeChat must remain disabled")
    require(bool(re.fullmatch(r"[a-z0-9.-]+", str(manifest.get("host", "")))), "invalid host")
    for key in ("previous_revision", "revision"):
        require(bool(re.fullmatch(r"[a-zA-Z0-9_]+", str(manifest.get(key, "")))), "missing " + key)
    try:
        require(timestamp(manifest["window"]["start"]) < timestamp(manifest["window"]["end"]),
                "window end must follow start")
    except (KeyError, TypeError, ValueError, AttributeError):
        errors.append("window requires timezone-aware start/end")
    for service in ("api", "web"):
        for version in ("previous", "candidate"):
            require(bool(IMAGE.fullmatch(str(manifest.get("images", {}).get(version, {}).get(service, "")))),
                    f"missing {version} {service} image")
    for role in ("application", "tls"):
        users = manifest.get("executors", {}).get(role)
        require(isinstance(users, list) and bool(users) and all(isinstance(u, str) and u for u in users),
                "missing executor identities for " + role)
    require(bool(re.fullmatch(r"[a-zA-Z0-9-]+", str(manifest.get("maintenance_marker", "")))),
            "missing maintenance_marker")
    for key in ARTIFACTS:
        item = manifest.get("artifacts", {}).get(key, {})
        require(bool(DIGEST.fullmatch(str(item.get("sha256", "")))), "missing artifact SHA-256 " + key)
        path = str(item.get("path", ""))
        require(path.startswith(("/opt/benchshop-production/releases/",
                                 "/opt/benchshop-production/deploy/ecs-web/",
                                 "/usr/local/bin/benchshop-")) and ".." not in Path(path).parts,
                "invalid protected artifact path " + key)
        require(item.get("owner") == "root" and item.get("mode") in ("0600", "0644", "0700", "0755"),
                "invalid protected artifact ownership/mode " + key)
    require(set(manifest.get("artifacts", {})) == set(ARTIFACTS), "artifact inventory must match the fixed allowlist")
    try:
        require(timestamp(manifest["certificate_expires_at"]) > timestamp(manifest["window"]["end"]),
                "certificate expires before window ends")
    except (KeyError, TypeError, ValueError, AttributeError):
        errors.append("missing certificate expiry")
    return errors


def pack(manifest, output):
    errors = manifest_errors(manifest)
    if errors:
        raise ValueError("\n".join(errors))
    output = plain_path(output)
    output.mkdir(mode=0o700)
    atomic_write(output / "handover.json", manifest)
    atomic_write(output / "ledger.json", {"bundle_sha256": digest(manifest), "receipts": []})
    return {"plan_id": manifest["plan_id"], "bundle_sha256": digest(manifest)}


def load_bundle(directory, expected):
    if not DIGEST.fullmatch(expected):
        raise ValueError("An independently verified bundle SHA-256 is required")
    manifest = read(plain_path(Path(directory) / "handover.json"))
    if digest(manifest) != expected:
        raise ValueError("Handover bundle SHA-256 mismatch")
    errors = manifest_errors(manifest)
    if errors:
        raise ValueError("\n".join(errors))
    return manifest


def parse_verify(text):
    values = dict(re.findall(r"(\w+)=([^\s]+)", text))
    return {key: values.get(key) for key in
            ("source_evidence", "compose_match", "current_api_id", "current_web_id")}


def parse_db(text):
    return dict(re.findall(r"(?m)^(integrity|alembic_revision|foreign_key_violations):\s*(\S+)", text))


def check(manifest, evidence, stage, receipts=(), at=None):
    """Return every failed check, without authorizing or executing a release action."""
    errors = []
    at = timestamp(at or now())
    def require(ok, message):
        if not ok:
            errors.append(message)
    require(evidence.get("plan_id") == manifest["plan_id"], "evidence plan_id differs")
    require(evidence.get("bundle_sha256") == digest(manifest), "evidence bundle SHA-256 differs")
    require(at <= timestamp(manifest["window"]["end"]), "authorized window has expired")
    try:
        observed = timestamp(evidence["observed_at"])
        require(0 <= (at - observed).total_seconds() <= MAX_AGE, "evidence stale or from the future")
        if stage != "preflight":
            require(timestamp(manifest["window"]["start"]) <= observed <= at <= timestamp(manifest["window"]["end"]),
                    "stage outside authorized window")
            require(observed >= timestamp(receipts[-1]["recorded_at"]), "evidence predates preceding receipt")
    except (KeyError, ValueError, TypeError, AttributeError, IndexError):
        errors.append("invalid evidence timestamp or missing preceding receipt")
    verify = parse_verify(evidence.get("verify_output", ""))
    require(verify["source_evidence"] == "True", "source evidence missing")
    require(verify["compose_match"] == "True", "Compose drift")
    version = "previous" if STAGES.index(stage) < STAGES.index("stack_ready") else "candidate"
    for service in ("api", "web"):
        require(verify["current_" + service + "_id"] == manifest["images"][version][service],
                service + " runtime image mismatch")
    db = parse_db(evidence.get("db_output", ""))
    require(db.get("integrity") == "ok" and db.get("foreign_key_violations") == "0",
            "database integrity check failed")
    require(db.get("alembic_revision") == manifest["previous_revision" if version == "previous" else "revision"],
            "database revision mismatch")
    files = evidence.get("artifacts", {})
    for name in ARTIFACTS:
        require(files.get(name) == manifest["artifacts"][name], "artifact mismatch or unavailable " + name)
    expected_tls = {
        "preflight": "tls_rollback", "maintenance": "tls_maintenance", "backup": "tls_maintenance",
        "stack_ready": "tls_maintenance", "tls_ready": "tls_private", "published": "tls_switch",
    }[stage]
    tls = evidence.get("tls", {})
    expected_sha = manifest["artifacts"][expected_tls]["sha256"]
    require(tls.get("host_sha256") == tls.get("container_sha256") == expected_sha,
            "TLS configuration digest mismatch")
    require(tls.get("loaded_current") is True, "TLS load evidence missing")
    probes = evidence.get("public", {})
    maintenance = stage in ("maintenance", "backup", "stack_ready", "tls_ready")
    for route in ("/", "/admin/", "/api/v1/ready"):
        expected_probe = {"code": 503, "marker": manifest["maintenance_marker"]} if maintenance else {"code": 200, "marker": ""}
        require(probes.get(route) == expected_probe, "public probe mismatch " + route)
    if stage in ("maintenance", "backup"):
        require(evidence.get("api_running") is False and evidence.get("web_running") is False,
                "previous API/Web must both be stopped")
        require(evidence.get("writers_paused") is True and evidence.get("requests_drained") is True,
                "writer pause/drain attestation missing")
    if stage == "maintenance":
        try:
            stop = timestamp(evidence["stopped_at"])
            require(max(timestamp(manifest["window"]["start"]), timestamp(receipts[-1]["recorded_at"])) <= stop <= observed,
                    "stop boundary outside maintenance window")
        except (KeyError, ValueError, TypeError, AttributeError, UnboundLocalError, IndexError):
            errors.append("stop boundary missing")
    if stage == "backup":
        nas, ecs = evidence.get("nas_backup", {}), evidence.get("ecs_backup", {})
        if (manifest["previous_revision"], manifest["revision"]) == TRANSITION_0039:
            try:
                stack, snapshot_at = evidence["stopped_stack"], timestamp(nas["snapshot_at"])
                require(set(stack) == {"api", "web"} and all(
                    len(entry) == 4 and re.fullmatch(r"[a-f0-9]{64}", entry[0]) and entry[3] == "false"
                    and timestamp(entry[1]) <= min(snapshot_at, timestamp(entry[2])) <= observed
                    and timestamp(entry[2]) <= observed for entry in stack.values()),
                    "stopped stack lifecycle evidence missing or restart newer than backup")
                # The isolated export can temporarily start the old API while Web stays stopped.
                require(timestamp(stack["web"][2]) <= snapshot_at, "Web was running after the final snapshot")
            except (KeyError, ValueError, TypeError, AttributeError, IndexError, UnboundLocalError):
                errors.append("invalid stopped stack lifecycle evidence")
        for key in ("id", "sha256", "snapshot_at", "revision", "bytes", "referenced_uploads"):
            require(key in nas and nas[key] == ecs.get(key), "backup receipt mismatch " + key)
        require(bool(re.fullmatch(r"\d{8}T\d{12}Z", str(nas.get("id", "")))), "invalid backup identity")
        require(nas.get("time") == nas.get("id") and bool(DIGEST.fullmatch(str(nas.get("sha256", "")))),
                "invalid NAS backup digest/time")
        require(nas.get("verified") is True and nas.get("acknowledged") is True and ecs.get("sha256_verified") is True,
                "backup not verified/acknowledged at both ends")
        require(nas.get("source") == "ECS-formal" and nas.get("revision") == manifest["previous_revision"]
                and nas.get("api_image") == manifest["images"]["previous"]["api"], "backup source mismatch")
        require(nas.get("quick_check") == "ok" and nas.get("foreign_key_errors") == 0
                and isinstance(nas.get("files_verified"), int) and nas["files_verified"] > 0,
                "backup integrity or manifest verification missing")
        try:
            stop = next(r["evidence"]["stopped_at"] for r in receipts if r["stage"] == "maintenance")
            require(timestamp(stop) < timestamp(nas["snapshot_at"]) <= observed,
                    "backup snapshot predates stop or lies in the future")
        except (KeyError, ValueError, TypeError, AttributeError, StopIteration, UnboundLocalError):
            errors.append("backup snapshot/stop timestamp invalid")
    if stage in ("stack_ready", "tls_ready", "published"):
        require(evidence.get("wechat_enabled") is False, "WeChat disabled check missing")
        require(evidence.get("api_running") is True and evidence.get("web_running") is True,
                "candidate stack not running")
    if stage == "stack_ready":
        require(evidence.get("application_ready") is True, "loopback application not ready")
    if stage == "tls_ready":
        private = evidence.get("private_https", {})
        require(private.get("location") == "tls-container-loopback" and private.get("verified_certificate") is True
                and private.get("homepage") == 200 and private.get("api_ready") == 200,
                "private HTTPS verification attestation missing")
        require(private.get("plan_id") == manifest["plan_id"] and private.get("bundle_sha256") == digest(manifest),
                "private HTTPS attestation belongs to another plan")
        try:
            verified_at = timestamp(private["observed_at"])
            require(timestamp(receipts[-1]["recorded_at"]) <= verified_at <= observed
                    and (at - verified_at).total_seconds() <= MAX_AGE,
                    "private HTTPS attestation stale or out of order")
        except (KeyError, ValueError, TypeError, AttributeError, IndexError, UnboundLocalError):
            errors.append("private HTTPS attestation timestamp missing")
    if stage == "published":
        require(tls.get("routes") == {"/": "http://web:8080", "/api/": "http://api:8001"},
                "active TLS upstream mismatch")
        require(evidence.get("public_ready") is True, "public API is not ready")
    return errors


def validate_ledger(manifest, ledger):
    if ledger.get("bundle_sha256") != digest(manifest):
        raise ValueError("Ledger belongs to a different bundle")
    previous, accepted = None, []
    for index, receipt in enumerate(ledger["receipts"]):
        if index >= len(STAGES) or receipt["stage"] != STAGES[index]:
            raise ValueError("Receipt stages out of order")
        body = {k: v for k, v in receipt.items() if k != "sha256"}
        if receipt["sha256"] != digest(body) or receipt["previous_sha256"] != previous:
            raise ValueError("Receipt chain mismatch")
        if receipt["plan_id"] != manifest["plan_id"] or receipt["bundle_sha256"] != digest(manifest):
            raise ValueError("Receipt plan mismatch")
        role = "tls" if receipt["stage"] == "tls_ready" else "application"
        if receipt["actor"] not in manifest["executors"][role]:
            raise ValueError("Receipt actor is outside the assigned role")
        errors = check(manifest, receipt["evidence"], receipt["stage"], accepted, receipt["recorded_at"])
        if errors:
            raise ValueError("\n".join(errors))
        previous = receipt["sha256"]
        accepted.append(receipt)
    return accepted


def record(directory, expected, stage, evidence):
    with locked(directory):
        manifest = load_bundle(directory, expected)
        ledger = read(plain_path(Path(directory) / "ledger.json"))
        receipts = validate_ledger(manifest, ledger)
        # A retry of the same evidence succeeds without duplicating a transition.
        if receipts and receipts[-1]["stage"] == stage and receipts[-1]["evidence"] == evidence:
            return receipts[-1]
        if len(receipts) >= len(STAGES) or stage != STAGES[len(receipts)]:
            raise ValueError("Stage out of order")
        executor = actor()
        role = "tls" if stage == "tls_ready" else "application"
        if executor not in manifest["executors"][role]:
            raise ValueError("Current user is outside the assigned executor role")
        recorded = now()
        errors = check(manifest, evidence, stage, receipts, recorded)
        if errors:
            raise ValueError("\n".join(errors))
        receipt = {"plan_id": manifest["plan_id"], "bundle_sha256": expected, "stage": stage,
                   "actor": executor, "recorded_at": recorded, "evidence": evidence,
                   "previous_sha256": receipts[-1]["sha256"] if receipts else None}
        receipt["sha256"] = digest(receipt)
        ledger["receipts"].append(receipt)
        atomic_write(Path(directory) / "ledger.json", ledger)
        return receipt


def run(args):
    return subprocess.check_output(args, text=True, timeout=45)


def collect(manifest):
    """Run only existing read-only entry points. Store explicit observation failures."""
    import pwd
    evidence = {"plan_id": manifest["plan_id"], "bundle_sha256": digest(manifest),
                "observed_at": now(), "artifacts": {}, "collection_errors": []}
    def observe(key, operation):
        try:
            evidence[key] = operation()
        except (OSError, ValueError, KeyError, StopIteration, subprocess.SubprocessError):
            evidence["collection_errors"].append(key)
    observe("verify_output", lambda: run(["sudo", "-n", "/usr/local/bin/benchshop-release", "verify", manifest["plan_id"]]))
    observe("db_output", lambda: run(["sudo", "-n", "/usr/local/bin/benchshop-ctl", "db-info"]))
    observe("ps_output", lambda: run(["sudo", "-n", "/usr/local/bin/benchshop-ctl", "ps"]))
    if "ps_output" in evidence:
        for service in ("api", "web"):
            evidence[service + "_running"] = bool(re.search(r"(?m)^benchshop-production-" + service + r"-1\s",
                                                           evidence["ps_output"]))
    def tls():
        report = json.loads(run(["sudo", "-n", "/usr/local/bin/benchshop-readonly"]))
        digests = report["tls_config_digests"]
        config = next(f for f in digests["files"] if f["path"] == "/etc/nginx/conf.d/default.conf")
        routes = {loc["path"]: loc["proxy_pass"] for server in report["tls_effective_rules"]["servers"]
                  if "8443 ssl" in server["listen"] for loc in server["locations"] if "proxy_pass" in loc}
        return {"host_sha256": config["host_sha256"], "container_sha256": config["container_sha256"],
                "loaded_current": digests["load_evidence"]["loaded_current"], "routes": routes}
    observe("tls", tls)
    for name, item in manifest["artifacts"].items():
        try:
            path = plain_path(item["path"])
            stat = path.stat()
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            evidence["artifacts"][name] = {"path": item["path"], "sha256": actual,
                                          "owner": pwd.getpwuid(stat.st_uid).pw_name,
                                          "mode": f"{stat.st_mode & 0o7777:04o}"}
        except (OSError, ValueError, KeyError):
            evidence["collection_errors"].append("artifact " + name)
    def curl(path, base=None):
        return run(["curl", "-fsS", "--noproxy", "*", "--max-time", "10",
                    "-H", "Host: " + manifest["host"], (base or "https://" + manifest["host"]) + path])
    def public():
        result = {}
        for route in ("/", "/admin/", "/api/v1/ready"):
            text = run(["curl", "-sS", "--noproxy", "*", "--max-time", "10", "-o", "/dev/null",
                        "-w", "%{http_code}|%header{x-benchshop-maintenance}", "https://" + manifest["host"] + route])
            code, marker = text.split("|")
            result[route] = {"code": int(code), "marker": marker}
        return result
    observe("public", public)
    observe("wechat_enabled", lambda: json.loads(curl("/api/v1/auth/wechat/available", "http://127.0.0.1:8081"))["enabled"])
    observe("application_ready", lambda: "<html" in curl("/", "http://127.0.0.1:8081").lower()
            and json.loads(curl("/api/v1/ready", "http://127.0.0.1:8081"))["status"] == "ready")
    if evidence.get("public", {}).get("/api/v1/ready", {}).get("code") == 200:
        observe("public_ready", lambda: json.loads(curl("/api/v1/ready"))["status"] == "ready")
    return evidence


def attach(evidence, supplement):
    """Append operator/backup attestations without replacing collected observations."""
    allowed = {"writers_paused", "requests_drained", "stopped_at", "nas_backup", "ecs_backup", "private_https"}
    if not isinstance(supplement, dict) or set(supplement) - allowed or set(supplement) & set(evidence):
        raise ValueError("Supplement contains observations or unsupported fields")
    return {**evidence, **supplement}


def stopped_stack():
    state = run(["docker", "inspect", "--format", "{{.Id}} {{.State.StartedAt}} {{.State.FinishedAt}} {{.State.Running}}",
                 "benchshop-production-api-1", "benchshop-production-web-1"])
    return dict(zip(("api", "web"), map(str.split, state.splitlines()), strict=True))


def apply_gate(manifest, receipts):
    """Recheck the recorded final backup and live stop boundary before 0039 apply."""
    def reject(message):
        return {"passed": False, "errors": [message]}

    if (manifest["previous_revision"], manifest["revision"]) != TRANSITION_0039:
        return reject("No reviewed apply transition for these revisions")
    if [item["stage"] for item in receipts] != list(STAGES[:3]):
        return reject("Apply requires recorded preflight, maintenance and backup, with stack_ready pending")
    artifacts = manifest["artifacts"]
    plan_path = RELEASES / "plans" / (manifest["plan_id"] + ".json")
    plan_bytes = protected(plan_path).read_bytes()
    if hashlib.sha256(plan_bytes).hexdigest() != artifacts["plan"]["sha256"]:
        return reject("Release plan artifact mismatch")
    plan = json.loads(plan_bytes)
    active_compose = RELEASES / "compose.ecs.yml"
    plan_compose_value = plan.get("compose_ecs_path")
    plan_compose = active_compose
    if plan_compose_value and plan_compose_value != active_compose.as_posix():
        if not isinstance(plan_compose_value, str) or not plan_compose_value.startswith(
                (RELEASES / "templates").as_posix() + "/"):
            return reject("Approved Compose is outside the templates directory")
        plan_compose = Path(plan_compose_value)
    if plan.get("compose_ecs_sha256") != artifacts["compose"]["sha256"]:
        return reject("Approved Compose digest mismatch")
    previous_compose = plan.get("previous_compose_ecs_path")
    previous_compose_sha = plan.get("previous_compose_ecs_sha256")
    if plan_compose != active_compose and not (previous_compose and previous_compose_sha):
        return reject("Template plan requires a previous Compose path and digest")
    if previous_compose and previous_compose != active_compose.as_posix():
        return reject("Previous Compose baseline path mismatch")
    if previous_compose_sha and hashlib.sha256(protected(active_compose).read_bytes()).hexdigest() != previous_compose_sha:
        return reject("Previous Compose baseline digest mismatch")
    web_config = RELEASES.parent / "deploy" / "ecs-web"
    expected = {"plan": plan_path, "compose": plan_compose,
                "release_entry": Path("/usr/local/bin/benchshop-release"),
                "web_nginx": web_config / "nginx.conf", "web_site": web_config / "site.conf"}
    for key, path in expected.items():
        if artifacts[key]["path"] != path.as_posix():
            return reject(key + " does not match the path used by the release entry")
        protected(path)
    if plan.get("image_source") != "offline" or plan.get("verification_sha256") != artifacts["source_verification"]["sha256"]:
        return reject("Approved source verification digest mismatch")
    for service in ("api", "web"):
        if plan.get(f"{service}_image_id") != manifest["images"]["candidate"][service]:
            return reject(f"Approved candidate {service.upper()} identity mismatch")
        if plan.get(f"previous_{service}_id") != manifest["images"]["previous"][service]:
            return reject(f"Approved previous {service.upper()} identity mismatch")
        item = artifacts[f"{service}_import"]
        receipt_bytes = protected(Path(item["path"])).read_bytes()
        if hashlib.sha256(receipt_bytes).hexdigest() != item["sha256"]:
            return reject(f"Approved {service.upper()} import receipt digest mismatch")
        receipt = json.loads(receipt_bytes)
        if (receipt.get("service"), receipt.get("image_id"), receipt.get("source_image_id")) != (
                service, plan[f"{service}_image_id"], plan[f"{service}_source_image_id"]):
            return reject(f"Approved {service.upper()} import receipt identity mismatch")

    evidence = collect(manifest)
    final_backup = receipts[-1]["evidence"]
    stamp = final_backup["nas_backup"]["id"]  # validate_ledger checks identity and format.
    try:
        ecs_backup = json.loads(run(["sudo", "-n", "/usr/local/bin/benchshop-ctl", "backup-verify", stamp]))
    except (OSError, ValueError, subprocess.SubprocessError):
        return reject("ECS final backup could not be reverified")
    evidence = attach(evidence, {key: final_backup[key] for key in ("writers_paused", "requests_drained", "nas_backup")})
    evidence["ecs_backup"] = ecs_backup
    try:
        evidence["stopped_stack"] = stopped_stack()
    except (OSError, ValueError, subprocess.SubprocessError):
        return reject("Stopped stack lifecycle could not be observed")
    errors = check(manifest, evidence, "backup", receipts[:-1])
    if evidence["stopped_stack"] != final_backup["stopped_stack"]:
        errors.append("Previous API/Web lifecycle changed after the final backup receipt")
    return {"passed": not errors, "errors": errors}


def managed(plan_id, operation, stage=None, confirm=False):
    """Fixed-path adapter for the existing benchshop-release sudo entry."""
    if not PLAN.fullmatch(plan_id):
        raise ValueError("Invalid managed plan ID")
    directory = protected(MANAGED_ROOT / plan_id)
    expected = read(protected(directory / "anchor.json"))["bundle_sha256"]
    protected(directory / "handover.json")
    protected(directory / "ledger.json")
    manifest = load_bundle(directory, expected)
    if manifest["plan_id"] != plan_id:
        raise ValueError("Managed directory and plan ID differ")
    receipts = validate_ledger(manifest, read(directory / "ledger.json"))
    if operation == "apply-gate":
        return apply_gate(manifest, receipts)
    if operation == "status":
        return {"plan_id": plan_id, "bundle_sha256": expected,
                "completed": [r["stage"] for r in receipts],
                "next": STAGES[len(receipts)] if len(receipts) < len(STAGES) else None}
    if stage not in STAGES:
        raise ValueError("A known stage is required")
    if operation == "record" and not confirm:
        raise ValueError("Record requires --confirm")
    if operation == "record" and receipts and receipts[-1]["stage"] == stage:
        return receipts[-1]
    observed = collect(manifest)
    if stage == "backup" and (manifest["previous_revision"], manifest["revision"]) == TRANSITION_0039:
        observed["stopped_stack"] = stopped_stack()
    supplement = directory / "supplements" / (stage + ".json")
    if supplement.exists():
        observed = attach(observed, read(protected(supplement)))
    if operation == "record":
        # Persist the receipt and collected evidence in one atomic ledger update.
        return record(directory, expected, stage, observed)
    errors = check(manifest, observed, stage, receipts)
    if len(receipts) >= len(STAGES) or stage != STAGES[len(receipts)]:
        errors.append("Stage out of order")
    return {"passed": not errors, "errors": errors, "collection_errors": observed["collection_errors"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    package = sub.add_parser("pack")
    package.add_argument("manifest", type=Path)
    package.add_argument("directory", type=Path)
    command = sub.add_parser("managed")
    command.add_argument("plan_id")
    command.add_argument("operation", choices=("check", "record", "status", "apply-gate"))
    command.add_argument("stage", choices=STAGES, nargs="?")
    command.add_argument("--confirm", action="store_true")
    for action in ("check", "record", "status", "collect"):
        command = sub.add_parser(action)
        command.add_argument("directory", type=Path)
        command.add_argument("--sha256", required=True)
        if action in ("check", "record"):
            command.add_argument("stage", choices=STAGES)
            command.add_argument("evidence", type=Path)
        if action == "collect":
            command.add_argument("--supplement", type=Path,
                                 help="Writer/drain/private HTTPS attestations and existing backup receipts")
    args = parser.parse_args()
    try:
        if args.action == "pack":
            result = pack(read(args.manifest), args.directory)
        elif args.action == "managed":
            result = managed(args.plan_id, args.operation, args.stage, args.confirm)
        else:
            manifest = load_bundle(args.directory, args.sha256)
            if args.action == "collect":
                result = collect(manifest)
                if args.supplement:
                    result = attach(result, read(args.supplement))
            elif args.action == "record":
                result = record(args.directory, args.sha256, args.stage, read(args.evidence))
            else:
                receipts = validate_ledger(manifest, read(plain_path(args.directory / "ledger.json")))
                if args.action == "check":
                    errors = check(manifest, read(args.evidence), args.stage, receipts)
                    if len(receipts) >= len(STAGES) or args.stage != STAGES[len(receipts)]:
                        errors.append("Stage out of order")
                    result = {"passed": not errors, "errors": errors}
                else:
                    result = {"plan_id": manifest["plan_id"], "completed": [r["stage"] for r in receipts],
                              "next": STAGES[len(receipts)] if len(receipts) < len(STAGES) else None}
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1 if result.get("passed") is False else 0
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        parser.exit(1, f"Handover rejected: {exc}\n")


if __name__ == "__main__":
    raise SystemExit(main())
