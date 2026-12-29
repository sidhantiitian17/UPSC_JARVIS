import unittest
from dataclasses import replace

from jarvis.forecast.historical_hierarchy import (
    Edition,
    Locator,
    Node,
    PaperTree,
    Review,
    preview,
    tree_digest,
)


class HierarchyTests(unittest.TestCase):
    def setUp(self):
        self.edition = Edition(2020, "mains_gs4", "en", None, "a" * 64, "b" * 64, 4)
        self.instruction = Locator(1, "en", (0, 0, 500, 100))
        self.leaf1 = Node("Q1", 1, "leaf", (Locator(2, "en", (0, 0, 500, 100)),),
                          marks=100, word_min=10, word_max=100)
        self.leaf2 = Node("Q2", 1, "leaf", (Locator(2, "en", (0, 100, 500, 200)),),
                          marks=150, word_min=10, word_max=100)
        self.leaf3 = Node("Q3", 2, "leaf", (Locator(3, "en", (0, 0, 500, 200)),),
                          marks=150, word_min=10, word_max=100)
        self.or_node = Node("alternative", 2, "or", (Locator(2, "en", (0, 50, 500, 90)),),
                            children=(self.leaf2, self.leaf3), min_selected=1, max_selected=1)
        self.root = Node("paper", 1, "paper", (self.instruction,), children=(self.leaf1, self.or_node),
                         min_selected=2, max_selected=2, compulsory=("Q1",))
        self.paper = PaperTree(self.edition, (self.instruction,), 250, self.root)

    def show(self, p=None, **kwargs):
        p = p or self.paper
        def authority():
            return Review(p.edition, "epoch", tree_digest(p), True, True)
        return preview(p, current_epoch="epoch", resolve=kwargs.get("resolve", authority))

    def test_equal_alternatives_and_selection(self):
        result = self.show()
        self.assertTrue(result.valid)
        self.assertTrue(result.preview_only)
        self.assertFalse(result.scoreable)
        self.assertFalse(result.grounding_verified)
        self.assertTrue(result.permits(("Q1", "Q2")))
        self.assertTrue(result.permits(("Q1", "Q3")))
        for selection in (("Q1",), ("Q2",), ("Q1", "Q2", "Q3"), ("Q1", "Q1", "Q2")):
            self.assertFalse(result.permits(selection))

    def test_unequal_alternative_refused(self):
        alter = replace(self.or_node, children=(self.leaf2, replace(self.leaf3, marks=149)))
        paper = replace(self.paper, root=replace(self.root, children=(self.leaf1, alter)))
        self.assertFalse(self.show(paper).valid)

    def test_compulsory_overcount_and_or_policy(self):
        r = replace(self.root, min_selected=1, max_selected=1, compulsory=("Q1", "alternative"))
        self.assertFalse(self.show(replace(self.paper, root=r)).valid)
        a = replace(self.or_node, min_selected=2, max_selected=2)
        paper = replace(self.paper, root=replace(self.root, children=(self.leaf1, a)))
        self.assertFalse(self.show(paper).valid)

    def test_duplicate_id_and_missing_children(self):
        a = replace(self.or_node, children=(self.leaf2, replace(self.leaf3, id="Q1")))
        paper = replace(self.paper, root=replace(self.root, children=(self.leaf1, a)))
        self.assertFalse(self.show(paper).valid)
        a = replace(self.or_node, children=())
        paper = replace(self.paper, root=replace(self.root, children=(self.leaf1, a)))
        self.assertFalse(self.show(paper).valid)

    def test_continuation_exact_pages(self):
        leaf = replace(self.leaf1, locators=(self.leaf1.locators[0], Locator(3, "en", (0, 300, 500, 400))))
        paper = replace(self.paper, root=replace(self.root, children=(leaf, self.or_node)))
        self.assertTrue(self.show(paper).valid)
        leaf = replace(leaf, locators=(leaf.locators[0], Locator(4, "en", (0, 300, 500, 400))))
        paper = replace(self.paper, root=replace(self.root, children=(leaf, self.or_node)))
        self.assertFalse(self.show(paper).valid)

    def test_bad_language_bbox_and_missing_marks(self):
        for leaf in (
            replace(self.leaf1, marks=None),
            replace(self.leaf1, locators=(Locator(2, "hi", (0, 0, 500, 100)),)),
            replace(self.leaf1, locators=(Locator(2, "en", (500, 0, 10, 100)),)),
        ):
            paper = replace(self.paper, root=replace(self.root, children=(leaf, self.or_node)))
            self.assertFalse(self.show(paper).valid)

    def test_untrusted_epoch_and_digest(self):
        p = self.paper
        self.assertFalse(self.show(resolve=lambda: None).valid)
        for review in (
            Review(p.edition, "old", tree_digest(p), True, True),
            Review(p.edition, "epoch", "c" * 64, True, True),
            Review(p.edition, "epoch", tree_digest(p), False, True),
            Review(p.edition, "epoch", tree_digest(p), True, False),
        ):
            self.assertFalse(self.show(resolve=lambda review=review: review).valid)

    def test_total_and_no_double_marks(self):
        self.assertFalse(self.show(replace(self.paper, total_marks=300)).valid)
        self.assertFalse(self.show(replace(self.paper, root=replace(self.root, marks=250))).valid)

    def test_explicit_qualifying_translation(self):
        e = replace(self.edition, paper_id="mains_qualifying_language", language="hi")
        self.assertFalse(self.show(replace(self.paper, edition=e)).valid)

    def test_fictional_qualifying_300_with_explicit_translation(self):
        e = replace(self.edition, paper_id="mains_qualifying_language", language="hi")
        instructions = (replace(self.instruction, language="hi"),)
        left = replace(
            self.leaf2, order=1, marks=150, locators=(Locator(2, "hi", (0, 0, 500, 200)),),
        )
        right = replace(
            self.leaf3, order=2, translation=("hi", "en"),
            locators=(Locator(3, "hi", (0, 0, 500, 200)), Locator(3, "en", (0, 200, 500, 400))),
        )
        root = replace(self.root, children=(left, right), locators=instructions, compulsory=("Q2", "Q3"))
        paper = PaperTree(e, instructions, 300, root)
        result = self.show(paper)
        self.assertTrue(result.valid)
        self.assertTrue(result.permits(("Q2", "Q3")))
        self.assertFalse(result.permits(("Q2",)))
        self.assertFalse(result.scoreable)
        bad = replace(right, translation=("en", "fr"))
        self.assertFalse(self.show(replace(paper, root=replace(root, children=(left, bad)))).valid)

    def test_unsupported_semantics_and_duplicate_source(self):
        bad = replace(self.leaf1, kind="unknown")
        paper = replace(self.paper, root=replace(self.root, children=(bad, self.or_node)))
        self.assertFalse(self.show(paper).valid)
        duplicate = replace(self.leaf1, locators=self.leaf2.locators)
        paper = replace(self.paper, root=replace(self.root, children=(duplicate, self.or_node)))
        self.assertFalse(self.show(paper).valid)

    def test_nonboolean_review_or_boolean_mark_refused(self):
        p = self.paper
        review = Review(p.edition, "epoch", tree_digest(p), "false", True)
        self.assertFalse(self.show(resolve=lambda: review).valid)
        bad = replace(self.leaf1, marks=True)
        self.assertFalse(self.show(replace(p, root=replace(self.root, children=(bad, self.or_node)))).valid)
