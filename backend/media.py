from io import BytesIO
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError

from models import IMAGE_FILENAME as FILENAME
from storage import IMAGES, LOCK, db

router = APIRouter()
MAX_IMAGE = 10 * 1024 * 1024
FORMATS = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp", "GIF": "gif"}


def image_format(payload: bytes) -> str:
    try:
        with Image.open(BytesIO(payload), formats=list(FORMATS)) as image:
            extension = FORMATS[image.format or ""]
            image.verify()
            return extension
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError) as error:
        raise HTTPException(415, "Upload a valid PNG, JPEG, WebP, or GIF") from error


def references(node: dict[str, Any]) -> set[str]:
    attrs = node.get("attrs") or {}
    result = set()
    if node.get("type") == "image" and isinstance(attrs.get("src"), str):
        src = attrs["src"]
        if src.startswith("/images/") and FILENAME.fullmatch(src[8:]):
            result.add(src[8:])
    for child in node.get("content", []):
        if isinstance(child, dict):
            result.update(references(child))
    return result


def prune(candidates: set[str]) -> int:
    used = set().union(*(references(note["content"]) for note in db.table("notes").all()))
    removed = 0
    for name in candidates - used:
        target = IMAGES / name
        if target.is_file() and FILENAME.fullmatch(name):
            target.unlink()
            removed += 1
    return removed


@router.post("/images", status_code=201)
def upload_image(file: UploadFile) -> dict[str, str]:
    payload = file.file.read(MAX_IMAGE + 1)
    if len(payload) > MAX_IMAGE:
        raise HTTPException(413, "Images are limited to 10 MB")
    extension = image_format(payload)
    name = f"{uuid4().hex}.{extension}"
    with LOCK:
        (IMAGES / name).write_bytes(payload)
    return {"url": f"/images/{name}"}


@router.get("/images/{filename}")
def read_image(filename: str) -> FileResponse:
    if not FILENAME.fullmatch(filename) or not (IMAGES / filename).is_file():
        raise HTTPException(404, "Image not found")
    return FileResponse(IMAGES / filename, headers={"X-Content-Type-Options": "nosniff"})


@router.post("/images/cleanup")
def clean_images() -> dict[str, int]:
    with LOCK:
        return {"removed": prune({path.name for path in IMAGES.iterdir()})}


