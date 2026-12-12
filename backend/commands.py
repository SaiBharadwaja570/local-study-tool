from fastapi import APIRouter

from library import Record, records, remove, save
from models import Command
from storage import LOCK

router = APIRouter(prefix="/commands", tags=["commands"])


@router.get("")
def list_commands() -> list[Record]:
    with LOCK:
        return sorted(records("commands"), key=lambda row: row["name"].casefold())


@router.post("", status_code=201)
def create_command(body: Command) -> Record:
    with LOCK:
        return save("commands", body.model_dump())


@router.put("/{key}")
def edit_command(key: str, body: Command) -> Record:
    with LOCK:
        return save("commands", body.model_dump(), key)


@router.delete("/{key}")
def delete_command(key: str) -> Record:
    with LOCK:
        return remove("commands", key)

