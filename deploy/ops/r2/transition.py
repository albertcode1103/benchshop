"""R2 transition adapters. Called by the supervised entry only, never on import."""
import hashlib
import json
import shutil
import subprocess

import fullstack_rollback_0040_r2 as full
import r2_common as common
import tls_switch_0040_r2 as tls_control
from recovery import Recovery, check_db, fingerprint, require, sync_tree


class Probes(tls_control.CurlProbes):
    def application_wechat_enabled(self):
        body = self._run(["curl", "--fail", "--silent", "--show-error", "--noproxy", "*",
                          "--max-time", "10", "-H", "Host: " + self.host,
                          "http://127.0.0.1:8081/api/v1/auth/wechat/available"])
        return json.loads(body).get("enabled") is not False


def assert_idle(data):
    require(data.stat().st_uid == data.stat().st_gid == 1000 and
            (data / "boten.db").stat().st_uid == 1000, "production data ownership")
    names = subprocess.check_output(["docker", "ps", "--filter", "name=benchshop",
                                     "--format", "{{.Names}}"], text=True, timeout=15).splitlines()
    for name in names:
        mounts = json.loads(subprocess.check_output(["docker", "inspect", "--format", "{{json .Mounts}}", name],
                                                     text=True, timeout=15))
        for mount in mounts:
            if mount.get("RW") and mount.get("Source"):
                from pathlib import Path
                path = Path(mount["Source"]).resolve()
                require(not (path.is_relative_to(data) or data.is_relative_to(path)), "other writable mount")
    for db in data.glob("boten.db*"):
        check = subprocess.run(["fuser", str(db)], capture_output=True, timeout=15)
        require(check.returncode == 1 and not check.stdout.strip() and not check.stderr.strip(), "database in use")


def mirror(directory, source, row):
    """Copy to a prevalidated independent filesystem, then read it back."""
    dest = directory / row["id"]
    require(directory.is_dir() and directory.resolve() == directory, "mirror path")
    require(directory.stat().st_dev != source.stat().st_dev, "same backup filesystem")
    shutil.copytree(source, dest, symlinks=True)
    require(check_db(dest) == row["referenced_uploads"], "remote media mismatch")
    sync_tree(dest)
    require(fingerprint(dest) == row["sha256"], "mirror drift")
    common.write_exclusive_json(directory, row["id"] + ".json", dict(row, acknowledged=True), enforce_owner=False)
    return fingerprint(dest)


