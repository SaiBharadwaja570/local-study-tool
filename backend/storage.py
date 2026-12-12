import json
import os
from pathlib import Path
from threading import RLock
from typing import Any

from tinydb import TinyDB
from tinydb.storages import Storage

DATA = Path(os.environ.get("STUDY_DATA", Path(__file__).resolve().parent.parent / "data"))
IMAGES = DATA / "images"
IMAGES.mkdir(parents=True, exist_ok=True)
DB = DATA / "db.json"
LOCK = RLock()


class AtomicJSON(Storage):
    def __init__(self, path: Path) -> None:
        self.path = path

    def read(self) -> dict[str, Any] | None:
        return json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else None

    def write(self, data: dict[str, Any]) -> None:
        pending = self.path.with_suffix(".tmp")
        pending.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        pending.replace(self.path)


db = TinyDB(DB, storage=AtomicJSON)

