from copy import deepcopy
from datetime import date, timedelta
from time import time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

from library import Record, records, save
from storage import LOCK, db

router = APIRouter(prefix="/daily-timers")
Section = Literal["DSA", "Project", "Study a Concept", "Interview Prep", "Extra"]
CHECKPOINT = 15
RECOVERY_GAP = 120


class Template(BaseModel):
    section: Section
    name: str = Field(min_length=1, max_length=120, pattern=r"\S")
    heading: str = Field(default="", max_length=160)
    extra: str = Field(default="", max_length=1000)
    target: int = Field(ge=1, le=86400)


class Defaults(BaseModel):
    templates: list[Template] = Field(max_length=100)


class DailyTimer(Template):
    id: str
    elapsed: float = Field(default=0, ge=0, lt=1e12)
    started: float | None = Field(default=None, ge=0, lt=1e12)
    checkpoint: float | None = Field(default=None, ge=0, lt=1e12)
    finished: bool = False
    alarmed: bool = False
    gap: float = Field(default=0, ge=0, lt=1e12)


    @model_validator(mode="after")
    def validate_clock(self):
        if (self.started is None) != (self.checkpoint is None):
            raise ValueError("A running timer requires a checkpoint")
        if self.started is not None and (self.checkpoint < self.started or self.gap or self.finished):
            raise ValueError("Invalid running timer")
        return self


class DailyDay(BaseModel):
    day: str
    timers: list[DailyTimer] = Field(max_length=100)

    @field_validator("day")
    @classmethod
    def validate_date(cls, value: str) -> str:
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError("Use YYYY-MM-DD")
        return value


class Event(BaseModel):
    day: date
    timer: str
    action: Literal["start", "pause", "finish", "reset", "delete", "add_gap", "discard_gap"]


BUILTIN = [
    Template(section=section, name=f"{section} {index + 1}" if count > 1 else section, target=minutes * 60)
    for section, count, minutes in [("DSA", 3, 45), ("Project", 1, 60), ("Study a Concept", 3, 60), ("Interview Prep", 1, 60)]
    for index in range(count)
]


def actual(timer: Record, now: float) -> float:
    started = timer["started"]
    return timer["elapsed"] + (max(0, now - started) if started is not None else 0)


def settle(timer: Record, now: float) -> None:
    timer.update(elapsed=actual(timer, now), started=None, checkpoint=None)


def tick(timer: Record, now: float, recover: bool) -> bool:
    """Advance one run and return whether this request owns its completion cue."""
    if timer["started"] is not None:
        checkpoint = timer["checkpoint"]
        if recover and now - checkpoint > RECOVERY_GAP:
            settle(timer, checkpoint)
            timer["gap"] = now - checkpoint
        elif now - checkpoint >= CHECKPOINT:
            timer["checkpoint"] = now
    if not timer["alarmed"] and actual(timer, now) >= timer["target"]:
        timer["alarmed"] = True
        return True
    return False


def write_days(days: list[Record]) -> None:
    indexed = {row["id"]: row for row in days}
    db.table("daily_days").update(lambda row: row.update(indexed[row["id"]]),
                                  lambda row: row["id"] in indexed)


def get_day(day: date) -> Record | None:
    return next((row for row in deepcopy(records("daily_days")) if row["day"] == day.isoformat()), None)


@router.get("/defaults")
def defaults() -> Record:
    with LOCK:
        row = next(iter(records("daily_defaults")), None)
        return {"templates": row["templates"] if row else [item.model_dump() for item in BUILTIN]}


@router.put("/defaults")
def edit_defaults(body: Defaults) -> Record:
    with LOCK:
        row = next(iter(records("daily_defaults")), None)
        return save("daily_defaults", body.model_dump(), row["id"] if row else None)


@router.post("/days/{day}")
def open_day(day: date) -> Record:
    with LOCK:
        row = get_day(day)
        if row:
            return row
        timers = [DailyTimer(**item, id=uuid4().hex).model_dump() for item in defaults()["templates"]]
        return save("daily_days", {"day":day.isoformat(), "timers":timers})


def find_timer(day: date, key: str) -> tuple[Record, Record]:
    row = get_day(day)
    if row:
        for timer in row["timers"]:
            if timer["id"] == key:
                return row, timer
    raise HTTPException(404, "Daily timer not found")


@router.post("/days/{day}/timers")
def add_timer(day: date, body: Template) -> Record:
    with LOCK:
        row = open_day(day)
        if len(row["timers"]) >= 100:
            raise HTTPException(422, "Limit of 100 timers per day")
        row["timers"] = [*row["timers"], DailyTimer(**body.model_dump(), id=uuid4().hex).model_dump()]
        write_days([row])
        return row


@router.put("/days/{day}/timers/{key}")
def edit_timer(day: date, key: str, body: Template) -> Record:
    with LOCK:
        row, timer = find_timer(day, key)
        timer.update(body.model_dump())
        write_days([row])
        return row


@router.get("/history/{day}")
def history(day: date) -> list[Record]:
    first = (day - timedelta(days=29)).isoformat()
    with LOCK:
        return [row for row in deepcopy(records("daily_days")) if first <= row["day"] <= day.isoformat()]


@router.post("/sync")
def sync(recover: bool = False) -> Record:
    with LOCK:
        now = time()
        alarms = []
        active = []
        changed = []
        for row in deepcopy(records("daily_days")):
            for timer in row["timers"]:
                if timer["started"] is None:
                    continue
                before = timer.copy()
                if tick(timer, now, recover):
                    alarms.append(timer["heading"] or timer["name"])
                if timer != before:
                    changed.append(row)
                active.append(row)
        if changed:
            write_days(changed)
        return {"days":active, "alarms":alarms, "now":now}


@router.post("/event")
def event(body: Event) -> Record:
    with LOCK:
        now = time()
        row, timer = find_timer(body.day, body.timer)
        changed = {row["id"]: row}
        alarms = []
        action = body.action
        if action == "start":
            if timer["gap"]:
                raise HTTPException(409, "Resolve the checkpoint gap before resuming")
            if timer["finished"]:
                raise HTTPException(409, "Reset this timer before starting it again")
            for other in deepcopy(records("daily_days")):
                other = row if other["id"] == row["id"] else other
                for running in other["timers"]:
                    if running is not timer and running["started"] is not None:
                        if tick(running, now, False):
                            alarms.append(running["heading"] or running["name"])
                        settle(running, now)
                        changed[other["id"]] = other
            if timer["started"] is None:
                timer.update(started=now, checkpoint=now)
        elif action in ("pause", "finish"):
            if tick(timer, now, False):
                alarms.append(timer["heading"] or timer["name"])
            settle(timer, now)
            if action == "finish":
                timer["finished"] = True
        elif action == "reset":
            timer.update(elapsed=0, started=None, checkpoint=None, finished=False, alarmed=False, gap=0)
        elif action == "delete":
            row["timers"] = [item for item in row["timers"] if item["id"] != timer["id"]]
        elif timer["gap"]:
            if action == "add_gap":
                timer["elapsed"] += timer["gap"]
            timer["gap"] = 0
            if tick(timer, now, False):
                alarms.append(timer["heading"] or timer["name"])
        write_days(list(changed.values()))
        return {"days":list(changed.values()), "alarms":alarms, "now":now}

