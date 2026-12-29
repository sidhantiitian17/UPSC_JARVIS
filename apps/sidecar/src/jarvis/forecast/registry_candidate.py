"""Candidate receipt ledger, not a live forecast archive gateway.

Only an app-owned trusted host may pass its authorization callback, UTC clock,
and an externally stored secret. There is no HTTP input, archive snapshot
resolver, source authentication from a file hash, or historical backdating.
This prototype authenticates local records relative to the trusted host;
rollback of the entire database and key requires an external monotonic anchor.
"""
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime

_ID = re.compile(r"[A-Za-z0-9_.:-]{1,128}\Z")
_ROLES = frozenset(("taxonomy", "exam", "roster", "owner_review", "story", "ocr_candidate"))
_MAX = 8 * 1024 * 1024

class Refused(ValueError):
    """Stable refusal without leaking source details."""

@dataclass(frozen=True)
class Receipt:
    ref: str
    profile: str
    epoch: str
    scope: str
    role: str
    binding: str
    captured_on: str
    sha256: str
    reviewed: bool
    verified: bool

def _canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("ascii")

class LocalReceiptRegistry:
    """Dedicated SQLite connection, no caller transaction.

    Persisted epoch and date are MAC bound. Any revocation invalidates the
    whole prior epoch (conservative). Trusted callback must separately prove
    role-specific authority; signatures alone do not prove content authenticity.
    Callbacks must not write to this connection or control its transactions.
    Detected changes fail closed. A callback that commits independently can
    defeat rollback; this is not a sandbox for untrusted callbacks.
    """
    def __init__(self, conn, key, profile, clock, authorize):
        if (not isinstance(conn, sqlite3.Connection) or conn.in_transaction
                or type(getattr(conn, "autocommit", -1)) is bool
                or type(key) is not bytes or len(key) < 32
                or not isinstance(profile, str) or not _ID.fullmatch(profile)
                or not callable(clock) or not callable(authorize)):
            raise Refused("invalid_host")
        self.conn, self.key, self.profile, self.clock, self.authorize = conn, key, profile, clock, authorize
        self._poisoned = False
        with self.conn:
            self.conn.execute("BEGIN IMMEDIATE")
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS registry_state "
                "(id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL, mac TEXT NOT NULL)"
            )
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS registry_receipt "
                "(ref TEXT PRIMARY KEY, meta TEXT NOT NULL, payload BLOB NOT NULL, mac TEXT NOT NULL)"
            )
            row = self.conn.execute("SELECT state,mac FROM registry_state WHERE id=1").fetchone()
            if row is None:
                if self.conn.execute("SELECT count(*) FROM registry_receipt").fetchone()[0]:
                    raise Refused("state_missing")
                self._save_state(secrets.token_hex(24), self._today())
            else:
                self._state()
    def _mac(self, domain, value):
        return hmac.new(self.key, _canonical([domain, value]), hashlib.sha256).hexdigest()
    def _today(self):
        try:
            value = self._host_call(self.clock)
            if not isinstance(value, datetime) or value.tzinfo is None:
                raise ValueError
            return value.astimezone(UTC).date().isoformat()
        except Exception as e:
            raise Refused("clock_unavailable") from e
    def _state(self):
        row = self.conn.execute("SELECT state,mac FROM registry_state WHERE id=1").fetchone()
        if row is None:
            raise Refused("state_missing")
        try:
            state = json.loads(row[0])
            if (set(state) != {"profile","epoch","last_day"} or state["profile"] != self.profile
                    or not hmac.compare_digest(row[1], self._mac("epoch-v1",state))):
                raise ValueError
            if self._today() < state["last_day"]:
                raise Refused("clock_rollback")
            return state
        except Refused:
            raise
        except Exception as e:
            raise Refused("state_invalid") from e
    def _save_state(self, epoch, day):
        state = dict(profile=self.profile, epoch=epoch, last_day=day)
        self.conn.execute(
            "INSERT INTO registry_state(id,state,mac) VALUES(1,?,?) "
            "ON CONFLICT(id) DO UPDATE SET state=excluded.state,mac=excluded.mac",
            (_canonical(state).decode("ascii"), self._mac("epoch-v1", state)),
        )
    def _host_call(self, callback, *args):
        if not self.conn.in_transaction or type(getattr(self.conn, "autocommit", -1)) is bool:
            self._poisoned = True
            raise Refused("transaction_lost")
        # A random savepoint must still exist afterwards: commit/rollback and
        # reopening a transaction cannot silently preserve this boundary.
        marker = "registry_guard_" + secrets.token_hex(16)
        changes = self.conn.total_changes
        version = self.conn.execute("PRAGMA schema_version").fetchone()[0]
        self.conn.execute(f"SAVEPOINT {marker}")
        try:
            value = callback(*args)
        finally:
            try:
                if not self.conn.in_transaction or type(getattr(self.conn, "autocommit", -1)) is bool:
                    raise Refused("transaction_lost")
                self.conn.execute(f"RELEASE SAVEPOINT {marker}")
            except (Refused, sqlite3.Error) as e:
                self._poisoned = True
                raise Refused("transaction_lost") from e
            if self.conn.total_changes != changes:
                raise Refused("callback_mutation")
            if self.conn.execute("PRAGMA schema_version").fetchone()[0] != version:
                raise Refused("callback_mutation")
        return value

    def _allowed(self, action, intent):
        try:
            if self._host_call(self.authorize, action, intent) is not True:
                raise Refused("authority_denied")
        except Refused:
            raise
        except Exception as e:
            raise Refused("authority_denied") from e
    def _begin(self):
        if self._poisoned or type(getattr(self.conn, "autocommit", -1)) is bool:
            raise Refused("unsupported_transaction_mode")
        if self.conn.in_transaction:
            raise Refused("outer_transaction")
        self.conn.execute("BEGIN IMMEDIATE")
    def capture(self, scope, role, binding, payload, *, reviewed=False, verified=False):
        if (not all(isinstance(x,str) and _ID.fullmatch(x) for x in (scope,binding))
                or not isinstance(role,str) or role not in _ROLES
                or type(payload) is not bytes or not 0 < len(payload) <= _MAX
                or type(reviewed) is not bool or type(verified) is not bool
                or (role == "owner_review" and not (reviewed and verified))
                or (role != "owner_review" and (reviewed or verified))):
            raise Refused("invalid_capture")
        self._begin()
        with self.conn:
            state=self._state()
            day=self._today()
            if day < state["last_day"]:
                raise Refused("clock_rollback")
            meta=dict(ref=secrets.token_hex(24),profile=self.profile,epoch=state["epoch"],scope=scope,
                      role=role,binding=binding,captured_on=day,sha256=hashlib.sha256(payload).hexdigest(),
                      reviewed=reviewed,verified=verified)
            self._allowed("capture",dict(meta))
            if state != self._state():
                raise Refused("authority_changed")
            self.conn.execute(
                "INSERT INTO registry_receipt(ref,meta,payload,mac) VALUES(?,?,?,?)",
                (meta["ref"], _canonical(meta).decode("ascii"), payload, self._mac("receipt-v1", meta)),
            )
            self._save_state(state["epoch"],day)
            return Receipt(**meta)
    def read(self, ref):
        if not isinstance(ref,str) or not _ID.fullmatch(ref):
            return None
        self._begin()
        try:
            with self.conn:
                state=self._state()
                row = self.conn.execute(
                    "SELECT meta,payload,mac FROM registry_receipt WHERE ref=?", (ref,)
                ).fetchone()
                if row is None:
                    return None
                meta=json.loads(row[0])
                if (meta["ref"]!=ref or meta["profile"]!=self.profile or meta["epoch"]!=state["epoch"]
                        or not hmac.compare_digest(row[2],self._mac("receipt-v1",meta))
                        or hashlib.sha256(row[1]).hexdigest()!=meta["sha256"]):
                    return None
                self._allowed("read",dict(meta))
                if state!=self._state():
                    raise Refused("authority_changed")
                day=self._today()
                if day < state["last_day"]:
                    raise Refused("clock_rollback")
                current = self.conn.execute(
                    "SELECT meta,payload,mac FROM registry_receipt WHERE ref=?", (ref,)
                ).fetchone()
                if current != row:
                    raise Refused("receipt_changed")
                self._save_state(state["epoch"],day)
                return Receipt(**meta)
        except (ValueError, TypeError, KeyError, sqlite3.Error):
            return None
    def revoke(self):
        self._begin()
        with self.conn:
            state=self._state()
            self._allowed("revoke",dict(state))
            if state!=self._state():
                raise Refused("authority_changed")
            self._save_state(secrets.token_hex(24),self._today())
