"""Precomputed public image derivatives; originals remain the PDF/source of truth."""
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from threading import RLock
from io import BytesIO

from PIL import Image, ImageOps

WIDTHS = (160, 480, 960, 1600)
VERSION = 'v2'
_generation_lock = RLock()


def _atomic_write(path: Path, content: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent, prefix='.pending-')
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(content)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def generate_variants(source: Path, destination: Path | None = None) -> dict:
    """Generate a bounded set at upload/build time, publish the index last."""
    # Bound CPU usage and avoid Windows replace/read races between concurrent uploads.
    with _generation_lock:
        return _generate_variants(source, destination)


def _generate_variants(source: Path, destination: Path | None = None) -> dict:
    source = Path(source)
    if source.is_symlink():
        raise ValueError('Symlink image sources are not supported')
    destination = destination or source.parent / '.variants'
    content = source.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    entries = []
    with Image.open(BytesIO(content)) as raw:
        if raw.width * raw.height > 80_000_000 or max(raw.size) > 20000:
            raise ValueError('Image dimensions are not supported')
        if getattr(raw, 'n_frames', 1) > 1 and raw.format not in ('JPEG', 'MPO'):
            raise ValueError('Animated images keep their original representation')
        # Camera JPEG/MPO auxiliary depth frames are not browser animation.
        raw.seek(0)
        image = ImageOps.exif_transpose(raw)
        image = image.convert('RGBA' if 'A' in image.getbands() or 'transparency' in image.info else 'RGB')
        for width in WIDTHS:
            size = min(width, image.width)
            name = f'{digest}-{VERSION}-{width}.webp'
            target = destination / name
            resized = image.resize((size, max(1, round(image.height * size / image.width))), Image.Resampling.LANCZOS)
            if not target.is_file():
                buffer = BytesIO()
                resized.save(buffer, 'WEBP', quality=86, method=4, icc_profile=raw.info.get('icc_profile'))
                _atomic_write(target, buffer.getvalue())
            entries.append({'requested': width, 'width': resized.width, 'height': resized.height,
                            'file': name, 'bytes': target.stat().st_size})
    result = {'version': VERSION, 'sha256': digest, 'original_bytes': len(content), 'variants': entries}
    _atomic_write(destination / (source.name + '.json'), json.dumps(result).encode())
    return result


def variant_path(source: Path, width: int) -> Path | None:
    if width not in WIDTHS:
        raise ValueError('Unsupported image width')
    directory = source.parent / '.variants'
    try:
        metadata = json.loads((directory / (source.name + '.json')).read_text())
        digest = metadata['sha256']
        if metadata.get('version') != VERSION or not re.fullmatch('[a-f0-9]{64}', digest):
            return None
        path = directory / f'{digest}-{VERSION}-{width}.webp'
        return path if path.is_file() and not path.is_symlink() else None
    except (OSError, ValueError, KeyError, TypeError):
        return None
