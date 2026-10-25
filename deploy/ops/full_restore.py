#!/usr/bin/env python3
"""Manual full-site restore on an internal Docker network, never a published port.

Requires local, content-addressed candidate images and an existing verified backup.
This is additional to drill.py's compatible scheduled API-only monthly check.
"""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import uuid

try:
    from . import common as c
    from .restore_probe import business_projection
except ImportError:
    import common as c
    from restore_probe import business_projection

DIGEST = re.compile(r'^sha256:[a-f0-9]{64}$')
IDENTITY = re.compile(r'^full-site-[a-f0-9]{32}$')


def preflight(root, api_image, web_image, proxy_image=None, archive=None):
    root = Path(root)
    if not root.is_absolute() or root.is_symlink() or not root.is_dir() or root.parent == root:
        raise ValueError('Existing absolute private backup root required')
    if root != root.resolve():
        raise ValueError('Canonical backup root required')
    c.guard_directories(root, ('archives', 'full-site-drills', 'full-site-reports'))
    last = c.read_json(root / 'last-success.json')
    archive = Path(archive) if archive else Path(last.get('archive', ''))
    if (not archive.is_absolute() or archive.parent != root / 'archives' or archive.is_symlink()
            or not archive.is_file() or not archive.name.endswith('.tar.gz')):
        raise ValueError('Archive must be an existing regular file in root/archives')
    proof = (last if archive == Path(last.get('archive', '')) else
             c.read_json(archive.with_name(archive.name[:-7] + '.verified.json')))
    if not proof.get('verified') or proof.get('sha256') != c.sha256(archive):
        raise ValueError('Verified archive proof mismatch')
    images = {'api_image': api_image, 'web_image': web_image, 'proxy_image': proxy_image or web_image}
    for image in images.values():
        if not DIGEST.fullmatch(image):
            raise ValueError('Supply frozen sha256 image IDs, never tags')
    for image in set(images.values()):
        result = subprocess.run(['docker', 'image', 'inspect', image], capture_output=True,
                                text=True, check=True, timeout=30)
        if json.loads(result.stdout)[0]['Id'] != image:
            raise ValueError('Local Docker content ID mismatch')
    return {**images, 'archive': str(archive), 'backup_sha256': proof['sha256'],
            'backup_id': proof.get('time', archive.name[:-7]), 'expanded_bytes': proof.get('expanded_bytes', 0)}


def container_command(identity, role, image):
    if not IDENTITY.fullmatch(identity) or role not in ('api', 'web', 'proxy', 'probe') or not DIGEST.fullmatch(image):
        raise ValueError('Invalid disposable container identity')
    return ['docker', 'run', '--pull=never', '--name', identity + '-' + role,
            '--label', 'benchshop.full-site-drill=' + identity, '--network', identity,
            '--pids-limit', '128', '--memory', '1g', '--cap-drop=ALL',
            '--security-opt', 'no-new-privileges']


def remove_disposable(root, directory, identity):
    root, directory = Path(root), Path(directory)
    if (not IDENTITY.fullmatch(identity) or directory != root / 'full-site-drills' / identity
            or directory.is_symlink() or directory.resolve() != directory
            or root.resolve() != root or root.parent == root):
        raise ValueError('Refusing cleanup outside exact disposable target')
    if directory.exists():
        shutil.rmtree(directory)


def certificates(directory):
    # Only temporary local CA material; no production key or configuration is read.
    def openssl(*args):
        subprocess.run(['openssl', *args], check=True, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=30)
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
            '-subj', '/CN=BenchShop Restore Drill CA', '-addext', 'basicConstraints=critical,CA:TRUE',
            '-keyout', str(directory / 'ca.key'), '-out', str(directory / 'ca.crt'))
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=restore.test',
            '-keyout', str(directory / 'server.key'), '-out', str(directory / 'server.csr'))
    extensions = directory / 'certificate.ext'
    extensions.write_text('subjectAltName=DNS:restore.test\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n')
    openssl('x509', '-req', '-in', str(directory / 'server.csr'), '-CA', str(directory / 'ca.crt'),
            '-CAkey', str(directory / 'ca.key'), '-CAcreateserial', '-days', '2',
            '-extfile', str(extensions), '-out', str(directory / 'server.crt'))


