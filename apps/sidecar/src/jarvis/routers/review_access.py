"""Reject uncommitted or failed-rollback review/card authority until reopen."""

import sqlite3
from contextlib import contextmanager

from fastapi import HTTPException

from jarvis.state import AppState


@contextmanager
def review_access(state: AppState):
    with state.lock:
        if state.conn.in_transaction:
            state.review_authority_unavailable = True
        if state.review_authority_unavailable:
            raise HTTPException(503, "Local review authority unavailable; reopen the database.")
        try:
            yield
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(503, "Local review authority unavailable.") from None
        finally:
            if state.conn.in_transaction:
                state.review_authority_unavailable = True
