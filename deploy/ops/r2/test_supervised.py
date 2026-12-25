"""Run from the prepared review workspace only."""
import json
from pathlib import Path
import sqlite3
import sys

import pytest
sys.path.insert(0, "review")
import supervised as ops
from recovery import check_db


def fixture(action):
    stage = ops.ACTIONS[action] or (2 if action == "abort" else 4)
    status = dict(plan_id="20261224T000000Z", bundle_sha256="a"*64, completed=list(ops.full.STAGES[:stage]))
    auth = dict(status, action=action, authorized_by="fixture", reason="test", post_open_authorized=True,
                security_gate_passed=True, release_reviewed=True, issued=100, expires=200)
    return status,auth


@pytest.mark.parametrize("action",ops.ACTIONS)
def test_actions(action):
    status,auth=fixture(action)
    ops.check_approval(auth, action, status, 150)
    for change in (dict(plan_id="other"),dict(action="other"),dict(completed=[]),dict(issued=151),
                   dict(expires=150),dict(expires=5000),dict(release_reviewed=False),
                   dict(security_gate_passed=False),dict(bundle_sha256="0"*64)):
        with pytest.raises(ValueError):
            ops.check_approval(dict(auth,**change),action,status,150)


def test_postopen():
    status,auth=fixture("postopen")
    with pytest.raises(ValueError):
        ops.check_approval(dict(auth,post_open_authorized=False),"postopen",status,150)


def test_upload(tmp_path):
    with sqlite3.connect(tmp_path/"boten.db") as db:
        db.executescript("create table alembic_version(version_num); insert into alembic_version values ('20261122_0040'); create table media(info text);")
        db.execute("insert into media values (?)",(json.dumps([dict(path='/api/v1/media/item.png')]),))
    db.close()
    with pytest.raises(ValueError,match='media'):
        check_db(tmp_path)
    folder=tmp_path/"uploads/catalog"
    folder.mkdir(parents=True)
    (folder/"item.png").write_bytes(b"fixture")
    assert check_db(tmp_path)==1


def test_wrapper(monkeypatch):
    monkeypatch.setattr(ops.gate,"candidate_checks",lambda *_:dict(passed=True))
    assert ops.gate.apply_gate({},[])["passed"] is False
    compile(Path("review/benchshop-supervised-r2").read_text(),"entry","exec")


def test_receiver(tmp_path,monkeypatch):
    import shutil
    from receiver import attest
    from recovery import Recovery, fingerprint
    plan = "20261224T000000Z"
    data = tmp_path / "data"
    data.mkdir()
    vault = tmp_path / "vault"
    vault.mkdir()
    with sqlite3.connect(data/"boten.db") as db:
        db.executescript("create table alembic_version(version_num); insert into alembic_version values ('20261122_0040');")
    db.close()
    (data/"sample").write_bytes(b"old")
    def worker(src,row):
        target = tmp_path/row["id"]
        shutil.copytree(src,target)
        reply = attest(target,row)
        assert reply["acknowledged"] is True
        verified = reply["sha256"]
        (target/"sample").write_bytes(b"new")
        with pytest.raises(ValueError, match="checksum"):
            attest(target,row)
        return verified
    backup=Recovery(data,vault,plan,lambda:True,lambda:True,worker)
    assert backup.snapshot()["sha256"] == fingerprint(data)


def test_dispatch(tmp_path, monkeypatch):
    from unittest.mock import Mock
    official = dict(revision="20261122_0040",referenced_uploads=2,id="official")
    records = [{},{},dict(evidence=dict(nas_backup=official))]
    manifest = dict(plan_id="20261224T000000Z")
    row = dict(official,**manifest,sha256="a"*64)
    runner, remote = Mock(), Mock()
    runner.stopped.return_value=True
    runner.backup.snapshot.return_value=row
    def route(action):
        return ops.dispatch(action,runner,manifest,records,dict(difference_plan="reconcile"),remote,tmp_path)
    gate = dict(passed=False)
    monkeypatch.setattr(ops.gate,"candidate_checks",lambda *_:gate)
    with pytest.raises(ValueError):
        route("capture")
    runner.backup.snapshot.assert_not_called()
    gate["passed"]=True
    link = route("capture")
    monkeypatch.setattr(ops.common,"read_protected",lambda _:json.dumps(dict(evidence=link)))
    gate["passed"]=False
    with pytest.raises(ValueError):
        route("candidate")
    runner.candidate.assert_not_called()
    gate["passed"]=True
    route("candidate")
    runner.candidate.assert_called_once_with(row)
    monkeypatch.setattr(ops,"fingerprint",lambda _: "drift")
    with pytest.raises(ValueError):
        route("private")
    runner.tls.private.assert_not_called()
    remote.confirm.side_effect=ValueError("missing ack")
    with pytest.raises(ValueError):
        route("publish")
    runner.open.assert_not_called()
    remote.confirm.side_effect=None
    with pytest.raises(ValueError, match="post-open"):
        route("postopen")
    runner.rollback.assert_not_called()


def test_routes():
    calls = []
    def run(args):
        calls.append(args[-1])
        return '{"enabled":false}'
    probe = ops.Probes(runner=run)
    assert probe.application_wechat_enabled() is False
    assert probe.wechat_enabled() is False
    assert calls == ["http://127.0.0.1:8081/api/v1/auth/wechat/available",
                     "https://benchshop.boten-diesel.com:8443/api/v1/auth/wechat/available"]
    assert ops.Probes(runner=lambda _: "{}").application_wechat_enabled() is True


def test_guarded_abort():
    from unittest.mock import Mock, call
    obj=Mock(images={"previous":{"api":"api","web":"web","tls":"tls"}})
    obj.tls.configs={"maintenance":"config"}
    obj.inspect.side_effect=lambda role:dict(Name="/original-"+role,Image=role,State=dict(Running=False))
    obj.probe.application_wechat_enabled.return_value=False
    ops.Transition.abort_before_switch(obj,dict(authorized_by="QA"))
    assert obj.docker.start.call_args_list==[call("original-api"),call("original-web")]
    obj.backup.restore.assert_not_called()
    obj.tls.rollback_publish.assert_called_once()
    obj.inspect.side_effect=lambda role:dict(Image="changed")
    with pytest.raises(ValueError,match="original"):
        ops.Transition.abort_before_switch(obj,{})
    obj.tls.rollback_to_maintenance.assert_called_once()


def test_protected_entry_points(tmp_path):
    import tls_import_0040_r2 as tls_import
    root = tmp_path / "production"
    (root / "candidates").mkdir(parents=True)
    (root / "releases").mkdir()
    with pytest.raises((ValueError, OSError, AttributeError)):
        tls_import.import_tls(root,"tls-0040-app-20261224-r2.tar.gz",enforce_permissions=True)
    with pytest.raises(ValueError):
        tls_import.import_tls(root,"tls-other.tar.gz")
    boot=Path("review/benchshop-tls-import-r2").read_text()
    assert 'sys.path.insert(0,str(base))' in boot and 'tls_import_0040_r2.py' in boot
    compile(boot,"tls-import","exec")
    assert 'CANDIDATES="$ROOT/releases/incoming-r2-20261224"' in Path("review/benchshop-release-r2").read_text()

