import sqlite3
import unittest
from datetime import UTC, datetime, timedelta

from jarvis.forecast.registry_candidate import LocalReceiptRegistry, Refused


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.conn=sqlite3.connect(':memory:')
        self.now=datetime(2026,1,1,tzinfo=UTC)
        self.auth=True
        self.r=LocalReceiptRegistry(self.conn,b'k'*32,'fictional-profile',lambda:self.now,lambda *_:self.auth)
    def capture(self):
        return self.r.capture('fictional-scope','exam','fictional-binding',b'fictional-source')
    def test_exact_capture_and_restart(self):
        receipt=self.capture()
        self.assertEqual(receipt.captured_on,'2026-01-01')
        self.assertEqual(self.r.read(receipt.ref),receipt)
        restored=LocalReceiptRegistry(self.conn,b'k'*32,'fictional-profile',lambda:self.now,lambda *_:True)
        self.assertEqual(restored.read(receipt.ref),receipt)
    def test_authority_refuses_even_known_digest(self):
        self.auth=False
        with self.assertRaises(Refused):
            self.capture()
    def test_revocation_invalidates_existing_receipts(self):
        a=self.capture()
        self.r.revoke()
        self.assertIsNone(self.r.read(a.ref))
        b=self.capture()
        self.assertNotEqual(a.epoch,b.epoch)
    def test_clock_rollback_refused(self):
        self.capture()
        self.now-=timedelta(days=1)
        with self.assertRaises(Refused):
            self.capture()
    def test_tamper_body_or_mac(self):
        a=self.capture()
        self.conn.execute("UPDATE registry_receipt SET payload=? WHERE ref=?",(b'changed',a.ref))
        self.conn.commit()
        self.assertIsNone(self.r.read(a.ref))
    def test_profile_and_key_binding(self):
        self.capture()
        with self.assertRaises(Refused):
            LocalReceiptRegistry(self.conn,b'z'*32,'fictional-profile',lambda:self.now,lambda *_:True)
        with self.assertRaises(Refused):
            LocalReceiptRegistry(self.conn,b'k'*32,'other-profile',lambda:self.now,lambda *_:True)
    def test_bind_owner_review_both_decisions(self):
        with self.assertRaises(Refused):
            self.r.capture('fictional-scope','owner_review','binding',b'x')
        a=self.r.capture('fictional-scope','owner_review','binding',b'x',reviewed=True,verified=True)
        self.assertTrue(a.reviewed and a.verified)
    def test_invalid_scope_role_and_empty(self):
        for scope,role,body in [('','exam',b'x'),('scope','bogus',b'x'),('scope','exam',b'')]:
            with self.subTest(role=role),self.assertRaises(Refused):
                self.r.capture(scope,role,'binding',body)
    def test_revocation_requires_local_authority(self):
        self.auth=False
        with self.assertRaises(Refused):
            self.r.revoke()
    def test_read_advances_monotonic_day(self):
        a=self.capture()
        self.now+=timedelta(days=2)
        self.assertEqual(self.r.read(a.ref),a)
        self.now-=timedelta(days=1)
        with self.assertRaises(Refused):
            self.capture()
    def test_denied_read_never_exposes_receipt(self):
        a=self.capture()
        self.auth=False
        self.assertIsNone(self.r.read(a.ref))
    def test_no_clock_from_caller(self):
        with self.assertRaises(TypeError):
            self.r.capture('scope','exam','binding',b'x',captured_on='2001-01-01')

    @unittest.skipUnless(hasattr(sqlite3, "LEGACY_TRANSACTION_CONTROL"), "Python 3.12 autocommit modes")
    def test_unsupported_autocommit_refused_before_sql(self):
        conn = sqlite3.connect(":memory:", autocommit=True)
        with self.assertRaises(Refused):
            LocalReceiptRegistry(conn, b"k" * 32, "fictional-profile", lambda: self.now, lambda *_: True)
        self.assertFalse(conn.in_transaction)
        self.assertEqual(conn.execute("SELECT count(*) FROM sqlite_master").fetchone()[0], 0)

    def test_read_callback_mutation_is_rolled_back(self):
        receipt = self.capture()

        def mutate(action, intent):
            self.conn.execute("UPDATE registry_receipt SET payload=? WHERE ref=?", (b"tampered", receipt.ref))
            return True

        self.r.authorize = mutate
        self.assertIsNone(self.r.read(receipt.ref))
        self.assertFalse(self.conn.in_transaction)
        self.r.authorize = lambda *_: True
        self.assertEqual(self.r.read(receipt.ref), receipt)

    def test_read_callback_exception_and_write_is_rolled_back(self):
        receipt = self.capture()

        def mutate(action, intent):
            self.conn.execute("DELETE FROM registry_receipt WHERE ref=?", (receipt.ref,))
            raise RuntimeError("synthetic authority failure")

        self.r.authorize = mutate
        self.assertIsNone(self.r.read(receipt.ref))
        self.assertFalse(self.conn.in_transaction)
        self.r.authorize = lambda *_: True
        self.assertEqual(self.r.read(receipt.ref), receipt)

    def test_capture_and_revoke_callback_mutation_rolled_back(self):
        receipt = self.capture()

        def mutate(action, intent):
            self.conn.execute("DELETE FROM registry_receipt WHERE ref=?", (receipt.ref,))
            return True

        for operation in (self.capture, self.r.revoke):
            self.r.authorize = mutate
            with self.assertRaises(Refused):
                operation()
            self.assertFalse(self.conn.in_transaction)
            self.r.authorize = lambda *_: True
            self.assertEqual(self.r.read(receipt.ref), receipt)

    def test_callback_lost_transaction_refuses(self):
        receipt = self.capture()

        def commit(action, intent):
            self.conn.commit()
            return True

        self.r.authorize = commit
        self.assertIsNone(self.r.read(receipt.ref))
        self.assertFalse(self.conn.in_transaction)

    def test_callback_schema_mutation_rolled_back(self):
        receipt = self.capture()

        def mutate(action, intent):
            self.conn.execute("CREATE TABLE injected (x INT)")
            return True

        self.r.authorize = mutate
        self.assertIsNone(self.r.read(receipt.ref))
        count = self.conn.execute("SELECT count(*) FROM sqlite_master WHERE name='injected'").fetchone()[0]
        self.assertEqual(count, 0)


    def test_reopened_transaction_cannot_hide_commit(self):
        receipt = self.capture()

        def commit_and_begin(action, intent):
            self.conn.commit()
            self.conn.execute("BEGIN IMMEDIATE")
            return True

        self.r.authorize = commit_and_begin
        self.assertIsNone(self.r.read(receipt.ref))
        self.assertFalse(self.conn.in_transaction)
        with self.assertRaises(Refused):
            self.capture()

    def test_clock_mutation_fails_and_rolls_back(self):
        receipt = self.capture()

        def mutate():
            self.conn.execute("DELETE FROM registry_receipt WHERE ref=?", (receipt.ref,))
            return self.now

        self.r.clock = mutate
        self.assertIsNone(self.r.read(receipt.ref))
        self.assertFalse(self.conn.in_transaction)
        self.r.clock = lambda: self.now
        self.assertEqual(self.r.read(receipt.ref), receipt)

if __name__ == "__main__":
    unittest.main()
