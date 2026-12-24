Feature: Local daily study coach
  Scenario: A study brief is local and opt-in
    Given daily guidance is off by default
    When I enable a valid local study time
    Then the brief appears on Today at or after that time
    And it uses only existing verified minutes, due-review counters, and recall-gate status

  Scenario: Dismissal and stop persist
    Given a daily brief is available
    When I dismiss it
    Then it stays dismissed until the following local calendar day
    When I turn guidance off
    Then no brief appears until I explicitly enable it again

  Scenario: The coach cannot act on my behalf
    Given I have enabled daily guidance
    Then it makes no model or network calls
    And it cannot mark tasks complete, access folders, or run when the app is closed

  Scenario: Midnight cannot reuse yesterday's progress
    Given Today remains open across local midnight
    When the app waits for a fresh dashboard
    Then it hides the old progress brief
    And only a matching-day snapshot can produce the new brief

  Scenario: A scheduled local brief follows the owner across screens
    Given the owner explicitly enables a daily briefing time
    When any application screen is open and visible at that time
    Then one deterministic brief uses the six authoritative current-day facts
    And a delivery receipt prevents repeated notifications that day
    And stopping or dismissing prevents stale in-flight data from appearing
    And no network model or closed-app service is involved
