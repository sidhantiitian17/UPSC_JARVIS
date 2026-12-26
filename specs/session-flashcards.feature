Feature: Flashcards from a covered reading range (M4.10)
  Deterministic source-text clozes from the exact checked range of a finished
  session. A local model may select among these pre-validated clozes only,
  never write card or citation text. Nothing is enrolled automatically and each
  card needs its own owner confirmation.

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

  Scenario: Use the local model only after a deliberate request on a checked preview
    Given a completed checked reading range with an exact source cloze preview
    When I explicitly ask the configured local model to suggest useful clozes from this preview
    Then only bounded exact source sentences and their numbered candidates are shown to that model
    And its distinct selection IDs resolve only to the original source-proven cards
    And neither this suggestion nor its preview changes the recall result or enrolls a card
    And saving still requires my separate confirmation and re-checks the current source edition

  Scenario: No model or untrustworthy selection
    Given a current checked reading range
    When Study AI is off, the offline switch is on, no local model is available, or selection is invalid
    Then the owner can still use the deterministic checked preview without any cloud fallback
    And fabricated or duplicate selections do not appear as AI suggestions

  Scenario: The preview becomes stale
    Given the owner requested a local flashcard suggestion on an exact range
    When the source edition changes before invocation or while the model is answering
    Then no stale suggestions are accepted or saved