def run(root, api_image, web_image, proxy_image=None, archive=None):
    root = Path(root)
    plan = preflight(root, api_image, web_image, proxy_image, archive)
    identity = 'full-site-' + uuid.uuid4().hex
    directory = root / 'full-site-drills' / identity
    reports = root / 'full-site-reports' / identity
    if not c.space_ok(shutil.disk_usage(root).free, Path(plan['archive']).stat().st_size, plan['expanded_bytes']):
        raise OSError('Insufficient private drill space')
    reports.mkdir(mode=0o700, parents=True)
    directory.mkdir(mode=0o700, parents=True)
    created, network_created = [], False
    result = {'at': c.iso(), 'status': 'running', 'identity': identity, 'candidate': plan,
              'network': 'internal; no published ports', 'report_directory': str(reports),
              'visual_review': 'awaiting_visual_review', 'pdf_scope': 'quote/share/inquiry; zh/en; text/illustrated'}
    start = time.monotonic()
    def docker(args, **kwargs):
        return subprocess.run(args, check=True, capture_output=True, text=True, timeout=kwargs.pop('timeout', 180), **kwargs)
    def launch(role, image, extra, command=()):
        try:
            output = docker(container_command(identity, role, image) + extra + [image, *command])
        except subprocess.CalledProcessError:
            # Docker can create a container before failing its start. Retain only our label.
            inspected = subprocess.run(['docker', 'inspect', identity + '-' + role], capture_output=True, text=True, timeout=30)
            if inspected.returncode == 0:
                owned = json.loads(inspected.stdout)[0]
                if owned['Config']['Labels'].get('benchshop.full-site-drill') == identity:
                    created.append((identity + '-' + role, owned['Id']))
            raise
        inspected = json.loads(docker(['docker', 'inspect', identity + '-' + role]).stdout)[0]
        if inspected['Config']['Labels'].get('benchshop.full-site-drill') != identity:
            raise ValueError('Disposable container ownership mismatch')
        created.append((identity + '-' + role, inspected['Id']))
        return output
    try:
        result['phase'] = 'verify_and_stage_backup'
        data = directory / 'data'
        c.extract_safe(plan['archive'], data)
        manifest = c.verify_restore(data)
        result['source_revision'] = manifest['revision']
        # Never use recovery settings to construct runtime config. Store only our allowlist.
        result['recovery_configuration'] = {'database': '/data/boten.db', 'uploads': '/data/uploads/catalog',
            'origin': 'https://restore.test', 'environment': 'isolated-drill', 'credentials': 'ephemeral synthetic only'}
        (data / 'recovery.json').unlink(missing_ok=True)
        with closing(sqlite3.connect(data / 'boten.db')) as db:
            db.execute('DELETE FROM sessions')
            db.execute('UPDATE users SET enabled=0')
            db.commit()
        c.atomic_json(directory / 'pre-migration.json', business_projection(data / 'boten.db'))
        result['phase'] = 'temporary_ca'
        certificates(directory)
        proxy_config = directory / 'proxy.conf'
        proxy_config.write_text('''server {
 listen 443 ssl; server_name restore.test;
 ssl_certificate /etc/nginx/drill/server.crt; ssl_certificate_key /etc/nginx/drill/server.key;
 location / { proxy_pass http://web:80; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto https; }
}
''')
        # The host parent stays 0700. Nginx receives only these ephemeral leaf
        # files, not the directory containing the backup copy or CA private key.
        for leaf in (proxy_config, directory / 'server.crt', directory / 'server.key'):
            leaf.chmod(0o644)
        probe = Path(__file__).with_name('restore_probe.py')
        if not probe.is_file():
            raise ValueError('Restore probe source missing')
        shutil.copyfile(probe, directory / 'restore_probe.py')
        result['phase'] = 'internal_network'
        docker(['docker', 'network', 'create', '--internal', '--label', 'benchshop.full-site-drill=' + identity, identity])
        network_created = True
        env = ['-e', 'BOTEN_DATABASE_PATH=/data/boten.db', '-e', 'BOTEN_UPLOAD_DIR=/data/uploads/catalog',
               '-e', 'BOTEN_ENV=production', '-e', 'BOTEN_CORS_ORIGINS=https://restore.test']
        owner = ['--user', '{}:{}'.format(getattr(os, 'getuid', lambda: 0)(), getattr(os, 'getgid', lambda: 0)())]
        result['phase'] = 'api_start_and_migration'
        launch('api', plan['api_image'], ['-d', '--network-alias', 'api', '-v', str(data) + ':/data', *owner, *env])
        nginx_caps = ['--cap-add=SETUID', '--cap-add=SETGID', '--cap-add=CHOWN']
        result['phase'] = 'web_and_proxy_start'
        launch('web', plan['web_image'], ['-d', '--network-alias', 'web', *nginx_caps])
        launch('proxy', plan['proxy_image'], ['-d', '--network-alias', 'restore.test',
               *nginx_caps, '-v', str(proxy_config) + ':/etc/nginx/conf.d/default.conf:ro',
               '-v', str(directory / 'server.crt') + ':/etc/nginx/drill/server.crt:ro',
               '-v', str(directory / 'server.key') + ':/etc/nginx/drill/server.key:ro'])
        # Probe container shares only the disposable copy. Its real HTTP requests traverse TLS/Web/API.
        result['phase'] = 'https_business_probe'
        output = launch('probe', plan['api_image'], ['--entrypoint', 'python',
            '-v', str(directory) + ':/drill:ro', '-v', str(data) + ':/data',
            '-v', str(reports) + ':/samples', '-e', 'PYTHONPATH=/app', *owner, *env], ['/drill/restore_probe.py'])
        result['checks'] = json.loads(output.stdout.splitlines()[-1])
        result['status'] = 'passed'
        result['phase'] = 'checks_complete'
    except Exception as error:
        # Exception class only: Docker logs/HTTP bodies can contain copied private data.
        result.update(status='failed', error=type(error).__name__)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            # Diagnostic data stays in the private report, never printed as a
            # command line or included in a public candidate/source package.
            (reports / 'failure.stderr').write_text(error.stderr[-16000:])
        for name, _ in created:
            try:
                logs = subprocess.run(['docker', 'logs', '--tail', '80', name], capture_output=True, text=True, timeout=15)
                (reports / (name + '.log')).write_text(((logs.stdout or '') + (logs.stderr or ''))[-20000:])
            except (OSError, subprocess.SubprocessError):
                pass
        raise
    finally:
        cleanup_errors = []
        for name, container_id in reversed(created):
            try:
                inspected = json.loads(docker(['docker', 'inspect', name]).stdout)[0]
                if (inspected['Id'] != container_id or inspected['Config']['Labels'].get('benchshop.full-site-drill') != identity):
                    raise ValueError('Disposable container ownership changed')
                docker(['docker', 'rm', '-f', container_id])
            except Exception as error:
                cleanup_errors.append(type(error).__name__)
        if network_created:
            try:
                inspected = json.loads(docker(['docker', 'network', 'inspect', identity]).stdout)[0]
                if inspected['Labels'].get('benchshop.full-site-drill') != identity:
                    raise ValueError('Disposable network ownership changed')
                docker(['docker', 'network', 'rm', identity])
            except Exception as error:
                cleanup_errors.append(type(error).__name__)
        # Keep the copy while containers remain, so cleanup failure cannot delete an active mount.
        if not cleanup_errors:
            try:
                remove_disposable(root, directory, identity)
            except Exception as error:
                cleanup_errors.append(type(error).__name__)
        if cleanup_errors:
            result.update(status='failed', cleanup_errors=cleanup_errors, disposable_retained=True)
        result['duration_seconds'] = time.monotonic() - start
        c.atomic_json(reports / 'report.json', result)
    if result['status'] != 'passed':
        raise RuntimeError('Drill cleanup incomplete; inspect private report')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True)
    parser.add_argument('--api-image', required=True)
    parser.add_argument('--web-image', required=True)
    parser.add_argument('--proxy-image')
    parser.add_argument('--archive')
    args = parser.parse_args()
    os.umask(0o077)
    try:
        print(json.dumps(run(Path(args.root), args.api_image, args.web_image, args.proxy_image, args.archive)))
    except Exception as error:
        print(json.dumps({'status': 'failed', 'error': type(error).__name__}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
