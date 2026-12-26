Feature: Flashcards from a covered reading range (M4.10)
  Deterministic source-text clozes from the exact checked range of a finished
  session. LLM generation is deferred; nothing is enrolled automatically and
  each card needs its own owner confirmation.

  Scenario: The study log is an entry point
    Given a finished session in the study log
    When I open its flashcards from the log row
    Then the same preview panel as after the gate appears
    And no flashcard request is made until I ask for a preview
    And a cancelled session offers no flashcards

  Scenario: One or two cards are enough
    Given a checked range that yields only one or two distinct clozes
    When I preview its flashcards
    Then those cards are offered for individual confirmation
    And a range with no distinct cloze stays unavailable

  Scenario: A long range gets a version 2 receipt
    Given a reading range longer than the old twelve-page receipt bound
    When I set the end bookmark and finish the gate
    Then a version 2 range receipt is captured at the end bookmark
    And preview re-extracts and re-checks every page of the exact span
    And an older version 1 receipt still verifies for its session
