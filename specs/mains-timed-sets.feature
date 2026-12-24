Feature: An ordered timed writing set from the owner's private Mains bank
  A set contains two or three distinct saved prompts with their specific revisions and formats.
  It is neither an official full paper nor an automatic grade.

  Scenario: Resume and continue a set with the original question timers
    Given the owner explicitly builds an ordered set from their bank
    Then no new attempt starts until they request one
    When they start or reopen the first question
    Then it is the same existing 7/11-minute attempt and deadline even across restart
    And the next question cannot start until the previous submitted answer is finalized
    And finishing one answer never automatically starts another

  Scenario: Refuse to substitute a changed question or missing attempt
    Given a not-yet-started question was edited or deleted, or a prior attempt was deleted
    When the owner tries to continue that set
    Then the exact frozen item is unresolved and the set does not start another attempt

  Scenario: Discarding the set does not discard its answers
    Given a set already has one or more attempts
    When the owner explicitly discards its ordering
    Then those separate attempts and questions stay
    When the owner clears Mains practice in Privacy
    Then the set and its attempts clear, but the private question bank remains
