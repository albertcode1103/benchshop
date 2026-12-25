"""Execute the generated helper against temporary receipts and mocked read-only observations."""
import importlib.util
import json
import os
from pathlib import Path

import pytest

from tests import test_release_handover as old
from tests.test_release_binding_0040 import synthetic, verify, ROLES, m


@pytest.fixture
def review(monkeypatch):
    package = os.environ.get("BENCHSHOP_R2_REVIEW")
    if not package:
        pytest.skip("requires reviewed release helper package")
    spec = importlib.util.spec_from_file_location("r2", Path(package) / "release_handover.py")
    h = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(h)
    monkeypatch.setattr(old, "h", h)
    p, b, files, tags = synthetic()
    p["stack_binding"] = verify(p, b, files, tags)
    x = old.manifest()
    x.update(plan_id=p["id"], previous_revision=m.REV, revision=m.REV, stack_binding=p["stack_binding"])
    x["images"] = {"previous": dict(m.PREVIOUS)}
    paths = dict(compose=m.TEMPLATE, previous_compose=m.BASE, plan=m.RELEASES / "plans" / (p["id"] + ".json"))
    files[paths["plan"]] = json.dumps(p).encode()
    for side, role in ROLES:
        row = b[side][role]
        x["images"].setdefault(side, {})[role] = row["image_id"]
        paths[m.import_key(side, role)] = m.RELEASES / "imports" / row["receipt"]
    for key, path in paths.items():
        x["artifacts"][key].update(path=path.as_posix(), sha256=m.raw_digest(files[path]))
    state = dict(m.PREVIOUS)

    def run(args):
        if args[1] == "image":
            return tags[args[-1]]
        if "Labels" in args[-2]:
            return m.TEMPLATE.as_posix()
        if "Running" in args[-2]:
            return "true"
        return state[args[-1].split("-")[2] if args[-1] != "benchshop-tls" else "tls"]

    return h, x, state, run, files


def test_six_stages(review, tmp_path, monkeypatch):
    h, x, state, run, files = review
    folder = tmp_path / "bundle"
    h.pack(x, folder)
    for i, stage in enumerate(h.STAGES):
        if i == 3:
            state.update(x["images"]["candidate"])
        clock = old.TIME if i < 2 else "2026-11-17T13:00:03+00:00"
        monkeypatch.setattr(h, "now", lambda: clock)
        monkeypatch.setattr(h, "actor", lambda: "tls-owner" if stage == "tls_ready" else "operator")
        ev = old.evidence(x, stage)
        ev["stack_identity"] = h.observe_stack(x, run, files.__getitem__)
        for key in ("image", "receipt", "stage"):
            bad = old.deepcopy(ev)
            if key == "receipt":
                bad["artifacts"]["rollback_tls_import"]["sha256"] = "0" * 64
            elif key == "image":
                bad["stack_identity"]["images"]["tls"] = x["images"]["rollback"]["tls"]
            else:
                bad["stack_identity"]["images"] = x["images"]["previous" if i >= 3 else "candidate"]
            with pytest.raises(ValueError):
                h.record(folder, h.digest(x), stage, bad)
        h.record(folder, h.digest(x), stage, ev)
        ledger = h.read(folder / "ledger.json")
        assert len(h.validate_ledger(x, ledger)) == i + 1


def test_observer_and_gate(review, monkeypatch):
    h, x, state, run, files = review
    monkeypatch.setattr(h, "run", run)
    original = h.observe_stack
    monkeypatch.setattr(h, "observe_stack", lambda manifest, cmd: original(manifest, cmd, files.__getitem__))
    state["tls"] = x["images"]["candidate"]["tls"]
    assert "pre-apply" in h.apply_gate(x, [])["errors"][0]
    state.update(m.PREVIOUS)
    for side, role in ROLES:
        key = m.import_key(side, role)
        path = Path(x["artifacts"][key]["path"])
        original_bytes = files[path]
        files[path] = b"changed"
        assert "receipt drift" in h.apply_gate(x, [])["errors"][0]
        files[path] = original_bytes
        bad = old.deepcopy(x)
        del bad["artifacts"][key]
        assert h.manifest_errors(bad)
    assert not h.apply_gate(x, [])["passed"]
    with pytest.raises(ValueError):
        h.attach({}, {"stack_identity": {}})


