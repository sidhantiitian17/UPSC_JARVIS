"""SQLite quote bank tests (M12.7, M12.9)."""

import sqlite3

import pytest

from jarvis.db.migrate import migrate
from jarvis.quotes import (
    QuoteError,
    QuoteIn,
    add_quote,
    delete_quote,
    list_popup_quotes,
    list_quotes,
    verify_quote,
)


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    migrate(conn)
    return conn


def _sample(**over) -> QuoteIn:
    data = {
        "id": "preamble-1",
        "text": "Justice, social, economic and political",
        "author": "Constituent Assembly of India",
        "source_title": "Constitution of India",
        "citation": "Preamble, adopted 26 November 1949",
        "public_domain_basis": "Constitutional text in the public domain",
        "source_excerpt": (
            "We, the People of India: Justice, social, economic and political; "
            "Liberty of thought, expression, belief, faith and worship."
        ),
        "mains_use_hint": "GS-II welfare state intro.",
    }
    data.update(over)
    return QuoteIn(**data)


def test_quote_bank_starts_empty_and_validates_exact_match():
    conn = _db()
    assert list_quotes(conn) == []
    assert list_popup_quotes(conn) == []

    with pytest.raises(QuoteError):
        add_quote(conn, _sample(text="Social, economic and political justice"))

    with pytest.raises(QuoteError):
        add_quote(conn, _sample(citation="   "))


def test_added_quote_starts_unverified_and_shows_only_after_owner_verify():
    conn = _db()
    saved = add_quote(conn, _sample())
    assert saved.owner_verified is False
    assert list_popup_quotes(conn) == []

    verified = verify_quote(conn, "preamble-1", True)
    assert verified is not None and verified.owner_verified is True
    popups = list_popup_quotes(conn)
    assert len(popups) == 1 and popups[0].citation == "Preamble, adopted 26 November 1949"

    revoked = verify_quote(conn, "preamble-1", False)
    assert revoked is not None and revoked.owner_verified is False
    assert list_popup_quotes(conn) == []


def test_tampered_row_is_never_returned_for_popups():
    conn = _db()
    add_quote(conn, _sample())
    conn.execute("update quote_bank set owner_verified=1, text='Altered quote' where id='preamble-1'")
    assert list_popup_quotes(conn) == []
    assert delete_quote(conn, "preamble-1") is True
    assert list_quotes(conn) == []
