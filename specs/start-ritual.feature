Feature: Optional two-minute study warm-up
  Scenario: A short, local preparation ritual is not study
    Given Today has no active study timer and no pending recall gate
    When the owner chooses the two-minute warm-up
    Then a local two-minute countdown offers one simple preparation prompt
    And completing it creates no study session, XP, verified minutes or recall gate
    And the regular Study screen opens only after the owner explicitly chooses to proceed
  Scenario: Cancel or leave safely
    Given a warm-up in progress
    When the owner cancels, leaves Today or starts an actual focus session
    Then that local countdown is discarded
    And returning to Today never resumes or duplicates the preparation timer
