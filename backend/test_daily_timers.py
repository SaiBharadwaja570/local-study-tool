import io
import json
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import UploadFile
from tinydb import TinyDB

import backup
import daily_timers as daily
import library
from storage import AtomicJSON


class DailyTimersTest(unittest.TestCase):
    day = date(2026, 12, 12)
    tomorrow = date(2026, 12, 13)

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.path = root / "db.json"
        images = root / "images"
        images.mkdir()
        db = TinyDB(self.path, storage=AtomicJSON)
        self.addCleanup(db.close)
        for module, name, value in [
            (daily, "db", db), (library, "db", db), (backup, "db", db),
            (backup, "DATA", root), (backup, "DB", self.path), (backup, "IMAGES", images),
        ]:
            mock = patch.object(module, name, value)
            mock.start()
            self.addCleanup(mock.stop)

    def make_timer(self, target=60):
        row = daily.add_timer(self.day, daily.Template(section="DSA", name="Test timer", target=target))
        return row["timers"][-1]["id"]

    def event(self, key, action, at, day=None):
        with patch.object(daily, "time", return_value=at):
            return daily.event(daily.Event(day=day or self.day, timer=key, action=action))

    def sync(self, at, recover=False):
        with patch.object(daily, "time", return_value=at):
            return daily.sync(recover)

    def timer(self, key, day=None):
        return daily.find_timer(day or self.day, key)[1]

    def test_elapsed_and_checkpoints(self):
        key = self.make_timer()
        self.event(key, "start", 1000)
        self.sync(1014)
        self.assertEqual(self.timer(key)["checkpoint"], 1000)
        self.sync(1015)
        self.assertEqual(self.timer(key)["checkpoint"], 1015)
        self.event(key, "pause", 1041.5)
        self.event(key, "start", 2000)
        self.assertEqual(daily.actual(self.timer(key), 2010), 51.5)
        self.event(key, "finish", 2010)
        self.assertEqual(self.timer(key)["elapsed"], 51.5)
        self.assertFalse(self.timer(key)["alarmed"])

    def test_alarm_once_while_overtime_keeps_accumulating(self):
        key = self.make_timer()
        self.event(key, "start", 1000)
        self.assertEqual(self.sync(1059)["alarms"], [])
        self.assertEqual(self.sync(1060)["alarms"], ["Test timer"])
        self.assertEqual(self.sync(1070)["alarms"], [])
        self.assertEqual(self.sync(1071, recover=True)["alarms"], [])
        self.assertEqual(daily.actual(self.timer(key), 1080), 80)
        self.event(key, "reset", 1080)
        self.event(key, "start", 2000)
        self.assertEqual(self.sync(2060)["alarms"], ["Test timer"])

    def test_day_and_default_separation(self):
        monday = daily.open_day(self.day)
        self.assertEqual(len(monday["timers"]), 8)
        self.assertEqual([item["target"] for item in monday["timers"]], [2700]*3+[3600]*5)
        key = monday["timers"][0]["id"]
        self.event(key, "start", 1000)
        daily.edit_defaults(daily.Defaults(templates=[daily.Template(section="Project", name="New", target=5)]))
        tomorrow = daily.open_day(self.tomorrow)["timers"][0]
        self.event(tomorrow["id"], "start", 1040, self.tomorrow)
        self.assertEqual(len(daily.open_day(self.day)["timers"]), 8)
        self.assertEqual(self.timer(key)["elapsed"], 40)
        self.assertIsNone(self.timer(key)["started"])
        self.assertEqual(self.timer(tomorrow["id"], self.tomorrow)["started"], 1040)

    def test_recovery_threshold_and_background(self):
        key = self.make_timer(3600)
        self.event(key, "start", 1000)
        self.sync(1015)
        self.sync(1135, recover=True)
        self.assertEqual(self.timer(key)["started"], 1000)
        self.sync(1300, recover=False)
        self.assertEqual(self.timer(key)["started"], 1000)
        self.sync(1450, recover=True)
        paused = self.timer(key)
        self.assertIsNone(paused["started"])
        self.assertEqual(paused["elapsed"], 300)
        self.assertEqual(paused["gap"], 150)
        self.event(key, "add_gap", 1500)
        self.assertEqual(self.timer(key)["elapsed"], 450)
        self.event(key, "add_gap", 1510)
        self.assertEqual(self.timer(key)["elapsed"], 450)
        self.event(key, "start", 1600)
        self.sync(1730, recover=True)
        self.event(key, "discard_gap", 1740)
        self.assertEqual(self.timer(key)["elapsed"], 450)
        self.assertEqual(self.timer(key)["gap"], 0)

    def test_restore_zip_with_timer_data(self):
        key = self.make_timer(15)
        self.event(key, "start", 1000)
        self.sync(1015)
        daily.edit_defaults(daily.Defaults(templates=[]))
        with patch.object(backup, "StreamingResponse", side_effect=lambda chunks, **kw: b"".join(chunks)):
            archive = backup.export_backup()
        self.event(key, "delete", 1020)
        backup.import_backup(UploadFile(file=io.BytesIO(archive)))
        self.assertEqual(self.timer(key)["checkpoint"], 1015)
        self.assertEqual(self.sync(1200, recover=True)["alarms"], [])
        self.assertTrue(self.timer(key)["alarmed"])
        self.assertEqual(daily.defaults()["templates"], [])

    def test_restore_old_zip_without_timer_data(self):
        daily.open_day(self.day)
        archive = io.BytesIO()
        with ZipFile(archive, "w") as zipped:
            zipped.writestr("db.json", json.dumps({"notes": {}}))
        backup.import_backup(UploadFile(file=archive))
        self.assertEqual(daily.history(self.day), [])
        self.assertEqual(len(daily.open_day(self.day)["timers"]), 8)


if __name__ == "__main__":
    unittest.main()