class Transition:
    def __init__(self, tls, docker, compose, probe, stages, manifest, receipts,
                 data, vault, ack, *, production=True):
        self.tls, self.docker, self.probe = tls, docker, probe
        self.images, self.pid = manifest["images"], manifest["plan_id"]
        self.data, self.stages, self.compose = data, stages, compose
        self.production = production
        self.backup = Recovery(data, vault, self.pid, self.pause, self.stopped, ack)
        self.stack = full.FullStackRollback(manifest, tls=tls, docker=docker, compose_up=compose,
            db_info=self.db_info, backup_verify=self.backup.verify, probe=probe, stages=stages,
            receipt_dir=receipts, pause_writes=self.backup.pause, protect_writes=self.backup.protect,
            restore_backup=self.backup.restore, enforce_permissions=production)

    def db_info(self):
        check_db(self.data)
        return dict(integrity="ok", alembic_revision=full.REVISION, foreign_key_violations=0)

    def inspect(self, role):
        obj = self.docker.inspect_container("benchshop-production-" + role + "-1")
        require(obj["Image"] in {v[role] for v in self.images.values()}, "unknown writer image")
        if role == "api":
            mounts = [m for m in obj["Mounts"] if m["Destination"] == "/data"]
            require(len(mounts) == 1 and mounts[0]["Type"] == "bind"
                    and mounts[0]["Source"] == str(self.data) and mounts[0]["RW"], "data bind")
        return obj

    def stopped(self):
        for role in ("web", "api"):
            state = self.inspect(role)["State"]
            if state["Status"] != "exited" or state["Running"] or state["ExitCode"] not in (0, 143):
                return False
        if self.production:
            assert_idle(self.data)
        return True

    def pause(self):
        full._check_maintenance(self.probe, self.stack.marker)
        for role in ("web", "api"):
            obj = self.inspect(role)
            if obj["State"]["Running"]:
                self.docker.stop(obj["Name"].lstrip("/"))
        require(self.stopped(), "unclean stop")
        full._check_maintenance(self.probe, self.stack.marker)
        return True

    def boundary(self):
        require(self.stages(self.pid)["completed"] == list(full.STAGES[:2]), "backup stage")
        self.pause()
        return self.backup.snapshot()

    def candidate(self, final):
        require(self.stopped(), "writers active")
        self.stack._verify_backup(final)
        require(fingerprint(self.data) == final["sha256"], "post-backup writes")
        self.tls.switch_candidate()
        self.start_candidate(final)

    def start_candidate(self, final):
        require(self.stopped() and fingerprint(self.data) == final["sha256"], "data drift")
        require(self.stages(self.pid)["completed"] == list(full.STAGES[:3]), "candidate stage")
        self.tls._verify_state(self.images["candidate"]["tls"], self.tls.configs["maintenance"], "maintenance")
        self.stack._verify_backup(final)
        self.start("candidate")
        require(fingerprint(self.data) == final["sha256"], "candidate changed 0040 data")

    def start(self, side):
        image = self.images[side]
        path = self.stack.template_path
        require(hashlib.sha256(path.read_bytes()).hexdigest() == common.COMPOSE_0040, "template drift")
        self.compose(path, image["api"], image["web"])
        self.stack._verify_containers(image)
        self.inspect("api")
        require(self.probe.application_ready() and self.probe.application_wechat_enabled() is False, "service gate")
        self.db_info()

    def open(self, final):
        self.stack._verify_backup(final)
        self.stack._verify_containers(self.images["candidate"])
        self.inspect("api")
        require(self.probe.application_ready() and self.probe.application_wechat_enabled() is False, "service gate")
        require(fingerprint(self.data) == final["sha256"], "pre-publish drift")
        self.tls._verify_state(self.images["candidate"]["tls"], self.tls.configs["private"], "private")
        return self.tls.publish()

    def abort_before_switch(self, auth):
        """Resume only the original containers, without a data restore or a candidate start."""
        self.stack._authorize(auth)
        previous = self.images["previous"]
        self.tls._verify_state(previous["tls"], self.tls.configs["maintenance"], "maintenance")
        for role in ("api", "web"):
            obj = self.inspect(role)
            require(obj["Image"] == previous[role], "original stack required")
        self.tls.rollback_to_maintenance(auth)
        for role in ("api", "web"):
            obj = self.inspect(role)
            if not obj["State"]["Running"]:
                self.docker.start(obj["Name"].lstrip("/"))
        self.stack._verify_containers(previous)
        require(self.probe.application_ready() and self.probe.application_wechat_enabled() is False,
                "original services not ready")
        self.db_info()
        return self.tls.rollback_publish(auth)

    def rollback(self, final, auth, *, after, difference=""):
        require(self.stages(self.pid)["completed"] in ([list(full.STAGES)] if after else
                [list(full.STAGES[:i]) for i in (3, 4, 5)]), "rollback phase")
        self.stack._authorize(auth, post_open=after)
        self.stack._verify_backup(final)
        def state():
            return fingerprint(self.data)
        if after:
            return self.stack.postopen_rollback(final_backup=final, authorization=auth,
                difference_plan=difference, db_fingerprint=state, confirmed_export=self.backup.protected)
        self.pause()
        require(state() == final["sha256"], "unprotected writes")
        return self.stack.preopen_rollback(final_backup=final, open_public=True,
            authorization=auth, db_fingerprint=state)
