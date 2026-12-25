"""Proof of equivalent data in the independently received NAS archive and the stopped local vault."""
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import tempfile

from recovery import REV, check_db, portable, require, write_once

STAMP = re.compile(r"[0-9]{8}T[0-9]{12}Z")
DIGEST = re.compile("[a-f0-9]{64}")
FIELDS = ("id", "sha256", "bytes", "snapshot_at", "revision", "referenced_uploads",
          "files_verified", "source", "api_image", "acknowledged", "verified",
          "quick_check", "foreign_key_errors")
NAS_ROOT = Path("/vol1/1000/Docker/benchshop-ecs-backup")


def digest(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode()).hexdigest()


def compact(official):
    proof = {key:official[key] for key in FIELDS}
    require(STAMP.fullmatch(proof["id"]) and DIGEST.fullmatch(proof["sha256"])
            and proof["revision"] == REV and proof["source"] == "ECS-formal"
            and proof["verified"] is True and proof["acknowledged"] is True
            and proof["quick_check"] == "ok" and proof["foreign_key_errors"] == 0
            and proof["files_verified"] > 0 and proof["bytes"] > 0
            and re.fullmatch("sha256:[a-f0-9]{64}", proof["api_image"]), "invalid NAS proof")
    return proof


def instant(text):
    value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    require(value.tzinfo is not None, "snapshot timestamp")
    return value


def validate(request, proof):
    local = request["snapshot"]
    require(request["action"] in ("capture", "postopen") and
            re.fullmatch("[0-9]{8}T[0-9]{6}Z", local["plan_id"]) and STAMP.fullmatch(local["id"])
            and all(DIGEST.fullmatch(request[x]) for x in ("head", "bundle_sha256", "approval"))
            and all(DIGEST.fullmatch(local[x]) for x in ("sha256", "content_sha256"))
            and local["verified"] is True and local["revision"] == REV
            and local["quick_check"] == "ok" and local["foreign_key_errors"] == 0
            and local["bytes"] > 0 and local["files_verified"] > 0, "invalid recovery request")
    require(compact(proof) == proof and proof["referenced_uploads"] == local["referenced_uploads"],
            "NAS proof inventory")
    if request["action"] == "capture":
        require(request["official"] == proof and instant(proof["snapshot_at"]) <= instant(local["snapshot_at"]),
                "not the final approved backup")
    else:
        require(proof["api_image"] == request["candidate_api"] and
                instant(proof["snapshot_at"]) > instant(local["snapshot_at"]) and
                proof["id"] != request["official"]["id"], "new-write backup required")


def read_archive(ops, root, stamp, workspace):
    """No repository keys or database rows leave the receiver."""
    require(STAMP.fullmatch(stamp), "backup identity")
    folder = root / "archives"
    receipt = folder / (stamp + ".verified.json")
    archive = folder / (stamp + ".tar.gz")
    for p in (receipt, archive):
        require(p.resolve() == p and p.is_file() and p.stat().st_nlink == 1, "unsafe backup")
    proof = compact(json.loads(receipt.read_bytes()))
    require(proof["id"] == stamp and archive.stat().st_size == proof["bytes"]
            and ops.sha256(archive) == proof["sha256"], "archive digest mismatch")
    with tempfile.TemporaryDirectory(dir=workspace) as temp:
        data = Path(temp) / "restored"
        ops.extract_safe(archive, data)
        manifest = ops.verify_restore(data)
        require(len(manifest["files"]) == proof["files_verified"]
                and manifest["revision"] == REV and manifest["source"] == proof["source"]
                and manifest["referenced_uploads"] == proof["referenced_uploads"]
                and check_db(data) == proof["referenced_uploads"], "restored inventory mismatch")
        result = portable(data)
    require(ops.sha256(archive) == proof["sha256"] and compact(json.loads(receipt.read_bytes())) == proof,
            "NAS archive drift")
    return proof, result


def attest(request, proof, content):
    validate(request, proof)
    require(request["snapshot"]["content_sha256"] == content, "independent content mismatch")
    return dict(destination="NAS", plan_id=request["snapshot"]["plan_id"], action=request["action"],
                snapshot_id=request["snapshot"]["id"], request_sha256=digest(request),
                content_sha256=content, proof=proof)


def receive(ops, root, workspace, stamp, request):
    proof, content = read_archive(ops, root, stamp, workspace)
    answer = attest(request, proof, content)
    write_once(workspace / ("nas-" + answer["request_sha256"] + ".json"), answer)
    return answer


def verify(request, answer, ecs, received):
    proof = answer["proof"]
    require(digest(answer) == digest(attest(request, proof, request["snapshot"]["content_sha256"])),
            "acknowledgement mismatch")
    for field in ("id", "sha256", "bytes", "snapshot_at", "revision", "referenced_uploads"):
        require(ecs[field] == proof[field], "ECS backup mismatch")
    for field in ("id", "sha256", "bytes", "snapshot_at", "api_image"):
        require(received[field] == proof[field], "ECS receipt mismatch")
    require(ecs["sha256_verified"] is True and instant(received["received_at"]) >= instant(proof["snapshot_at"]),
            "ECS backup confirmation missing")
    return request["snapshot"]["sha256"]


if __name__ == "__main__":
    import os
    import sys
    os.umask(0o077)
    base = NAS_ROOT / "preflight-0040-app-20261224-r2" / "p2"
    require(Path.cwd() == base and base.resolve() == base and len(sys.argv) == 3, "NAS workspace")
    sys.path.insert(0, str(NAS_ROOT / "ops"))
    import common
    require(hashlib.sha256(Path(common.__file__).read_bytes()).hexdigest() ==
            "7560c171662b639a0167b046e4e47168beaafcaa5729b7ebec626cec1b190f48", "verification utility")
    if sys.argv[1] == "inspect":
        proof, content = read_archive(common, NAS_ROOT, sys.argv[2], base)
        print(json.dumps(dict(proof=proof, content_sha256=content)))
    elif sys.argv[1] == "confirm":
        print(json.dumps(receive(common, NAS_ROOT, base, sys.argv[2], json.loads(sys.stdin.buffer.read(32769)))))
    else:
        raise SystemExit("unsupported NAS operation")

