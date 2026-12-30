Feature: NCERT page, paragraph and line tags in PYQ Lab
  Machine-drafted NCERT source tags are shown beside a previous-year question so the
  owner can open the exact book page. A draft is never presented as owner-verified,
  and a question with no NCERT source says so plainly instead of guessing a page.

  Scenario: A tagged question shows its NCERT reference
    Given a question with a tagged NCERT page reference
    When the owner views it in PYQ practice outside a running timed test
    Then the subject, NCERT class, book, chapter file, PDF page, paragraph and line range are shown
    And the anchor text and the reason this page matters are shown
    And the tag is labelled as a machine draft that is not owner-verified

  Scenario: A question with no NCERT source says so
    Given a question whose status is no_ncert_source
    When the owner views it in PYQ practice
    Then the screen says no NCERT source was found for it
    And no book, page, paragraph or line is invented
    And the reason recorded for the missing source is shown

  Scenario: Tags do not leak into a running timed test
    Given a timed test is running
    Then no NCERT tag, anchor or match reason is shown for its questions
    And the tags appear again in review after submission

  Scenario: New tag files import through the same generic format
    Given a JSONL file with the page-tag schema for another paper, such as Mains or CSAT
    When it is imported with the page-tag importer
    Then its rows merge into the bundled tags by question id without dropping existing rows
    And a conflicting row for an existing question id is refused instead of silently replacing it
    And malformed rows, unknown statuses and tagged rows missing a page reference are refused
