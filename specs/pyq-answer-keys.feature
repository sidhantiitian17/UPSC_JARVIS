Feature: Answers from an official key, confirmed by the owner
  Scenario: Preview before anything is stored
    Given an official key as a PDF or CSV, with its UPSC address, year, paper and booklet series
    When the owner previews it
    Then the matched questions, the skipped questions with reasons and three questions to compare are shown
    And nothing is stored

  Scenario: The owner confirms the series and the question order
    Given a preview
    When the owner confirms without ticking both the series and the order
    Then the key is refused
    When both are ticked
    Then the answers are stored as owner confirmed with the key's address, SHA-256 and series
    And no question becomes verified by this

  Scenario: A changed preview is refused
    Given a question was edited after the preview
    When the owner confirms the old preview
    Then nothing is stored and a new preview is asked for

  Scenario: The key never overrides the owner or an unclear question
    Then questions with a different answer from the owner, failed text or an unconfirmed number are skipped
    And dropped questions in the key get no answer

  Scenario: Incomplete or unclear keys are refused
    Given a key with a missing row, two answers for one question, no readable text or an address outside upsc.gov.in
    Then the preview is refused with a plain reason

  Scenario: The 2025 Series A keys can be applied to database questions
    Given the 2025 questions come from the pinned Series A booklet
    When the owner previews the built-in key
    Then the same confirmation applies them
    And questions from any other booklet file are skipped

  Scenario: An applied key can be taken back
    When the owner removes an applied key
    Then only the answers that still equal that key are cleared
