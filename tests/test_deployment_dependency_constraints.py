import json
from pathlib import Path


def test_api_image_uses_validated_python_constraints():
    root = Path(__file__).resolve().parents[1]
    dockerfile = (root / 'deploy/Dockerfile.api').read_text(encoding='utf-8')
    assert 'COPY services/api/backend/constraints-py312.txt /app/backend/constraints-py312.txt' in dockerfile
    assert 'COPY services/api/backend/constraints-py312.txt /build/constraints.txt' in dockerfile
    assert '-r /build/requirements.txt -c /build/constraints.txt' in dockerfile
    assert 'COPY --from=dependencies /opt/venv /opt/venv' in dockerfile
    assert 'python -m pip check' in dockerfile
    assert 'pip==26.2.1' in dockerfile


def test_0040_runtime_security_baseline():
    deploy = Path(__file__).resolve().parents[1] / 'deploy'
    web = (deploy / 'Dockerfile.web').read_text(encoding='utf-8')
    api = (deploy / 'Dockerfile.api').read_text(encoding='utf-8')
    assert web.split('FROM ')[-1].splitlines()[0] == (
        'nginx:1.30.7-alpine@sha256:bef154735288bc38d99fac41ae63730684bcc661503673a04a0f9bc526ba8598'
    )
    assert 'sha256sum -c -' in web
    install = next(line for line in web.splitlines() if 'apk add --no-cache ' in line)
    manifest = api.split('packages=', 1)[1].split(r'\n', 1)[0]
    packages = json.loads(manifest.replace(r'\"', '"'))
    for package, digest in {
        'libcrypto3': '042026082cc9bc7872d1baa81755c50efa70b05f03b5369fdc5f0a1303009720',
        'libssl3': '18c5778cbe52e1991303f8531970b05d4e6e036ea08349322f7422f42a689dc7',
    }.items():
        name = f'{package}-3.5.9-r1.apk'
        assert f'security/apks/{name}' in web
        assert f'{digest}  /tmp/benchshop-security/{name}' in web
        assert f'/tmp/benchshop-security/{name}' in install.split()
        assert [(item['url'].split('/')[-1], item['sha256']) for item in packages
                if item['package'] == package] == [(name, digest)]
