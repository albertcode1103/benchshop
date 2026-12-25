"""Verify a completed, isolated NAS transfer. No credentials, transport or production access."""
from pathlib import Path
import re

from recovery import REV, check_db, fingerprint, inventory, require, sync_tree


def attest(directory, request):
    stamp = request["id"]
    require(re.fullmatch(r"[0-9]{8}T[0-9]{12}Z", stamp), "snapshot id")
    require(re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", request["plan_id"]), "plan id")
    directory = Path(directory)
    require(directory.resolve() == directory and directory.name == stamp, "wrong transfer directory")
    files = inventory(directory)
    require(request["revision"] == REV and request["verified"] is True, "revision")
    require(len(files) == request["files_verified"] and
            sum(v[0] for v in files.values()) == request["bytes"], "transfer size")
    require(request["sha256"] == fingerprint(directory), "transfer checksum")
    require(check_db(directory) == request["referenced_uploads"], "reference count")
    sync_tree(directory)
    require(request["sha256"] == fingerprint(directory), "transfer changed")
    return dict(request,destination="NAS",acknowledged=True,quick_check="ok",foreign_key_errors=0)

