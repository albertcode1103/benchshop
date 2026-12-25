"""R2 durable backup challenge/response, called underneath the production apply lock."""
import json
from pathlib import Path

import exchange
import r2_common as common
import release_handover as gate
from recovery import fingerprint, require, write_once


class Pending(Exception):
    """A durable wait. No failed or consumed record is emitted."""


def protected(path):
    return json.loads(common.read_protected(path))


def cross_check(request, response):
    stamp = response["proof"]["id"]
    require(exchange.STAMP.fullmatch(stamp), "NAS archive id")
    ecs = json.loads(gate.run(["sudo", "-n", "/usr/local/bin/benchshop-ctl", "backup-verify", stamp]))
    received = protected(Path("/opt/benchshop-production-backups") / (stamp + ".received.json"))
    return exchange.verify(request, response, ecs, received)


class Relay:
    def __init__(self, vault, auth, manifest, records):
        self.vault = vault
        self.context = dict(action=auth["action"], head=auth["head"], approval=gate.digest(auth),
                            bundle_sha256=auth["bundle_sha256"], candidate_api=manifest["images"]["candidate"]["api"])
        self.plan = manifest["plan_id"]
        self.action = auth["action"]
        self.official = exchange.compact(records[2]["evidence"]["nas_backup"]) if len(records) >= 3 else None
        self.path = vault / ("pending-" + self.action + ".json")
        self.ack = vault / ("ack-" + self.action + ".json")

    def check_wait(self, data, stopped):
        req = protected(self.path)
        require(self.action in ("capture", "postopen") and req["official"] == self.official
                and all(req[k] == v for k,v in self.context.items()), "stale recovery request")
        row = req["snapshot"]
        require(row["plan_id"] == self.plan and exchange.STAMP.fullmatch(row["id"]), "stale snapshot")
        require(stopped() and req["stopped"] == gate.stopped_stack(), "stopped lifecycle changed")
        backup = self.vault / row["id"] / "data"
        require(backup.resolve() == backup and fingerprint(backup) == row["sha256"] == fingerprint(data),
                "stopped data changed")
        return req

    def accept(self, answer, data, stopped):
        req = self.check_wait(data, stopped)
        cross_check(req, answer)
        self.check_wait(data, stopped)
        write_once(self.ack, answer)
        return dict(accepted=True, request_sha256=exchange.digest(req))

    def confirm(self, row):
        # Subsequent stages must revalidate the original capture, not their own authorization.
        req = protected(self.vault / "pending-capture.json")
        expected = dict(row)
        require(expected.pop("acknowledged", None) is True and req["snapshot"] == expected
                and expected["plan_id"] == self.plan and req["action"] == "capture"
                and req["bundle_sha256"] == self.context["bundle_sha256"]
                and req["official"] == self.official, "wrong final snapshot")
        return cross_check(req, protected(self.vault / "ack-capture.json"))

    def __call__(self, src, row):
        require(self.action in ("capture", "postopen") and self.official and row["plan_id"] == self.plan
                and src == self.vault / row["id"] / "data", "wrong outbox")
        req = dict(self.context, stopped=gate.stopped_stack(), snapshot=row, official=self.official)
        if self.action == "capture":
            exchange.validate(req, self.official)
        write_once(self.path, req)
        if not self.ack.exists():
            raise Pending()
        return cross_check(req, protected(self.ack))


def transaction(receipts, relay, runner, perform, answer=None):
    """At most one initial action and only a validated saved snapshot on replay."""
    action = relay.action
    def path(event):
        return receipts / (action + "-" + event + ".json")
    identity = {"approval":relay.context["approval"], "head":relay.context["head"]}
    require(not path("failed").exists(), "manual failure review required")
    started = path("started")
    if started.exists():
        require(protected(started) == identity, "transition identity changed")
        if path("done").exists():
            if answer is not None:
                require(protected(relay.ack) == answer, "conflicting duplicate receipt")
            return {"result":"already-completed"}
        require(relay.path.exists() and not path("consuming").exists(), "unresolved transition")
        request = relay.check_wait(runner.data, runner.stopped)
        if answer is not None:
            return relay.accept(answer, runner.data, runner.stopped)
        if not relay.ack.exists():
            return {"result":"pending", "request":request}
        cross_check(request, protected(relay.ack))
        snapshot = request["snapshot"]
    else:
        require(answer is None and not relay.path.exists() and not relay.ack.exists(), "unexpected receipt")
        write_once(started, identity)
        snapshot = None
    try:
        result = perform(snapshot)
        write_once(path("done"),dict(result="passed",evidence=result))
        return {"result":"passed"}
    except Pending:
        require(not snapshot, "unexpected second wait")
        return {"result":"pending","request":relay.check_wait(runner.data, runner.stopped)}
    except Exception as exc:
        write_once(path("failed"),dict(result="failed",error=type(exc).__name__))
        raise

