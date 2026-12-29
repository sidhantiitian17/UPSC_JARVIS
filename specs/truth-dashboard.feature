Feature: Truth Dashboard and weekly honesty report
  Numbers that cannot flatter: claimed hours next to verified hours, verified retained minutes,
  confidence next to accuracy, forgetting risk, and a forecast that says what the current pace implies.

  Scenario: Claimed versus verified hours
    Given sessions over the last 7 days
    Then claimed hours count all focused time and verified hours count only time whose gate passed
    And the ratio between them is shown

  Scenario: Verified Retained Minutes weight passed source-text time by gate retention
    Given passed source-text checked sessions with recorded gate retention over the last 7 and 28 days
    Then verified retained minutes equal focused minutes multiplied by clamped gate retention
    And failed, skipped, legacy, or practice sessions contribute zero verified retained minutes
    And the dashboard shows 7-day retained minutes, verified minutes, retention share, daily bars, and 28-day daily average

  Scenario: Calibration compares the Green, Amber and Red tags with real accuracy
    Given answered questions with confidence tags
    Then each tag shows its answer count and accuracy
    And a tag with too few answers says there is not enough data

  Scenario: Forgetting risk summary highlights cards below target retention
    Given active eligible FSRS review cards across syllabus nodes
    Then the Truth Dashboard shows total cards, cards due now, cards below target retention, and top at-risk syllabus nodes
    And without eligible cards it shows a calm empty forgetting-risk state

  Scenario: The forecast uses the owner's real pace
    Given an exam date
    Then it shows days left, the average verified minutes per day over 28 days and the hours projected by the exam
    And without an exam date set the dashboard says it is using an assumed date

  Scenario: The weekly report is honest and kind
    Then it lists plain sentences about verified time, retained minutes, the claimed to verified gap, calibration, and forgetting risk
    And it never uses shaming words

  Scenario: Nothing is shown as predicted UPSC marks
    Then no figure is labelled as predicted marks or rank
