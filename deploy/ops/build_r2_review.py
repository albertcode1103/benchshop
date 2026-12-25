"""Build non-executable review artifacts from the frozen December 2026 inputs."""
import difflib
import hashlib
from pathlib import Path
import sys


def sha(data):
    return hashlib.sha256(data).hexdigest()


def frozen(path, expected):
    data = path.read_bytes()
    if sha(data) != expected:
        raise ValueError(f"unexpected baseline {path}")
    return data.decode()


def edit(text, before, after, count=1):
    if text.count(before) != count:
        raise ValueError(f"unexpected insertion point {before}")
    return text.replace(before, after)


def build(inputs, dest):
    dest.mkdir(exist_ok=True, parents=True)
    helper = frozen(inputs / "release_handover.same-revision.py",
                    "1b36c328ca5922aa9cdde08718a7744d1daaf99d3177983c638db91bbef2cdaf")
    base = frozen(inputs / "benchshop-release.same-revision",
                  "7128c1a7daf596269031461f6db3dfc2f3375747189451f3b99dc48fe7deb73a")
    wrapper = frozen(inputs / "benchshop-release.review",
                     "df6b5c5e1f4108d30b5017ded7892fa10c06192b4c95022a7aa967754a05dfc8")
    module = Path(__file__).with_name("release_binding_0040.py").read_text(encoding="utf8")
    # Inline the reviewed module so the single helper hash covers every check.
    code = module[module.index("DEFAULT ="):]
    updated = edit(helper, "def timestamp(value):", "import stat\n" + code + "\n\ndef timestamp(value):")
    updated = edit(updated, '"renewal_receipt",',
                   '"renewal_receipt", "tls_import", "rollback_api_import", "rollback_web_import", "rollback_tls_import",')
    updated = edit(updated, '    for key in ARTIFACTS:', """    try:
        inventory(manifest)
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        errors.append("r2 inventory mismatch " + str(exc))
    for key in ARTIFACTS:""")
    updated = edit(updated, '    observe("tls", tls)', """    observe("tls", tls)
    observe("stack_identity", lambda: observe_stack(manifest, run))""")
    updated = edit(updated, '    tls = evidence.get("tls", {})', """    # Switch all three images under maintenance after backup and before stack_ready.
    identity = evidence.get("stack_identity", {})
    require(identity.get("images") == manifest["images"][version], "runtime stack identity mismatch")
    require(identity.get("plan_sha256") == manifest["artifacts"]["plan"]["sha256"], "bound plan drift")
    tls = evidence.get("tls", {})""")
    updated = edit(updated, "    transition = (manifest", """    try:
        if observe_stack(manifest, run)["images"] != PREVIOUS:
            return reject("pre-apply stack changed")
    except (OSError, KeyError, TypeError, ValueError, AttributeError, subprocess.SubprocessError) as exc:
        return reject("r2 pre-apply check failed: " + str(exc))
    transition = (manifest""")
    updated = edit(updated, '    return {"passed": True, "errors": [], "target_revision": transition[1]}',
                   '    return reject("r2 review only: TLS transition and recovery not approved")')
    wrapper = edit(wrapper, "scope['PINS'], ", "", 2)
    wrapper = edit(wrapper, "4528db8065ddeb04ea0192b47dda78b894bc482486c75868f5f08f7dc197b8dc",
                   sha(module.encode()), 2)
    wrapper = edit(wrapper, sha(helper.encode()), sha(updated.encode()))
    wrapper = edit(wrapper, '  log "handover $operation plan=$id"', r"""  local helper=/usr/local/lib/benchshop/release_handover.py
  [ -f "$helper" ] && [ ! -L "$helper" ] || return 2
  printf '%s  %s\n' "$HANDOVER_HELPER_SHA" "$helper" | sha256sum --status -c - || return 2
  log "handover $operation plan=$id" """.rstrip())
    for name, old, new in (("release_handover.py", helper, updated), ("benchshop-release", base, wrapper)):
        (dest / name).write_bytes(new.encode())
        diff = difflib.unified_diff(old.splitlines(True), new.splitlines(True), "a/" + name, "b/" + name)
        (dest / (name + ".patch")).write_bytes("".join(diff).encode())
    (dest / "binding.py").write_bytes(module.encode())


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
