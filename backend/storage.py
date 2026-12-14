import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from threading import RLock
from typing import Any

from tinydb import TinyDB
from tinydb.storages import Storage

DATA = Path(os.environ.get("STUDY_DATA", Path(__file__).resolve().parent.parent / "data"))
IMAGES = DATA / "images"
IMAGES.mkdir(parents=True, exist_ok=True)
DB = DATA / "db.sqlite3"
LOCK = RLock()


class SQLiteStorage(Storage):
    def __init__(self, path: Path) -> None:
        self.path = path
        with closing(self.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("CREATE TABLE IF NOT EXISTS collections (name TEXT PRIMARY KEY)")
            connection.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    collection TEXT NOT NULL REFERENCES collections(name) ON DELETE CASCADE,
                    doc_id INTEGER NOT NULL,
                    payload TEXT NOT NULL CHECK (json_valid(payload)),
                    PRIMARY KEY (collection, doc_id)
                )
            """)
            if connection.execute("PRAGMA user_version").fetchone()[0] == 0:
                legacy = path.with_suffix(".json")
                if legacy.is_file():
                    self.write_snapshot(connection, json.loads(legacy.read_text(encoding="utf-8-sig")))
                connection.execute("PRAGMA user_version = 1")

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=15)
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def read(self) -> dict[str, Any]:
        with closing(self.connect()) as connection:
            rows = connection.execute("""
                SELECT collections.name, documents.doc_id, documents.payload
                FROM collections LEFT JOIN documents ON documents.collection = collections.name
                ORDER BY collections.name, documents.doc_id
            """)
            data: dict[str, Any] = {}
            for name, doc_id, payload in rows:
                collection = data.setdefault(name, {})
                if doc_id is not None:
                    collection[str(doc_id)] = json.loads(payload)
            return data

    @staticmethod
    def write_snapshot(connection: sqlite3.Connection, data: dict[str, Any]) -> None:
        desired = {
            (name, int(doc_id)): json.dumps(record, ensure_ascii=False, allow_nan=False)
            for name, collection in data.items()
            for doc_id, record in collection.items()
        }
        names = {name for (name,) in connection.execute("SELECT name FROM collections")}
        existing = {(name, key): payload for name, key, payload in connection.execute(
            "SELECT collection, doc_id, payload FROM documents"
        )}
        connection.executemany("DELETE FROM collections WHERE name = ?", [(name,) for name in names - data.keys()])
        connection.executemany("INSERT INTO collections(name) VALUES (?)", [(name,) for name in data.keys() - names])
        connection.executemany(
            "DELETE FROM documents WHERE collection = ? AND doc_id = ?", existing.keys() - desired.keys()
        )
        connection.executemany("""
            INSERT INTO documents(collection, doc_id, payload) VALUES (?, ?, ?)
            ON CONFLICT(collection, doc_id) DO UPDATE SET payload = excluded.payload
        """, [(name, key, payload) for (name, key), payload in desired.items() if existing.get((name, key)) != payload])

    def write(self, data: dict[str, Any]) -> None:
        with closing(self.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            self.write_snapshot(connection, data)


db = TinyDB(DB, storage=SQLiteStorage)

