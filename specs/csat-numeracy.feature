Feature: Synthetic local CSAT-style numeracy practice
  These are originally written exercises. No official questions, marks prediction, AI, XP, or review cards.

  Scenario: Start a bounded keyless numeracy set
    When the owner chooses 5 or 10 exercises and a topic
    Then the sidecar returns unique synthetic questions with four distinct, unambiguous options
    And keys and worked steps stay absent until that question is answered

  Scenario: Give an exact worked answer once
    When the owner answers a question
    Then exact arithmetic determines the correct option and worked explanation
    And a duplicate answer request returns the same first receipt, without overwriting the choice

  Scenario: Invalid and stale inputs cannot reveal a key
    Given an expired or missing local session, a bad question number, or an invalid choice
    Then the request is refused with no answer key or saved progress

  Scenario: Practice is ephemeral
    Then questions and answer receipts are held locally in memory only
    And no XP, FSRS or official exam score is awarded

  Scenario: Optional timed practice without treating it as an official test
    Given an owner explicitly chooses 60, 90 or 120 seconds per question
    When the set response arrives
    Then the local monotonic timer starts for the whole set
    And expiry stops new answer requests even before the countdown tick
    And already-recorded immutable receipts remain available
    When the owner leaves or resets the view
    Then that timer is discarded and continuing in an untimed view requires an explicit setup or resume click
    And the timing is not a server-side exam or persisted score
