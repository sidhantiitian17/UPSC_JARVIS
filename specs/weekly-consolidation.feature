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

  Scenario: Fill this week's test to 30 from recorded pools only
    Given eligible due review cards under the existing daily allowance
    And other recorded questions whose source evidence still checks out and which have no review card
    When I open this week's consolidation test for the first time
    Then one test for the current ISO week is created lazily and kept for that week
    And due cards come first and verified cardless questions fill the rest, up to 30 distinct questions
    And future, suspended, reported or unverified questions are never used as filler

  Scenario: Say so honestly when the pools cannot reach 30
    Given fewer than 30 eligible recorded questions in both pools
    When I open this week's consolidation test
    Then the test contains only the questions that exist
    And it states how many of 30 are available and that no filler questions were generated

  Scenario: Keep a durable result without scheduling or credit
    Given this week's consolidation test
    When I submit my answers once
    Then the practice score, answered and skipped counts are stored for that ISO week
    And a second submission is refused
    And no FSRS rating, review log, verified minutes or XP is written
