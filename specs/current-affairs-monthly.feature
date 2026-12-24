Feature: Review saved headline metadata by publication month
  Scenario: Monthly coverage respects Indian calendar boundaries and existing deduplication
    Given offline saved canonical headlines on both sides of a month boundary
    When the owner chooses a publication month in IST
    Then a bounded, deterministically ordered page displays the exact count and range of stored records
    And a preview is visibly partial when only part of the month is selected

  Scenario: Monthly preview contains only source metadata and explicit owner labels
    Given a saved headline has an owner tracker label, private notes and confirmed study links
    When the owner loads a monthly page
    Then only its own tracker label and existing confirmed syllabus links are included
    And notes, PDF excerpts, revisit dates and inferred article facts are excluded
    And unclassified headlines remain unclassified
    And Markdown syntax from source data is treated as literal text

  Scenario: The page is an ephemeral local preview
    Given the owner removes a tracker or syllabus link or deletes current-affairs data
    When the owner reloads the monthly page
    Then the old classification, link or headline is absent
    And no new private archive, model call, publication or publisher fetch was made
