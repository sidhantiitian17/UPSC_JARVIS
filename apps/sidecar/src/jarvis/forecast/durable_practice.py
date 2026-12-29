"""Experimental durable accepted practice ledger in a dedicated private store.

The app must own the connection and scope authority and coordinate privacy
erasure with this store before wiring production. Raw normalized stems remain
private, never exported. Digest detects inconsistency, not database tampering
or whole-file rollback. No answer, scoring, provider, or production migration.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
from dataclasses import asdict
from typing import Any

from .schedule import ExposureLedger
from .session import LocalScopeAuthority, PracticeCoordinator, Receipt, SessionRefusal, _hex


def _canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def _require_connection(conn: sqlite3.Connection, *, transaction: bool) -> None:
    # SQLite's connection context manager commits/rolls back only in the
    # supported legacy mode. Explicit Boolean autocommit modes are refused.
    mode = getattr(conn, "autocommit", -1)
    if type(mode) is not int or mode != -1 or conn.in_transaction is not transaction:
        raise SessionRefusal("invalid_store")


class DurablePractice:
    """Owner-scoped adapter to the exact process-local coordinator prototype.

    A pending preview remains process-local; only confirmed accepted sets survive
    restart. The SQLite receipt key is scoped to the trusted owner, privacy
    generation, session, source version, and one-time token. Accepted history
    persists across sessions/source revisions within the same privacy generation.
    """

    def __init__(self, conn: sqlite3.Connection, authority: LocalScopeAuthority, session_id: str):
        if (
            not isinstance(conn, sqlite3.Connection) or conn.in_transaction
            or type(authority) is not LocalScopeAuthority
            or not isinstance(session_id, str) or not 0 < len(session_id) <= 256
            or not session_id.isprintable()
        ):
            raise SessionRefusal("invalid_store")
        _require_connection(conn, transaction=False)
        self.conn, self.auth, self.session_id = conn, authority, session_id
        self._lock = threading.RLock()
        self._invalid_store = False
        self._coordinator: PracticeCoordinator | None = None
        self._start: tuple[int, str] | None = None
        with self.auth._lease() as snapshot:
            self.scope, self.generation = snapshot.scope, snapshot.generation
        _require_connection(self.conn, transaction=False)
        with self.conn:
            self.conn.execute("BEGIN IMMEDIATE")
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS practice_durable_state ("
                "profile TEXT NOT NULL, epoch TEXT NOT NULL, revision INTEGER NOT NULL, "
                "payload TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(profile,epoch))"
            )
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS practice_durable_receipt ("
                "profile TEXT NOT NULL, epoch TEXT NOT NULL, session TEXT NOT NULL, source TEXT NOT NULL, "
                "token TEXT NOT NULL, digest TEXT NOT NULL, receipt TEXT NOT NULL, "
                "PRIMARY KEY(profile,epoch,session,source,token))"
            )

    @property
    def _owner(self) -> tuple[str, str]:
        return self.scope.profile_id, self.scope.privacy_generation

    def _check(self) -> None:
        if self._invalid_store:
            raise SessionRefusal("invalid_store")
        _require_connection(self.conn, transaction=False)
        with self.auth._lease() as snapshot:
            if (snapshot.scope, snapshot.generation) != (self.scope, self.generation):
                self._coordinator = None
                raise SessionRefusal("scope_changed")
        _require_connection(self.conn, transaction=False)

    def _state(self) -> tuple[int, str, ExposureLedger]:
        row = self.conn.execute(
            "SELECT revision,payload,digest FROM practice_durable_state WHERE profile=? AND epoch=?",
            self._owner,
        ).fetchone()
        if row is None:
            ledger = ExposureLedger()
            return 0, _digest(_canonical(asdict(ledger))), ledger
        revision, payload, digest = row
        try:
            if type(revision) is not int or not 1 <= revision <= 5000 or _digest(payload) != digest:
                raise ValueError
            data = json.loads(payload)
            ledger = ExposureLedger(**{k: tuple(v) for k, v in data.items()})
            if _canonical(asdict(ledger)) != payload:
                raise ValueError
        except (ValueError, TypeError, AttributeError):
            raise SessionRefusal("invalid_store") from None
        return revision, digest, ledger

    @property
    def exposure_count(self) -> int:
        with self._lock, self.auth._guard:
            self._check()
            return len(self._state()[2].ids)

    def preview(self, *args: Any, **kwargs: Any):
        with self._lock, self.auth._guard:
            self._check()
            self._coordinator = None
            revision, digest, ledger = self._state()
            worker = PracticeCoordinator(self.auth)
            # Deliberately isolated adapter to the exact candidate coordinator.
            worker._ledger = ledger
            result = worker.preview(*args, **kwargs)
            self._check()
            self._start = (revision, digest)
            self._coordinator = worker
            return result

    def accept(self, token: str, digest: str, *, confirmed: bool) -> Receipt:
        with self._lock, self.auth._guard:
            self._check()
            if confirmed is not True:
                raise SessionRefusal("confirmation_required")
            if not _hex(token) or not _hex(digest):
                raise SessionRefusal("unknown_or_consumed")
            if self.conn.in_transaction:
                raise SessionRefusal("invalid_store")
            key = (*self._owner, self.session_id, self.scope.source_version, token)
            try:
                with self.conn:
                    self.conn.execute("BEGIN IMMEDIATE")
                    old = self.conn.execute(
                        "SELECT digest,receipt FROM practice_durable_receipt "
                        "WHERE profile=? AND epoch=? AND session=? AND source=? AND token=?", key,
                    ).fetchone()
                    if old is not None:
                        if not hmac.compare_digest(digest, old[0]):
                            raise SessionRefusal("digest_mismatch")
                        receipt = Receipt(**json.loads(old[1]))
                        if (
                            receipt.preview_digest != digest
                            or receipt.exposure_count < receipt.accepted_items
                        ):
                            raise SessionRefusal("invalid_store")
                        return receipt
                    worker = self._coordinator
                    if worker is None or self._start is None:
                        raise SessionRefusal("unknown_or_consumed")
                    revision, before_hash, ledger = self._state()
                    if (revision, before_hash) != self._start:
                        self._coordinator = None
                        raise SessionRefusal("ledger_changed")
                    # The coordinator invokes a trusted, pure clock. A private
                    # savepoint witnesses this transaction's incarnation; Boolean
                    # in_transaction alone cannot detect COMMIT followed by BEGIN.
                    sentinel = "practice_accept_" + secrets.token_hex(16)
                    self.conn.execute("SAVEPOINT " + sentinel)
                    changes = self.conn.total_changes
                    schema = self.conn.execute("PRAGMA schema_version").fetchone()[0]
                    try:
                        receipt = worker.accept(token, digest, confirmed=True)
                    finally:
                        try:
                            _require_connection(self.conn, transaction=True)
                            if (
                                self.conn.total_changes != changes
                                or self.conn.execute("PRAGMA schema_version").fetchone()[0] != schema
                                or self._state() != (revision, before_hash, ledger)
                            ):
                                raise SessionRefusal("invalid_store")
                            self.conn.execute("RELEASE SAVEPOINT " + sentinel)
                        except (sqlite3.Error, SessionRefusal):
                            self._coordinator = None
                            self._invalid_store = True
                            raise SessionRefusal("invalid_store") from None
                    updated = worker._ledger
                    if (
                        receipt.exposure_count != len(updated.ids)
                        or receipt.accepted_items != len(updated.ids) - len(ledger.ids)
                        or len(updated.ids) <= len(ledger.ids)
                        or updated.ids[:len(ledger.ids)] != ledger.ids
                    ):
                        raise SessionRefusal("invalid_store")
                    payload = _canonical(asdict(updated))
                    self.conn.execute(
                        "INSERT INTO practice_durable_state VALUES(?,?,?,?,?) "
                        "ON CONFLICT(profile,epoch) DO UPDATE SET revision=excluded.revision,"
                        "payload=excluded.payload,digest=excluded.digest",
                        (*self._owner, revision + 1, payload, _digest(payload)),
                    )
                    self.conn.execute(
                        "INSERT INTO practice_durable_receipt VALUES(?,?,?,?,?,?,?)",
                        (*key, digest, _canonical(asdict(receipt))),
                    )
                    self._coordinator = None
                    return receipt
            except sqlite3.Error:
                self._coordinator = None
                raise SessionRefusal("durable_write_failed") from None
