"""Fictional metadata only: static links never create forecast signals."""
import unittest
from dataclasses import replace
from datetime import date

from jarvis.forecast.contracts import Evidence, TrendRow
from jarvis.forecast.evidence_adapter import (
    AdaptedHistory,
    ArchivePin,
    OwnerReview,
    PaperScope,
    TaxonomySnapshot,
)
from jarvis.forecast.static_provenance import (
    BookEdition,
    ParagraphPin,
    StaticLink,
    edition_binding,
    link_binding,
    project,
)
from jarvis.forecast.trusted_archive import ProfileEpoch, Resolution

CUTOFF = date(2026, 1, 1)
SCOPE = PaperScope("prelims_gs1")
EPOCH = ProfileEpoch("fixture-profile", "epoch-1")
DAY = date(2023, 1, 1)
REVIEW_DAY = date(2024, 1, 1)


def pin(name, byte, day=DAY):
    return ArchivePin(name, byte * 64, "capture-" + name, day)


class Gateway:
    provenance = "synthetic_fixture"

    def __init__(self):
        self.current = EPOCH
        self.rows = ()
        self.editions = set()
        self.reviews = set()
        self.reads = []
        self.revoke = False

    def epoch(self):
        return self.current

    def static_links(self, epoch, scope, cutoff):
        assert (epoch, scope, cutoff) == (EPOCH, SCOPE, CUTOFF)
        return self.rows

    def edition_matches(self, epoch, scope, version, binding):
        self.reads.append("edition")
        return (epoch, scope, version, binding) in self.editions

    def owner_review_matches(self, epoch, scope, review):
        self.reads.append("review")
        if self.revoke:
            self.current = replace(EPOCH, generation="epoch-2")
        return (epoch, scope, review) in self.reviews


class StaticProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.gateway = Gateway()
        self.taxonomy = TaxonomySnapshot(pin("taxonomy", "a"), ("theme-a", "theme-b"))
        self.event = Evidence(
            "event-1", SCOPE.trend_id, "theme-a", "q-locator", "b" * 64, "pyq",
            DAY, REVIEW_DAY, 1, "question-1",
        )
        self.history = AdaptedHistory(
            SCOPE, "synthetic_fixture", self.taxonomy, (), (self.event,), (), (), (), 0, (),
        )
        self.result = Resolution(self.history, None, EPOCH, self.gateway)
        self.ranks = (
            TrendRow(SCOPE.trend_id, "theme-a", 1.75, ("q-locator",), (("q-locator", "b" * 64),)),
        )
        self.book = BookEdition("ncert", "book-a", "edition-a", DAY, pin("pdf", "c"))
        self.locator = ParagraphPin(12, 20, 23, "d" * 64)

    def link(self, relation="direct", *, book=None, locator=None, review_day=REVIEW_DAY):
        book, locator = book or self.book, locator or self.locator
        row = StaticLink(book, locator, self.event.event_id, relation, None)
        review = OwnerReview(
            pin("review-" + relation, "e", review_day), book.version.sha256,
            self.taxonomy.version.sha256,
            link_binding(EPOCH, SCOPE, self.taxonomy, self.event, row), True, True,
        )
        self.gateway.editions.add((EPOCH, SCOPE, book.version, edition_binding(book)))
        self.gateway.reviews.add((EPOCH, SCOPE, review))
        return replace(row, review=review)

    def projected(self):
        return project(self.result, self.gateway, self.ranks, cutoff=CUTOFF)

    def test_direct_partial_and_context_stay_distinct_without_rank_changes(self):
        direct = self.link()
        partial = self.link(
            "partial", book=BookEdition("standardBook", "book-b", "second", DAY, pin("pdf-b", "f")),
            locator=replace(self.locator, page=20),
        )
        context = self.link("context", locator=replace(self.locator, page=21))
        self.gateway.rows = (partial, context, direct)
        before = self.ranks
        out = self.projected()
        self.assertEqual(out.reason, None)
        cites = out.current_citations(self.gateway)
        self.assertEqual({c.relation: c.paragraph.page for c in cites}, {
            "direct": 12, "partial": 20, "context": 21,
        })
        self.assertEqual({c.theme_id for c in cites}, {"theme-a"})
        self.assertEqual({c.question_id for c in cites}, {"question-1"})
        self.assertEqual(self.ranks, before)
        self.assertEqual(self.history.evidence, (self.event,))

    def test_absent_unreviewed_or_unattested_abstains(self):
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        row = self.link()
        self.gateway.rows = (replace(row, review=None),)
        self.assertEqual(self.projected().current_citations(self.gateway), ())
        self.assertEqual(self.gateway.reads, [])
        self.gateway.rows = (row,)
        self.gateway.reviews.clear()
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")

    def test_only_ranked_exact_pyq_event_can_receive_a_citation(self):
        self.gateway.rows = (self.link(),)
        rank = self.ranks[0]
        for ranks in (
            (), (replace(rank, paper_id="prelims:csat"),),
            (replace(rank, theme_id="theme-b"),),
            (replace(rank, evidence_versions=(("q-locator", "0" * 64),)),),
        ):
            self.ranks = ranks
            self.assertEqual(self.projected().current_citations(self.gateway), ())
        story = replace(self.event, kind="current_affairs")
        self.result = replace(self.result, history=replace(self.history, evidence=(story,)))
        self.ranks = (rank,)
        self.assertEqual(self.projected().current_citations(self.gateway), ())

    def test_edition_page_line_digest_and_label_cannot_be_substituted(self):
        row = self.link()
        variants = (
            replace(row, book=replace(row.book, edition_id="new-edition")),
            replace(row, book=replace(row.book, version=pin("different-pdf", "0"))),
            replace(row, paragraph=replace(row.paragraph, page=14)),
            replace(row, paragraph=replace(row.paragraph, last_line=24)),
            replace(row, paragraph=replace(row.paragraph, text_sha256="0" * 64)),
            replace(row, relation="context"),
        )
        self.gateway.rows = variants
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        self.assertEqual(self.gateway.reads, [])

    def test_late_source_and_review_never_reach_authority_callbacks(self):
        future = replace(self.book, version=pin("new", "f", CUTOFF))
        self.gateway.rows = (self.link(book=future, review_day=CUTOFF), self.link(review_day=CUTOFF))
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        self.assertEqual(self.gateway.reads, [])

    def test_review_must_not_predate_edition_taxonomy_or_question_link(self):
        self.gateway.rows = (self.link(review_day=DAY),)
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        self.assertEqual(self.gateway.reads, [])

    def test_revocation_during_or_after_projection_refuses(self):
        self.gateway.rows = (self.link(),)
        successful = self.projected()
        self.assertTrue(successful.current_citations(self.gateway))
        self.assertEqual(successful.current_citations(Gateway()), ())
        self.gateway.current = replace(EPOCH, generation="epoch-2")
        self.assertEqual(successful.current_citations(self.gateway), ())
        self.assertEqual(self.projected().reason, "archiveUnavailable")
        self.gateway.current = EPOCH
        self.gateway.revoke = True
        self.assertEqual(self.projected().reason, "archiveUnavailable")

    def test_edition_and_review_require_explicit_authenticated_true(self):
        row = self.link()
        self.gateway.rows = (row,)
        self.gateway.editions.clear()
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        self.assertEqual(self.gateway.reads, ["edition"])
        self.gateway.edition_matches = lambda *args: 1
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")
        self.gateway.edition_matches = lambda *args: True
        self.gateway.owner_review_matches = lambda *args: 1
        self.assertEqual(self.projected().reason, "noEligibleStaticLinks")

    def test_duplicate_same_locator_and_event_do_not_inflate(self):
        row = self.link()
        self.gateway.rows = (row, row)
        self.assertEqual(len(self.projected().current_citations(self.gateway)), 1)
        self.gateway.rows = (row, self.link("partial"))
        self.assertEqual(self.projected().current_citations(self.gateway), ())

    def test_missing_gateway_and_malformed_inputs_fail_closed(self):
        self.assertEqual(project(self.result, None, self.ranks, cutoff=CUTOFF).reason, "archiveUnavailable")
        self.gateway.rows = (self.link(),) * 257
        self.assertEqual(self.projected().reason, "archiveUnavailable")
        with self.assertRaises(ValueError):
            replace(self.locator, page=True)
        with self.assertRaises(ValueError):
            replace(self.locator, first_line=24)
        with self.assertRaises(ValueError):
            replace(self.book, book_id="https://example.org")


if __name__ == "__main__":
    unittest.main()
