Feature: Original PYQ source integrity in review
  The local review queue can reopen an exact owner-verified PYQ without restarting or regrading it.

  Scenario: Show the exact original source after answering
    Given a due practice card built from an active owner-verified PYQ revision
    Then its typed original question and recorded paper citation travel with the review card
    And the answer-reveal screen can open that exact revision without timing or scoring another attempt
    And a correction after queue fetch makes its old source link refuse

  Scenario: Fail closed before using a stale card
    Given a PYQ card with a deleted or mismatched binding, different options or an obsolete owner key
    Then it cannot enter the queue, consume the daily due quota or accept a rating
    And ordinary source-gated recall cards keep their existing eligibility policy
