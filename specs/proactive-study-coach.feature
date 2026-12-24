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

  Scenario: Save an explicitly selected source-verified review cloze
    Given the current PDF edition and exact paragraph contain enough distinct canonical spans
    When the owner previews and explicitly saves a supported cloze
    Then the existing FSRS review deck contains one due card
    And no rating, XP or verified study minutes are credited
    And a replayed save returns the same card without resetting progress
    And a changed source or unconfirmed save creates no card

  Scenario: Objective review must reveal only after a saved answer
    Given a currently due source-checked multiple-choice card
    When the owner submits a choice
    Then the current card generation binds the first choice and reveals the recorded answer
    And an incorrect choice permits only Again
    And stale or duplicate ratings do not change scheduling
    And the distinct-card daily cap is checked in the write transaction
    And due relearning of an already-counted card does not consume another distinct slot

  Scenario: No-credit consolidation and evening previews with tracked exposure
    Given an eligible review card
    When the owner explicitly reveals it in a no-credit preview
    Then the current revision is checked and only its non-authorizing exposure marker is retained
    And no answer or scheduling rating is recorded

  Scenario: A stale answer cannot authorize a delayed review rating
    Given an objective answer recorded for the current card
    When ten minutes elapse or the local calendar day changes
    Then the old answer receipt cannot authorize any rating
    And a resume request cannot implicitly submit that old choice again
    And starting a fresh retrieval creates a different answer receipt
    And no prior rating or verified time changes
