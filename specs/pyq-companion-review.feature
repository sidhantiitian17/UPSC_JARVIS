Feature: Companion source-comparison queue for unresolved Prelims booklet slots
  Hindi rendering is not an English question ID, and page lists are not a single source page.
  Companion rows are local manual comparisons, never PYQ grading or acceptance authority.

  Scenario: Explicitly accept a pinned private report into the unresolved queue
    Given a valid private report and the matching saved booklet in the local owner profile
    When the owner previews and accepts the exact receipt
    Then failed, missing, Hindi and English cross-page drafts have independent queue identities
    And the existing PYQ rows and their answer/verification state are unchanged
    And re-import is idempotent; changed candidates conflict instead of overwriting existing owner decisions

  Scenario: Save a manual comparison against the exact edition and revision
    Given a companion item and its original saved booklet
    When the owner confirms the full text, four ordered choices and all source pages
    Then an explicit compare decision and owner-entered evidence are saved
    And a stale revision, changed saved bytes or omitted cited page is refused
    And an incomplete failed/missing candidate may instead be deferred or reported as needing correction
    And no companion decision creates a verified question, score, answer key, study credit or review card

  Scenario: Local review remains private
    Given an owner accepts companion slots and records a comparison
    Then the queue is token-protected and returned without cache
    And private companion content and decisions are excluded from study backup
    And the owner can delete them in Privacy without changing the original PYQ records

  Scenario: Add companion reviews after the offline related index
    Given a local library with its existing migration history
    When the companion queue migration runs after version 56
    Then the library and earlier migration history stay intact
    And the new queue starts empty
    And reverting the queue migration leaves the related index intact

  Scenario: Wait for the cited pages to render
    Given a multipage comparison with complete text
    When any cited page fails to render or the booklet cannot be reopened
    Then the owner comparison checkbox and save action stay disabled
    And the owner can still defer the item
