Feature: Recover bundled Prelims without promoting OCR to truth
  Scenario: Independent questions survive noisy neighbours
    Given failed OCR records including inline Roman lists and merged questions
    When I repair a copy and import it
    Then complete printed questions are parsed with original raw text
    And ambiguous numbers and incomplete options remain for review
    And no answer or verification is supplied

  Scenario: Owner checks a bundled question
    Given a bundled paper with a pinned UPSC edition
    When I compare the number, text and option order with the saved PDF page
    Then I can save a review and separately verify that exact question
    But a missing or mismatched booklet or a subsequent prompt edit prevents verification
