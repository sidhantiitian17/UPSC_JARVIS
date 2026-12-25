Feature: Optional evening review and planning preview
  Scenario: Review up to five current eligible cards without changing the queue
    Given Today has a readable dashboard, no pending gate and an idle study timer
    When the owner explicitly opens the evening preview
    Then it reads the actual current eligible review queue and shows at most five cards in that order
    And fewer cards, zero cards or an error are reported honestly
    And revealing a question shows only its recorded answer and source evidence
    And a served valid reveal retains only its non-authorizing generation exposure marker
    And no rating, grade, XP, completion, verified minutes or study session is recorded
    And opening normal Review requires a separate explicit action
  Scenario: Draft tomorrow's intention without saving
    Given the evening preview is open
    When the owner enters tentative available hours and a first topic
    Then those are transient intentions, not a committed or scheduled plan
    And closing, leaving Today or starting a regular timer discards them

  Scenario: Revalidate a recorded answer before revealing
    Given a card from the opening queue snapshot
    When the owner explicitly requests its recorded answer
    Then the current eligible queue must contain the same unique card ID, revision, prompt, options and source identity
    And missing, changed or unavailable evidence hides the answer and requires a new queue preview
    And concurrent reveal clicks or late replies after closing cannot reveal stale content

  Scenario: Carry an explicit intention to the next local day
    Given the local service supplies its current date and tomorrow's date
    When the owner explicitly saves 60 to 960 available minutes in 15-minute steps and one existing syllabus subject for tomorrow
    Then the intention is stored locally and visible again after closing the preview and restarting
    And it appears as today's intention only on its target date
    And the owner can copy the availability into today's planner without generating or committing a plan
    And generating and committing still require the normal fresh planner preview
    And nothing awards study credit, XP or a review rating

  Scenario: Refuse stale and conflicting writes
    Given the owner has a tomorrow-date snapshot and the current saved revision
    When the local date or saved revision changes before saving or clearing
    Then the action is refused and the owner must reload the current snapshot
    And an expired intention is invisible without a background deletion
    And clearing an exact current intention leaves plans and unrelated settings untouched

  Scenario: Preserve local backup semantics and intentional deletion
    Given the local study database has saved an intention record
    When the owner exports and restores a study backup to a separate database
    Then the restored record is visible only for its original target date
    And Privacy includes the saved record even if its date expired
    And clearing Study history removes all intentions without editing ordinary plan commitments

  Scenario: Explicitly start a bounded first-response shutdown ritual
    Given Today is idle and review and privacy are unlocked
    When the owner starts the shutdown ritual
    Then a fixed snapshot of up to five fresh eligible cards is retrieved without answers
    And existing exposure or pending answers are excluded and rechecked before revealing
    And stale or replayed receipts cannot award extra credit
    And the open ritual never refills its snapshot; a deliberate new opening is not a nightly quota
    And tomorrow's intention uses a separate explicit save, not automatic scheduling
