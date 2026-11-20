import gzip
import hashlib
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile

import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "deploy/ops/benchshop-image-import"
loader = importlib.machinery.SourceFileLoader("benchshop_image_import", str(SCRIPT))
spec = importlib.util.spec_from_loader(loader.name, loader)
importer = importlib.util.module_from_spec(spec)
loader.exec_module(importer)

TAG = "benchshop-candidate:api-synthetic"
OTHER_TAG = "benchshop-candidate:api-other"
BAD_ID = "sha256:" + "0" * 64
RUNTIME_ID = "sha256:" + "f" * 64


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def encode(data):
    return json.dumps(data, separators=(",", ":")).encode()


def tar_bytes(files):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w") as archive:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    return result.getvalue()


def image_archive(*, tag=TAG, legacy_tags=None, oci_tag=None, repository_tag=None,
                  extra_descriptor=False, extra_image=False, damaged_layer=False,
                  oci_config_mismatch=False, include_oci=True, gzip_layer=False):
    layer = tar_bytes({"synthetic.txt": b"evidence only"})
    diff_id = digest(layer)
    if gzip_layer:
        layer = gzip.compress(layer)
    layer_digest = digest(layer)
    config = encode({"os": "linux", "architecture": "amd64",
                     "rootfs": {"type": "layers", "diff_ids": [diff_id]}})
    config_id = digest(config)
    config_path = "blobs/" + config_id.replace(":", "/")
    layer_path = "blobs/" + layer_digest.replace(":", "/")
    item = {"Config": config_path, "RepoTags": legacy_tags if legacy_tags is not None else [tag],
            "Layers": [layer_path]}
    files = {
        config_path: config,
        layer_path: b"x" + layer[1:] if damaged_layer else layer,
        "manifest.json": encode([item] * (2 if extra_image else 1)),
        "repositories": encode({tag.split(":")[0]: {
            (repository_tag or tag).split(":")[1]: layer_digest.split(":")[1]
        }}),
    }
    if include_oci:
        other_config_id = BAD_ID if oci_config_mismatch else config_id
        manifest = encode({"schemaVersion": 2, "mediaType": "application/vnd.oci.image.manifest.v1+json",
                           "config": {"digest": other_config_id, "size": len(config),
                                      "mediaType": "application/vnd.oci.image.config.v1+json"},
                           "layers": [{"digest": layer_digest, "size": len(layer),
                                       "mediaType": "application/vnd.oci.image.layer.v1.tar"
                                       + ("+gzip" if gzip_layer else "")}]})
        manifest_id = digest(manifest)
        name, ref = (oci_tag or tag).split(":")
        descriptor = {
            "digest": manifest_id,
            "size": len(manifest),
            "mediaType": "application/vnd.oci.image.manifest.v1+json",
            "annotations": {"io.containerd.image.name": f"docker.io/library/{name}:{ref}",
                            "org.opencontainers.image.ref.name": ref},
        }
        files["blobs/" + manifest_id.replace(":", "/")] = manifest
        files["index.json"] = encode({"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json",
                                     "manifests": [descriptor] * (2 if extra_descriptor else 1)})
        files["oci-layout"] = encode({"imageLayoutVersion": "1.0.0"})
    return gzip.compress(tar_bytes(files)), config_id, [diff_id]


class FakeDocker:
    def __init__(self, config_id, layers, *, existing=None, loaded_config=None, loaded_layers=None):
        self.config_id = config_id
        self.layers = layers
        self.existing = existing
        self.loaded_config = loaded_config
        self.loaded_layers = loaded_layers
        self.calls = []
        self.loaded = False

    def inspect(self, tag):
        self.calls.append(("inspect", tag))
        if not self.loaded:
            return self.existing
        layers = self.layers if self.loaded_layers is None else self.loaded_layers
        return RUNTIME_ID, layers

    def load(self, path):
        self.calls.append(("load", Path(path).read_bytes()))
        self.loaded = True

    def exported_config(self, image_id, staging):
        self.calls.append(("exported_config", image_id))
        return (self.loaded_config or self.config_id) if self.loaded else BAD_ID


def run(tmp_path, data, config, docker, *, approved=None, tag=TAG, service="api"):
    releases = tmp_path / "releases"
    releases.mkdir(mode=0o700, exist_ok=True)
    with io.BytesIO(data) as source:
        return importer.import_candidate(source, "synthetic.tar.gz", approved or digest(data)[7:],
                                         config, tag, service, releases, "synthetic-operator", docker)


@pytest.mark.parametrize(
    "variant",
    ["bad-archive-sha", "bad-source-id", "conflict", "legacy-alias", "oci-alias",
     "repositories-alias", "extra-oci-image", "extra-legacy-image",
     "mismatched-oci-config", "wrong-layer", "foreign-tag"],
)
def test_refuses_before_loading(tmp_path, variant):
    options = {
        "legacy-alias": {"legacy_tags": [TAG, OTHER_TAG]},
        "oci-alias": {"oci_tag": OTHER_TAG},
        "repositories-alias": {"repository_tag": OTHER_TAG},
        "extra-oci-image": {"extra_descriptor": True},
        "extra-legacy-image": {"extra_image": True},
        "mismatched-oci-config": {"oci_config_mismatch": True},
        "wrong-layer": {"damaged_layer": True},
    }
    data, config, layers = image_archive(**options.get(variant, {}))
    existing = (RUNTIME_ID, layers) if variant == "conflict" else None
    docker = FakeDocker(config, layers, existing=existing)
    with pytest.raises(importer.ImportRejected):
        run(tmp_path, data, BAD_ID if variant == "bad-source-id" else config, docker,
            approved=BAD_ID[7:] if variant == "bad-archive-sha" else None,
            tag="unrelated:latest" if variant == "foreign-tag" else TAG)
    assert all(call[0] != "load" for call in docker.calls)
    assert list((tmp_path / "releases").rglob("*.json")) == []


