from typing import Any
from uuid import uuid4

from fastapi import APIRouter, HTTPException

from media import prune, references
from models import Folder, Note
from storage import LOCK, db

router = APIRouter()
Record = dict[str, Any]


def records(table: str) -> list[Record]:
    return [dict(row) for row in db.table(table).all()]


def find(table: str, key: str) -> Any:
    row = db.table(table).get(lambda item: item["id"] == key)
    if row is None:
        raise HTTPException(404, "Item not found")
    return row


def save(table: str, payload: Record, key: str | None = None) -> Record:
    if key:
        row = find(table, key)
        db.table(table).update(payload, doc_ids=[row.doc_id])
        return {**row, **payload}
    row = {**payload, "id": uuid4().hex}
    db.table(table).insert(row)
    return row


def remove(table: str, key: str) -> Record:
    row = find(table, key)
    db.table(table).remove(doc_ids=[row.doc_id])
    return dict(row)


def validate_parent(parent: str | None, key: str | None = None) -> None:
    visited = {key}
    while parent:
        if parent in visited:
            raise HTTPException(409, "A folder cannot contain itself")
        visited.add(parent)
        parent = find("folders", parent)["parent"]


@router.get("/folders")
def folders() -> list[Record]:
    with LOCK:
        return records("folders")


@router.post("/folders", status_code=201)
def create_folder(body: Folder) -> Record:
    with LOCK:
        validate_parent(body.parent)
        return save("folders", body.model_dump())


@router.put("/folders/{key}")
def edit_folder(key: str, body: Folder) -> Record:
    with LOCK:
        validate_parent(body.parent, key)
        return save("folders", body.model_dump(), key)


@router.delete("/folders/{key}")
def delete_folder(key: str) -> Record:
    with LOCK:
        row = find("folders", key)
        for child in records("folders"):
            if child["parent"] == key:
                save("folders", {"parent": row["parent"]}, child["id"])
        for note in records("notes"):
            if note["folder"] == key:
                save("notes", {"folder": row["parent"]}, note["id"])
        return remove("folders", key)


@router.get("/notes")
def notes() -> list[Record]:
    with LOCK:
        return records("notes")


@router.post("/notes", status_code=201)
def create_note(body: Note) -> Record:
    with LOCK:
        validate_parent(body.folder)
        return save("notes", body.model_dump())


@router.get("/notes/{key}")
def get_note(key: str) -> Record:
    with LOCK:
        return dict(find("notes", key))


@router.put("/notes/{key}")
def edit_note(key: str, body: Note) -> Record:
    with LOCK:
        validate_parent(body.folder)
        return save("notes", body.model_dump(), key)


@router.delete("/notes/{key}")
def delete_note(key: str) -> Record:
    with LOCK:
        row = remove('notes', key)
        prune(references(row['content']))
        return row


