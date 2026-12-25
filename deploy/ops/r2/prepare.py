"""Produce review files in a separate namespace. Never overwrite legacy entries."""
import hashlib
from pathlib import Path
import shutil

root = Path("inputs")
out = Path("review")
out.mkdir(exist_ok=True)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def source(name, expected):
    data = (root / name).read_bytes()
    if sha(data) != expected:
        raise ValueError(name)
    return data.decode()


def write(name, text):
    (out / name).write_bytes(text.encode())


old = "2cde94cc07b7101adeef71d2ef2677a8fecf84005c634da5a139f0716fb2ee24"
helper = source("release_handover.py", old)
wrapper = source("benchshop-release", "0c3b5d3ae2e2c9b04983b00550c3ddcf76ae7a55d7fb94c52f2b1a9052ef99a4")
binding = source("binding.py", "61e1b9768b510906a07ecf6406f5c9e5f0607d58c7b480e0522da0d9c2bbc3a1")
new_binding = binding.replace('/ "plans"', '/ "plans-r2"')
helper = helper.replace('/ "plans"', '/ "plans-r2"').replace(
    'Path("/opt/benchshop-handover")', 'Path("/opt/benchshop-handover-r2")').replace(
    '/usr/local/bin/benchshop-release"', '/usr/local/bin/benchshop-release-r2"')
deny = '    return reject("r2 review only: TLS transition and recovery not approved")'
if helper.count(deny) != 1:
    raise ValueError("gate source changed")
helper = helper.replace("def apply_gate(manifest, receipts):", "def candidate_checks(manifest, receipts):")
helper = helper.replace(deny, '''    return {"passed": True}


def apply_gate(manifest, receipts):
    result = candidate_checks(manifest, receipts)
    if not result["passed"]:
        return result
    return {"passed": False, "errors": ["r2 review only: supervised approval required"]}''')
wrapper = wrapper.replace('/plans', '/plans-r2').replace('/lib/benchshop/', '/lib/benchshop-r2/')
wrapper = wrapper.replace('CANDIDATES="$ROOT/candidates"', 'CANDIDATES="$ROOT/releases/incoming-r2-20261224"')
wrapper = wrapper.replace('cmd=${1:-help}', '''cmd=${1:-help}
case "$cmd" in
  apply|rollback|maintenance-stop|maintenance-start)
    echo "R2 requires the supervised entry" >&2
    exit 2 ;;
esac''')
wrapper = wrapper.replace('  apply <plan-id> --confirm  deploy api/web images from a plan',
                          '  State changes require the separate supervised R2 entry.')
wrapper = wrapper.replace('Manifest (under /opt/benchshop-production/candidates):',
                          'Manifest (under /opt/benchshop-production/releases/incoming-r2-20261224):')
wrapper = wrapper.replace(old, sha(helper.encode())).replace(sha(binding.encode()), sha(new_binding.encode()))
write("benchshop-release-r2", wrapper)
write("release_handover.py", helper)
write("binding.py", new_binding)
tls = source("tls_switch_0040_r2.py", "f2a3b02c0b15951e0e62a864f3db8c8846db9fe2c1ef60749b48e3f80f75e517")
tls = tls.replace('/usr/local/bin/benchshop-release"', '/usr/local/bin/benchshop-release-r2"')
tls = tls.replace("            if swapped:", """            if action == "switch-candidate" and old_stopped:
                # Never restart the original 1.30.7 container after a failed first switch.
                details["restored"] = False
                try:
                    rollback = self.images["rollback"]["tls"]
                    require(rollback not in (current_image, target_image), "unsafe rescue image")
                    if swapped:
                        if self.docker.inspect_container(self.container)["State"]["Running"]:
                            self.docker.stop(self.container)
                        self.docker.rename(self.container, failed_name)
                    elif not renamed_old:
                        self.docker.rename(self.container, snapshot_name)
                    args = build_create_args(current_spec, rollback, target_config.path.as_posix(), self.container)
                    self.docker.create(args)
                    self.docker.start(self.container)
                    self._verify_state(rollback, target_config, "maintenance")
                    details.update(restored=True, maintenance_image=rollback, snapshot_container=snapshot_name)
                except Exception as rescue:
                    details["restore_error"] = str(rescue)
                    try:
                        self.docker.stop(self.container)
                    except Exception as stop_error:
                        details["stop_error"] = str(stop_error)
            elif swapped:""")
