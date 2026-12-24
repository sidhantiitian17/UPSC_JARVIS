Feature: Inspect wording cues and personal PYQ practice hit rates
  Trap Lab uses transparent English lexical rules and local owner-confirmed practice receipts.
  It cannot identify correct options or estimate exam probabilities.

  Scenario: Evidence is visible only after finishing practice
    Given a saved prompt with an extreme modifier, similar one-word substitutions or a negation pair
    When the owner has finished the practice attempt
    Then cue locations and wording are available with no answer key
    And an unfinished attempt cannot reveal cues early
    And common count-option boilerplate does not trigger extreme-word cues

  Scenario: A hit rate uses only presently eligible receipts
    Given repeated scored attempts on the same unchanged owner-verified question
    And skipped, timed-out, unverified, or stale receipts
    Then each cue shows correct attempts, eligible attempts and distinct questions
    And repeated attempts count as attempts, not independent questions
    And a cue with zero eligible attempts shows no percentage
