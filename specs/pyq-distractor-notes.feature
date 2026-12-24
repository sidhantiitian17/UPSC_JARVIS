Feature: Owner-written distractor reasons
  Scenario: Save a private reason after a current scored answer
    Given a completed owner-confirmed scored local question with an exact paper and option revision
    Then I may explicitly open the three distractors, type my own reasons and save
    And a subsequent scored receipt of the same revision can retrieve those reasons
    But a pending, skipped, unscored or changed receipt reveals no notes
    And a save with a stale revision or edit version fails without changing notes
    And notes never count toward grade, XP or Review
    When I delete Study history, the private notes disappear with their receipt
    And a current private backup preserves the saved reasons
