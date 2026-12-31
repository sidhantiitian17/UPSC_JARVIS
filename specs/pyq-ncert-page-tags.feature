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

  Scenario: The NCERT reader shows the PYQs tagged to the page being read
    Given the owner opens a tagged NCERT chapter PDF in the library reader
    When they read a page that PYQs are tagged to
    Then those PYQs are listed on that page with subject, paragraph and line references
    And page markers show every page of the chapter that has tagged PYQs, with counts
    And choosing a marker opens that page, and a page with no tagged PYQ says so
    And each listed PYQ links back to that exact question in PYQ Lab
    And a book the tags do not know shows no PYQ panel at all

  Scenario: A PYQ jumps to its exact NCERT page
    Given a tagged question whose chapter PDF is in the library
    When the owner presses "Open NCERT page" on the question
    Then the reader opens that chapter document on the tagged PDF page
    And the reader's page-wise list there includes this question

  Scenario: The jump never fakes a page it cannot open
    Given only the whole-book PDF is in the library, or the chapter is absent
    When the owner presses "Open NCERT page"
    Then the screen says the chapter PDF is missing and names the file to import
    And the chapter-internal page is never opened as if it were a whole-book page

  Scenario: The paragraph-suggestions pilot leads to the bundled tags and its preview is clickable
    Given the owner is on the Study screen's NCERT paragraph-suggestions pilot
    Then a button opens the bundled NCERT page tags in PYQ Lab question practice
    And a suggested preview row offers a button that opens that suggested page in the reader
    And opening a preview suggestion saves nothing and does not present it as verified

  Scenario: A Mains PYQ linked from the reader is not a dead end in PYQ Lab
    Given a Mains question with a tagged NCERT page reference
    When the owner follows "Open in PYQ Lab" from the NCERT reader
    Then PYQ Lab shows that question's NCERT reference instead of an empty Prelims list
    And its "Open NCERT page" button jumps to the exact tagged page when the chapter PDF is present
    And the screen says plainly that the Mains question text is not in the Prelims practice bank
