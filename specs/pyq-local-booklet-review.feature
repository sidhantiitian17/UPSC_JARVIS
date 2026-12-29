Feature: Prepare a private Prelims booklet review from authorized local PDF bytes
  The owner chooses an already available, authorized PDF for a known paper.
  This command does not download, write to the app corpus, score, or accept questions.

  Scenario: Read a digest-pinned local booklet without guessing its edition
    Given a CSE Prelims paper in the repository's official source manifest
    When the owner explicitly authorizes a matching local PDF
    Then review preparation uses only the same bounded PDF bytes it hashed
    And a wrong digest, source slot, or missing authorization writes no output

  Scenario: Preserve reading order in text-layer and optional OCR layouts
    Given synthetic single-language and bilingual page columns with visible printed labels
    When the booklet is prepared for review
    Then recognized English and Hindi columns are cut separately, each in physical reading order
    And raw source regions, page, and column are retained alongside literal draft option text
    And mixed-script or uncertain regions are kept for manual review, not mashed into another language

  Scenario: Keep scan-derived drafts separate from the native report handoff
    Given a synthetic image-only booklet with a pinned digest and local OCR
    When the owner chooses English-only OCR
    Then an adjacent source region can continue a fragment without inventing its choices
    And a draft ends only at the next consecutive printed question anchor
    And an unread or unsupported region breaks continuity and missing coverage stays unprocessed
    And no Hindi slot is claimed processed and the private OCR preview cannot stage a queue row

  Scenario: Keep an honest denominator and require human review
    Given a paper with numbered slots, incomplete and duplicate candidates, and absent questions
    When the owner opens the private review JSON
    Then each English and Hindi slot is draft, failed, or missing with reasons
    And current paper counts use the same expected denominator even if extraction is incomplete
    And source receipts are not owner verification and no answers are invented
    And an existing review directory or path inside a git checkout cannot be overwritten

  Scenario: Attach eligible English drafts to the existing repair queue
    Given a private review report and its exact source booklet saved in the owner profile
    When the owner previews the proposal and then explicitly accepts its full digest
    Then only missing English numbers are staged as unscored parsed candidates
    And the existing repair queue requires a manual source comparison before verification
    And no other rows, attempts, practice scores, or keys are changed

  Scenario: Changed proposals or sources do not transfer prior approval
    Given a valid preview
    When the report bytes, source edition, or current paper roster change
    Then a stale receipt cannot write
    And malformed or ambiguous input cannot be trusted as a draft
    And repeat acceptance of a completed unchanged import inserts nothing

  Scenario: Review unresolved languages and multi-page candidates without altering the app
    Given a private report with Hindi candidates, English multi-page candidates and out-of-scope regions
    When the owner explicitly requests the unresolved review document
    Then the exact report and saved booklet are checked before exporting a private static local document
    And every listed language, question number, and source page/column retains its own provenance
    And missing and uncertain locations are clearly visible, with no comparison or verification inferred from the English app row
    And private report contents are escaped, not sent elsewhere, and the original report and SQLite data remain unchanged

  Scenario: An erased review queue revokes pending private import receipts
    Given a preview of a missing single-page draft
    When I erase the local companion review queue in Privacy
    Then accepting that preview must leave the question bank unchanged
    And a new preview requires the current device consent generation

  Scenario: Inspect nominal coverage for just this private review
    Given a local Prelims booklet report with separate English and Hindi slots
    When I request --nominal-coverage during review-local-booklet
    Then counts are shown per language for this invocation only
    And explicit missing placeholders count as absent, while unprocessed OCR stays unprocessed
    And the other papers are not supplied, without guessing what exists outside this run
    And no text, paths, verified claims or new files are added to the diagnostic
