Feature: Build a timed local PYQ mock from the chosen corpus filters
  Scenario: A preview does not start practice and lists only counts
    Given the library contains mixed papers, years and tag statuses
    When the learner previews a quota for a selected paper, year and accepted syllabus facet
    Then the preview counts unique owner-scored eligible questions matching only those constraints
    And neither question answers nor a running mock are created

  Scenario: Explicit start binds the preview and keeps the normal scoring rules
    When the learner starts a still-current preview with adequate eligible questions
    Then the existing sectional runner stores exactly the requested matching entries
    And the choices and score remain private until finish as in a normal sectional run
    And retrying the same start while it is active returns the same run

  Scenario: Never pad, guess or claim official points
    When the filtered pool is insufficient, includes no scored CSAT entries, or has changed since preview
    Then start fails without opening an attempt or substituting questions outside the filter

  Scenario: Starting an explicit preview cannot silently change scope or hijack navigation
    When a Start request is pending
    Then the explorer filters and Back are disabled and repeated clicks do not start a duplicate
    And if the explorer is closed by another navigation, late success does not reopen it
    And a successfully created mock remains available through the existing resume flow
