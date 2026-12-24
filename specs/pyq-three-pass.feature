Feature: Explicit three-pass progression for one exact local question
  Scenario: Complete distinct owner-selected attempts
    Given a current scored baseline receipt explicitly selected by the owner
    When the owner confirms one currently edition-checked reading candidate and chooses a delay
    And later opens a separate second attempt and scores it
    And explicitly records a trap analysis and chooses a separate delay
    And opens and scores a third distinct attempt
    Then the current question plan records three separate local practice receipts
    And no additional grade, XP, review card, semantic relevance or learning-proof claim is created

  Scenario: Refuse stale ownership and invalid evidence
    Given a changed question, invalid receipt or changed source PDF
    Then no stage can advance from that evidence
    And a skipped/expired attempt can only be replaced by explicit retry
    And a stale plan version or clock rollback cannot silently authorize a new attempt

  Scenario: Preserve local privacy scope
    Given the owner deletes the study history or required source record
    Then dependent progression receipts are removed without deleting unrelated ordinary question answers
