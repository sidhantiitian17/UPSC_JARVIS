"""Synthetic local receipt lifecycle tests; no provider or persistence calls."""
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from threading import Event

from jarvis.forecast.blueprints import PaperSpec, SectionSpec, SourceRef
from jarvis.forecast.paper import AnswerKey, Item
from jarvis.forecast.session import (
    LocalScopeAuthority,
    PracticeCoordinator,
    Preview,
    Receipt,
    Scope,
    SessionRefusal,
)

SPEC = PaperSpec("prelims_gs1", "fixture", (SectionSpec("gs", "GS", "mcq", 2, 2, 2),))


def bank(count=8):
    return tuple(Item(
        f"practice:{i}", f"theme-{i}", SPEC.id, "gs", "mcq", (SourceRef("fixture", "v1", "p1"),),
        f"Fictional prompt {i}", ("A", "B", "C", "D"), AnswerKey(0, "Private answer explanation"),
        "generated", f"family-{i}",
    ) for i in range(count))


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("fixture-profile", "privacy-1", "source-v1")
        self.now = 100.0
        self.use_clock(lambda: self.now)

    def use_clock(self, clock):
        self.authority = LocalScopeAuthority(self.scope, clock=clock)
        self.coordinator = PracticeCoordinator(self.authority, ttl_seconds=10)

    def change_scope(self, **kwargs):
        self.authority.replace_scope(replace(self.scope, **kwargs))
        self.scope = replace(self.scope, **kwargs)

    def preview(self, **kwargs):
        return self.coordinator.preview(SPEC, bank(), **kwargs)

    def accept(self, preview, **kwargs):
        return self.coordinator.accept(preview.token, preview.digest, **kwargs)

    def test_complete_preview_is_read_only_until_explicit_accept(self):
        preview = self.preview()
        self.assertIsInstance(preview, Preview)
        self.assertEqual(self.coordinator.exposure_count, 0)
        self.assertEqual(self.coordinator.receipts, ())
        self.assertNotIn("key_or_rubric", repr(asdict(preview)))
        self.assertNotIn("Private answer explanation", repr(asdict(preview)))
        self.assertFalse(preview.paper.scoreable)
        with self.assertRaisesRegex(SessionRefusal, "confirmation_required"):
            self.accept(preview, confirmed=False)
        receipt = self.accept(preview, confirmed=True)
        self.assertIsInstance(receipt, Receipt)
        self.assertEqual(receipt.exposure_count, 2)
        self.assertEqual(self.coordinator.exposure_count, 2)
        self.assertEqual(self.coordinator.receipts, (receipt,))
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.accept(preview, confirmed=True)

    def test_expired_stale_and_replaced(self):
        first = self.preview()
        second = self.preview(seed=42)
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.accept(first, confirmed=True)
        self.now = 110.0
        with self.assertRaisesRegex(SessionRefusal, "expired"):
            self.accept(second, confirmed=True)
        self.assertEqual(self.coordinator.exposure_count, 0)
        fresh = self.preview()
        self.change_scope(privacy_generation="privacy-2")
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            self.accept(fresh, confirmed=True)
        self.change_scope(privacy_generation="privacy-1")
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            self.preview()

    def test_scope_source_and_profile_changes(self):
        for key in ("profile_id", "source_version"):
            with self.subTest(key=key):
                self.setUp()
                preview = self.preview()
                self.change_scope(**{key: "changed"})
                with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
                    self.accept(preview, confirmed=True)

    def test_stale_scope_never_exposes_previously_accepted_receipt(self):
        preview = self.preview()
        receipt = self.accept(preview, confirmed=True)
        self.assertNotIn("fixture-profile", repr(asdict(receipt)))
        self.assertNotIn("Private answer explanation", repr(asdict(receipt)))
        self.assertNotIn("Fictional prompt", repr(asdict(receipt)))
        self.change_scope(privacy_generation="removed")
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            _ = self.coordinator.receipts
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            _ = self.coordinator.exposure_count

    def test_generation_failure_invalidates_old_pending(self):
        preview = self.preview()
        def invalid_bank():
            raise RuntimeError("fixture failure")
            yield
        with self.assertRaisesRegex(RuntimeError, "fixture failure"):
            self.coordinator.preview(SPEC, invalid_bank())
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.accept(preview, confirmed=True)
        self.assertEqual(self.coordinator.exposure_count, 0)

    def test_wrong_digest_and_cancel_do_not_commit(self):
        preview = self.preview()
        with self.assertRaisesRegex(SessionRefusal, "digest_mismatch"):
            self.coordinator.accept(preview.token, "0" * 64, confirmed=True)
        self.coordinator.cancel(preview.token)
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.accept(preview, confirmed=True)
        self.assertEqual(self.coordinator.exposure_count, 0)

    def test_incomplete_no_token_history_or_receipt_and_old_preview_invalidated(self):
        first = self.preview()
        failure = self.coordinator.preview(SPEC, bank(1))
        self.assertEqual(failure.reason, "candidate_exhausted")
        self.assertFalse(hasattr(failure, "token"))
        self.assertEqual(self.coordinator.exposure_count, 0)
        self.assertEqual(self.coordinator.receipts, ())
        with self.assertRaisesRegex(SessionRefusal, "unknown_or_consumed"):
            self.accept(first, confirmed=True)

    def test_fresh_accepted_sets_no_repeats_until_exhaustion(self):
        exposed = set()
        for _ in range(4):
            preview = self.preview()
            ids = {i.id for s in preview.paper.sections for i in s.questions}
            self.assertFalse(exposed & ids)
            self.accept(preview, confirmed=True)
            exposed |= ids
        failure = self.preview()
        self.assertEqual(failure.reason, "candidate_exhausted")
        self.assertEqual(self.coordinator.exposure_count, 8)
        self.assertEqual(len(self.coordinator.receipts), 4)

    def test_concurrent_accept_commits_exactly_once(self):
        preview = self.preview()
        def attempt():
            try:
                return self.accept(preview, confirmed=True)
            except SessionRefusal as error:
                return str(error)
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: attempt(), range(8)))
        self.assertEqual(sum(isinstance(v, Receipt) for v in results), 1)
        self.assertEqual(self.coordinator.exposure_count, 2)

    def test_invalid_blueprint_never_accepts(self):
        spec = replace(SPEC, fixture=False, source_refs=(SourceRef("fake", "v1", "p1"),), duration_minutes=5)
        result = self.coordinator.preview(spec, bank())
        self.assertEqual(result.reason, "unverified_custom_blueprint")
        self.assertFalse(hasattr(result, "token"))

    def test_scope_change_during_preview(self):
        def supplied():
            for item in bank():
                self.change_scope(privacy_generation="privacy-2")
                yield item
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            self.coordinator.preview(SPEC, supplied())

    def test_expiry_rechecked_at_final_atomic_snapshot(self):
        reads = 0
        armed = False
        def clock():
            nonlocal reads
            if armed:
                reads += 1
                if reads == 2:
                    self.now = 110.0
            return self.now
        self.use_clock(clock)
        preview = self.preview()
        armed = True
        with self.assertRaisesRegex(SessionRefusal, "expired"):
            self.accept(preview, confirmed=True)
        self.assertEqual(self.coordinator.exposure_count, 0)

    def test_final_clock_read_cannot_accept_after_privacy_change(self):
        armed = False
        reads = 0
        def clock():
            nonlocal reads
            if armed:
                reads += 1
                if reads == 2:
                    # Even if an impure test clock suppresses the mutation refusal,
                    # the authority taints and rejects this lease.
                    try:
                        self.change_scope(privacy_generation="removed")
                    except SessionRefusal:
                        pass
            return self.now
        self.use_clock(clock)
        preview = self.preview()
        armed = True
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            self.accept(preview, confirmed=True)
        self.assertEqual(self.coordinator._ledger.ids, ())
        self.assertEqual(self.coordinator._receipts, ())

    def test_scope_aba_is_not_a_valid_old_preview(self):
        preview = self.preview()
        self.change_scope(privacy_generation="removed")
        self.change_scope(privacy_generation="privacy-1")
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            self.accept(preview, confirmed=True)

    def test_reentrant_bank_callback_cannot_consume_or_replace_pending(self):
        first = self.preview()
        failures = []
        def supplied():
            for item in bank():
                try:
                    self.accept(first, confirmed=True)
                except SessionRefusal as error:
                    failures.append(str(error))
                yield item
        second = self.coordinator.preview(SPEC, supplied())
        self.assertEqual(set(failures), {"reentrant_operation"})
        self.assertEqual(self.coordinator.exposure_count, 0)
        self.accept(second, confirmed=True)
        self.assertEqual(self.coordinator.exposure_count, 2)

    def test_reentrant_clock_callback_cannot_accept_twice(self):
        armed = False
        reentrant = []
        def clock():
            if armed:
                try:
                    self.accept(preview, confirmed=True)
                except SessionRefusal as error:
                    reentrant.append(str(error))
            return self.now
        self.use_clock(clock)
        preview = self.preview()
        armed = True
        self.accept(preview, confirmed=True)
        armed = False
        self.assertTrue(reentrant)
        self.assertEqual(set(reentrant), {"reentrant_operation"})
        self.assertEqual(len(self.coordinator.receipts), 1)

    def test_concurrent_scope_writer_cannot_cross_final_receipt_lease(self):
        final_read = Event()
        writer_started = Event()
        writer_finished = Event()
        armed = False
        reads = 0
        def clock():
            nonlocal reads
            if armed:
                reads += 1
                if reads == 2:
                    final_read.set()
                    if not writer_started.wait(2):
                        raise RuntimeError("fixture writer did not start")
                    if writer_finished.is_set():
                        raise RuntimeError("fixture writer crossed the guarded lease")
            return self.now
        self.use_clock(clock)
        preview = self.preview()
        armed = True

        def writer():
            if not final_read.wait(2):
                raise RuntimeError("fixture final snapshot did not start")
            writer_started.set()
            self.change_scope(privacy_generation="removed")
            writer_finished.set()

        with ThreadPoolExecutor(max_workers=2) as pool:
            writer_job = pool.submit(writer)
            accepted = pool.submit(self.accept, preview, confirmed=True)
            receipt = accepted.result(timeout=4)
            writer_job.result(timeout=4)
        self.assertIsInstance(receipt, Receipt)
        self.assertTrue(writer_finished.is_set())
        # Writer linearizes after accepted receipt and invalidates old scope;
        # no old history appears in a new privacy generation.
        with self.assertRaisesRegex(SessionRefusal, "scope_changed"):
            _ = self.coordinator.receipts

    def test_clock_regression_fails_closed(self):
        preview = self.preview()
        self.now -= 1
        with self.assertRaisesRegex(SessionRefusal, "clock_invalid"):
            self.accept(preview, confirmed=True)


if __name__ == "__main__":
    unittest.main()
