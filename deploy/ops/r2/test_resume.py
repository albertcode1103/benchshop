"""Run in the isolated review directory, with the pinned NAS common.py and synthetic rows only."""
from contextlib import closing
from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import shutil
import sqlite3
import sys
import tarfile
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
sys.path.insert(0, "review")
import common as nas
import exchange
import relay
import supervised as ops
from recovery import Recovery, REV, portable, write_once


def fixture(root):
    data, vault, archives, log = (root / x for x in ("data", "vault", "archives", "log"))
    for path in (data, vault, archives, log):
        path.mkdir()
    plan = "20261224T000000Z"
    with closing(sqlite3.connect(data / "boten.db")) as db:
        db.executescript("create table alembic_version(version_num);insert into alembic_version values ('20261122_0040');"
                         "create table media(text TEXT,price REAL,key BLOB);")
        db.execute("insert into media values (?,?,?)",("/api/v1/media/item.png",9.123456789,b"\0a"))
        db.commit()
    asset = data / "uploads/catalog/item.png"
    asset.parent.mkdir(parents=True)
    asset.write_bytes(b"synthetic")
    d = datetime.now(timezone.utc) - timedelta(seconds=5)
    stamp = d.strftime("%Y%m%dT%H%M%S%fZ")
    tmp = root / "package"
    tmp.mkdir()
    shutil.copytree(data/"uploads",tmp/"uploads")
    with closing(sqlite3.connect(data/"boten.db")) as db, closing(sqlite3.connect(tmp/"boten.db")) as dest:
        db.backup(dest)
    local = dict(source="ECS-formal",revision=REV,counts=dict(alembic_version=1,media=1),referenced_uploads=1,
                 files={x:nas.sha256(tmp/x) for x in ("boten.db","uploads/catalog/item.png")})
    (tmp/"manifest.json").write_text(json.dumps(local))
    archive = archives/(stamp+".tar.gz")
    with tarfile.open(archive,mode="w:gz") as stream:
        for name in (*local["files"],"manifest.json"):
            stream.add(tmp/name,arcname=name)
    proof = dict(id=stamp,sha256=nas.sha256(archive),bytes=archive.stat().st_size,source="ECS-formal",
                 files_verified=2,revision=REV,api_image="sha256:"+"1"*64,verified=True,acknowledged=True,
                 snapshot_at=d.isoformat(),quick_check="ok",foreign_key_errors=0,referenced_uploads=1)
    write_once(archives/(stamp+".verified.json"),proof)
    auth = dict(plan_id=plan,head="a"*64,action="capture",bundle_sha256="b"*64)
    manifest = dict(plan_id=plan,images=dict(candidate=dict(api="sha256:"+"2"*64)))
    records = [{},{},dict(evidence=dict(nas_backup=proof))]
    return SimpleNamespace(**locals())


def context(x, monkeypatch):
    lifecycle = {"api":["fixed","start","finish","false"],"web":["fixed2","start","finish","false"]}
    monkeypatch.setattr(relay.gate,"stopped_stack",lambda:lifecycle.copy())
    monkeypatch.setattr(relay,"protected",lambda p:json.loads(p.read_bytes()))
    def check(req,answer):
        return exchange.verify(req,answer,dict(x.proof,sha256_verified=True),
                               dict(x.proof,received_at=datetime.now(timezone.utc).isoformat()))
    monkeypatch.setattr(relay, "cross_check", check)
    runner = Mock(data=x.data)
    runner.tls.configs = {"maintenance":"test-conf"}
    runner.stopped.return_value = True
    calls = []
    def invoke(answer=None, **auth):
        out = relay.Relay(x.vault,dict(x.auth,**auth),x.manifest,x.records)
        recovery = Recovery(x.data,x.vault,x.plan,lambda:True,runner.stopped,out)
        def perform(row):
            calls.append("finish" if row else "start")
            return recovery.finish(row) if row else recovery.snapshot()
        return relay.transaction(x.log,out,runner,perform,answer)
    return invoke,calls,runner,lifecycle


