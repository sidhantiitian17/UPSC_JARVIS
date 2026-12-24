Feature: Receipt-bound local source mapping handoff
  Scenario: Explicitly inspect reading candidates after a scored local attempt
    Given a current verified owner-keyed completed practice receipt
    When the owner chooses to inspect local source candidates
    Then the response is bound to that receipt and exact question revision
    And every displayed PDF candidate has its indexed edition checked
    And this read-only lookup creates no attempt, review card, source link or completion state

  Scenario: Refuse stale or incomplete evidence
    Given the receipt is pending, skipped, unscored, expired, stale or no longer matches the question
    Or a displayed candidate's PDF moved or changed
    Then the handoff refuses without exposing stale source passages
