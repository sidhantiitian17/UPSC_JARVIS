Feature: Fail closed when the sectional clock moves backwards
  A sectional is a local practice guard, not anti-cheat or a secure clock.

  Scenario: Rollback never turns saved choices into a scored negative-duration run
    Given a resumable run with explicit saved and cleared choices
    When the current clock is earlier than the start or the latest choice event
    Then writes and finish refuse without changing the saved choices or result
    And the user can finish once when their clock is corrected

  Scenario: Older untimed choices cannot prove the timed score
    Given an older unfinished mini-mock with no saved choice timestamps
    When finishing the run
    Then its original choices are retained but the whole score is withheld and that receipt is immutable