def test_late_after_disconnect(tmp_path,monkeypatch):
    x = fixture(tmp_path)
    invoke,calls,runner,lifecycle = context(x,monkeypatch)
    result = invoke()
    assert result["result"] == "pending"
    assert invoke() == result and calls == ["start"]
    req = result["request"]
    answer = exchange.receive(nas,tmp_path,tmp_path,x.stamp,req)
    assert exchange.receive(nas,tmp_path,tmp_path,x.stamp,req) == answer
    for k in answer:
        with pytest.raises((ValueError,KeyError,TypeError)):
            invoke(dict(answer,**{k:None}))
    assert not (x.vault/"ack-capture.json").exists()
    assert invoke(answer) == invoke(answer)
    assert invoke()["result"] == "passed"
    assert invoke()["result"] == "already-completed" and calls == ["start","finish"]
    assert invoke(answer)["result"] == "already-completed"
    with pytest.raises(ValueError):
        invoke(dict(answer,content_sha256="0"*64))
    assert len([p for p in x.vault.iterdir() if p.is_dir()]) == 1
    assert not (x.log/"capture-failed.json").exists()


@pytest.mark.parametrize("fault",["different-plan","head","restart","vault","drift","stale","awake","hash"])
def test_reject_drift(tmp_path,monkeypatch,fault):
    x = fixture(tmp_path)
    invoke,calls,runner,lifecycle = context(x,monkeypatch)
    req = invoke()["request"]
    answer = exchange.receive(nas,tmp_path,tmp_path,x.stamp,req)
    if fault=="different-plan": x.manifest["plan_id"]="20261225T000000Z"
    if fault=="head": x.auth["head"]="c"*64
    if fault=="restart": lifecycle["api"][1]="changed"
    if fault=="vault": (x.vault/req["snapshot"]["id"]/"data"/"extra").write_bytes(b"x")
    if fault=="drift": x.asset.write_bytes(b"changed")
    if fault=="stale": x.proof["id"]="20261225T000000000000Z"
    if fault=="awake": runner.stopped.return_value=False
    if fault=="hash": answer["proof"]["sha256"]="0"*64
    with pytest.raises(ValueError):
        invoke(answer)
    assert calls==["start"] and not (x.vault/"ack-capture.json").exists()


def test_archive_check(tmp_path):
    x=fixture(tmp_path)
    proof,digest=exchange.read_archive(nas,tmp_path,x.stamp,tmp_path)
    assert digest==portable(x.data)
    with closing(sqlite3.connect(x.data/"boten.db")) as db:
        db.execute("update media set price=9.1234567890001")
        db.commit()
    assert portable(x.data)!=digest
    with x.archive.open("ab") as f:
        f.write(b"drift")
    with pytest.raises(ValueError,match="digest"):
        exchange.read_archive(nas,tmp_path,x.stamp,tmp_path)


def test_postopen_boundary(tmp_path,monkeypatch):
    x=fixture(tmp_path)
    x.manifest["images"]["rollback"]=dict(tls="pinned")
    invoke,calls,runner,lifecycle=context(x,monkeypatch)
    req=invoke()["request"]
    row=dict(req["snapshot"],acknowledged=True)
    monkeypatch.setattr(ops.common,"read_protected",lambda p:json.dumps({"evidence":dict(official=x.proof,local=row)}))
    remote=Mock()
    auth=dict(x.auth,action="postopen",post_open_authorized=True,difference_plan="reconcile new rows")
    runner.backup.protect.side_effect=relay.Pending()
    def call(snap=None):
        return ops.dispatch("postopen",runner,x.manifest,x.records,auth,remote,x.log,snap)
    with pytest.raises(relay.Pending):
        call()
    runner.rollback.assert_not_called()
    monkeypatch.setattr(ops.full,"_check_maintenance",lambda *_:None)
    call(req["snapshot"])
    runner.tls.rollback_to_maintenance.assert_called_once()
    runner.backup.pause.assert_called_once()
    runner.backup.protect.assert_called_once()
    runner.backup.finish.assert_called_once_with(req["snapshot"])
    runner.rollback.assert_called_once()

