"""Bounded local interview context; never expose source text, answers or locators."""

from __future__ import annotations

import re
import sqlite3
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.reading import reviewed_topic_candidates
from jarvis.gate.evidence import checked_pass
from jarvis.llm.json_wire import load_wire_json
from jarvis.mains.practice import MainsBankSource
from jarvis.pyq import candidate_themes, practice
from jarvis.pyq.provenance import PROMPT_FIELDS, owner_answer, question_revision
from jarvis.review.cycles import _date, current_binding
from jarvis.review.fsrs_service import _eligible_due_rows, _utc
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import CheckedRoster, active_microtheme, checked_roster, digest

KINDS = ("checked_study", "pyq_mistakes", "due_reviews", "mains_submissions", "reviewed_ca")
WINDOW_DAYS = 28
MAX_ROWS = 10000
MAX_TOPICS = 12
_NODE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,159}$")


class ContextUnavailable(RuntimeError):
    """No coherent bounded interview evidence report is currently available."""


def _bounded(rows):
    result = rows.fetchmany(MAX_ROWS + 1)
    if len(result) > MAX_ROWS:
        raise ContextUnavailable("Interview context unavailable.")
    return result


class _Evidence:
    def __init__(self, conn: sqlite3.Connection, roster: CheckedRoster | None):
        self.conn = conn
        self.roster = roster
        self.labels: dict[str, str | None] = {}
        self.counts: dict[str, set] = {kind: set() for kind in KINDS}
        self.mapped: dict[str, set] = {kind: set() for kind in KINDS}
        self.topics: dict[str, dict[str, set]] = defaultdict(lambda: defaultdict(set))

    def label(self, node_id: str) -> str | None:
        if not isinstance(node_id, str) or not _NODE.fullmatch(node_id):
            return None
        if node_id not in self.labels:
            active = active_microtheme(self.conn, node_id, roster=self.roster)
            title = active.path[-1]["title"] if active is not None else None
            # Only reviewed syllabus labels, never arbitrary owner free text.
            # Reject obvious locators/controls and keep a small bounded string.
            if (
                not isinstance(title, str)
                or not 1 <= len(title) <= 160
                or title != title.strip()
                or not all(c.isprintable() for c in title)
                or re.search(
                    r"https?://|www\.|@|[\\/]|(?:api[-_ ]?key|password|secret|token)\s*[:=]", title, re.I
                )
            ):
                title = None
            self.labels[node_id] = title
        return self.labels[node_id]

    def add(self, kind: str, identity: str | int, nodes=()) -> None:
        self.counts[kind].add(identity)
        keys = set(nodes)
        if not keys or any(self.label(node) is None for node in keys):
            return
        self.mapped[kind].add(identity)
        for node in keys:
            self.topics[node][kind].add(identity)

    def summary(self) -> tuple[list[dict], list[dict], int]:
        rows = [
            {
                "id": node,
                "title": self.labels[node],
                "signals": [{"kind": kind, "count": len(values[kind])} for kind in KINDS if values.get(kind)],
            }
            for node, values in self.topics.items()
        ]

        def rank(item):
            counts = {s["kind"]: s["count"] for s in item["signals"]}
            return (
                -len(counts),
                -counts.get("pyq_mistakes", 0),
                -counts.get("due_reviews", 0),
                -counts.get("checked_study", 0),
                -counts.get("mains_submissions", 0),
                -counts.get("reviewed_ca", 0),
                item["id"],
            )

        rows.sort(key=rank)
        evidence = [
            {
                "kind": kind,
                "observed": len(self.counts[kind]),
                "mapped": len(self.mapped[kind]),
                "unmapped": len(self.counts[kind] - self.mapped[kind]),
            }
            for kind in KINDS
        ]
        return rows[:MAX_TOPICS], evidence, max(0, len(rows) - MAX_TOPICS)


def _checked_sessions(e: _Evidence, since: datetime, at: datetime) -> None:
    for row in _bounded(
        e.conn.execute(
            "select s.id,s.started_at,s.ended_at,s.focused_seconds,g.finished_at from gate_result g "
            "join study_session s on s.id=g.session_id "
            f"where {checked_pass('g')} and s.status='done' "
            "and julianday(g.finished_at) between julianday(?) and julianday(?) "
            "order by s.id limit ?",
            (since.isoformat(), at.isoformat(), MAX_ROWS + 1),
        )
    ):
        finish = _date(row["finished_at"])
        if finish is None or not since <= finish <= at:
            continue
        # An observed candidate is not necessarily a verified timing/mapping.
        e.add("checked_study", row["id"])
        started, ended = _date(row["started_at"]), _date(row["ended_at"])
        focused = row["focused_seconds"]
        if (
            started is None
            or ended is None
            or not started < ended <= finish
            or type(focused) is not int
            or not 0 < focused <= 86400
            or focused > (ended - started).total_seconds()
        ):
            continue
        tags = [
            r[0]
            for r in e.conn.execute(
                "select dst_id from link where src_type='session' and src_id=? "
                "and dst_type='node' and kind='tag'",
                (str(row["id"]),),
            )
        ]
        e.add("checked_study", row["id"], tags)


