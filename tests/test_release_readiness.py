"""Release assets and production configuration, using only temporary files."""
import hashlib
import importlib.util
import json
from pathlib import Path

from PIL import Image
import pytest
import yaml


def asset_builder():
    assert importlib.util.find_spec('deploy.static_assets'), 'Static derivatives need a reproducible build step'
    from deploy.static_assets import build_variants
    return build_variants


@pytest.fixture
def web(tmp_path):
    root = tmp_path / 'web'
    (root / 'js').mkdir(parents=True)
    (root / 'tb').mkdir()
    source = root / 'tb/source.png'
    Image.new('RGB', (240, 120), 'blue').save(source)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    entries = [{'url': f'/assets/image-variants/{digest}-v2-{size}.webp', 'width': min(size, 240)} for size in (160, 480, 960, 1600)]
    (root / 'js/image-manifest.js').write_text('window.BenchShopStaticImages=' + json.dumps({'/tb/source.png': entries}) + ';')
    return root, source, entries


def test_static_build_produces_every_declared_variant_and_repairs_corruption(web, tmp_path):
    build = asset_builder()
    root, source, entries = web
    original = source.read_bytes()
    target = tmp_path / 'derived'
    first = build(root, target)
    assert len(first) == 4 and source.read_bytes() == original
    for entry in entries:
        path = target / Path(entry['url']).name
        with Image.open(path) as image:
            assert image.width == entry['width'] and image.height * 2 == image.width
    (target / Path(entries[0]['url']).name).write_bytes(b'broken')
    assert build(root, target) == first


@pytest.mark.parametrize('corruption', ['missing', 'changed', 'escape', 'wrong_width'])
def test_static_build_rejects_invalid_manifest_before_publishing(web, tmp_path, corruption):
    build = asset_builder()
    root, source, entries = web
    if corruption == 'missing':
        source.unlink()
    elif corruption == 'changed':
        Image.new('RGB', (240, 120), 'red').save(source)
    else:
        if corruption == 'escape':
            entries[0]['url'] = '/assets/image-variants/../../outside.webp'
        else:
            entries[0]['width'] = 999
        (root / 'js/image-manifest.js').write_text('window.BenchShopStaticImages=' + json.dumps({'/tb/source.png': entries}) + ';')
    target = tmp_path / 'derived'
    with pytest.raises(ValueError):
        build(root, target)
    assert not target.exists()


def test_ecs_compose_is_standalone_loopback_and_uses_migration_entrypoint():
    path = Path(__file__).resolve().parents[1] / 'compose.ecs.yml'
    assert path.is_file(), 'ECS needs an explicit compose file that excludes legacy override'
    services = yaml.safe_load(path.read_text())['services']
    assert services['web']['ports'] == ['127.0.0.1:8081:8080']
    assert 'ports' not in services['api']
    assert services['api']['entrypoint'] == ['/app/deploy/api-entrypoint.sh']
    assert services['api']['environment']['BOTEN_WECHAT_WEB_ENABLED'] == '0'
    for service in services.values():
        assert ':?' in service['image'] and service['pull_policy'] == 'never'
        assert 'build' not in service


def test_ecs_web_uses_readonly_nonroot_config_with_matching_site_rules():
    root = Path(__file__).resolve().parents[1]
    web = yaml.safe_load((root / 'compose.ecs.yml').read_text())['services']['web']
    assert web['user'] == '1000:1001' and web['read_only']
    assert web['cap_drop'] == ['ALL']
    assert web['security_opt'] == ['no-new-privileges:true']
    assert web['entrypoint'] == ['nginx']
    mounts = {mount['target']: mount for mount in web['volumes']}
    assert all(mount['read_only'] and not mount['bind']['create_host_path'] for mount in mounts.values())
    main = (root / mounts[web['command'][1]]['source']).read_text()
    assert 'pid /tmp/nginx.pid;' in main and 'include /benchshop-site.conf;' in main
    site = (root / mounts['/benchshop-site.conf']['source']).read_text()
    standard_site = (root / 'deploy/nginx.conf').read_text()
    assert site == standard_site.replace('listen 80;', 'listen 8080;').replace('/var/log/nginx/access.log', '/dev/stdout')


