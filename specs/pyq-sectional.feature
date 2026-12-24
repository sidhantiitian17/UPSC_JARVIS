Feature: Local owner-confirmed PYQ sectional mini-mock
  This is a selectable 5-, 10-, or 20-question timed practice set, not a full exam or prediction.

  Scenario: Freeze the accepted topic, current PYQ revisions and rubric
    Given enough readable GS-I questions with an explicit verified owner answer and an accepted topic
    When the owner starts a mini-mock for that topic
    Then the exact deterministic prompt snapshot and 72 seconds per item are stored
    And no key or answer suggestion is exposed before finishing
    And returning after restart or a retry does not select other items or reset the deadline

  Scenario: Count only answers saved within the window
    When the owner saves or clears a choice before the deadline
    Then the choice is stored without feedback
    And finishing after the deadline scores only saved choices, with unanswered choices worth zero
    And retries return the same receipt with no reward, card or new grade elsewhere

  Scenario: A stale revision invalidates the whole score
    Given a prompt, key or source edition in the saved snapshot has since changed
    When the owner requests the result
    Then the mini-mock identifies the affected positions and returns no score or keys
    And does not change the denominator or award partial credit

  Scenario: Local practice deletion
    When the owner deletes Study history
    Then saved sectional snapshots and results are removed with it
