"""The index in use: the packaged one, or a newer one the owner asked for."""

from __future__ import annotations

import csv
import hashlib
import json
import shutil
import sqlite3
import threading
import time
from collections.abc import Callable
from pathlib import Path
from tempfile import mkdtemp
from typing import Literal

import httpx
from pydantic import BaseModel

from jarvis.toppers import catalogue, questions
from jarvis.toppers.catalogue import BadIndex, Catalogue, Snapshot

BASE = "https://topperscopy.hashin.me/dataset/"
LIMITS = {"copies.csv": 20_000_000, "toppers.csv": 5_000_000, "questions.csv": 250_000_000}
FULL_TIME = 30 * 60


class UpdateState(BaseModel):
    status: Literal["idle", "running", "done", "failed", "cancelled"] = "idle"
    step: str = ""
    received: int = 0
    total: int = 0
    message: str = ""


class _Stopped(Exception):
    pass


class _Offline(Exception):
    pass


class Store:
    def __init__(self, data_dir: Path | None, blocked: Callable[[], str | None] = lambda: None) -> None:
        self._blocked = blocked  # the owner's offline switch, read live
        self.root = data_dir / "topper-answers" if data_dir else None
        self.lock = threading.Lock()
        self.update = UpdateState()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._catalogue: Catalogue | None = None
        self._folder: Path | None = None

    # The index in use

    def _current(self) -> Path | None:
        if self.root is None:
            return None
        try:
            name = json.loads((self.root / "current.json").read_text(encoding="utf-8"))["folder"]
            if not isinstance(name, str) or Path(name).name != name or not name.startswith("index-"):
                return None
            folder = self.root / name
            if folder.parent != self.root or folder.is_symlink() or not folder.is_dir():
                return None
            return folder
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def _catalogue_locked(self) -> Catalogue:
        current = self._current()
        if self._catalogue is None or current != self._folder:
            self._folder = current
            try:
                self._catalogue = catalogue.load(self._read(current) if current else None)
            except (OSError, ValueError):
                self._folder = None  # a damaged download never hides the packaged index
                self._catalogue = catalogue.load()
        return self._catalogue

    def catalogue(self) -> Catalogue:
        with self.lock:
            return self._catalogue_locked()

    def question_snapshot(self) -> tuple[Catalogue, Path | None]:
        """The catalogue and question DB must come from the same installed index."""
        with self.lock:
            index = self._catalogue_locked()
            path = self._folder / "questions.sqlite" if self._folder else None
            return index, path if path and path.is_file() else None

    def is_current_question_file(self, path: Path) -> bool:
        with self.lock:
            return self._current() == path.parent and path.is_file()

    @staticmethod
    def _read(folder: Path) -> Snapshot:
        return Snapshot(
            generated=json.loads((folder / "source.json").read_text(encoding="utf-8"))["generated"],
            copies=(folder / "copies.csv").read_text(encoding="utf-8"),
            toppers=(folder / "toppers.csv").read_text(encoding="utf-8"),
            links={},
        )

    def question_file(self) -> Path | None:
        return self.question_snapshot()[1]

    # Getting a newer one

    def start(self, with_questions: bool) -> UpdateState:
        if self.root is None:
            raise OSError("No local folder.")
        with self.lock:
            if self.update.status == "running":
                return self.update
            self._stop.clear()
            self.update = UpdateState(status="running", step="Looking up the newest index")
            self._thread = threading.Thread(
                target=self._run, args=(with_questions,), name="topper-index", daemon=True
            )
            self._thread.start()
            return self.update

    def cancel(self) -> None:
        self._stop.set()

    def join(self, timeout: float) -> None:
        if self._thread:
            self._thread.join(timeout)

    def _run(self, with_questions: bool) -> None:
        stage: Path | None = None
        try:
            assert self.root is not None
            self.root.mkdir(exist_ok=True)
            stage = Path(mkdtemp(prefix="stage-", dir=self.root))
            self._fetch(stage, with_questions)
            folder = self.root / f"index-{time.time_ns()}"
            stage.rename(folder)
            stage = None
            pointer = self.root / "current.json.new"
            pointer.write_text(json.dumps({"folder": folder.name}), encoding="utf-8")
            pointer.replace(self.root / "current.json")
            with self.lock:
                self._catalogue = None
            self._finish("done", "The index is up to date.")
            for old in self.root.glob("index-*"):
                if old != folder:
                    shutil.rmtree(old, ignore_errors=True)
        except _Stopped:
            self._finish("cancelled", "Stopped. The index you had is still in use.")
        except _Offline:
            self._finish("cancelled", "Stopped: offline is on. The index you had is still in use.")
        except (httpx.HTTPError, BadIndex, OSError, ValueError, KeyError, sqlite3.Error, csv.Error):
            self._finish("failed", "That did not work. The index you had is still in use. Try again later.")
        finally:
            if stage is not None:
                shutil.rmtree(stage, ignore_errors=True)

    def _finish(self, status: Literal["done", "failed", "cancelled"], message: str) -> None:
        self.update = self.update.model_copy(update={"status": status, "message": message, "step": ""})

    def _step(self, step: str) -> None:
        self.update = self.update.model_copy(update={"step": step})

    def _fetch(self, stage: Path, with_questions: bool) -> None:
        deadline = time.monotonic() + FULL_TIME

        def go_on() -> None:
            if self._stop.is_set():
                raise _Stopped
            if time.monotonic() > deadline:
                raise OSError("Too slow.")

        def online() -> None:
            go_on()
            if self._blocked():
                raise _Offline

        wanted = ["copies.csv", "toppers.csv"] + (["questions.csv"] if with_questions else [])
        with httpx.Client(trust_env=False, follow_redirects=False, timeout=30) as client:
            manifest_file = stage / "manifest.json"
            self._save(client, "manifest.json", manifest_file, 100_000, online)
            manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
            sizes = {name: int(manifest["files"][name]["bytes"]) for name in wanted}
            if any(not 0 < size <= LIMITS[name] for name, size in sizes.items()):
                raise BadIndex("The index has an unexpected size.")
            self.update = self.update.model_copy(update={"total": sum(sizes.values())})
            for name in wanted:
                self._step("Getting the questions" if name == "questions.csv" else "Getting the list")
                before = self.update.received

                def progress(count: int, base: int = before) -> None:
                    self.update = self.update.model_copy(update={"received": base + count})

                digest = self._save(client, name, stage / name, sizes[name], online, progress)
                if digest != manifest["files"][name]["sha256"]:
                    raise BadIndex("A file is not the published one.")
        source = {"generated": str(manifest["generated"])[:10]}
        (stage / "source.json").write_text(json.dumps(source), encoding="utf-8")
        self._step("Checking the list")
        if not catalogue.load(self._read(stage)).copies:
            raise BadIndex("The index is empty.")
        if with_questions:
            self._step("Preparing the question search")
            try:
                rows = questions.read_rows(stage / "questions.csv")
                questions.build(rows, stage / "questions.sqlite", self._stop.is_set)
            except InterruptedError:
                raise _Stopped from None
            (stage / "questions.csv").unlink()
        go_on()

    @staticmethod
    def _save(
        client: httpx.Client,
        name: str,
        target: Path,
        limit: int,
        go_on: Callable[[], None],
        progress: Callable[[int], None] = lambda count: None,
    ) -> str:
        digest, count = hashlib.sha256(), 0
        go_on()
        with client.stream("GET", BASE + name, headers={"Accept-Encoding": "gzip"}) as response:
            if response.status_code != 200:
                raise BadIndex("The index did not answer.")
            with target.open("xb") as file:
                for chunk in response.iter_bytes(65536):
                    go_on()
                    count += len(chunk)
                    if count > limit:
                        raise BadIndex("A file is larger than published.")
                    file.write(chunk)
                    digest.update(chunk)
                    progress(count)
        return digest.hexdigest()
