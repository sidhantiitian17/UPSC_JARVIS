Feature: Versioned Mains practice rubric
  The local rubric guides self-review, not predicted UPSC marks.

  Scenario: A fresh installation shows a complete practice rubric
    Given the owner has not customized the Mains rubric
    When the owner opens Mains Studio
    Then the rubric has six labelled criteria with positive weights totaling 100
    And it is labelled as a practice rubric

  Scenario: A valid edit persists without an AI provider
    Given the owner has loaded the current rubric revision
    When the owner saves positive integer weights totaling exactly 100
    Then the next rubric revision carries the new weights
    And reopening the app loads those same weights

  Scenario: The editor rejects invalid or stale changes
    Given an invalid, incomplete, fractional, or stale weight edit
    When the owner attempts to save it
    Then no rubric revision or weights are changed

  Scenario: The rubric loads after the editor heading
    Given the practice rubric is still loading
    When the current revision arrives
    Then the owner can edit Question focus, preview and save the revision
