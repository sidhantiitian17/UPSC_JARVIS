Feature: Honest weekly revision ledger
  Seven device-local calendar days of retained FSRS log records are distinct from the current due queue.
  A logged scheduling update is not proof of recall or mastery.

  Scenario: Historical scheduling updates are honestly counted
    Given a card was rated Hard or Good
    And a recall mistake lapsed another card with an Again record
    When I open the weekly revision ledger
    Then the ledger counts recorded updates and distinct updated cards
    And Again records are labelled "Again or lapse", not completed review sessions
    And future records and the day before the seven-day window are excluded

  Scenario: Current workload follows the same active queue as Review
    Given some revision cards are due, some are future, and some are suspended or no longer eligible
    When I request the weekly ledger
    Then the current due count equals the existing queue eligibility count
    And the overdue count identifies due cards scheduled before today's local date
    And card-source categories are descriptive, not scores or accepted subject assignments
    And the action opens Today without overriding the pending-gate and daily-limit rules
