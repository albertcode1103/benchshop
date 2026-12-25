"""Use the original template bytes and synthetic receipts. No Docker or SSH."""
from copy import deepcopy
import json
from pathlib import Path

import pytest

from deploy.ops import release_binding_0040 as m

ROOT = Path(__file__).parent / "fixtures/r2"
ROLES = [(side, role) for side in m.DATES for role in m.PREVIOUS]


def synthetic():
    files = {path: (ROOT / name).read_bytes() for path, name in (
        (m.TEMPLATE, "0040.yml"), (m.BASE, "default.yml"), (m.SITE_PATH, "site.conf"))}
    plan = dict(id="20261224T120000Z", image_source="offline",
                compose_ecs_path=m.TEMPLATE.as_posix(), compose_ecs_sha256=m.COMPOSE,
                previous_compose_ecs_path=m.BASE.as_posix(), previous_compose_ecs_sha256=m.DEFAULT)
    binding = dict(revision=m.REV, previous_revision=m.REV, compose_sha256=m.COMPOSE,
                   previous_compose_sha256=m.DEFAULT, site_sha256=m.SITE)
    images = {}
    for side, date in m.DATES.items():
        binding[side] = {}
        for role in m.PREVIOUS:
            key = f"{role}-0040-app-{date}"
            tag = f"benchshop-candidate:{key}-r2"
            pin = m.PINS[key]
            rid = "sha256:" + m.raw_digest(tag.encode())
            images[tag] = rid
            path = m.RELEASES / "imports" / (key + ".json")
            receipt = dict(service=role, source_image_id=pin["id"], image_id=rid, image_ref=tag,
                           archive=key + "-r2.tar.gz", archive_bytes=pin["bytes"], archive_sha256=pin["sha256"],
                           layer_diff_ids=["sha256:" + f"{i:064x}" for i in range(pin["layers"])],
                           imported_at="2026-12-24T11:00:00Z", operator="synthetic")
            files[path] = json.dumps(receipt).encode()
            binding[side][role] = dict(tag=tag, receipt=path.name, receipt_sha256=m.raw_digest(files[path]),
                                       source_image_id=pin["id"], image_id=rid, archive_sha256=pin["sha256"])
            if side == "candidate" and role != "tls":
                plan[f"{role}_image"] = tag
                plan[f"{role}_source_image_id"] = pin["id"]
                plan[f"{role}_image_id"] = rid
                plan[f"previous_{role}_id"] = m.PREVIOUS[role]
    return plan, binding, files, images


def verify(plan, binding, files, images, live=m.PREVIOUS, label=lambda _: m.TEMPLATE.as_posix()):
    return m.bind(plan, binding, images.__getitem__, live.__getitem__, files.__getitem__, label)


def test_actual_templates_and_labels():
    p, b, files, tags = synthetic()
    p["stack_binding"] = verify(p, b, files, tags)
    assert verify(p, b, files, tags) == p["stack_binding"]
    for role in ("api", "web"):
        with pytest.raises(ValueError):
            verify(p, b, files, tags, label=lambda r: (m.BASE if r == role else m.TEMPLATE).as_posix())
    for path in (m.TEMPLATE, m.BASE):
        with pytest.raises(ValueError):
            verify(p, b, {**files, path: b"changed"}, tags)
    for prefix in ("", "previous_"):
        for suffix in ("path", "sha256"):
            with pytest.raises(ValueError):
                verify({**p, prefix + "compose_ecs_" + suffix: "wrong"}, b, files, tags)
    for role in m.PREVIOUS:
        with pytest.raises(ValueError):
            verify(p, b, files, tags, {**m.PREVIOUS, role: "changed"})
    for key in ("revision", "previous_revision", "compose_sha256", "previous_compose_sha256", "site_sha256"):
        with pytest.raises(ValueError):
            verify(p, {**b, key: "wrong"}, files, tags)


@pytest.mark.parametrize("side,role", ROLES)
def test_receipt_and_archive_drift(side, role):
    p, b, files, tags = synthetic()
    row = b[side][role]
    path = m.RELEASES / "imports" / row["receipt"]
    for key in row:
        bad = deepcopy(b)
        bad[side][role][key] = "../bad.json"
        with pytest.raises((ValueError, KeyError)):
            verify(p, bad, files, tags)
    with pytest.raises(ValueError):
        verify(p, b, files, {**tags, row["tag"]: "changed"})
    with pytest.raises(ValueError):
        verify(p, b, {**files, path: b"changed"}, tags)
    for key in json.loads(files[path]):
        bad = deepcopy(b)
        receipt = json.loads(files[path])
        del receipt[key]
        raw = json.dumps(receipt).encode()
        bad[side][role]["receipt_sha256"] = m.raw_digest(raw)
        with pytest.raises((ValueError, KeyError)):
            verify(p, bad, {**files, path: raw}, tags)
    for key in ("image_ref", "archive_sha256", "service", "image_id", "source_image_id", "layer_diff_ids"):
        raw = json.dumps({**json.loads(files[path]), key: "mismatch"}).encode()
        bad = deepcopy(b)
        bad[side][role]["receipt_sha256"] = m.raw_digest(raw)
        with pytest.raises(ValueError):
            verify(p, bad, {**files, path: raw}, tags)
