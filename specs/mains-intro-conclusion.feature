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

  Scenario: Save a drill only on explicit request
    Given both drill passages are written for the exact displayed question revision
    When the owner explicitly chooses to save the drill
    Then the question prompt snapshot, revision, both passages and the drill rubric are stored locally
    And saving makes no model call and awards no grade or XP
    And a stale question revision is refused instead of saving against changed text
    And the owner can list and delete saved drills for that question

  Scenario: Ask for AI feedback only on explicit request
    Given a saved drill
    When the owner explicitly asks for AI feedback
    Then the question and both passages go through the LLM client against the drill rubric
    And feedback remarks quote the owner's exact words or are left out
    And any score is a practice score range from at least two rating passes, never a single exact score
    And the feedback is never labelled verified or as predicted UPSC marks
    And if fewer than two passes complete there is no score, only a note saying why
