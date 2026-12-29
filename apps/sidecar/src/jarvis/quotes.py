"""SQLite persistence for the public-domain quote bank (M12.7, M12.9)."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict


class QuoteError(ValueError):
    pass


class QuoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    text: str
    author: str
    source_title: str
    citation: str
    public_domain_basis: str
    source_excerpt: str
    mains_use_hint: str | None = None


class QuoteOut(BaseModel):
    id: str
    text: str
    author: str
    source_title: str
    citation: str
    public_domain_basis: str
    source_excerpt: str
    mains_use_hint: str | None
    owner_verified: bool
    created_at: str


def _non_empty(value: str) -> bool:
    return isinstance(value, str) and len(value.strip()) > 0


def validate_quote(quote: QuoteIn) -> None:
    fields = (
        quote.id,
        quote.text,
        quote.author,
        quote.source_title,
        quote.citation,
        quote.public_domain_basis,
        quote.source_excerpt,
    )
    if not all(_non_empty(item) for item in fields):
        raise QuoteError("All quote citation and public-domain fields are required.")
    if quote.text not in quote.source_excerpt:
        raise QuoteError("Quote text must be an exact verbatim match inside source_excerpt.")


def _row_to_out(row: sqlite3.Row) -> QuoteOut:
    return QuoteOut(
        id=row["id"],
        text=row["text"],
        author=row["author"],
        source_title=row["source_title"],
        citation=row["citation"],
        public_domain_basis=row["public_domain_basis"],
        source_excerpt=row["source_excerpt"],
        mains_use_hint=row["mains_use_hint"],
        owner_verified=bool(row["owner_verified"]),
        created_at=row["created_at"],
    )


def add_quote(conn: sqlite3.Connection, quote: QuoteIn, now: datetime | None = None) -> QuoteOut:
    """Insert a validated public-domain quote. Always starts owner_verified = 0."""
    validate_quote(quote)
    stamp = (now or datetime.now(UTC)).astimezone(UTC).isoformat()
    try:
        conn.execute(
            "insert into quote_bank("
            "id, text, author, source_title, citation, public_domain_basis, "
            "source_excerpt, mains_use_hint, owner_verified, created_at"
            ") values (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
            (
                quote.id,
                quote.text,
                quote.author,
                quote.source_title,
                quote.citation,
                quote.public_domain_basis,
                quote.source_excerpt,
                quote.mains_use_hint,
                stamp,
            ),
        )
    except sqlite3.IntegrityError as exc:
        raise QuoteError(f"Quote id already exists: {quote.id}") from exc
    row = conn.execute("select * from quote_bank where id=?", (quote.id,)).fetchone()
    return _row_to_out(row)


def verify_quote(conn: sqlite3.Connection, quote_id: str, confirmed: bool) -> QuoteOut | None:
    """Explicitly mark or revoke owner verification; re-checks exact match before enabling."""
    row = conn.execute("select * from quote_bank where id=?", (quote_id,)).fetchone()
    if row is None:
        return None
    if confirmed and row["text"] not in row["source_excerpt"]:
        raise QuoteError("Cannot verify a quote that does not match its source_excerpt.")
    conn.execute(
        "update quote_bank set owner_verified=? where id=?",
        (1 if confirmed else 0, quote_id),
    )
    updated = conn.execute("select * from quote_bank where id=?", (quote_id,)).fetchone()
    return _row_to_out(updated)


def list_quotes(conn: sqlite3.Connection) -> list[QuoteOut]:
    rows = conn.execute("select * from quote_bank order by created_at, id").fetchall()
    return [_row_to_out(row) for row in rows]


def list_popup_quotes(conn: sqlite3.Connection) -> list[QuoteOut]:
    """Return ONLY owner-verified quotes whose text matches source_excerpt verbatim."""
    rows = conn.execute(
        "select * from quote_bank where owner_verified=1 order by created_at, id"
    ).fetchall()
    return [_row_to_out(row) for row in rows if row["text"] in row["source_excerpt"]]


def delete_quote(conn: sqlite3.Connection, quote_id: str) -> bool:
    cur = conn.execute("delete from quote_bank where id=?", (quote_id,))
    return cur.rowcount > 0
