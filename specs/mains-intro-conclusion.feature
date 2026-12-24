Feature: Short private opening and closing drills
  Scenario: Practice two short passages without starting an answer
    Given a saved private question visible in the bank
    When the owner opens its intro and conclusion drill
    Then the exact displayed question revision is the drill context
    And the owner can enter a short opening and closing passage with original self-check prompts
    And the drill creates no attempt, grade, XP, model call, or saved record

  Scenario: Discard scratch work and keep it specific to the question
    Given a temporary drill is open
    When it is closed or its question revision changes or the question disappears
    Then the scratch text is discarded rather than transferred or stored
    And a later full timed practice starts with its original answer field
