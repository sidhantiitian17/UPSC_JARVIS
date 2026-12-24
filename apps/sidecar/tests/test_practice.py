import sqlite3
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from jarvis.pyq.practice import practice_router


class PracticeTest(unittest.TestCase):
    def test_round_trip(self):
        import threading
        from types import SimpleNamespace

        db = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
        self.addCleanup(db.close)
        sql = Path(__file__).parents[1] / "src/jarvis/db/migrations/0009_practice.sql"
        db.executescript(sql.read_text().split("-- down")[0])
        app = FastAPI()
        app.include_router(practice_router(SimpleNamespace(conn=db, lock=threading.Lock())))
        with TestClient(app) as client:
            path = "/practice"
            state = client.get(path).json()
            state["saved"] = ["q1"]
            state["notes"] = {"q1": "Check the passage"}
            state["history"] = [{"title": "GS", "at": 1, "ids": ["q1"], "picks": {"q1": "b"},
                                 "keys": {"q1": "a"}}]
            assert client.put(path, json=state).status_code == 200
            assert client.put(path, json=state).status_code == 409
            assert client.get(path).json() == dict(state, version=1)
            state["answers"] = {"q1": "z"}
            assert client.put(path, json=state).status_code == 422
