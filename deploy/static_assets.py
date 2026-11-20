"""Build the browser manifest's derivatives from verified originals, never from cache."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tempfile

from services.api.backend.image_variants import generate_variants, _atomic_write


def build_variants(web_root: Path, destination: Path) -> dict[str, str]:
    root = Path(web_root).resolve()
    destination = Path(destination).absolute()
    if any(p.is_symlink() for p in (destination, *destination.parents)):
        raise ValueError('Symlink destinations are not supported')
    text = (root / 'js/image-manifest.js').read_text(encoding='utf-8')
    match = re.fullmatch(r'\s*window\.BenchShopStaticImages\s*=\s*(\{.*\})\s*;?\s*', text, re.S)
    if not match:
        raise ValueError('Invalid static image manifest')
    manifest = json.loads(match[1])
    hashes = {}
    # Validate the entire manifest before publishing anything. A fresh temporary
    # directory also makes a stale/corrupt derivative incapable of masking errors.
    with tempfile.TemporaryDirectory(prefix='benchshop-assets-') as temporary:
        staging = Path(temporary)
        for url, expected in manifest.items():
            if not url.startswith('/') or '\\' in url or '..' in url.split('/'):
                raise ValueError(f'Invalid source path: {url}')
            source = root / url.lstrip('/')
            if root not in source.resolve().parents or any(p.is_symlink() for p in (source, *source.parents)) or not source.is_file():
                raise ValueError(f'Missing or unsafe source: {url}')
            actual = generate_variants(source, staging)
            entries = [{'url': '/assets/image-variants/' + item['file'], 'width': item['width']}
                       for item in actual['variants']]
            if entries != expected:
                raise ValueError(f'Stale or invalid manifest entry: {url}')
            for item in actual['variants']:
                name = item['file']
                hashes[name] = hashlib.sha256((staging / name).read_bytes()).hexdigest()
        for name in hashes:
            _atomic_write(destination / name, (staging / name).read_bytes())
    return hashes


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path('apps/web'))
    parser.add_argument('--destination', type=Path)
    args = parser.parse_args()
    result = build_variants(args.root, args.destination or args.root / 'assets/image-variants')
    print(json.dumps({'files': len(result), 'sha256': result}, sort_keys=True))