if "maintenance_image=rollback" not in tls:
    raise ValueError("missing first-switch guard")
write("tls_switch_0040_r2.py", tls)
for name in ("tests", "fixtures"):
    shutil.copytree(root / name, out / name, dirs_exist_ok=True)
for name, pin in (("r2_common.py","13f0fe6d9095c7d03ed8c138c77832072420b849397f5dca21506d0837f3bf10"),
                  ("tls_import_0040_r2.py","8581c69346ee67d0fb2e252e2e2568711d783ce65cb6aeabc99c9774757bffcb")):
    code = source(name, pin)
    if name.startswith("tls_import"):
        code = code.replace('candidates = root / "candidates"',
            'candidates = releases / "incoming-r2-20261224" if enforce_permissions else root / "candidates"')
        code = code.replace("exact approved TLS archive name under candidates",
                            "exact approved TLS archive name in the protected R2 staging directory")
    write(name, code)
full_name = "fullstack_rollback_0040_r2.py"
full = source(full_name, "01e8233b958cd34a2fff78519e541a7b446e5ba171ada18ce76a59f03a8ce8ec")
before, post = full.split("    def postopen_rollback(")
post = post.replace("db_fingerprint):", "db_fingerprint, confirmed_export=None):", 1)
first = post.index("            tls_maintenance = ")
last = post.index("            _validate_export(")
post = post[:first] + "            if confirmed_export is None:\n" + "".join(
    "    " + line for line in post[first:last].splitlines(keepends=True)
) + '''            else:
                details["maintenance_after_tls"] = _check_maintenance(self.probe, self.marker)
                require(confirmed_export["plan_id"] == self.plan_id
                        and db_fingerprint() == confirmed_export["sha256"], "protection boundary changed")
                details["resumed_export"] = True
                exported = confirmed_export
''' + post[last:]
write(full_name, before + "    def postopen_rollback(" + post)
for name in ("supervised.py", "transition.py", "recovery.py", "relay.py", "exchange.py"):
    shutil.copyfile(Path(__file__).with_name(name), out / name)
modules = ("supervised", "transition", "recovery", "relay", "exchange", "release_handover", "r2_common",
           "tls_switch_0040_r2", "fullstack_rollback_0040_r2", "tls_import_0040_r2")
pins = {m+".py": sha((out/(m+".py")).read_bytes()) for m in modules}
write("benchshop-supervised-r2", """#!/usr/bin/python3 -I
import hashlib, json, os, sys
from pathlib import Path
base = Path("/usr/local/lib/benchshop-r2")
if os.geteuid() or not sys.flags.isolated or len(sys.argv) != 4 or sys.argv[3] not in ("--confirm", "--ack"):
    raise SystemExit("requires controlled root invocation and explicit confirmation")
os.environ.clear()
os.environ.update(PATH="/usr/local/bin:/usr/bin:/bin", HOME="/root", LANG="C.UTF-8")
os.umask(0o077)
os.chdir("/")
sys.dont_write_bytecode = True
for name, expected in """ + repr(pins) + """.items():
    file = base/name
    for item in (file, *file.parents):
        info = item.lstat()
        if item.is_symlink() or info.st_uid or info.st_mode & 0o022:
            raise SystemExit("insecure module path")
    if not file.is_file() or hashlib.sha256(file.read_bytes()).hexdigest() != expected:
        raise SystemExit("module digest mismatch")
sys.path.insert(0,str(base))
from supervised import execute
answer = None
if sys.argv[3] == "--ack":
    if sys.argv[2] not in ("capture", "postopen"):
        raise SystemExit("acknowledgement not applicable")
    data = sys.stdin.buffer.read(32769)
    if len(data) > 32768:
        raise SystemExit("oversized acknowledgement")
    answer = json.loads(data)
    if not isinstance(answer, dict):
        raise SystemExit("invalid acknowledgement")
print(json.dumps(execute(sys.argv[1],sys.argv[2],answer)))
""")
launcher = (out / "benchshop-supervised-r2").read_text().split("from supervised import execute")[0]
launcher = launcher.replace('len(sys.argv) != 4 or sys.argv[3] not in ("--confirm", "--ack")',
                            'len(sys.argv) != 3 or sys.argv[2] != "--confirm"')
write("benchshop-tls-import-r2", launcher + """from tls_import_0040_r2 import main
sys.exit(main())
""")

