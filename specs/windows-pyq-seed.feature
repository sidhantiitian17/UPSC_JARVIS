Feature: Offline Windows Prelims bank
  Scenario: First packaged launch
    Given a fresh or previously empty PYQ bank
    Then all 22 shipped Prelims papers are visible without a download
    And no practice answer or verification is granted by installation
  Scenario: An existing bank
    Then startup preserves the existing questions, edits and review decisions
    And explicit import still uses the packaged source
