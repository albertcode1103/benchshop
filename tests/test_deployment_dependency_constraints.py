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
    expected = {
        'busybox': ('1.37.0-r35', 'a3b1ce37f7196f6996a01815b530cbabbef2240880d453302b5a6e5bc9f24dc2'),
        'busybox-binsh': ('1.37.0-r35', 'be137b9cc3e728ce2535d1f32eaeb7700865e7595562c61a2962913e21bf7b6e'),
        'krb5-libs': ('1.22.5-r0', '3a900c49c9e56dd4350f53cc8bf906b7d92aaa95b7f7467d677329bce8dd01c5'),
        'libcrypto3': ('3.5.10-r0', '4d83ddbbfb98473a7a203abcef0388a1ded210d9e08d9605cc3efb1f5904c817'),
        'libssl3': ('3.5.10-r0', 'f854b75592662f5cf4057386deda2af70b88cf24c688ab516c45bb08039534a4'),
        'libxml2': ('2.13.9-r5', 'b7d56295eab909875e724992b53ccc242fa792b40d682f303595f958a97b0224'),
        'sqlite-libs': ('3.54.1-r1', '62a785ac27234323eff314f85dde8ab5f90b5a85874d7823e796707a77b209e5'),
        'ssl_client': ('1.37.0-r35', '80d68aab6e9dbab419e3c0b1db4ad09ba3bd383fcb70661508fc2f1a2625bbcf'),
    }

    for package, (version, digest) in expected.items():
        name = f'{package}-{version}.apk'
        if package not in {'krb5-libs', 'sqlite-libs'}:
            assert f'security/apks/{name}' in web
            assert f'{digest}  /tmp/benchshop-security/{name}' in web
            assert f'/tmp/benchshop-security/{name}' in install.split()
        if package != 'libxml2':
            assert [(item['version'], item['url'].split('/')[-1], item['sha256'])
                    for item in packages if item['package'] == package] == [(version, name, digest)]