@pytest.mark.parametrize('case', ['valid', 'wrong_digest', 'missing_directive', 'duplicate_directive'])
def test_ecs_tls_cutover_pair_is_bound_to_one_verified_origin(case, tmp_path):
    from deploy.ops.prepare_tls_cutover import prepare_tls_cutover

    old = b'location / {\n    proxy_pass http://web:80;\n}\nlocation /api/ {\n    proxy_pass http://api:8001;\n}\n'
    if case == 'missing_directive':
        old = old.replace(b'web:80', b'web:81')
    if case == 'duplicate_directive':
        old += b'location /extra/ {\n    proxy_pass http://web:80;\n}\n'
    source = tmp_path / 'live.conf'
    source.write_bytes(old)
    digest = hashlib.sha256(old).hexdigest()
    output = tmp_path / 'cutover'
    if case != 'valid':
        with pytest.raises(ValueError):
            prepare_tls_cutover(source, '0' * 64 if case == 'wrong_digest' else digest, output)
        assert not output.exists()
        assert source.read_bytes() == old
        return

    prepare_tls_cutover(source, digest, output)
    candidate = old.replace(b'http://web:80;', b'http://web:8080;')
    assert (output / 'rollback.conf').read_bytes() == source.read_bytes() == old
    assert (output / 'candidate.conf').read_bytes() == candidate
    manifest = json.loads((output / 'sha256.json').read_text())
    assert manifest == {'rollback.conf': digest, 'candidate.conf': hashlib.sha256(candidate).hexdigest()}
    with pytest.raises(FileExistsError):
        prepare_tls_cutover(source, digest, output)


def test_ecs_api_cannot_gain_privileges_or_use_linux_capabilities():
    root = Path(__file__).resolve().parents[1]
    api = yaml.safe_load((root / 'compose.ecs.yml').read_text())['services']['api']
    assert api.get('cap_drop') == ['ALL']
    assert api.get('user') == '1000:1000'
    assert api.get('security_opt') == ['no-new-privileges:true']


def test_ecs_candidate_limits_resources_and_rotates_logs():
    root = Path(__file__).resolve().parents[1]
    services = yaml.safe_load((root / 'compose.ecs.yml').read_text())['services']
    for name in ('api', 'web'):
        service = services[name]
        assert service['mem_limit']
        assert float(service['cpus']) > 0
        assert int(service['pids_limit']) > 0
        assert service['logging']['driver'] == 'json-file'
        assert service['logging']['options']['max-size']
        assert service['logging']['options']['max-file']


def test_api_baseline_and_build_wheels_have_immutable_identities():
    from urllib.parse import urlparse
    import re
    root = Path(__file__).resolve().parents[1]
    dockerfile = (root / 'deploy/Dockerfile.api').read_text()
    assert re.search(r'^ARG PYTHON_BASE=python:3\.12\.[0-9]+-alpine3\.24@sha256:[a-f0-9]{64}$', dockerfile, re.M)
    assert all(line.startswith('FROM ${PYTHON_BASE}') for line in dockerfile.splitlines() if line.startswith('FROM '))
    lock = root / 'deploy/api-wheels.lock.txt'
    assert lock.is_file(), 'Offline build inputs must be recoverable without an ignored trial directory'
    entries = [line for line in lock.read_text().splitlines() if line and not line.startswith('#')]
    assert entries
    for line in entries:
        url, digest = line.split(' --hash=sha256:')
        assert urlparse(url).scheme == 'https' and urlparse(url).hostname == 'files.pythonhosted.org'
        assert url.endswith('.whl') and re.fullmatch('[a-f0-9]{64}', digest)
    assert '--no-index --find-links=/wheels' in dockerfile
