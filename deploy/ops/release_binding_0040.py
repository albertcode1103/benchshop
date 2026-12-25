"""Review-only 0040 r2 plan extension. No Docker mutations or release operations."""
import hashlib
import json
import re
import stat
import subprocess
from datetime import datetime
from pathlib import Path

RELEASES = Path("/opt/benchshop-production/releases")
DEFAULT = "89aa3dacd545e81f8896548bd709ffcd9d7b400dc0adc90322675108c6a2d7ae"
SITE = "fea980becff8cc4856998cbb54aa078093257d05fdfd0d6cb461c4a202c31c0f"
PREVIOUS = {
    "api": "sha256:7facbdbef45570a79825e8b440c49bf5f71209d514afa7d299fe97a5ad2ed338",
    "web": "sha256:02dc920ef1bec9cc919a70bf257c78662935a0d2a4da397f974c6e9fbf43f8ec",
    "tls": "sha256:8cfe98c84ba454200af26cf1912b1435be936d9944d47c3246c5da848a5c8af7",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_protected(path):
    for item in (path, *path.parents):
        info = item.lstat()
        kind = stat.S_ISREG if item == path else stat.S_ISDIR
        require(kind(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                "untrusted release path")
    return path.read_bytes()


def raw_digest(data):
    return hashlib.sha256(data).hexdigest()


COMPOSE = "a5778b6ae7d03aa5b8182c8423601b6a8c29605a56406a41e176604fa9d2ba34"
TEMPLATE = RELEASES / "templates/compose.ecs.0040.yml"
BASE = RELEASES / "compose.ecs.yml"
SITE_PATH = RELEASES / "tls-0039/candidate.conf"
DATES = {"candidate": "20261224", "rollback": "20261208"}
REV = "20261122_0040"
PINS = {
    "api-0040-app-20261208": {
        "sha256": "a8b0d23db39903751af6aa24a06b28ce6b223ca7faf04a0ba1c915779ca86413",
        "id": "sha256:5fa7d53bc18f7cb12ec7c092f8b23156565941a70cd9a0cabc3da5aeb54a1fa0",
        "bytes": 190592532,
        "layers": 22
    },
    "api-0040-app-20261224": {
        "sha256": "92342e093533c02932adda7c3aa4273eccca510fa451830cd50e88ee00a86f76",
        "id": "sha256:7891d7162a20d1dc20e0f08612549605ee63c00ffdcc336b55e717447eac7885",
        "bytes": 190610440,
        "layers": 22
    },
    "web-0040-app-20261208": {
        "sha256": "6ca33275e823f2948a226eb218bf48d4a08b4775690957e244710362d5f38735",
        "id": "sha256:73119581ff135ccb10558612034121585f459ae25f6afbbf0545bc42f86c21f2",
        "bytes": 385882463,
        "layers": 21
    },
    "web-0040-app-20261224": {
        "sha256": "7af84eeb9e692213eefeda8ff5531748ba3f1629c83fe0f5365f70bf850dae92",
        "id": "sha256:294be6c3366561a387ec87b7129c84d63a562aa8c9c433188fa04461b1f41590",
        "bytes": 385909600,
        "layers": 21
    },
    "tls-0040-app-20261208": {
        "sha256": "cc3df7fa0f538f94ed0c0942c5d339a3d94c0a9f84c4213aca4a398973fe366e",
        "id": "sha256:ff97d4e71655684b2d41cb375d7eb9c567fd12aef425ae9572b50a5548d7df91",
        "bytes": 40297761,
        "layers": 15
    },
    "tls-0040-app-20261224": {
        "sha256": "d5b5c4ae12ca3016b777f3b615b6e3f24239cdaee7871e862001598e3834aff4",
        "id": "sha256:245d3292ee6387bf069169b546ba681cd99a087f1b34d0c13d53f042b002a5dc",
        "bytes": 40299028,
        "layers": 15
    }
}


def label(role):
    return subprocess.check_output([
        "docker", "inspect", "--format",
        '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
        "benchshop-production-" + role + "-1",
    ], text=True).strip()


def import_key(side, role):
    return ("rollback_" if side == "rollback" else "") + role + "_import"


def validate_row(side, role, row):
    key = f"{role}-0040-app-{DATES[side]}"
    ref = "benchshop-candidate:" + key + "-r2"
    pin = PINS[key]
    require(row["tag"] == ref and row["source_image_id"] == pin["id"]
            and row["archive_sha256"] == pin["sha256"], "archive or source mismatch")
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", row["image_id"]), "runtime ID")
    require(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json", row["receipt"]), "receipt name")
    require(re.fullmatch(r"[a-f0-9]{64}", row["receipt_sha256"]), "receipt SHA")
    return pin


def verify_receipt(side, role, row, read):
    pin = validate_row(side, role, row)
    raw = read(RELEASES / "imports" / row["receipt"])
    require(raw_digest(raw) == row["receipt_sha256"], "receipt drift")
    receipt = json.loads(raw)
    expected = dict(service=role, image_ref=row["tag"], source_image_id=pin["id"],
                    image_id=row["image_id"], archive_sha256=pin["sha256"], archive_bytes=pin["bytes"])
    require(all(receipt[k] == v for k, v in expected.items()), "receipt identity mismatch")
    layers = receipt["layer_diff_ids"]
    require(isinstance(layers, list) and len(layers) == pin["layers"] and
            all(re.fullmatch("sha256:[0-9a-f]{64}", x) for x in layers), "layer list")
    require(datetime.fromisoformat(receipt["imported_at"].replace("Z", "+00:00")).tzinfo
            and isinstance(receipt["operator"], str) and receipt["operator"].strip()
            and re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", receipt["archive"]), "import metadata")


def bind(plan, binding, resolve, running, read=read_protected, config_files=label, side="previous"):
    require(plan["image_source"] == "offline", "offline only")
    require(binding["revision"] == binding["previous_revision"] == REV, "revision mismatch")
    for prefix, path, sha in (("", TEMPLATE, COMPOSE), ("previous_", BASE, DEFAULT)):
        require(plan[prefix + "compose_ecs_path"] == path.as_posix()
                and plan[prefix + "compose_ecs_sha256"] == raw_digest(read(path)) == sha, "Compose drift")
    require(binding["compose_sha256"] == COMPOSE and binding["previous_compose_sha256"] == DEFAULT,
            "template mismatch")
    require(binding["site_sha256"] == SITE, "site binding")
    if "stack_binding" not in plan:
        require(raw_digest(read(SITE_PATH)) == SITE, "site drift at plan creation")
    for role in PREVIOUS:
        expected = PREVIOUS[role] if side == "previous" else binding[side][role]["image_id"]
        require(running(role) == expected, "runtime drift")
        if role != "tls":
            require(config_files(role) == TEMPLATE.as_posix(), "running template label mismatch")
            require(plan["previous_" + role + "_id"] == PREVIOUS[role], "previous identity")
    seen = set(PREVIOUS.values())
    for version in DATES:
        for role in PREVIOUS:
            row = binding[version][role]
            verify_receipt(version, role, row, read)
            runtime = row["image_id"]
            require(runtime not in seen and resolve(row["tag"]) == runtime, "image drift or alias")
            seen.add(runtime)
            if version == "candidate" and role != "tls":
                require((plan[role + "_image"], plan[role + "_source_image_id"], plan[role + "_image_id"])
                        == (row["tag"], row["source_image_id"], runtime), "candidate mismatch")
    return dict(binding, previous_tls_id=PREVIOUS["tls"])


def inventory(manifest):
    binding = manifest["stack_binding"]
    require(binding["previous_tls_id"] == PREVIOUS["tls"] and manifest["images"]["previous"] == PREVIOUS,
            "previous stack")
    require(manifest["revision"] == manifest["previous_revision"] == REV
            and binding["revision"] == binding["previous_revision"] == REV, "0040 only")
    require(binding["compose_sha256"] == COMPOSE and binding["previous_compose_sha256"] == DEFAULT
            and binding["site_sha256"] == SITE, "config pins")
    artifacts = manifest["artifacts"]
    for name, path, sha in (("compose", TEMPLATE, COMPOSE), ("previous_compose", BASE, DEFAULT)):
        require((artifacts[name]["path"], artifacts[name]["sha256"]) == (path.as_posix(), sha), name)
    seen = set(PREVIOUS.values())
    for side in DATES:
        for role in PREVIOUS:
            row = binding[side][role]
            validate_row(side, role, row)
            item = artifacts[import_key(side, role)]
            require(item["path"] == (RELEASES / "imports" / row["receipt"]).as_posix()
                    and item["sha256"] == row["receipt_sha256"], "receipt artifact")
            require(manifest["images"][side][role] == row["image_id"] and row["image_id"] not in seen,
                    "duplicate or mismatched image")
            seen.add(row["image_id"])


def observe_stack(manifest, run, read=read_protected):
    inventory(manifest)
    artifact = manifest["artifacts"]["plan"]
    path = RELEASES / "plans" / (manifest["plan_id"] + ".json")
    raw = read(path)
    require(artifact["path"] == path.as_posix() and raw_digest(raw) == artifact["sha256"], "plan drift")
    plan = json.loads(raw)
    require(plan["id"] == manifest["plan_id"] and plan["stack_binding"] == manifest["stack_binding"],
            "plan binding mismatch")
    def inspect(name, fmt):
        return run(["docker", "inspect", "--format", fmt, name]).strip()
    images = {role: inspect("benchshop-tls" if role == "tls" else "benchshop-production-" + role + "-1",
                            "{{.Image}}") for role in PREVIOUS}
    require(inspect("benchshop-tls", "{{.State.Running}}") == "true", "TLS stopped")
    side = "previous" if images == PREVIOUS else "candidate"
    bind(plan, plan["stack_binding"],
         lambda tag: run(["docker", "image", "inspect", "--format", "{{.Id}}", tag]).strip(),
         images.__getitem__, read,
         lambda role: inspect("benchshop-production-" + role + "-1",
                              '{{index .Config.Labels "com.docker.compose.project.config_files"}}'), side)
    return {"images": images, "plan_sha256": raw_digest(raw)}
