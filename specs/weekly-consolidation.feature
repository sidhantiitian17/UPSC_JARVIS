Feature: Weekly consolidation practice from the capped review queue
  A learner can practise recorded questions without filing scheduling receipts or earning credit.

  Scenario: Use only the current eligible queue
    Given the app's authoritative due-review queue and daily allowance
    When I open weekly consolidation from Insights
    Then up to 30 unique valid cards are shown in the existing interleaved order
    And an empty or short queue is shown honestly without generated filler

  Scenario: Recheck the exact question before showing the recorded answer
    Given one current question and its recorded snapshot
    When I explicitly check my selected answer
    Then the app confirms the unique matching card and complete evidence in a fresh eligible queue
    And only then shows the practice verdict, recorded answer and source
    And no review rating, study record, verified minutes, XP or durable score is written

  Scenario: Refuse stale eligibility or changed evidence
    Given a selected consolidation question
    When the live queue no longer includes the same unambiguous question and evidence
    Then no answer or score is shown and I must restart from the current queue

  Scenario: Yield to the rest of the study loop
    Given consolidation practice is running
    When I close it, leave Insights, start the focus timer, or open a recall gate or privacy dialog
    Then transient progress is discarded and in-flight checks cannot reveal anything later
