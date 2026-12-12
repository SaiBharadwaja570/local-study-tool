from datetime import date

from fastapi import APIRouter, HTTPException

from library import Record, records, remove, save
from models import DiaryEntry
from storage import LOCK

router = APIRouter(prefix="/diary", tags=["diary"])
FIELDS = ("happened", "went_wrong", "next_time", "perspective", "went_right")


@router.get("")
def list_entries() -> list[Record]:
    with LOCK:
        return sorted(records("diary"), key=lambda row: row["day"], reverse=True)


@router.put("/{day}")
def save_entry(day: date, body: DiaryEntry) -> Record:
    key = day.isoformat()
    if body.day != key:
        raise HTTPException(422, "The entry date must match the selected day")
    with LOCK:
        entries = list_entries()
        previous = next((row for row in entries if row["day"] < key and row["next_time"].strip()), None)
        if body.carry_response and (
            not previous or body.carry_day != previous["day"] or body.carry_action != previous["next_time"]
        ):
            raise HTTPException(409, "The carry-forward action changed. Reopen this date to review it.")
        if not body.carry_response and not any(getattr(body, field).strip() for field in FIELDS):
            raise HTTPException(422, "Fill in at least one field")
        payload = body.model_dump()
        if not body.carry_response:
            payload.update(carry_day=None, carry_action=None)
        current = next((row for row in entries if row["day"] == key), None)
        return save("diary", payload, current["id"] if current else None)


@router.delete("/{day}")
def delete_entry(day: date) -> Record:
    with LOCK:
        entry = next((row for row in records("diary") if row["day"] == day.isoformat()), None)
        if entry is None:
            raise HTTPException(404, "Diary entry not found")
        return remove("diary", entry["id"])
