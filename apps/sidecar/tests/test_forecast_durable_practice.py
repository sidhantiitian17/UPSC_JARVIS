"""Synthetic durable practice tests using dedicated in-memory SQLite only."""
import sqlite3
import unittest
from dataclasses import replace

from jarvis.forecast.blueprints import PaperSpec, SectionSpec, SourceRef
from jarvis.forecast.durable_practice import DurablePractice
from jarvis.forecast.paper import AnswerKey, Item
from jarvis.forecast.session import LocalScopeAuthority, Scope, SessionRefusal

SPEC = PaperSpec("prelims_gs1", "fixture", (SectionSpec("gs", "GS", "mcq", 2, 2, 2),))


def bank():
    return tuple(Item(
        f"practice:{i}", f"theme-{i}", SPEC.id, "gs", "mcq", (SourceRef("fixture", "v1", "p1"),),
        f"Fictional prompt {i}", ("A", "B", "C", "D"), AnswerKey(0, "Fixture"),
        "generated", f"family-{i}",
    ) for i in range(8))


def ids(preview):
    return {item.id for section in preview.paper.sections for item in section.questions}


class DurableTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.scope = Scope("owner-a", "epoch-a", "source-v1")
        self.auth = LocalScopeAuthority(self.scope, clock=lambda: 10.0)

    def make(self, session="session-a"):
        return DurablePractice(self.conn, self.auth, session)

    def test_autocommit_modes_refused_before_sql(self):
        for mode in (True, False):
            with self.subTest(mode=mode):
                db = sqlite3.connect(":memory:", autocommit=mode)
                with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
                    DurablePractice(db, self.auth, "session-a")
                self.assertEqual(db.execute("SELECT count(*) FROM sqlite_master").fetchone()[0], 0)
                db.close()

    def test_changed_autocommit_refused_before_preview_or_accept(self):
        a = self.make()
        preview = a.preview(SPEC, bank())
        self.conn.autocommit = True
        with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
            _ = a.exposure_count
        with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
            a.preview(SPEC, bank())
        with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
            a.accept(preview.token, preview.digest, confirmed=True)
        self.conn.autocommit = sqlite3.LEGACY_TRANSACTION_CONTROL
        self.assertEqual(self.make().exposure_count, 0)

    def test_accept_clock_cannot_disable_transaction_before_persisting(self):
        count = 0

        def clock():
            nonlocal count
            count += 1
            if count == target[0]:
                self.conn.autocommit = True
            return 10.0

        target = [999999]
        self.auth = LocalScopeAuthority(self.scope, clock=clock)
        a = self.make()
        preview = a.preview(SPEC, bank())
        target[0] = count + 2  # coordinator accept lease, after the durable BEGIN
        with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
            a.accept(preview.token, preview.digest, confirmed=True)
        self.conn.autocommit = sqlite3.LEGACY_TRANSACTION_CONTROL
        self.assertEqual(self.make().exposure_count, 0)

    def test_accept_clock_cannot_replace_transaction_or_mutate_it(self):
        for mutation in ("replace", "write", "schema"):
            with self.subTest(mutation=mutation):
                count = 0

                def clock():
                    nonlocal count
                    count += 1
                    if count == target[0]:
                        if mutation == "replace":
                            self.conn.commit()
                            self.conn.execute("BEGIN IMMEDIATE")
                        elif mutation == "write":
                            self.conn.execute("INSERT INTO fixture_marker VALUES(1)")
                        else:
                            self.conn.execute("CREATE TABLE fixture_replaced (n INTEGER)")
                    return 10.0

                self.setUp()
                self.conn.execute("CREATE TABLE fixture_marker (n INTEGER)")
                target = [999999]
                self.auth = LocalScopeAuthority(self.scope, clock=clock)
                a = self.make()
                preview = a.preview(SPEC, bank())
                target[0] = count + 2
                with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
                    a.accept(preview.token, preview.digest, confirmed=True)
                self.assertEqual(self.make().exposure_count, 0)
                self.assertEqual(self.conn.execute("SELECT count(*) FROM fixture_marker").fetchone()[0], 0)
                self.assertEqual(
                    self.conn.execute(
                        "SELECT count(*) FROM sqlite_master WHERE name='fixture_replaced'"
                    ).fetchone()[0], 0,
                )
                with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
                    self.make().accept(preview.token, preview.digest, confirmed=True)
                with self.assertRaisesRegex(SessionRefusal, "invalid_store"):
                    _ = a.exposure_count

    def test_restart_retries_and_fresh_paper(self):
        first = self.make()
        preview = first.preview(SPEC, bank())
        self.assertEqual(first.exposure_count, 0)
        receipt = first.accept(preview.token, preview.digest, confirmed=True)
        second = self.make()
        self.assertEqual(second.accept(preview.token, preview.digest, confirmed=True), receipt)
        self.assertEqual(second.exposure_count, 2)
        next_preview = second.preview(SPEC, bank())
        self.assertFalse(ids(preview) & ids(next_preview))
        second.accept(next_preview.token, next_preview.digest, confirmed=True)
        self.assertEqual(second.exposure_count, 4)

    def test_reopen_serialized_database_retains_history_and_receipt(self):
        first = self.make()
        preview = first.preview(SPEC, bank())
        receipt = first.accept(preview.token, preview.digest, confirmed=True)
        image = self.conn.serialize()
        self.conn.close()
        self.conn = sqlite3.connect(":memory:")
        self.conn.deserialize(image)
        reopened = self.make()
        self.assertEqual(reopened.accept(preview.token, preview.digest, confirmed=True), receipt)
        self.assertFalse(ids(preview) & ids(reopened.preview(SPEC, bank())))

    def test_stale_concurrent_preview_refused(self):
        a, b = self.make("session-a"), self.make("session-b")
        first, stale = a.preview(SPEC, bank()), b.preview(SPEC, bank())
        a.accept(first.token, first.digest, confirmed=True)
        with self.assertRaisesRegex(SessionRefusal, "ledger_changed"):
            b.accept(stale.token, stale.digest, confirmed=True)
        self.assertEqual(b.exposure_count, 2)

    def test_transaction_failure_rolls_back_ledger_and_receipt(self):
        worker = self.make()
        p = worker.preview(SPEC, bank())
        self.conn.execute("CREATE TRIGGER stop_accept BEFORE INSERT ON practice_durable_receipt "
                          "BEGIN SELECT RAISE(ABORT,'fixture interruption'); END")
        with self.assertRaisesRegex(SessionRefusal, "durable_write_failed"):
            worker.accept(p.token, p.digest, confirmed=True)
        self.assertEqual(self.make().exposure_count, 0)
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.make().accept(p.token, p.digest, confirmed=True)

    def test_profile_session_privacy_and_source_boundaries(self):
        a = self.make()
        p = a.preview(SPEC, bank())
        a.accept(p.token, p.digest, confirmed=True)
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.make("session-b").accept(p.token, p.digest, confirmed=True)
        self.auth.replace_scope(replace(self.scope, source_version="source-v2"))
        new = self.make()
        self.assertEqual(new.exposure_count, 2)
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            new.accept(p.token, p.digest, confirmed=True)
        self.auth.replace_scope(replace(self.scope, profile_id="owner-b"))
        self.assertEqual(self.make().exposure_count, 0)
        self.auth.replace_scope(replace(self.scope, privacy_generation="epoch-b"))
        self.assertEqual(self.make().exposure_count, 0)
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            _ = a.exposure_count

    def test_confirmation_and_digest_refusal_no_write(self):
        a = self.make()
        p = a.preview(SPEC, bank())
        with self.assertRaisesRegex(SessionRefusal, "confirmation_required"):
            a.accept(p.token, p.digest, confirmed=False)
        with self.assertRaisesRegex(SessionRefusal, "digest_mismatch"):
            a.accept(p.token, "0" * 64, confirmed=True)
        self.assertEqual(a.exposure_count, 0)


if __name__ == "__main__":
    unittest.main()
