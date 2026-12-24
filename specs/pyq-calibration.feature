Feature: Optional pre-reveal practice confidence
  Only the owner's explicit probability estimate is recorded, not inferred confidence or predicted exam marks.

  Scenario: Bind confidence to the timed practice receipt
    When the owner chooses an option and optionally gives a probability before reveal
    Then that probability and the practice verdict are stored together
    And changing it in a retry cannot change the receipt
    And old attempts without an estimate stay missing rather than inferred

  Scenario: Report first exact-revision calibration separately from repeat practice
    Given eligible owner-confirmed attempts with current prompt revisions
    Then the first attempt is chosen before checking whether confidence was entered
    And missing first estimates and repeated attempts are counted separately
    And no metric is shown when there is no recorded confidence
    And a late, no-key, or changed question never improves the calibration sample
