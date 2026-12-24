"""Normalized owner-supplied practice scores, isolated from verified study state."""

from __future__ import annotations

import csv
import hashlib
import hmac
import io
import json
import re
import sqlite3
import unicodedata
from dataclasses import astuple, dataclass
from datetime import date
from uuid import uuid4

from jarvis.db.migrate import transaction

MAX_CSV_BYTES = 65_536
MAX_IMPORT_ROWS = 100
MAX_SAVED_ROWS = 1_000
HEADER = ["date", "title", "score", "max_score"]
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
SCORE = re.compile(r"-?[0-9]{1,5}(?:\.[0-9]{1,2})?")
CLEAR_EPOCH = "external_mock_clear_epoch"


class InvalidCsv(ValueError):
    pass


class HistoryFull(ValueError):
    pass


class StalePreview(ValueError):
    pass


@dataclass(frozen=True)
class Result:
    date: str
    title: str
    score_cents: int
    max_score_cents: int

    def public(self) -> dict[str, str]:
        return {
            "date": self.date,
            "title": self.title,
            "score": _format_score(self.score_cents),
            "max_score": _format_score(self.max_score_cents),
        }


@dataclass(frozen=True)
class Batch:
    results: tuple[Result, ...]
    duplicate_count: int
    source_digest: bytes


def _format_score(cents: int) -> str:
    magnitude = abs(cents)
    sign = "-" if cents < 0 else ""
    return f"{sign}{magnitude // 100}.{magnitude % 100:02}"


def _cents(value: str) -> int:
    if not SCORE.fullmatch(value):
        raise ValueError
    whole, _, fractional = value.lstrip("-").partition(".")
    magnitude = 100 * int(whole) + int(fractional.ljust(2, "0"))
    return -magnitude if value.startswith("-") else magnitude


def _result(values: list[str], line: int) -> Result:
    if len(values) != 4:
        raise InvalidCsv(f"Line {line}: expected exactly four columns.")
    day, raw_title, score, maximum = values
    try:
        if not DATE.fullmatch(day):
            raise ValueError
        date.fromisoformat(day)
    except ValueError:
        raise InvalidCsv(f"Line {line}: enter a real date in YYYY-MM-DD format.") from None

    title = unicodedata.normalize("NFC", raw_title.strip(" "))
    if not 1 <= len(title) <= 120 or any(
        unicodedata.category(char) in {"Cc", "Cf", "Cs", "Zl", "Zp"} for char in title
    ):
        raise InvalidCsv(f"Line {line}: use a title of 1 to 120 characters on one line.")
    try:
        score_cents = _cents(score)
        max_cents = _cents(maximum)
        if not (1 <= max_cents <= 1_000_000 and -max_cents <= score_cents <= max_cents):
            raise ValueError
    except ValueError:
        raise InvalidCsv(
            f"Line {line}: use scores with up to two decimals, a positive maximum up to 10000, "
            "and a score between the negative and positive maximum."
        ) from None
    return Result(day, title, score_cents, max_cents)


def parse_csv(text: str) -> Batch:
    try:
        raw = text.encode("utf-8")
    except UnicodeEncodeError:
        raise InvalidCsv("Choose a UTF-8 CSV file.") from None
    if len(raw) > MAX_CSV_BYTES:
        raise InvalidCsv("Choose a CSV no larger than 64 KiB.")
    rows = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    seen: dict[Result, None] = {}
    duplicate_count = 0
    try:
        if next(rows, None) != HEADER:
            raise InvalidCsv("Use exactly these column headers: date,title,score,max_score.")
        for index, values in enumerate(rows, start=1):
            if index > MAX_IMPORT_ROWS:
                raise InvalidCsv("Choose a CSV with at most 100 data rows.")
            result = _result(values, rows.line_num)
            if result in seen:
                duplicate_count += 1
            seen[result] = None
    except csv.Error:
        raise InvalidCsv(f"Line {rows.line_num}: check the CSV quoting.") from None
    if not seen:
        raise InvalidCsv("Add at least one result below the header.")
    return Batch(tuple(seen), duplicate_count, hashlib.sha256(raw).digest())


def results(conn: sqlite3.Connection) -> list[dict[str, str]]:
    rows = conn.execute(
        "select date,title,score_cents,max_score_cents from external_mock_result "
        "order by date desc, title, score_cents, max_score_cents limit ?",
        (MAX_SAVED_ROWS,),
    )
    return [Result(*row).public() for row in rows]


def _present(conn: sqlite3.Connection, result: Result) -> bool:
    return (
        conn.execute(
            "select 1 from external_mock_result where date=? and title=? and score_cents=? and max_score_cents=?",
            astuple(result),
        ).fetchone()
        is not None
    )


def already_saved_count(conn: sqlite3.Connection, batch: Batch) -> int:
    return sum(_present(conn, result) for result in batch.results)


def preview_token(conn: sqlite3.Connection, batch: Batch) -> str:
    epoch = conn.execute("select value_json from setting where key=?", (CLEAR_EPOCH,)).fetchone()
    marker = epoch[0].encode("utf-8") if epoch else b""
    return hashlib.sha256(b"jarvis-external-mocks-v1\0" + batch.source_digest + marker).hexdigest()


def clear(conn: sqlite3.Connection) -> None:
    """Remove saved rows and invalidate every preview under the caller's privacy transaction."""
    conn.execute("delete from external_mock_result")
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (CLEAR_EPOCH, json.dumps(uuid4().hex)),
    )


def save_batch(conn: sqlite3.Connection, batch: Batch, reviewed_token: str) -> dict[str, int]:
    with transaction(conn):
        # Verify under the same SQLite write transaction that inserts the rows. A clear in
        # another app process either invalidates this request or removes its committed rows.
        expected = preview_token(conn, batch)
        if not hmac.compare_digest(expected.encode("ascii"), reviewed_token.encode("utf-8", "replace")):
            raise StalePreview("The CSV or results ledger changed. Preview again before saving.")
        new_rows = [result for result in batch.results if not _present(conn, result)]
        if new_rows:
            saved_count = conn.execute("select count(*) from external_mock_result").fetchone()[0]
            if saved_count + len(new_rows) > MAX_SAVED_ROWS:
                raise HistoryFull("The local result limit is 1000. Remove these results in Privacy first.")
            conn.executemany(
                "insert into external_mock_result(date,title,score_cents,max_score_cents) values(?,?,?,?)",
                [astuple(result) for result in new_rows],
            )
    inserted = len(new_rows)
    return {
        "inserted_count": inserted,
        "duplicate_count": batch.duplicate_count + len(batch.results) - inserted,
    }
