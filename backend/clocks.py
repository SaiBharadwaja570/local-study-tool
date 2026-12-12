from time import time

from fastapi import APIRouter, HTTPException

from library import Record, find, records, remove, save
from models import ClockAction, Timer, Todo
from storage import LOCK, db

router = APIRouter()
INITIAL = {"elapsed": 0.0, "started": None, "ended": None}


CHECKPOINT_SECONDS = 600


def limit(table: str, row: Record) -> int | None:
    if table == "todos":
        return row.get("target_seconds")
    return row["duration"] if row.get("mode") == "countdown" else None


def progress(table: str, row: Record, now: float) -> tuple[float, float, bool]:
    started = row["started"]
    elapsed = row["elapsed"]
    target = limit(table, row)
    if target is not None:
        deadline = started + max(0, target - elapsed)
        if now >= deadline:
            return deadline, max(elapsed, target), True
    end = max(started, now)
    return end, elapsed + (end - started), False


def task_checkpoints(row: Record, elapsed: float) -> list[Record]:
    readings = row.get("checkpoints", [])
    first = max(int(row["elapsed"] // CHECKPOINT_SECONDS),
                readings[-1]["seconds"] // CHECKPOINT_SECONDS if readings else 0) + 1
    last = int(elapsed // CHECKPOINT_SECONDS)
    if first > last:
        return readings
    return [*readings, *(
        {"seconds": tick * CHECKPOINT_SECONDS,
         "at": row["started"] + (tick * CHECKPOINT_SECONDS - row["elapsed"])}
        for tick in range(first, last + 1)
    )]


def stop(table: str, row: Record, now: float) -> Record:
    started = row["started"]
    if started is None:
        return row
    end, elapsed, finished = progress(table, row, now)
    intervals = row.get("intervals", [])
    if end > started:
        intervals = [*intervals, [started, end]]
    update = {"started": None, "elapsed": elapsed,
              "ended": end if finished else None, "intervals": intervals}
    if table == "todos":
        update["checkpoints"] = task_checkpoints(row, elapsed)
    return save(table, update, row["id"])


def current(table: str, row: Record, now: float) -> Record:
    if row["started"] is None:
        return row
    _, elapsed, finished = progress(table, row, now)
    if finished:
        return stop(table, row, now)
    if table == "todos":
        readings = task_checkpoints(row, elapsed)
        if readings != row.get("checkpoints", []):
            return save(table, {"checkpoints": readings}, row["id"])
    return row


def control(table: str, key: str, body: ClockAction) -> Record:
    with LOCK:
        now = time()
        row = current(table, find(table, key), now)
        action = body.action
        if action == "start" and row["started"] is None:
            if row.get("done"):
                raise HTTPException(409, "Reopen this task to start its timer")
            target = limit(table, row)
            if table == "todos" and target is not None and row["elapsed"] >= target:
                raise HTTPException(409, "Increase or clear the task duration to continue")
            elapsed = 0.0 if table == "timers" and row["ended"] is not None else row["elapsed"]
            return save(table, {"started": now, "elapsed": elapsed, "ended": None}, key)
        if action == "pause":
            return stop(table, row, now)
        if action == "reset" and table == "timers":
            stop(table, row, now)
            return save(table, INITIAL, key)
        return row


@router.get("/todos")
def todos() -> list[Record]:
    with LOCK:
        now = time()
        return sorted((current("todos", row, now) for row in records("todos")), key=lambda row: row["order"])


@router.post("/todos", status_code=201)
def add_todo(body: Todo) -> Record:
    with LOCK:
        order = max((row["order"] for row in records("todos")), default=-1) + 1
        return save("todos", {**body.model_dump(), **INITIAL, "order": order, "checkpoints": []})


@router.put("/todos/{key}")
def edit_todo(key: str, body: Todo) -> Record:
    with LOCK:
        now = time()
        row = current("todos", find("todos", key), now)
        payload = body.model_dump(exclude_unset=True)
        target = payload.get("target_seconds", row.get("target_seconds"))
        # Apply a shorter target from now on, preserving all time already studied.
        if body.done or (target is not None and row["started"] is not None and
                         progress("todos", row, now)[1] >= target):
            stop("todos", row, now)
        return save("todos", payload, key)


@router.post("/todos/reorder")
def reorder_todos(keys: list[str]) -> list[Record]:
    with LOCK:
        rows = records("todos")
        if len(keys) != len(rows) or set(keys) != {row["id"] for row in rows}:
            raise HTTPException(409, "Tasks changed. Reload and try reordering again.")
        indices = {key: index for index, key in enumerate(keys)}
        db.table("todos").update(lambda row: row.update(order=indices[row["id"]]))
        return todos()


def archive_and_remove(table: str, key: str) -> Record:
    with LOCK:
        row = stop(table, find(table, key), time())
        if row.get("intervals"):
            save("history", {"intervals": row["intervals"]})
        return remove(table, key)


@router.delete("/todos/{key}")
def delete_todo(key: str) -> Record:
    return archive_and_remove("todos", key)


@router.post("/todos/{key}/clock")
def todo_clock(key: str, body: ClockAction) -> Record:
    return control("todos", key, body)


@router.get("/timers")
def timers() -> list[Record]:
    with LOCK:
        now = time()
        return [current("timers", row, now) for row in records("timers")]


@router.post("/timers", status_code=201)
def add_timer(body: Timer) -> Record:
    with LOCK:
        return save("timers", {**body.model_dump(), **INITIAL})


@router.post("/timers/{key}/clock")
def timer_clock(key: str, body: ClockAction) -> Record:
    return control("timers", key, body)


@router.delete("/timers/{key}")
def delete_timer(key: str) -> Record:
    return archive_and_remove("timers", key)


@router.get("/study")
def study(start: float, end: float) -> dict[str, float]:
    if not 0 < end - start <= 90000:
        raise HTTPException(422, "Specify a valid local day")
    with LOCK:
        now = time()
        total = 0.0
        for row in [*todos(), *timers(), *records("history")]:
            intervals = list(row.get("intervals", []))
            if row.get("started") is not None:
                intervals.append([row["started"], now])
            total += sum(max(0, min(last, end) - max(first, start)) for first, last in intervals)
        return {"seconds": total}