def _pyq_nodes(e: _Evidence, q: dict) -> set[str]:
    # No partial tag selection or duplicate physical paper question identity.
    if not candidate_themes._owner_keyed(q):
        return set()
    duplicate = (
        e.conn.execute(
            "select count(*) from pyq where phase=? and year=? and paper=? and number=?",
            (q["phase"], q["year"], q["paper"], q["number"]),
        ).fetchone()[0]
        != 1
    )
    accepted = {tag["node_id"] for tag in q["tags"] if tag["status"] == "accepted"}
    links = {
        r[0]
        for r in e.conn.execute(
            "select dst_id from link where src_type='pyq' and src_id=? and dst_type='node' and kind='tag'",
            (q["id"],),
        )
    }
    return accepted if not duplicate and links == accepted else set()


def _mistakes(e: _Evidence, since: datetime, at: datetime) -> None:
    questions: dict[str, dict | None] = {}
    for row in _bounded(
        e.conn.execute(
            "select * from pyq_practice_attempt where outcome='incorrect' "
            "and julianday(finished_at) between julianday(?) and julianday(?) order by id limit ?",
            (since.isoformat(), at.isoformat(), MAX_ROWS + 1),
        )
    ):
        finish = _date(row["finished_at"])
        if finish is None or not since <= finish <= at:
            continue
        qid = row["pyq_id"]
        if qid not in questions:
            questions[qid] = candidate_themes._question(e.conn, qid)
        q = questions[qid]
        nodes = set()
        try:
            if q and practice._receipt_state(row, question_revision(q), owner_answer(q)) == "incorrect":
                prompt = load_wire_json(row["prompt_json"])
                if isinstance(prompt, dict) and all(
                    prompt.get(field) == q[field] for field in (*PROMPT_FIELDS, "source_url", "source_sha256")
                ):
                    nodes = _pyq_nodes(e, q)
        except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
            pass
        e.add("pyq_mistakes", qid, nodes)


def _due(e: _Evidence, at: datetime) -> None:
    # Check a bounded number before asking the existing exact queue authority.
    _bounded(
        e.conn.execute(
            "select id from card where suspended=0 and due<=? order by id limit ?",
            (at.isoformat(), MAX_ROWS + 1),
        )
    )
    for row in _eligible_due_rows(e.conn, at):
        binding = current_binding(e.conn, row["question_id"], roster=e.roster)
        nodes = set()
        if binding and row["pyq_source"]:
            q = candidate_themes._question(e.conn, row["pyq_source"]["question_id"])
            if q is not None and _pyq_nodes(e, q) == {binding["node_id"]}:
                nodes = {binding["node_id"]}
        e.add("due_reviews", row["card_id"], nodes)


def _mains(e: _Evidence, since: datetime, at: datetime) -> None:
    for row in _bounded(
        e.conn.execute(
            "select id,bank_source_json from mains_attempt where status='submitted' "
            "and finished_ms between ? and ? "
            "order by id limit ?",
            (int(since.timestamp() * 1000), int(at.timestamp() * 1000), MAX_ROWS + 1),
        )
    ):
        node = None
        try:
            raw = row["bank_source_json"]
            if raw and len(raw) <= 4096:
                decoded = load_wire_json(raw)
                if not isinstance(decoded, dict) or set(decoded) != set(MainsBankSource.model_fields):
                    raise ValueError
                source = MainsBankSource.model_validate(decoded, strict=True)
                live = e.conn.execute(
                    "select topic,revision,provenance from mains_question where id=?",
                    (source.question_id,),
                ).fetchone()
                if live is not None and tuple(live) == (
                    source.topic,
                    source.question_revision,
                    source.provenance,
                ):
                    node = source.topic
        except (ValueError, TypeError, KeyError, RecursionError):
            pass
        e.add("mains_submissions", row["id"], [node] if node else [])


def context_snapshot(
    conn: sqlite3.Connection,
    at: datetime,
    *,
    roster: CheckedRoster | None,
    sources: dict[str, Source] | None = None,
) -> dict:
    at = at.astimezone(UTC)
    since = at - timedelta(days=WINDOW_DAYS)
    evidence = _Evidence(conn, roster)
    _checked_sessions(evidence, since, at)
    _mistakes(evidence, since, at)
    _due(evidence, at)
    _mains(evidence, since, at)
    for identity, nodes in reviewed_topic_candidates(conn, sources or {}, roster=roster, since=since, at=at):
        evidence.add("reviewed_ca", identity, nodes)
    topics, summary, omitted = evidence.summary()
    view = {
        "roster_available": roster is not None,
        "window_days": WINDOW_DAYS,
        "topics": topics,
        "evidence": summary,
        "omitted_topics": omitted,
    }
    return {
        "context_revision": digest(
            [
                "interview-context-v1",
                at.date().isoformat(),
                (roster.generation, roster.roster_sha256) if roster else None,
                view,
            ]
        ),
        **view,
    }


def read_context(state: AppState, now: datetime | None = None) -> dict:
    """One lock and snapshot. No study writes, provider call, or source payload."""
    with state.lock:
        if state.conn.in_transaction or state.review_authority_unavailable:
            raise ContextUnavailable("Interview context unavailable.")
        try:
            state.conn.execute("begin")
            try:
                roster = checked_roster(state.conn, available=state.ontology_available)
                return context_snapshot(
                    state.conn, _utc(now), roster=roster, sources=state.current_affairs_sources
                )
            finally:
                state.conn.execute("rollback")
        except (sqlite3.Error, RuntimeError, ValueError, TypeError, KeyError):
            if state.conn.in_transaction:
                state.review_authority_unavailable = True
            raise ContextUnavailable("Interview context unavailable.") from None
