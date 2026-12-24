Feature: Private hypothetical attempt comparison
  Scenario: Compare explicit scenarios on the same hypothetical paper
    Given the owner enters a positive correct reward and a nonnegative wrong deduction
    And two sets of correct, wrong and skipped question counts with equal total
    When the owner compares the scenarios
    Then exact hypothetical points and the exact difference are shown
    And skipped questions contribute zero
    And no actual attempt, card, score or XP is stored

  Scenario: Refuse ambiguous or incomplete assumptions
    Given a count or scoring input is missing, invalid or out of bounds
    Or the paper totals differ
    When the owner views the comparison
    Then a helpful error is shown instead of a stale or estimated result

  Scenario: Optional expected-value comparison from explicit accuracy assumptions
    Given the owner selects expected value
    And explicitly supplies a common paper total, attempted counts, accuracy percentages and custom marking
    Then the calculation shows expected points as an exact rational under those assumptions
    And it does not infer accuracy, predict results, rank or save attempts
    And an invalid percentage or attempted count beyond the paper total is refused
