"""Root-owned R2 adapter library. No CLI or default deployment authorization."""
import json
import os
from pathlib import Path
import time

import release_handover as gate
import r2_common as common
import tls_switch_0040_r2 as tls
import fullstack_rollback_0040_r2 as full
from recovery import require, fingerprint, write_once
from relay import Relay, transaction, protected
from transition import Probes, Transition

ACTIONS = {"maintenance":1, "drain":1, "capture":3, "candidate":3,
           "private":4, "publish":5, "preopen":None, "postopen":6, "abort":None}


def check_approval(auth, action, status, now):
    require(action in ACTIONS and auth.get("action") == action, "action mismatch")
    tls.validate_authorization(auth, post_open=action == "postopen")
    for key in ("plan_id", "bundle_sha256", "completed"):
        require(auth[key] == status[key], "stale approval")
    stages = status["completed"]
    allowed = {"preopen": (3,4,5), "abort": (1,2,3)}.get(action, (ACTIONS[action],))
    require(stages == list(full.STAGES[:len(stages)]) and len(stages) in allowed, "phase mismatch")
    require(0 < auth["expires"] - now <= 1800 and auth["issued"] <= now
            and auth["expires"] - auth["issued"] <= 1800, "approval expired")
    require(auth["release_reviewed"] is True and auth["security_gate_passed"] is True,
            "approval incomplete")


def execute(plan, action, answer=None):
    require(os.geteuid() == 0 and gate.PLAN.fullmatch(plan) and action in ACTIONS, "invalid context")
    root = gate.MANAGED_ROOT / plan
    with common.exclusive_lock(gate.RELEASES / "application-apply.lock"):
        status = gate.managed(plan, "status")
        manifest = gate.load_bundle(root, status["bundle_sha256"])
        ledger = json.loads(common.read_protected(root / "ledger.json"))
        records = gate.validate_ledger(manifest, ledger)
        auth = json.loads(common.read_protected(root / ("approve-" + action + ".json")))
        active = auth
        if action in ("capture","postopen") and time.time() >= auth["expires"]:
            active = protected(root / ("renew-" + action + ".json"))
            request = protected(root / "vault" / ("pending-" + action + ".json"))
            require(active.get("prior_sha256") == gate.digest(auth) and
                    active.get("request_sha256") == gate.digest(request)
                    and {k:v for k,v in active.items() if k not in ("issued","expires","prior_sha256","request_sha256")} ==
                        {k:v for k,v in auth.items() if k not in ("issued","expires")}, "unbound renewal")
        check_approval(active, action, status, time.time())
        require(auth["head"] == records[-1]["sha256"], "ledger changed")
        rollback = action in ("preopen","postopen","abort")
        if not rollback:
            require(gate.timestamp(manifest["window"]["start"]) <= gate.timestamp(gate.now())
                    <= gate.timestamp(manifest["window"]["end"]), "outside release window")
            gate.observe_stack(manifest,gate.run)
        gate.inventory(manifest)
        for key, artifact in manifest["artifacts"].items():
            require(common.sha256_file(gate.protected(Path(artifact["path"]))) == artifact["sha256"],
                    "artifact drift: " + key)
        for side in (("rollback",) if rollback else ("candidate","rollback")):
            for iid in manifest["images"][side].values():
                require(gate.run(["docker","image","inspect","--format","{{.Id}}",iid]).strip()==iid,
                        "missing local image")
        receipts = root / "transitions"
        vault = root / "vault"
        for folder in (receipts, vault):
            common.ensure_directory(folder)
        docker,probe,stages = tls.DockerCLI(),Probes(),tls.ReleaseStatus()
        if action == "abort":
            require(not (receipts / "candidate-started.json").exists(), "use the preopen rollback")
        if action == "preopen":
            require(not (receipts / "publish-done.json").exists(), "public access already opened")
        controller = tls.TlsController(manifest,docker=docker,observe=tls.ReadonlyTlsObserver(),
                    probe=probe,stages=stages,receipt_dir=receipts,enforce_permissions=True)
        remote = Relay(vault, auth, manifest, records)
        runner = Transition(controller,docker,full.ComposeCLI(),probe,stages,manifest,receipts,
                            gate.RELEASES.parent/"data",vault,remote)
        def perform(snapshot):
            return dispatch(action, runner, manifest, records, auth, remote, receipts, snapshot)
        return transaction(receipts, remote, runner, perform, answer)


def dispatch(action, runner, manifest, records, auth, remote, receipts, snapshot=None):
    if action == "abort":
        return runner.abort_before_switch(auth)
    if action == "maintenance":
        return runner.tls.maintenance()
    if action == "drain":
        return {"drained":runner.pause()}
    official = records[2]["evidence"]["nas_backup"]
    if action in ("capture","candidate"):
        require(gate.candidate_checks(manifest,records)["passed"] is True, "apply checks failed")
    if action == "capture":
        require(runner.stopped(), "not drained")
        row = runner.backup.finish(snapshot) if snapshot else runner.backup.snapshot()
        require(row["revision"] == official["revision"] and
                row["referenced_uploads"] == official["referenced_uploads"], "backup inventory changed")
        return {"official":official,"local":row}
    link = json.loads(common.read_protected(receipts / "capture-done.json"))["evidence"]
    require(link["official"] == official, "final backup changed")
    final = link["local"]
    remote.confirm(final)
    require(final["plan_id"] == manifest["plan_id"], "wrong recovery plan")
    if action == "candidate":
        return runner.candidate(final)
    if action == "private":
        runner.stack._verify_backup(final)
        require(fingerprint(runner.data) == final["sha256"], "private data drift")
        return runner.tls.private()
    if action == "publish":
        return runner.open(final)
    require(action in ("preopen","postopen"), "unsupported action")
    if action == "postopen":
        require(auth.get("post_open_authorized") is True and auth.get("difference_plan","").strip(),
                "separate post-open reconciliation authorization required")
        runner.stack._verify_backup(final)
        if not snapshot:
            runner.tls.rollback_to_maintenance(auth)
            runner.backup.pause(auth)
            runner.backup.protect(manifest["plan_id"],auth)
            raise ValueError("protection requires a separate NAS confirmation")
        runner.tls._verify_state(manifest["images"]["rollback"]["tls"],
                                 runner.tls.configs["maintenance"], "maintenance")
        full._check_maintenance(runner.probe, runner.stack.marker)
        runner.backup.boundary = snapshot["sha256"]
        runner.backup.protected = runner.backup.finish(snapshot)
        write_once(receipts / "postopen-consuming.json", dict(id=snapshot["id"], approval=gate.digest(auth)))
        return runner.rollback(final,auth,after=True,difference=auth["difference_plan"])
    return runner.rollback(final,auth,after=False)

