"""Read-only Linux image gate; pipe into Python in a disposable API container.

Run after the isolated HTTP/PDF probe to inspect the actual API PID 1 mappings.
This validates a bounded mitigation, not the absence of every vulnerability.
"""
import json
from pathlib import Path
import shutil
import subprocess


def main():
    forbidden = {name: shutil.which(name) for name in ('infocmp', 'mount', 'umount', 'nsenter', 'homectl', 'systemd-homed', 'getfacl', 'setfacl')}
    setid = sorted(str(path) for path in Path('/usr').rglob('*')
                   if path.is_file() and not path.is_symlink() and path.stat().st_mode & 0o6000)
    status = dict(line.split(':', 1) for line in Path('/proc/1/status').read_text().splitlines() if ':' in line)
    capabilities = {name: int(status[name].strip(), 16) for name in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb')}
    archive_tar = subprocess.run(['perl', '-MArchive::Tar', '-e', 'print $Archive::Tar::VERSION'], capture_output=True, text=True) if shutil.which('perl') else None
    loaded = sorted({line.split()[-1] for line in Path('/proc/1/maps').read_text().splitlines() if '/' in line})
    vulnerable_libraries = [name for name in loaded if any(lib in name for lib in ('libacl.so', 'libmount.so', 'libsystemd.so', 'libudev.so'))]
    mounts = [line for line in (Path('/etc/fstab').read_text() if Path('/etc/fstab').exists() else '').splitlines() if line.strip() and not line.lstrip().startswith('#')]
    checks = {
        'unused_vulnerable_commands_absent': not any(forbidden.values()),
        'homed_daemon_absent': not Path('/usr/lib/systemd/systemd-homed').exists(),
        'perl_archive_tar_absent': archive_tar is None or (archive_tar.returncode != 0 and "Can't locate Archive/Tar.pm" in archive_tar.stderr),
        'no_setuid_or_setgid_files': not setid,
        'no_linux_capabilities': not any(capabilities.values()),
        'no_new_privileges': status['NoNewPrivs'].strip() == '1',
        'no_authorized_fstab_mounts': not mounts,
        'api_does_not_load_acl_mount_systemd': not vulnerable_libraries,
    }
    report = {'checks': checks, 'commands': forbidden, 'setid_files': setid,
              'capabilities': capabilities, 'no_new_privileges': status['NoNewPrivs'].strip(),
              'pid1_executable': str(Path('/proc/1/exe').resolve()), 'loaded_libraries': loaded,
              'vulnerable_libraries_loaded': vulnerable_libraries, 'fstab_entries': mounts}
    print(json.dumps(report, sort_keys=True))
    if not all(checks.values()):
        raise SystemExit('Security gate failed: ' + ', '.join(name for name, ok in checks.items() if not ok))


if __name__ == '__main__':
    main()