@pytest.mark.parametrize("service,include_oci,gzip_layer", [
    ("api", True, False), ("web", True, False), ("api", True, True), ("api", False, False),
])
def test_receipt_matches_private_archive_and_runtime(tmp_path, service, include_oci, gzip_layer):
    tag = f"benchshop-candidate:{service}-synthetic"
    data, config, layers = image_archive(tag=tag, include_oci=include_oci, gzip_layer=gzip_layer)
    docker = FakeDocker(config, layers)
    path = run(tmp_path, data, config, docker, tag=tag, service=service)
    saved = json.loads(path.read_text())
    assert saved == {
        "imported_at": saved["imported_at"],
        "service": service,
        "archive": "synthetic.tar.gz",
        "archive_sha256": digest(data)[7:],
        "archive_bytes": len(data),
        "image_ref": tag,
        "source_image_id": config,
        "image_id": RUNTIME_ID,
        "operator": "synthetic-operator",
        "layer_diff_ids": layers,
    }
    assert [call[1] for call in docker.calls if call[0] == "load"] == [data]
    assert list((tmp_path / "releases").iterdir()) == [path.parent]


@pytest.mark.parametrize("failure", ["runtime-config", "runtime-layers"])
def test_failed_runtime_verification_leaves_no_receipt(tmp_path, failure):
    data, config, layers = image_archive()
    docker = FakeDocker(config, layers, loaded_config=BAD_ID if failure == "runtime-config" else None,
                        loaded_layers=[BAD_ID] if failure == "runtime-layers" else None)
    with pytest.raises(importer.ImportRejected):
        run(tmp_path, data, config, docker)
    assert sum(call[0] == "load" for call in docker.calls) == 1
    assert list((tmp_path / "releases").rglob("*.json")) == []


def test_existing_identical_image_can_be_reused_without_load(tmp_path):
    data, config, layers = image_archive()
    docker = FakeDocker(config, layers, existing=(config, layers))
    receipt = json.loads(run(tmp_path, data, config, docker).read_text())
    assert receipt["image_id"] == receipt["source_image_id"] == config
    assert all(call[0] != "load" for call in docker.calls)


def test_docker_adapter_attests_the_running_store_export(tmp_path, monkeypatch):
    data, config, layers = image_archive()
    calls = []

    def fake_run(argv, **options):
        assert argv[:3] == ["/usr/bin/docker", "--host=unix:///var/run/docker.sock", "image"]
        assert "DOCKER_HOST" not in options["env"]
        action = argv[3]
        calls.append(action)
        if action == "inspect" and calls == ["inspect"]:
            return subprocess.CompletedProcess(argv, 1, "", "Error: No such image: " + TAG)
        if action == "inspect":
            assert argv[-1] == TAG
            stdout = json.dumps({"Id": RUNTIME_ID, "RootFS": {"Layers": layers}})
            return subprocess.CompletedProcess(argv, 0, stdout, "")
        if action == "load":
            assert Path(argv[-1]).read_bytes() == data
        if action == "save":
            assert argv[-1] == RUNTIME_ID
            Path(argv[-2]).write_bytes(gzip.decompress(data))
        return subprocess.CompletedProcess(argv, 0, "", "")

    monkeypatch.setattr(importer.subprocess, "run", fake_run)
    receipt = json.loads(run(tmp_path, data, config, importer.Docker()).read_text())
    assert calls == ["inspect", "load", "inspect", "save", "inspect"]
    assert receipt["source_image_id"] == config and receipt["image_id"] == RUNTIME_ID


def test_changed_tag_does_not_get_a_receipt(tmp_path, monkeypatch):
    data, config, layers = image_archive()
    docker = FakeDocker(config, layers)
    states = iter([None, (RUNTIME_ID, layers), (BAD_ID, layers)])
    monkeypatch.setattr(docker, "inspect", lambda _: next(states))
    with pytest.raises(importer.ImportRejected, match="tag changed"):
        run(tmp_path, data, config, docker)
    assert list((tmp_path / "releases").rglob("*.json")) == []


@pytest.mark.skipif(os.name != "posix", reason="Linux directory-fd and O_NOFOLLOW semantics")
def test_source_path_cannot_escape_or_use_links(tmp_path):
    candidates = tmp_path / "candidates"
    candidates.mkdir()
    source = tmp_path / "approved.tar"
    source.write_bytes(b"synthetic")
    (candidates / "link.tar").symlink_to(source)
    (candidates / "outside").symlink_to(tmp_path, target_is_directory=True)
    for path in ("../approved.tar", "link.tar", "outside/approved.tar"):
        with pytest.raises((importer.ImportRejected, OSError)), importer.open_candidate(candidates, path):
            pytest.fail(f"unsafe source accepted: {path}")
    good_path = candidates / "approved.tar"
    good_path.write_bytes(source.read_bytes())
    with importer.open_candidate(candidates, "approved.tar") as handle:
        assert handle.read() == b"synthetic"
    os.link(good_path, candidates / "hardlink.tar")
    with pytest.raises(importer.ImportRejected), importer.open_candidate(candidates, "hardlink.tar"):
        pytest.fail("hard-linked source accepted")