def test_pre_apply_rechecks_backup_and_stays_disabled(review, tmp_path, monkeypatch):
    h, x, state, run, files = review
    artifacts = x["artifacts"]
    plan_path = Path(artifacts["plan"]["path"])
    plan = json.loads(files[plan_path])
    plan["verification_sha256"] = artifacts["source_verification"]["sha256"]
    files[plan_path] = json.dumps(plan).encode()
    artifacts["plan"]["sha256"] = m.raw_digest(files[plan_path])
    artifacts["release_entry"]["path"] = "/usr/local/bin/benchshop-release"
    for key, name in (("web_nginx", "nginx.conf"), ("web_site", "site.conf")):
        artifacts[key]["path"] = (m.RELEASES.parent / "deploy/ecs-web" / name).as_posix()
    for i, (path, data) in enumerate(list(files.items())):
        f = tmp_path / str(i)
        f.write_bytes(data)
        files[path] = f
    monkeypatch.setattr(h, "now", lambda: "2026-11-17T13:00:04+00:00")
    monkeypatch.setattr(h, "protected", lambda path: files.get(path, path))
    original = h.observe_stack
    def inspect(manifest, cmd):
        return original(manifest, run, lambda path: files[path].read_bytes())
    monkeypatch.setattr(h, "observe_stack", inspect)
    ev = old.evidence(x, "backup")
    ev["stack_identity"] = inspect(x, run)
    ledger = [{"stage": s, "recorded_at": old.TIME, "evidence": ev} for s in h.STAGES[:3]]
    monkeypatch.setattr(h, "stopped_stack", lambda: ev["stopped_stack"])
    monkeypatch.setattr(h, "collect", lambda _: {k: v for k, v in ev.items()
                        if k not in ("writers_paused", "requests_drained", "nas_backup")})
    monkeypatch.setattr(h, "run", lambda args: json.dumps(ev["ecs_backup"]))
    assert "not approved" in h.apply_gate(x, ledger)["errors"][0]
    ev["ecs_backup"]["sha256"] = "0" * 64
    assert "backup receipt mismatch" in str(h.apply_gate(x, ledger))


def test_missing_live_identity_or_label_is_rejected(review):
    h, x, state, run, files = review
    for token, value in (("Labels", m.BASE.as_posix()), ("Running", "false"), ("Image", "")):
        def wrong(args):
            return value if token in args[-2] else run(args)
        with pytest.raises(ValueError):
            h.observe_stack(x, wrong, files.__getitem__)
    for side, role in ROLES:
        bad = old.deepcopy(x)
        bad["stack_binding"][side][role]["archive_sha256"] = "0" * 64
        assert h.manifest_errors(bad)
    def unavailable(_):
        raise OSError("observation unavailable")
    with pytest.raises(OSError):
        h.observe_stack(x, unavailable, files.__getitem__)


def test_wrapper_inputs(review):
    import re
    package = Path(os.environ["BENCHSHOP_R2_REVIEW"])
    wrapper = (package / "benchshop-release").read_text()
    assert m.raw_digest((package / "release_handover.py").read_bytes()) in wrapper
    assert wrapper.count(m.raw_digest((package / "binding.py").read_bytes())) == 2
    assert wrapper.count("scope['bind'](") == 2
    assert "raise SystemExit('r2 review only:" in wrapper
    blocks = re.findall("<<'PY'\n(.*?)\nPY\n", wrapper, re.S)
    assert len([b for b in blocks if "scope['bind'](" in b]) == 2
    for block in blocks:
        compile(block, "review-wrapper", "exec")
