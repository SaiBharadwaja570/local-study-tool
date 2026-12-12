import json
from pathlib import Path
from tempfile import SpooledTemporaryFile, TemporaryDirectory
from typing import Any, BinaryIO, Iterator
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import ValidationError

from daily_timers import DailyDay, Defaults
from media import FILENAME, MAX_IMAGE, image_format, references
from models import Command, DiaryEntry, Folder, Note, Timer, Todo
from storage import DATA, DB, IMAGES, LOCK, db

router = APIRouter()
MODELS = {"notes": Note, "folders": Folder, "todos": Todo, "timers": Timer, "commands": Command, "diary": DiaryEntry, "daily_days": DailyDay, "daily_defaults": Defaults}


def chunks(file: BinaryIO) -> Iterator[bytes]:
    with file:
        while payload := file.read(128 * 1024):
            yield payload


@router.get("/backup")
def export_backup() -> StreamingResponse:
    buffer = SpooledTemporaryFile(max_size=8 * 1024 * 1024, dir=DATA)
    try:
        with LOCK, ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
            if DB.exists():
                archive.write(DB, "db.json")
            else:
                archive.writestr("db.json", b"{}")
            archive.writestr("images/", b"")
            for path in IMAGES.iterdir():
                if path.is_file() and FILENAME.fullmatch(path.name):
                    archive.write(path, f"images/{path.name}")
    except OSError:
        buffer.close()
        raise
    buffer.seek(0)
    return StreamingResponse(chunks(buffer), media_type="application/zip",
                             headers={"Content-Disposition": 'attachment; filename="margin-backup.zip"'})


def validate_database(data: Any) -> None:
    if not isinstance(data, dict) or set(data) - {*MODELS, "history"}:
        raise ValueError("Unexpected database tables")
    identifiers = set()
    folder_parents: dict[str, str | None] = {}
    daily_dates = set()
    daily_ids = set()
    daily_running = 0
    for table, rows in data.items():
        if not isinstance(rows, dict):
            raise ValueError("Invalid table")
        for doc_id, row in rows.items():
            if not doc_id.isdecimal() or not isinstance(row, dict):
                raise ValueError("Invalid record")
            key = row.get("id")
            if not isinstance(key, str) or key in identifiers or len(key) != 32:
                raise ValueError("Invalid record ID")
            identifiers.add(key)
            if table in MODELS:
                MODELS[table].model_validate(row, strict=True)
            if table == "daily_days":
                if row["day"] in daily_dates:
                    raise ValueError("Duplicate Daily Timers date")
                daily_dates.add(row["day"])
                for timer in row["timers"]:
                    if timer["id"] in daily_ids:
                        raise ValueError("Duplicate Daily Timer")
                    daily_ids.add(timer["id"])
                    daily_running += timer["started"] is not None
                if daily_running > 1:
                    raise ValueError("Only one Daily Timer can be running")
            if table == "daily_defaults" and len(rows) > 1:
                raise ValueError("Duplicate Daily Timer defaults")
            if table == "folders":
                folder_parents[key] = row.get("parent")
            if table == "todos":
                checkpoints = row.get("checkpoints", [])
                if not isinstance(checkpoints, list):
                    raise ValueError("Invalid task checkpoints")
                previous = 0
                for point in checkpoints:
                    if (not isinstance(point, dict) or type(point.get("seconds")) is not int
                            or point["seconds"] <= previous or point["seconds"] % 600
                            or not isinstance(point.get("at"), (int, float)) or not 0 <= point["at"] < 1e12):
                        raise ValueError("Invalid task checkpoint")
                    previous = point["seconds"]
            if table in ("timers", "todos", "history"):
                intervals = row.get("intervals", [])
                if not isinstance(intervals, list) or any(
                    not isinstance(pair, list) or len(pair) != 2 or
                    not all(isinstance(value, (int, float)) and 0 <= value < 1e12 for value in pair)
                    or pair[0] > pair[1] for pair in intervals
                ):
                    raise ValueError("Invalid study intervals")
                if table != "history":
                    if not isinstance(row.get("elapsed"), (int, float)) or not 0 <= row["elapsed"] < 1e12:
                        raise ValueError("Invalid elapsed time")
                    for field in ("started", "ended"):
                        if field not in row or (row[field] is not None and
                            (not isinstance(row[field], (int, float)) or not 0 <= row[field] < 1e12)):
                            raise ValueError("Invalid timer timestamp")
    for key in folder_parents:
        visited = set()
        while key is not None:
            if key in visited or key not in folder_parents:
                raise ValueError("Invalid folder hierarchy")
            visited.add(key)
            key = folder_parents[key]
    for row in data.get("notes", {}).values():
        if row.get("folder") is not None and row["folder"] not in folder_parents:
            raise ValueError("Invalid note folder")


def stage_archive(file: UploadFile, staged: Path) -> tuple[dict[str, Any], set[str]]:
    file.file.seek(0)
    with ZipFile(file.file) as archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        if len(names) != len(entries) or "db.json" not in names:
            raise ValueError("Backup must contain one db.json")
        data = json.loads(archive.read("db.json"))
        validate_database(data)
        images = set()
        for entry in entries:
            if entry.filename in ("db.json", "images/"):
                continue
            name = entry.filename.removeprefix("images/")
            if not entry.filename.startswith("images/") or not FILENAME.fullmatch(name) or entry.file_size > MAX_IMAGE:
                raise ValueError("Invalid image entry")
            payload = archive.read(entry)
            if image_format(payload) != name.rsplit(".", 1)[1]:
                raise ValueError("Image format does not match its filename")
            (staged / name).write_bytes(payload)
            images.add(name)
        for note in data.get("notes", {}).values():
            if references(note["content"]) - images:
                raise ValueError("Backup is missing a referenced image")
        return data, images


@router.post("/backup")
def import_backup(file: UploadFile) -> dict[str, int]:
    with TemporaryDirectory(dir=DATA) as directory:
        root = Path(directory)
        staged, old = root / "incoming", root / "previous"
        staged.mkdir()
        try:
            data, images = stage_archive(file, staged)
        except (BadZipFile, ValueError, KeyError, TypeError, AttributeError, RuntimeError, ValidationError) as error:
            raise HTTPException(400, f"Invalid backup: {error}") from error
        with LOCK:
            IMAGES.rename(old)
            try:
                staged.rename(IMAGES)
                db.storage.write(data)
            except OSError:
                if IMAGES.exists():
                    IMAGES.rename(staged)
                old.rename(IMAGES)
                raise
            # TinyDB table instances cache their last document ID.
            for name in db.tables() | set(MODELS) | {"history"}:
                table = db.table(name)
                table.clear_cache()
                table._next_id = None
        return {"images": len(images), "notes": len(data.get("notes", {}))}

