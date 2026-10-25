import re
import uuid
import logging
from io import BytesIO
from pathlib import Path
from typing import Dict, Optional, Union
from urllib.parse import unquote, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from .auth_routes import require_catalog_manager
from .config import UPLOAD_DIR
from .image_variants import WIDTHS, generate_variants, variant_path


MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_IMAGE_DIMENSION = 20000
MAX_IMAGE_PIXELS = 80_000_000
MEDIA_NAME = re.compile(r"^[a-f0-9]{32}\.(?:jpg|png|webp)$")

admin_media_router = APIRouter(
    prefix="/api/v1/admin/media",
    tags=["admin-media"],
    dependencies=[Depends(require_catalog_manager)],
)
public_media_router = APIRouter(prefix="/api/v1/media", tags=["media"])


def image_extension(content: bytes) -> str:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if content.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "webp"
    raise ValueError("Only PNG, JPEG and WebP images are supported")


def inspect_image(content: bytes) -> Dict[str, Union[int, str]]:
    extension = image_extension(content)
    expected_format = "jpeg" if extension == "jpg" else extension
    formats = [expected_format.upper()]
    try:
        with Image.open(BytesIO(content), formats=formats) as image:
            image.verify()
        with Image.open(BytesIO(content), formats=formats) as image:
            width, height = image.size
            image_format = (image.format or "").lower()
    except (UnidentifiedImageError, OSError, SyntaxError) as error:
        raise ValueError("The uploaded file is not a valid image") from error
    if image_format != expected_format:
        raise ValueError("The image content does not match its file type")
    if width <= 0 or height <= 0 or width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
        raise ValueError("Image dimensions are not supported")
    if width * height > MAX_IMAGE_PIXELS:
        raise ValueError("Image contains too many pixels")
    return {"extension": extension, "width": int(width), "height": int(height)}


def store_image(content: bytes, upload_dir: Path = UPLOAD_DIR) -> str:
    if not content:
        raise ValueError("Image file is empty")
    if len(content) > MAX_IMAGE_BYTES:
        raise ValueError("Image cannot exceed 8 MB")
    metadata = inspect_image(content)
    upload_dir = upload_dir.resolve()
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = "{}.{}".format(uuid.uuid4().hex, metadata["extension"])
    destination = upload_dir / filename
    destination.write_bytes(content)
    try:
        generate_variants(destination)
    except (OSError, ValueError, Image.DecompressionBombError):
        logging.getLogger(__name__).warning('Image derivatives unavailable for %s', filename)
    return "/api/v1/media/{}".format(filename)


def validate_media_reference(path: Optional[str], upload_dir: Path = UPLOAD_DIR) -> bool:
    value = str(path or "").strip()
    if not value:
        return True
    if len(value) > 2048 or any(ord(char) < 32 for char in value) or "\\" in value:
        return False
    try:
        parsed = urlsplit(value)
        if parsed.scheme:
            return bool(parsed.scheme.lower() in ("http", "https") and parsed.hostname
                        and parsed.username is None and parsed.password is None)
        if parsed.netloc or value.startswith("//"):
            return False
        decoded = unquote(parsed.path)
        if "\\" in decoded or any(part in (".", "..") for part in decoded.split("/")):
            return False
        if decoded.startswith("/api/v1/media/"):
            filename = decoded[len("/api/v1/media/"):]
            return bool(MEDIA_NAME.fullmatch(filename) and (upload_dir.resolve() / filename).is_file())
        return decoded.lstrip("/").startswith(("tb/", "assets/", "images/")) and Path(decoded).suffix.lower() in (
            ".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif", ".ico")
    except ValueError:
        return False


async def _limited_request_body(request: Request) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_IMAGE_BYTES:
                raise HTTPException(status_code=413, detail="Image cannot exceed 8 MB")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header")
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Image cannot exceed 8 MB")
        chunks.append(chunk)
    return b"".join(chunks)


@admin_media_router.post("", status_code=status.HTTP_201_CREATED)
async def upload_catalog_image(request: Request, filename: str = Query("image")):
    content = await _limited_request_body(request)
    try:
        metadata = inspect_image(content)
        path = await run_in_threadpool(store_image, content)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    return {
        "path": path,
        "filename": Path(filename).name,
        "width": metadata["width"],
        "height": metadata["height"],
    }


@public_media_router.get("/{filename}")
def catalog_image(filename: str, width: Optional[int] = None):
    if not MEDIA_NAME.fullmatch(filename):
        raise HTTPException(status_code=404, detail="Image not found")
    path = UPLOAD_DIR.resolve() / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Image not found")
    if path.is_symlink():
        raise HTTPException(status_code=404, detail="Image not found")
    if width is not None:
        if width not in WIDTHS:
            raise HTTPException(status_code=422, detail="Unsupported image width")
        derivative = variant_path(path, width)
        if derivative:
            return FileResponse(derivative, media_type="image/webp", headers={"Cache-Control": "public, max-age=31536000, immutable"})
        # Do not permanently cache the fallback while the batch is being prepared.
        return FileResponse(path, headers={"Cache-Control": "no-store"})
    return FileResponse(path, headers={"Cache-Control": "public, max-age=31536000, immutable"})
