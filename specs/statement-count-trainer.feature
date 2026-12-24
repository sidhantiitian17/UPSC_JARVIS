Feature: Synthetic statement-count training
  Scenario: Work only from supplied fictional premises
    Given three fictional stations with exact sample counts and open/closed status
    When a deterministic set presents three claims, each decidable from the premises
    Then the owner chooses how many of the claims are true (0, 1, 2 or 3)
    And the exercise view contains no answer verdicts

  Scenario: Reveal the evidence after an explicit choice
    Given the owner has selected an option
    When the owner submits their first choice
    Then the statement-by-statement verdicts and exact supporting or contradicting premises appear
    And no official attempt, score, XP or permanent study record is created
