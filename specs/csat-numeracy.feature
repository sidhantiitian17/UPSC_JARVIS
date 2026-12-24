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
