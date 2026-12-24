Feature: Practice Insights from local PYQ receipts
  Only timely owner-confirmed receipts matching the current question revision count toward practice accuracy.
  This is not an official exam score, confidence calibration or a prediction.

  Scenario: Honest verdict denominators
    Given completed, unscored, expired, skipped, stale and previously scored obsolete attempts
    Then counts remain separate and only current eligible attempts contribute to accuracy and elapsed time
    And a denominator of zero shows no percentage

  Scenario: Explicit mistake types and current topic groups
    Given reviewed attempts and current accepted syllabus tags
    Then counts show each tried topic, the four explicit mistake types and unclassified wrong attempts
    And suggested or rejected tags never assign an attempt to a topic
    And an attempt with several accepted tags belongs to several topic groups but counts once overall
